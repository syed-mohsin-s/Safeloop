import Resolver from '@forge/resolver';
import { evaluateWorkstationDrift, HUMAN_DECISION_NOTICE } from '../domain/driftEngine';
import type { DriftEvaluationResult } from '../domain/types';
import { getJiraIssue, userCanAccessProject } from '../services/atlassianClient';
import {
  getIssueWorkstationMapping,
  getWorkstationRecord,
  toDriftEvaluationInput,
  type StorageMode,
} from '../services/storage';
import { hydrateLiveAtlassianSignals } from '../services/workstationService';
import {
  buildSopSummary,
  extractUnreviewedChanges,
  resolveAvailableBays,
  resolveRecordByIdOrIssue,
  type SopSummary,
  type UnreviewedChangeSummary,
} from './shared';

export type { SopSummary, UnreviewedChangeSummary } from './shared';

export interface IssueDriftContextLinkedResponse {
  linked: true;
  issueKey: string;
  projectKey: string;
  workstationId: string;
  evaluation: DriftEvaluationResult;
  changes: UnreviewedChangeSummary[];
  unreviewedChanges: UnreviewedChangeSummary[];
  storageMode: StorageMode;
  sop: SopSummary;
  availableBays: string[];
  humanDecisionNotice: string;
}

export interface IssueDriftContextUnlinkedResponse {
  linked: false;
  issueKey: string | null;
  projectKey: string | null;
  availableBays: string[];
  humanDecisionNotice: string;
}

export type IssueDriftContextResponse =
  | IssueDriftContextLinkedResponse
  | IssueDriftContextUnlinkedResponse;

export interface WorkstationDriftFoundResponse {
  found: true;
  linked: true;
  workstationId: string;
  projectKey: string;
  evaluation: DriftEvaluationResult;
  changes: UnreviewedChangeSummary[];
  unreviewedChanges: UnreviewedChangeSummary[];
  storageMode: StorageMode;
  sop: SopSummary;
  availableBays: string[];
  humanDecisionNotice: string;
}

export interface WorkstationDriftNotFoundResponse {
  found: false;
  linked: false;
  workstationId: string | null;
  availableBays: string[];
  message: string;
  humanDecisionNotice: string;
}

export type WorkstationDriftResponse =
  | WorkstationDriftFoundResponse
  | WorkstationDriftNotFoundResponse;

interface ExtensionContextShape {
  issue?: { key?: string };
  project?: { key?: string };
  issueKey?: string;
  projectKey?: string;
}

const resolver = new Resolver();

async function inferWorkstationFromLiveIssue(
  issueKey: string,
  availableBays: string[],
): Promise<string | undefined> {
  if (availableBays.length === 0) {
    return undefined;
  }
  const issue = await getJiraIssue(issueKey);
  if (!issue) {
    return undefined;
  }
  const labels = (issue.fields?.labels ?? []).map((label) => label.toLowerCase());
  const summary = (issue.fields?.summary ?? '').toLowerCase();
  return availableBays.find((bay) => {
    const bayLower = bay.toLowerCase();
    return labels.includes(bayLower) || summary.includes(bayLower);
  });
}

resolver.define('getIssueDriftContext', async (req): Promise<IssueDriftContextResponse> => {
  const extension = (req.context?.extension ?? {}) as ExtensionContextShape;
  const issueKey = (extension.issue?.key ?? extension.issueKey ?? '').trim();
  const projectKey = (extension.project?.key ?? extension.projectKey ?? '').trim();
  const availableBays = projectKey ? await resolveAvailableBays(projectKey) : [];

  if (!issueKey) {
    return {
      linked: false,
      issueKey: null,
      projectKey: projectKey || null,
      availableBays,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const mapping = await getIssueWorkstationMapping(issueKey);
  let targetProjectKey = mapping?.projectKey ?? projectKey;
  let workstationId = mapping?.workstationId;

  if (!workstationId && projectKey) {
    workstationId = await inferWorkstationFromLiveIssue(issueKey, availableBays);
    targetProjectKey = projectKey;
  }

  if (!workstationId || !targetProjectKey) {
    return {
      linked: false,
      issueKey,
      projectKey: projectKey || null,
      availableBays,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  if (!(await userCanAccessProject(targetProjectKey))) {
    return {
      linked: false,
      issueKey,
      projectKey: projectKey || null,
      availableBays: [],
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const record = await getWorkstationRecord(workstationId, targetProjectKey);
  if (!record) {
    return {
      linked: false,
      issueKey,
      projectKey: projectKey || null,
      availableBays,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const hydrated = await hydrateLiveAtlassianSignals(record);
  const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(hydrated));
  const unreviewedChanges = extractUnreviewedChanges(hydrated);

  return {
    linked: true,
    issueKey,
    projectKey: targetProjectKey,
    workstationId: hydrated.workstationId,
    evaluation,
    changes: unreviewedChanges,
    unreviewedChanges,
    storageMode: hydrated.storageMode,
    sop: buildSopSummary(hydrated),
    availableBays,
    humanDecisionNotice: evaluation.humanDecisionNotice,
  };
});

resolver.define('getWorkstationDrift', async (req): Promise<WorkstationDriftResponse> => {
  const extension = (req.context?.extension ?? {}) as ExtensionContextShape;
  const projectKey = (extension.project?.key ?? extension.projectKey ?? '').trim();
  const rawWorkstationId =
    typeof req.payload?.workstationId === 'string' ? req.payload.workstationId.trim() : '';
  const availableBays = projectKey ? await resolveAvailableBays(projectKey) : [];

  const record = await resolveRecordByIdOrIssue(rawWorkstationId, projectKey || undefined);
  if (!record) {
    return {
      found: false,
      linked: false,
      workstationId: rawWorkstationId || null,
      availableBays,
      message: rawWorkstationId
        ? `Workstation "${rawWorkstationId}" was not found in project ${projectKey || 'context'}.`
        : 'No workstationId was provided for drift inspection.',
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  if (!(await userCanAccessProject(record.projectKey))) {
    return {
      found: false,
      linked: false,
      workstationId: record.workstationId,
      availableBays: [],
      message: `Access denied: you do not have Jira permission to inspect project ${record.projectKey}.`,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const hydrated = await hydrateLiveAtlassianSignals(record);
  const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(hydrated));
  const unreviewedChanges = extractUnreviewedChanges(hydrated);

  return {
    found: true,
    linked: true,
    workstationId: hydrated.workstationId,
    projectKey: hydrated.projectKey,
    evaluation,
    changes: unreviewedChanges,
    unreviewedChanges,
    storageMode: hydrated.storageMode,
    sop: buildSopSummary(hydrated),
    availableBays,
    humanDecisionNotice: evaluation.humanDecisionNotice,
  };
});

export const handler = resolver.getDefinitions();

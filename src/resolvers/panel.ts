import Resolver from '@forge/resolver';
import { HUMAN_DECISION_NOTICE } from '../domain/driftEngine';
import type { DriftEvaluationResult } from '../domain/types';
import {
  getWorkstationIdByIssueKey,
  getWorkstationRecord,
  type StorageMode,
} from '../services/storage';
import { getWorkstationDriftReport } from '../services/workstationService';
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

resolver.define('getIssueDriftContext', async (req): Promise<IssueDriftContextResponse> => {
  const extension = (req.context?.extension ?? {}) as ExtensionContextShape;
  const issueKey = (extension.issue?.key ?? extension.issueKey ?? '').trim();
  const projectKey = (extension.project?.key ?? extension.projectKey ?? '').trim();
  const availableBays = await resolveAvailableBays(projectKey || undefined);

  if (!issueKey) {
    return {
      linked: false,
      issueKey: null,
      projectKey: projectKey || null,
      availableBays,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const workstationId = await getWorkstationIdByIssueKey(issueKey);
  if (!workstationId) {
    return {
      linked: false,
      issueKey,
      projectKey: projectKey || null,
      availableBays,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const record = await getWorkstationRecord(workstationId);
  if (!record) {
    return {
      linked: false,
      issueKey,
      projectKey: projectKey || null,
      availableBays,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const evaluation = await getWorkstationDriftReport(record.workstationId);
  const unreviewedChanges = extractUnreviewedChanges(record);

  return {
    linked: true,
    issueKey,
    projectKey: projectKey || record.projectKey,
    workstationId: record.workstationId,
    evaluation,
    changes: unreviewedChanges,
    unreviewedChanges,
    storageMode: record.storageMode,
    sop: buildSopSummary(record),
    availableBays,
    humanDecisionNotice: evaluation.humanDecisionNotice,
  };
});

resolver.define('getWorkstationDrift', async (req): Promise<WorkstationDriftResponse> => {
  const extension = (req.context?.extension ?? {}) as ExtensionContextShape;
  const projectKey = (extension.project?.key ?? extension.projectKey ?? '').trim();
  const rawWorkstationId =
    typeof req.payload?.workstationId === 'string' ? req.payload.workstationId.trim() : '';
  const availableBays = await resolveAvailableBays(projectKey || undefined);

  const record = await resolveRecordByIdOrIssue(rawWorkstationId);
  if (!record) {
    return {
      found: false,
      linked: false,
      workstationId: rawWorkstationId || null,
      availableBays,
      message: rawWorkstationId
        ? `Workstation "${rawWorkstationId}" was not found in SafeLoop storage.`
        : 'No workstationId was provided for drift inspection.',
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const evaluation = await getWorkstationDriftReport(record.workstationId);
  const unreviewedChanges = extractUnreviewedChanges(record);

  return {
    found: true,
    linked: true,
    workstationId: record.workstationId,
    projectKey: record.projectKey,
    evaluation,
    changes: unreviewedChanges,
    unreviewedChanges,
    storageMode: record.storageMode,
    sop: buildSopSummary(record),
    availableBays,
    humanDecisionNotice: evaluation.humanDecisionNotice,
  };
});

export const handler = resolver.getDefinitions();

import { evaluateWorkstationDrift, HUMAN_DECISION_NOTICE } from '../domain/driftEngine';
import type { DriftEvaluationResult } from '../domain/types';
import { extractUnreviewedChanges } from '../resolvers/shared';
import { userCanAccessProject } from '../services/atlassianClient';
import {
  getIssueWorkstationMapping,
  getWorkstationRecord,
  listSeededWorkstationIds,
  toDriftEvaluationInput,
} from '../services/storage';
import { hydrateLiveAtlassianSignals } from '../services/workstationService';

export interface EvaluateDriftActionInput {
  workstationId?: string;
  projectKey?: string;
  inputs?: {
    workstationId?: string;
    projectKey?: string;
  };
}

export interface UnreviewedChangeDetail {
  id: string;
  issueKey: string | null;
  code: string;
  description: string;
  completedAt: string | null;
  reportedAt?: string;
}

export interface EvaluateDriftActionSuccess extends DriftEvaluationResult {
  unreviewedChanges: UnreviewedChangeDetail[];
}

export interface WorkstationNotFoundErrorResult {
  error: 'WORKSTATION_NOT_FOUND' | 'FORBIDDEN';
  workstationId: string;
  availableBays: string[];
  message: string;
  humanDecisionNotice: string;
}

export async function evaluateWorkstationDriftAction(
  payload: EvaluateDriftActionInput = {},
): Promise<EvaluateDriftActionSuccess | WorkstationNotFoundErrorResult> {
  const requestedId =
    (payload.workstationId ?? payload.inputs?.workstationId ?? '').trim() ||
    'UNSPECIFIED-WORKSTATION';
  const requestedProjectKey =
    (payload.projectKey ?? payload.inputs?.projectKey ?? '').trim() || undefined;

  let record = await getWorkstationRecord(requestedId, requestedProjectKey);
  if (!record) {
    const mapping = await getIssueWorkstationMapping(requestedId);
    if (mapping) {
      record = await getWorkstationRecord(mapping.workstationId, mapping.projectKey);
    }
  }

  if (!record) {
    const availableBays = await listSeededWorkstationIds(requestedProjectKey);
    const baysText = availableBays.length > 0 ? availableBays.join(', ') : 'none seeded';
    return {
      error: 'WORKSTATION_NOT_FOUND',
      workstationId: requestedId,
      availableBays,
      message: `Unknown workstationId "${requestedId}". Available seeded bays: ${baysText}.`,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  if (!(await userCanAccessProject(record.projectKey))) {
    return {
      error: 'FORBIDDEN',
      workstationId: record.workstationId,
      availableBays: [],
      message: `Access denied: you do not have Jira permission to inspect project ${record.projectKey}.`,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const hydrated = await hydrateLiveAtlassianSignals(record);
  const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(hydrated));
  return {
    ...evaluation,
    unreviewedChanges: extractUnreviewedChanges(hydrated).map((change) => ({
      id: change.id,
      issueKey: change.issueKey,
      code: change.code,
      description: change.description,
      completedAt: change.completedAt,
      ...(change.reportedAt && { reportedAt: change.reportedAt }),
    })),
  };
}

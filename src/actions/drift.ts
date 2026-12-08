import { evaluateWorkstationDrift, HUMAN_DECISION_NOTICE } from '../domain/driftEngine';
import type { DriftEvaluationResult } from '../domain/types';
import {
  getWorkstationIdByIssueKey,
  getWorkstationRecord,
  listSeededWorkstationIds,
  toDriftEvaluationInput,
  type WorkstationRecord,
} from '../services/storage';

export interface EvaluateDriftActionInput {
  workstationId?: string;
  inputs?: {
    workstationId?: string;
  };
}

export interface UnreviewedChangeDetail {
  id: string;
  issueKey: string | null;
  code: string;
  description: string;
  completedAt: string;
}

export interface EvaluateDriftActionSuccess extends DriftEvaluationResult {
  unreviewedChanges: UnreviewedChangeDetail[];
}

export interface WorkstationNotFoundErrorResult {
  error: 'WORKSTATION_NOT_FOUND';
  workstationId: string;
  availableBays: string[];
  message: string;
  humanDecisionNotice: string;
}

function toIsoString(value: string | Date): string {
  return typeof value === 'string' ? value : value.toISOString();
}

function extractUnreviewedChanges(record: WorkstationRecord): UnreviewedChangeDetail[] {
  const sopReviewedMs = Date.parse(toIsoString(record.sop.lastReviewedAt));

  return record.changes
    .filter((change) => {
      if (change.reviewedInSop) {
        return false;
      }
      const completedMs = Date.parse(toIsoString(change.completedAt));
      if (Number.isNaN(completedMs) || Number.isNaN(sopReviewedMs)) {
        return true;
      }
      return completedMs > sopReviewedMs;
    })
    .map((change) => ({
      id: change.id,
      issueKey: change.issueKey ?? null,
      code: change.code ?? change.issueKey ?? change.id,
      description: change.description ?? '',
      completedAt: toIsoString(change.completedAt),
    }));
}

export async function evaluateWorkstationDriftAction(
  payload: EvaluateDriftActionInput = {},
): Promise<EvaluateDriftActionSuccess | WorkstationNotFoundErrorResult> {
  const requestedId =
    (payload.workstationId ?? payload.inputs?.workstationId ?? '').trim() ||
    'UNSPECIFIED-WORKSTATION';

  let record = await getWorkstationRecord(requestedId);
  if (!record) {
    const mappedId = await getWorkstationIdByIssueKey(requestedId);
    if (mappedId) {
      record = await getWorkstationRecord(mappedId);
    }
  }

  if (!record) {
    const availableBays = await listSeededWorkstationIds();
    const baysText = availableBays.length > 0 ? availableBays.join(', ') : 'none seeded';
    return {
      error: 'WORKSTATION_NOT_FOUND',
      workstationId: requestedId,
      availableBays,
      message: `Unknown workstationId "${requestedId}". Available seeded bays: ${baysText}.`,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(record));
  return {
    ...evaluation,
    unreviewedChanges: extractUnreviewedChanges(record),
  };
}

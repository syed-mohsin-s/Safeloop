import { evaluateWorkstationDrift } from '../domain/driftEngine';
import type { DriftEvaluationInput, DriftEvaluationResult } from '../domain/types';
import {
  getWorkstationIdByIssueKey,
  getWorkstationRecord,
  toDriftEvaluationInput,
} from './storage';

/**
 * Resolves a workstation record (by workstationId or linked Jira issueKey) from KVS
 * and evaluates deterministic drift via evaluateWorkstationDrift().
 */
export async function getWorkstationDriftReport(
  workstationIdOrIssueKey: string,
  signals?: Omit<DriftEvaluationInput, 'workstationId'>,
): Promise<DriftEvaluationResult> {
  const trimmed = workstationIdOrIssueKey.trim();
  const directRecord = await getWorkstationRecord(trimmed);
  if (directRecord) {
    return evaluateWorkstationDrift(toDriftEvaluationInput(directRecord, signals?.now));
  }

  const mappedWorkstationId = await getWorkstationIdByIssueKey(trimmed);
  if (mappedWorkstationId) {
    const mappedRecord = await getWorkstationRecord(mappedWorkstationId);
    if (mappedRecord) {
      return evaluateWorkstationDrift(toDriftEvaluationInput(mappedRecord, signals?.now));
    }
  }

  return evaluateWorkstationDrift({
    workstationId: trimmed || 'UNSPECIFIED-WORKSTATION',
    nearMissTickets: signals?.nearMissTickets ?? [],
    mocChanges: signals?.mocChanges ?? [],
    sop: signals?.sop ?? { lastReviewedAt: new Date() },
    now: signals?.now,
  });
}

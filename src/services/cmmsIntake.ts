import {
  canonicalizeMechanism,
  evaluateWorkstationDrift,
  HUMAN_DECISION_NOTICE,
} from '../domain/driftEngine';
import type { DriftEvaluationResult } from '../domain/types';
import { createJiraIssue } from './atlassianClient';
import {
  getWorkstationRecord,
  listSeededWorkstationIds,
  setIssueWorkstationMapping,
  setWorkstationRecord,
  toDriftEvaluationInput,
  type NearMissRecord,
} from './storage';

export interface ExternalCmmsNearMissInput {
  workstationId: string;
  mechanism: string;
  highEnergyOrLineStop: boolean;
  summary: string;
}

export interface CmmsIntakeEvaluationResult extends DriftEvaluationResult {
  ingestedIssueKey: string;
}

export async function importExternalCmmsNearMiss(
  projectKey: string,
  input: ExternalCmmsNearMissInput,
  options?: { now?: Date },
): Promise<CmmsIntakeEvaluationResult> {
  const now = options?.now ?? new Date();
  const normalizedProjectKey = projectKey.trim();
  const workstationId = input.workstationId.trim();
  const canonicalMechanism = canonicalizeMechanism(input.mechanism);
  const record = await getWorkstationRecord(workstationId, normalizedProjectKey || undefined);

  if (!record) {
    const availableBays = await listSeededWorkstationIds(normalizedProjectKey || undefined);
    const baysLabel = availableBays.length > 0 ? availableBays.join(', ') : 'none seeded';
    throw new Error(
      `Unknown workstationId "${workstationId}". Available seeded bays: ${baysLabel}.`,
    );
  }

  const targetProjectKey = normalizedProjectKey || record.projectKey;
  const reportedAt = now.toISOString();

  const created = await createJiraIssue({
    projectKey: targetProjectKey,
    summary: `[${workstationId}] CMMS Near-Miss: ${input.summary.trim()}`,
    labels: [
      'safeloop',
      'near-miss',
      'external-cmms',
      workstationId,
      canonicalMechanism,
      ...(input.highEnergyOrLineStop ? ['high-energy'] : []),
    ],
    descriptionParagraphs: [
      `Source: EXTERNAL_CMMS`,
      `Workstation: ${workstationId}`,
      `Mechanism: ${canonicalMechanism}`,
      `High Energy / Line Stop: ${input.highEnergyOrLineStop ? 'Yes' : 'No'}`,
      `Reported At: ${reportedAt}`,
      `Summary: ${input.summary.trim()}`,
      HUMAN_DECISION_NOTICE,
    ],
  });

  const newNearMiss: NearMissRecord = {
    id: created.key,
    issueKey: created.key,
    mechanism: canonicalMechanism,
    highEnergyOrLineStop: input.highEnergyOrLineStop,
    summary: input.summary.trim(),
    source: 'EXTERNAL_CMMS',
    reportedAt,
  };

  const updatedRecord = {
    ...record,
    nearMisses: [...record.nearMisses, newNearMiss],
  };

  await setWorkstationRecord(updatedRecord);
  await setIssueWorkstationMapping(created.key, workstationId, targetProjectKey);

  const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(updatedRecord, now));
  return {
    ...evaluation,
    ingestedIssueKey: created.key,
  };
}

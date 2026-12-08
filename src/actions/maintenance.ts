import {
  canonicalizeMechanism,
  evaluateWorkstationDrift,
  HUMAN_DECISION_NOTICE,
  ISO_45001_CATALOG,
} from '../domain/driftEngine';
import type { ActionResponseMeta, DriftTier } from '../domain/types';
import { createJiraIssue, linkJiraIssues, userCanAccessProject } from '../services/atlassianClient';
import {
  getIssueWorkstationMapping,
  getWorkstationRecord,
  listSeededWorkstationIds,
  setIssueWorkstationMapping,
  toDriftEvaluationInput,
} from '../services/storage';
import { hydrateLiveAtlassianSignals } from '../services/workstationService';

export interface CreatePmWorkOrderInput {
  workstationId?: string;
  projectKey?: string;
  summary?: string;
  evidence?: string;
  inputs?: {
    workstationId?: string;
    projectKey?: string;
    summary?: string;
    evidence?: string;
  };
}

export interface CreatePmWorkOrderResult extends ActionResponseMeta {
  issueKey: string;
  workstationId: string;
  linkedIssues: string[];
  score: number;
  tier: DriftTier;
}

export interface MaintenanceActionNotFoundResult {
  error: 'WORKSTATION_NOT_FOUND' | 'FORBIDDEN';
  workstationId: string;
  availableBays: string[];
  message: string;
  humanDecisionNotice: string;
}

export async function createPmWorkOrderAction(
  payload: CreatePmWorkOrderInput = {},
): Promise<CreatePmWorkOrderResult | MaintenanceActionNotFoundResult> {
  const requestedId =
    (payload.workstationId ?? payload.inputs?.workstationId ?? '').trim() ||
    'UNSPECIFIED-WORKSTATION';
  const requestedProjectKey =
    (payload.projectKey ?? payload.inputs?.projectKey ?? '').trim() || undefined;
  const summary =
    (payload.summary ?? payload.inputs?.summary ?? '').trim() ||
    `Preventive Maintenance & EHS Engineering Review (${requestedId})`;
  const evidence = (payload.evidence ?? payload.inputs?.evidence ?? '').trim();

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
      message: `Access denied: you do not have Jira permission to create PM work orders in project ${record.projectKey}.`,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const hydrated = await hydrateLiveAtlassianSignals(record);
  const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(hydrated));
  const isoReferences = [
    { clause: '8.1.2' as const, title: ISO_45001_CATALOG['8.1.2'] },
    { clause: '8.1.3' as const, title: ISO_45001_CATALOG['8.1.3'] },
    { clause: '10.2' as const, title: ISO_45001_CATALOG['10.2'] },
  ];

  const created = await createJiraIssue({
    projectKey: record.projectKey,
    summary: `[${record.workstationId}] PM Work Order: ${summary}`,
    labels: ['safeloop', 'preventive-maintenance', record.workstationId],
    descriptionParagraphs: [
      `Workstation: ${record.workstationId}`,
      `Deterministic Drift Score: ${evaluation.score} (${evaluation.tier})`,
      `Dominant Mechanism: ${evaluation.dominantMechanism ?? 'None'}`,
      `Root Cause Evidence: ${evidence || 'Generated from deterministic workstation drift evaluation.'}`,
      `ISO 45001:2018 References: Clause 8.1.2 (Hierarchy of Controls), Clause 8.1.3 (Management of Change), Clause 10.2 (Corrective Action).`,
      HUMAN_DECISION_NOTICE,
    ],
  });

  await setIssueWorkstationMapping(created.key, record.workstationId, record.projectKey);

  const candidateKeys = new Set<string>();
  for (const nearMiss of hydrated.nearMisses) {
    if (nearMiss.issueKey) {
      if (
        !evaluation.dominantMechanism ||
        canonicalizeMechanism(nearMiss.mechanism) === evaluation.dominantMechanism
      ) {
        candidateKeys.add(nearMiss.issueKey);
      }
    }
  }
  for (const change of hydrated.changes) {
    if (change.issueKey) {
      candidateKeys.add(change.issueKey);
    }
  }

  const linkedIssues: string[] = [];
  for (const targetKey of candidateKeys) {
    if (targetKey !== created.key) {
      const linked = await linkJiraIssues(created.key, targetKey);
      if (linked) {
        linkedIssues.push(targetKey);
      }
    }
  }

  return {
    issueKey: created.key,
    workstationId: record.workstationId,
    linkedIssues,
    score: evaluation.score,
    tier: evaluation.tier,
    iso45001References: isoReferences,
    humanDecisionNotice: HUMAN_DECISION_NOTICE,
  };
}

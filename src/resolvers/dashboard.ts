import Resolver from '@forge/resolver';
import {
  canonicalizeMechanism,
  evaluateWorkstationDrift,
  HUMAN_DECISION_NOTICE,
  MS_PER_DAY,
  WINDOW_DAYS,
} from '../domain/driftEngine';
import {
  detectPlantWideRecurrence,
  type PlantWideRecurrenceAlert,
} from '../domain/plantRecurrence';
import type { DriftEvaluationResult } from '../domain/types';
import { userCanAccessProject, userHasProjectPermission } from '../services/atlassianClient';
import {
  importExternalCmmsNearMiss,
  type CmmsIntakeEvaluationResult,
  type ExternalCmmsNearMissInput,
} from '../services/cmmsIntake';
import { seedAutoPressDemo, type SeedDemoResult } from '../services/seeder';
import {
  getActiveProjectKey,
  getPlantState,
  getWorkstationRecord,
  setWorkstationRecord,
  toDriftEvaluationInput,
  type EhsSignOffAuditEntry,
  type StorageMode,
  type WorkstationRecord,
} from '../services/storage';
import { hydrateLiveAtlassianSignals } from '../services/workstationService';
import { extractUnreviewedChanges, type UnreviewedChangeSummary } from './shared';

export interface NearMissChartPoint {
  workstationId: string;
  mechanism: string;
  count: number;
}

export interface CommandCenterBaySummary {
  workstationId: string;
  projectKey: string;
  sopPageId: string | null;
  sopTitle: string;
  storageMode: StorageMode;
  evaluation: DriftEvaluationResult;
  unreviewedChanges: UnreviewedChangeSummary[];
  unreviewedMocLabels: string[];
  outOfSyncDays: number | null;
  lastSignOff: EhsSignOffAuditEntry | null;
}

export interface CommandCenterData {
  projectKey: string;
  seeded: boolean;
  seededAt: string | null;
  bays: CommandCenterBaySummary[];
  chartData: NearMissChartPoint[];
  plantWideRecurrence: PlantWideRecurrenceAlert[];
  storageMode: StorageMode;
  humanDecisionNotice: string;
}

export interface SeedDemoPlantResponse extends CommandCenterData {
  seedStatus: SeedDemoResult['status'];
}

export interface SubmitExternalCmmsNearMissResponse {
  createdIssueKey: string;
  evaluation: CmmsIntakeEvaluationResult;
  commandCenterData: CommandCenterData;
  humanDecisionNotice: string;
}

export interface RecordEhsSignOffResponse {
  workstationId: string;
  signedOffAt: string;
  partialSignOff: boolean;
  remainingUnreviewedCount: number;
  signOffEntry: EhsSignOffAuditEntry;
  evaluation: DriftEvaluationResult;
  commandCenterData: CommandCenterData;
  humanDecisionNotice: string;
}

interface DashboardExtensionContext {
  project?: { key?: string };
  projectKey?: string;
}

function computeOutOfSyncDays(
  unreviewedChanges: UnreviewedChangeSummary[],
  nowMs: number,
): number | null {
  let earliestMs = Infinity;
  for (const change of unreviewedChanges) {
    const ms = Date.parse(change.completedAt ?? change.reportedAt ?? '');
    if (Number.isFinite(ms) && ms < earliestMs) {
      earliestMs = ms;
    }
  }
  if (!Number.isFinite(earliestMs)) {
    return null;
  }
  return Math.max(0, Math.floor((nowMs - earliestMs) / MS_PER_DAY));
}

function aggregateBayChartData(record: WorkstationRecord, cutoffMs: number): NearMissChartPoint[] {
  const mechanismCounts = new Map<string, number>();

  for (const ticket of record.nearMisses) {
    const reportedMs =
      ticket.reportedAt instanceof Date
        ? ticket.reportedAt.getTime()
        : Date.parse(ticket.reportedAt);
    if (!Number.isFinite(reportedMs) || reportedMs < cutoffMs) {
      continue;
    }
    const normalized = canonicalizeMechanism(ticket.mechanism);
    mechanismCounts.set(normalized, (mechanismCounts.get(normalized) ?? 0) + 1);
  }

  return [...mechanismCounts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([mechanism, count]) => ({
      workstationId: record.workstationId,
      mechanism,
      count,
    }));
}

async function resolveProjectKey(req: {
  context?: { extension?: unknown };
  payload?: Record<string, unknown>;
}): Promise<string> {
  const extension = (req.context?.extension ?? {}) as DashboardExtensionContext;
  const fromContext = (extension.project?.key ?? extension.projectKey ?? '').trim();
  if (fromContext) {
    return fromContext;
  }

  const fromPayload =
    typeof req.payload?.projectKey === 'string' ? req.payload.projectKey.trim() : '';
  if (fromPayload) {
    return fromPayload;
  }

  const active = await getActiveProjectKey();
  if (active) {
    return active;
  }

  throw new Error('Unable to resolve Jira project key from context.');
}

async function buildCommandCenterData(
  projectKey: string,
  reviewedBay?: WorkstationRecord,
): Promise<CommandCenterData> {
  const now = new Date();
  const plantState = await getPlantState(projectKey);
  if (!plantState?.seeded) {
    return {
      projectKey,
      seeded: false,
      seededAt: null,
      bays: [],
      chartData: [],
      plantWideRecurrence: [],
      storageMode: 'KVS_FALLBACK_NO_CONFLUENCE',
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const cutoffMs = now.getTime() - WINDOW_DAYS * MS_PER_DAY;
  const bays: CommandCenterBaySummary[] = [];
  const chartData: NearMissChartPoint[] = [];

  for (const workstationId of plantState.bays) {
    let record: WorkstationRecord;
    if (reviewedBay?.workstationId === workstationId) {
      record = reviewedBay;
    } else {
      const storedRecord = await getWorkstationRecord(workstationId, projectKey);
      if (!storedRecord) continue;
      record = await hydrateLiveAtlassianSignals(storedRecord);
    }

    const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(record, now));
    const unreviewedChanges = extractUnreviewedChanges(record);
    const unreviewedMocLabels = unreviewedChanges.map((change) =>
      change.issueKey && change.code && change.issueKey !== change.code
        ? `${change.issueKey} (${change.code})`
        : change.issueKey || change.code || change.id,
    );
    const history = record.signOffHistory ?? [];

    bays.push({
      workstationId: record.workstationId,
      projectKey: record.projectKey,
      sopPageId: record.sop.pageId ?? null,
      sopTitle: record.sop.title ?? `Active SOP (${record.workstationId})`,
      storageMode: record.storageMode,
      evaluation,
      unreviewedChanges,
      unreviewedMocLabels,
      outOfSyncDays: computeOutOfSyncDays(unreviewedChanges, now.getTime()),
      lastSignOff: history.length > 0 ? history[history.length - 1]! : null,
    });

    chartData.push(...aggregateBayChartData(record, cutoffMs));
  }

  return {
    projectKey,
    seeded: true,
    seededAt: plantState.seededAt,
    bays,
    chartData,
    plantWideRecurrence: detectPlantWideRecurrence(chartData),
    storageMode: plantState.storageMode,
    humanDecisionNotice: HUMAN_DECISION_NOTICE,
  };
}

function validateCmmsInput(payload: unknown): ExternalCmmsNearMissInput {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid CMMS near-miss payload: expected an input object.');
  }

  const record = payload as Record<string, unknown>;
  const workstationId =
    typeof record.workstationId === 'string' ? record.workstationId.trim() : '';
  const mechanism =
    typeof record.mechanism === 'string' ? canonicalizeMechanism(record.mechanism) : '';
  const summary = typeof record.summary === 'string' ? record.summary.trim() : '';

  if (!workstationId || !mechanism || mechanism === 'unspecified' || !summary) {
    throw new Error(
      'Invalid CMMS near-miss input: workstationId, mechanism, and summary must be non-empty strings.',
    );
  }

  if (typeof record.highEnergyOrLineStop !== 'boolean') {
    throw new Error('Invalid CMMS near-miss input: highEnergyOrLineStop must be a boolean.');
  }

  return {
    workstationId,
    mechanism,
    highEnergyOrLineStop: record.highEnergyOrLineStop,
    summary,
  };
}

const resolver = new Resolver();

resolver.define('getCommandCenterData', async (req): Promise<CommandCenterData> => {
  const projectKey = await resolveProjectKey(req);
  if (!(await userCanAccessProject(projectKey))) {
    throw new Error(`Access denied: you do not have permission to view project ${projectKey}.`);
  }
  return buildCommandCenterData(projectKey);
});

resolver.define('seedDemoPlant', async (req): Promise<SeedDemoPlantResponse> => {
  const projectKey = await resolveProjectKey(req);
  if (!(await userHasProjectPermission(projectKey, 'ADMINISTER_PROJECTS'))) {
    throw new Error(
      `Access denied: ADMINISTER_PROJECTS permission is required to seed or reset demo data in ${projectKey}.`,
    );
  }
  const seedResult = await seedAutoPressDemo(projectKey, {
    forceReset: Boolean(req.payload?.forceReset),
  });
  const commandCenterData = await buildCommandCenterData(projectKey);

  return {
    ...commandCenterData,
    seedStatus: seedResult.status,
  };
});

resolver.define(
  'submitExternalCmmsNearMiss',
  async (req): Promise<SubmitExternalCmmsNearMissResponse> => {
    const projectKey = await resolveProjectKey(req);
    if (!(await userHasProjectPermission(projectKey, 'EDIT_ISSUES'))) {
      throw new Error(
        `Access denied: EDIT_ISSUES permission is required to submit CMMS near-misses in ${projectKey}.`,
      );
    }
    const input = validateCmmsInput(req.payload);
    const evaluation = await importExternalCmmsNearMiss(projectKey, input);
    const commandCenterData = await buildCommandCenterData(projectKey);

    return {
      createdIssueKey: evaluation.ingestedIssueKey,
      evaluation,
      commandCenterData,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  },
);

resolver.define('recordEhsSignOff', async (req): Promise<RecordEhsSignOffResponse> => {
  const projectKey = await resolveProjectKey(req);
  if (!(await userHasProjectPermission(projectKey, 'ADMINISTER_PROJECTS'))) {
    throw new Error(
      `Access denied: ADMINISTER_PROJECTS permission is required to record qualified EHS sign-off in ${projectKey}.`,
    );
  }

  const workstationId =
    typeof req.payload?.workstationId === 'string' ? req.payload.workstationId.trim() : '';
  if (!workstationId) {
    throw new Error('workstationId is required to record EHS sign-off.');
  }

  const note = typeof req.payload?.note === 'string' ? req.payload.note.trim() : '';
  if (!note) {
    throw new Error('A sign-off review note is required to record qualified EHS sign-off.');
  }

  const requestedChangeIds = Array.isArray(req.payload?.changeIds)
    ? req.payload.changeIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
    : null;

  const storedRecord = await getWorkstationRecord(workstationId, projectKey);
  if (!storedRecord) {
    throw new Error(`Workstation "${workstationId}" was not found in project ${projectKey}.`);
  }

  const accountId =
    typeof req.context?.accountId === 'string' ? req.context.accountId.trim() : '';
  if (!accountId) {
    throw new Error('Unable to verify reviewer identity: missing Atlassian accountId.');
  }

  const hydratedBeforeSignOff = await hydrateLiveAtlassianSignals(storedRecord);
  const pendingBeforeSignOff = extractUnreviewedChanges(hydratedBeforeSignOff);
  const signedOffAt = new Date().toISOString();

  const selectedSet = new Set(requestedChangeIds);
  const pendingIds = new Set(pendingBeforeSignOff.map((change) => change.id));
  const reviewedChangeIds: string[] = [];

  const updatedChanges = hydratedBeforeSignOff.changes.map((change) => {
    const isTargeted =
      pendingIds.has(change.id) &&
      (selectedSet.has(change.id) ||
        (change.issueKey ? selectedSet.has(change.issueKey) : false));
    if (isTargeted) {
      reviewedChangeIds.push(change.issueKey ?? change.id);
      return { ...change, reviewedInSop: true };
    }
    return change;
  });

  if (pendingBeforeSignOff.length > 0 && reviewedChangeIds.length === 0) {
    throw new Error(
      'Select at least one pending equipment change to cover before recording EHS sign-off.',
    );
  }

  const remainingUnreviewedCount = extractUnreviewedChanges({
    ...hydratedBeforeSignOff,
    changes: updatedChanges,
  }).length;
  const partialSignOff = remainingUnreviewedCount > 0;

  const signOffEntry: EhsSignOffAuditEntry = {
    signedOffByAccountId: accountId,
    signedOffAt,
    note,
    reviewedChangeIds,
  };

  const updatedRecord: WorkstationRecord = {
    ...hydratedBeforeSignOff,
    sop: partialSignOff
      ? hydratedBeforeSignOff.sop
      : {
          ...hydratedBeforeSignOff.sop,
          lastReviewedAt: signedOffAt,
        },
    changes: updatedChanges,
    signOffHistory: [...(hydratedBeforeSignOff.signOffHistory ?? []), signOffEntry],
  };

  // Finish all fallible searches before committing the review. Reuse the exact bay snapshot reviewed.
  const commandCenterData = await buildCommandCenterData(projectKey, updatedRecord);
  const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(updatedRecord));
  // Keep live near-misses query-backed rather than persisting every page with the review.
  await setWorkstationRecord({ ...updatedRecord, nearMisses: storedRecord.nearMisses });

  return {
    workstationId: updatedRecord.workstationId,
    signedOffAt,
    partialSignOff,
    remainingUnreviewedCount,
    signOffEntry,
    evaluation,
    commandCenterData,
    humanDecisionNotice: HUMAN_DECISION_NOTICE,
  };
});

export const handler = resolver.getDefinitions();

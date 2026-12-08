import Resolver from '@forge/resolver';
import {
  evaluateWorkstationDrift,
  HUMAN_DECISION_NOTICE,
  MS_PER_DAY,
  WINDOW_DAYS,
} from '../domain/driftEngine';
import type { DriftEvaluationResult } from '../domain/types';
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
  toDriftEvaluationInput,
  type StorageMode,
  type WorkstationRecord,
} from '../services/storage';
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
}

export interface CommandCenterData {
  projectKey: string;
  seeded: boolean;
  seededAt: string | null;
  bays: CommandCenterBaySummary[];
  chartData: NearMissChartPoint[];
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

interface DashboardExtensionContext {
  project?: { key?: string };
  projectKey?: string;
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
    const normalized = ticket.mechanism.trim().toLowerCase() || 'unspecified';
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

  return (await getActiveProjectKey()) ?? 'EHS';
}

async function buildCommandCenterData(
  projectKey: string,
  now: Date = new Date(),
): Promise<CommandCenterData> {
  const plantState = await getPlantState(projectKey);
  if (!plantState?.seeded) {
    return {
      projectKey,
      seeded: false,
      seededAt: null,
      bays: [],
      chartData: [],
      storageMode: 'KVS_FALLBACK_NO_CONFLUENCE',
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const cutoffMs = now.getTime() - WINDOW_DAYS * MS_PER_DAY;
  const bays: CommandCenterBaySummary[] = [];
  const chartData: NearMissChartPoint[] = [];

  for (const workstationId of plantState.bays) {
    const record = await getWorkstationRecord(workstationId);
    if (!record) {
      continue;
    }

    const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(record, now));
    const unreviewedChanges = extractUnreviewedChanges(record);
    const unreviewedMocLabels = unreviewedChanges.map(
      (change) => change.code || change.issueKey || change.id,
    );

    bays.push({
      workstationId: record.workstationId,
      projectKey: record.projectKey,
      sopPageId: record.sop.pageId ?? null,
      sopTitle: record.sop.title ?? `Active SOP (${record.workstationId})`,
      storageMode: record.storageMode,
      evaluation,
      unreviewedChanges,
      unreviewedMocLabels,
    });

    chartData.push(...aggregateBayChartData(record, cutoffMs));
  }

  return {
    projectKey,
    seeded: true,
    seededAt: plantState.seededAt,
    bays,
    chartData,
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
    typeof record.mechanism === 'string' ? record.mechanism.trim().toLowerCase() : '';
  const summary = typeof record.summary === 'string' ? record.summary.trim() : '';

  if (!workstationId || !mechanism || !summary) {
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
  return buildCommandCenterData(projectKey);
});

resolver.define('seedDemoPlant', async (req): Promise<SeedDemoPlantResponse> => {
  const projectKey = await resolveProjectKey(req);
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

export const handler = resolver.getDefinitions();

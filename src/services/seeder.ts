import { evaluateWorkstationDrift, HUMAN_DECISION_NOTICE, MS_PER_DAY } from '../domain/driftEngine';
import type { DriftEvaluationResult } from '../domain/types';
import {
  createConfluencePage,
  createJiraIssue,
  findConfluencePageByTitle,
  getConfluencePage,
  getConfluenceSpaces,
  getJiraIssue,
  type ConfluencePageResult,
} from './atlassianClient';
import {
  getPlantState,
  getWorkstationRecord,
  setActiveProjectKey,
  setIssueWorkstationMapping,
  setPlantState,
  setWorkstationRecord,
  toDriftEvaluationInput,
  type EquipmentChangeRecord,
  type NearMissRecord,
  type StorageMode,
  type WorkstationRecord,
} from './storage';

export interface SeedOptions {
  forceReset?: boolean;
  now?: Date;
}

export interface SeedBaySummary {
  workstationId: string;
  sopPageId: string | null;
  storageMode: StorageMode;
  evaluation: DriftEvaluationResult;
}

export interface SeedDemoResult {
  status: 'seeded' | 'already_seeded';
  projectKey: string;
  storageMode: StorageMode;
  bays: SeedBaySummary[];
  humanDecisionNotice: string;
}

interface BaySeedBlueprint {
  workstationId: string;
  sopTitle: string;
  sopReviewedDaysAgo: number;
  sopBodyHtml: string;
  nearMisses: Array<{
    mechanism: string;
    daysAgo: number;
    highEnergyOrLineStop?: boolean;
    summary: string;
  }>;
  changes: Array<{
    code: string;
    description: string;
    daysAgo: number;
  }>;
}

function buildSeedBlueprints(): BaySeedBlueprint[] {
  return [
    {
      workstationId: 'BAY-04-PRESS',
      sopTitle: 'SOP-B04: Hydraulic Stamping Press #4 Inspection & Lockout',
      sopReviewedDaysAgo: 425,
      sopBodyHtml:
        '<h2>SOP-B04: Hydraulic Stamping Press #4</h2>' +
        '<p><strong>Rated Operating Pressure:</strong> 2,500 PSI maximum manifold pressure.</p>' +
        '<p><strong>Inspection Cadence:</strong> Perform monthly seal inspection rated to 2,500 PSI prior to press cycle start.</p>' +
        '<p><strong>Advisory Notice:</strong> Qualified EHS review and formal lockout/tagout verification are required after any pressure or seal modification (ISO 45001:2018 Clauses 8.1.2, 8.1.3, 10.2).</p>',
      nearMisses: [
        {
          mechanism: 'fluid_leak',
          daysAgo: 3,
          summary: '[BAY-04-PRESS] Hydraulic fluid weeping detected at main manifold seal collar',
        },
        {
          mechanism: 'fluid_leak',
          daysAgo: 11,
          highEnergyOrLineStop: true,
          summary: '[BAY-04-PRESS] High-pressure hydraulic spray near press guard forcing emergency line stop',
        },
        {
          mechanism: 'fluid_leak',
          daysAgo: 19,
          summary: '[BAY-04-PRESS] Recurring hydraulic fluid pooling under actuator housing',
        },
      ],
      changes: [
        {
          code: 'ENG-412',
          description: 'ENG-412 hydraulic pump pressure raised 2,500 to 3,200 PSI',
          daysAgo: 21,
        },
      ],
    },
    {
      workstationId: 'BAY-07-ASSY',
      sopTitle: 'SOP-B07: Sub-Assembly Line #7 Workstation Safety Procedure',
      sopReviewedDaysAgo: 210,
      sopBodyHtml:
        '<h2>SOP-B07: Sub-Assembly Line #7</h2>' +
        '<p><strong>Scope:</strong> Torque fastening, fastener kitting, and ergonomic fixture checks.</p>' +
        '<p><strong>Advisory Notice:</strong> Report housekeeping, lighting, and ergonomic hazards through EHS review per ISO 45001:2018.</p>',
      nearMisses: [
        {
          mechanism: 'housekeeping',
          daysAgo: 4,
          summary: '[BAY-07-ASSY] Loose pallet wrap near aisle walkway during shift change',
        },
        {
          mechanism: 'lighting',
          daysAgo: 10,
          summary: '[BAY-07-ASSY] Flickering overhead LED fixture above torque station',
        },
        {
          mechanism: 'ergonomic',
          daysAgo: 17,
          summary: '[BAY-07-ASSY] Parts bin stand height caused awkward shoulder reach',
        },
      ],
      changes: [],
    },
    {
      workstationId: 'BAY-02-WELD',
      sopTitle: 'SOP-B02: Robotic Weld Cell #2 Safety & Ventilation SOP',
      sopReviewedDaysAgo: 45,
      sopBodyHtml:
        '<h2>SOP-B02: Robotic Weld Cell #2</h2>' +
        '<p><strong>Scope:</strong> Fume extraction verification, light curtain checks, and weld slag housekeeping.</p>' +
        '<p><strong>Advisory Notice:</strong> Qualified EHS verification required prior to cell entry or parameter changes (ISO 45001:2018).</p>',
      nearMisses: [
        {
          mechanism: 'housekeeping',
          daysAgo: 8,
          summary: '[BAY-02-WELD] Minor weld spatter tray buildup flagged during end-of-shift sweep',
        },
      ],
      changes: [],
    },
  ];
}

function isoDaysAgo(now: Date, days: number): string {
  return new Date(now.getTime() - days * MS_PER_DAY).toISOString();
}

async function resolveOrCreateSopPage(params: {
  confluenceSpaceId: string;
  title: string;
  bodyHtml: string;
  existingPageId?: string | null;
  preferLookupFirst: boolean;
}): Promise<ConfluencePageResult | null> {
  if (params.existingPageId && !params.existingPageId.startsWith('KVS-')) {
    const existingById = await getConfluencePage(params.existingPageId);
    if (existingById.available && existingById.data.status !== 'trashed') {
      return existingById.data;
    }
  }

  let lookedUpByTitle = false;
  if (params.preferLookupFirst) {
    lookedUpByTitle = true;
    const existingByTitle = await findConfluencePageByTitle(params.confluenceSpaceId, params.title);
    if (existingByTitle.available && existingByTitle.data) {
      return existingByTitle.data;
    }
  }

  const created = await createConfluencePage({
    spaceId: params.confluenceSpaceId,
    title: params.title,
    bodyHtml: params.bodyHtml,
    status: 'current',
  });
  if (created.available) {
    return created.data;
  }

  if (!lookedUpByTitle) {
    const fallbackByTitle = await findConfluencePageByTitle(params.confluenceSpaceId, params.title);
    if (fallbackByTitle.available && fallbackByTitle.data) {
      return fallbackByTitle.data;
    }
  }

  return null;
}

async function reuseOrCreateSeedIssue(params: {
  existingKey?: string;
  projectKey: string;
  summary: string;
  labels: string[];
  descriptionParagraphs: string[];
}): Promise<string> {
  if (params.existingKey) {
    const existing = await getJiraIssue(params.existingKey);
    if (existing?.key) {
      return existing.key;
    }
  }

  const created = await createJiraIssue({
    projectKey: params.projectKey,
    summary: params.summary,
    labels: params.labels,
    descriptionParagraphs: params.descriptionParagraphs,
  });
  return created.key;
}

export async function seedAutoPressDemo(
  projectKey: string,
  options?: SeedOptions,
): Promise<SeedDemoResult> {
  const normalizedProjectKey = projectKey.trim();
  const now = options?.now ?? new Date();
  const existingState = await getPlantState(normalizedProjectKey);

  if (existingState?.seeded && !options?.forceReset) {
    const bays: SeedBaySummary[] = [];
    for (const workstationId of existingState.bays) {
      const record = await getWorkstationRecord(workstationId, normalizedProjectKey);
      if (record) {
        bays.push({
          workstationId,
          sopPageId: record.sop.pageId ?? null,
          storageMode: record.storageMode,
          evaluation: evaluateWorkstationDrift(toDriftEvaluationInput(record, now)),
        });
      }
    }

    return {
      status: 'already_seeded',
      projectKey: normalizedProjectKey,
      storageMode: existingState.storageMode,
      bays,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const spacesResult = await getConfluenceSpaces();
  const confluenceSpaceId =
    spacesResult.available && spacesResult.data.length > 0 ? spacesResult.data[0]!.id : null;

  let overallStorageMode: StorageMode = confluenceSpaceId
    ? 'CONFLUENCE'
    : 'KVS_FALLBACK_NO_CONFLUENCE';

  const blueprints = buildSeedBlueprints();
  const baySummaries: SeedBaySummary[] = [];
  const seededBayIds: string[] = [];

  for (const blueprint of blueprints) {
    const existingRecord = await getWorkstationRecord(
      blueprint.workstationId,
      normalizedProjectKey,
    );
    const existingSeedNearMisses =
      existingRecord?.nearMisses.filter((item) => item.source === 'SEED') ?? [];

    const nearMisses: NearMissRecord[] = [];
    for (let idx = 0; idx < blueprint.nearMisses.length; idx += 1) {
      const ticketSpec = blueprint.nearMisses[idx]!;
      const reportedAt = isoDaysAgo(now, ticketSpec.daysAgo);
      const existingIssueKey = options?.forceReset
        ? existingSeedNearMisses[idx]?.issueKey
        : undefined;

      const issueKey = await reuseOrCreateSeedIssue({
        existingKey: existingIssueKey,
        projectKey: normalizedProjectKey,
        summary: ticketSpec.summary,
        labels: ['safeloop', 'near-miss', blueprint.workstationId, ticketSpec.mechanism],
        descriptionParagraphs: [
          `Workstation: ${blueprint.workstationId}`,
          `Mechanism: ${ticketSpec.mechanism}`,
          `High Energy / Line Stop: ${ticketSpec.highEnergyOrLineStop ? 'Yes' : 'No'}`,
          `Reported At: ${reportedAt}`,
          HUMAN_DECISION_NOTICE,
        ],
      });

      await setIssueWorkstationMapping(issueKey, blueprint.workstationId, normalizedProjectKey);
      nearMisses.push({
        id: issueKey,
        issueKey,
        mechanism: ticketSpec.mechanism,
        reportedAt,
        highEnergyOrLineStop: ticketSpec.highEnergyOrLineStop ?? false,
        summary: ticketSpec.summary,
        source: 'SEED',
      });
    }

    const changes: EquipmentChangeRecord[] = [];
    for (let idx = 0; idx < blueprint.changes.length; idx += 1) {
      const changeSpec = blueprint.changes[idx]!;
      const completedAt = isoDaysAgo(now, changeSpec.daysAgo);
      const existingChangeKey = options?.forceReset
        ? existingRecord?.changes[idx]?.issueKey
        : undefined;

      const issueKey = await reuseOrCreateSeedIssue({
        existingKey: existingChangeKey,
        projectKey: normalizedProjectKey,
        summary: `[${blueprint.workstationId}] MoC ${changeSpec.code}: ${changeSpec.description}`,
        labels: ['safeloop', 'moc-change', blueprint.workstationId],
        descriptionParagraphs: [
          `Workstation: ${blueprint.workstationId}`,
          `Management of Change ID: ${changeSpec.code}`,
          `Change Description: ${changeSpec.description}`,
          `Completed At: ${completedAt}`,
          `ISO 45001:2018 Clause 8.1.3 (Management of Change) review pending.`,
          HUMAN_DECISION_NOTICE,
        ],
      });

      await setIssueWorkstationMapping(issueKey, blueprint.workstationId, normalizedProjectKey);
      changes.push({
        id: issueKey,
        issueKey,
        code: changeSpec.code,
        source: 'SEED',
        description: changeSpec.description,
        completedAt,
        reviewedInSop: false,
      });
    }

    let sopPageId: string | null = `KVS-SOP-${blueprint.workstationId}`;
    let sopVersionNumber: number | undefined;
    let bayStorageMode: StorageMode = 'KVS_FALLBACK_NO_CONFLUENCE';

    if (confluenceSpaceId) {
      const sopPage = await resolveOrCreateSopPage({
        confluenceSpaceId,
        title: blueprint.sopTitle,
        bodyHtml: blueprint.sopBodyHtml,
        existingPageId: existingRecord?.sop.pageId,
        preferLookupFirst: Boolean(options?.forceReset),
      });

      if (sopPage) {
        sopPageId = sopPage.id;
        sopVersionNumber = sopPage.versionNumber ?? 1;
        bayStorageMode = 'CONFLUENCE';
      } else {
        overallStorageMode = 'KVS_FALLBACK_NO_CONFLUENCE';
      }
    }

    const lastReviewedAt = isoDaysAgo(now, blueprint.sopReviewedDaysAgo);
    const record: WorkstationRecord = {
      workstationId: blueprint.workstationId,
      projectKey: normalizedProjectKey,
      nearMisses,
      changes,
      sop: {
        pageId: sopPageId,
        title: blueprint.sopTitle,
        lastReviewedAt,
        ...(sopVersionNumber !== undefined ? { versionNumber: sopVersionNumber } : {}),
      },
      sopBodyHtml: blueprint.sopBodyHtml,
      storageMode: bayStorageMode,
      resetAt: now.toISOString(),
      draftRevisions: [],
      signOffHistory: [],
    };

    await setWorkstationRecord(record);
    const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(record, now));

    seededBayIds.push(blueprint.workstationId);
    baySummaries.push({
      workstationId: blueprint.workstationId,
      sopPageId,
      storageMode: bayStorageMode,
      evaluation,
    });
  }

  await setPlantState(normalizedProjectKey, {
    projectKey: normalizedProjectKey,
    seeded: true,
    seededAt: now.toISOString(),
    storageMode: overallStorageMode,
    confluenceSpaceId,
    bays: seededBayIds,
  });
  await setActiveProjectKey(normalizedProjectKey);

  return {
    status: 'seeded',
    projectKey: normalizedProjectKey,
    storageMode: overallStorageMode,
    bays: baySummaries,
    humanDecisionNotice: HUMAN_DECISION_NOTICE,
  };
}

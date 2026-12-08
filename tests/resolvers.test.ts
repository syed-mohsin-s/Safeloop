import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const kvsStore = new Map<string, unknown>();

const { mockRequestJira, mockRequestConfluence } = vi.hoisted(() => ({
  mockRequestJira: vi.fn(),
  mockRequestConfluence: vi.fn(),
}));

vi.mock('@forge/kvs', () => ({
  default: {
    get: vi.fn(async (key: string) => kvsStore.get(key)),
    set: vi.fn(async (key: string, value: unknown) => {
      kvsStore.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      kvsStore.delete(key);
    }),
  },
}));

vi.mock('@forge/api', () => {
  const route = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, part, idx) => acc + part + (idx < values.length ? String(values[idx]) : ''),
      '',
    );

  return {
    route,
    default: {
      asUser: () => ({
        requestJira: mockRequestJira,
        requestConfluence: mockRequestConfluence,
      }),
    },
  };
});

import { HUMAN_DECISION_NOTICE } from '../src/domain/driftEngine';
import {
  handler as dashboardHandler,
  type CommandCenterData,
  type SeedDemoPlantResponse,
  type SubmitExternalCmmsNearMissResponse,
} from '../src/resolvers/dashboard';
import {
  handler as panelHandler,
  type IssueDriftContextResponse,
  type WorkstationDriftResponse,
} from '../src/resolvers/panel';

const FIXED_NOW = new Date('2026-12-07T12:00:00.000Z');

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'ERR',
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

async function invokePanel<T>(
  functionKey: string,
  payload: Record<string, unknown> = {},
  extension: Record<string, unknown> = {},
): Promise<T> {
  return (await panelHandler({
    call: { functionKey, payload },
    context: { extension },
  })) as T;
}

async function invokeDashboard<T>(
  functionKey: string,
  payload: Record<string, unknown> = {},
  extension: Record<string, unknown> = { project: { key: 'EHS' } },
): Promise<T> {
  return (await dashboardHandler({
    call: { functionKey, payload },
    context: { extension },
  })) as T;
}

describe('SafeLoop UI Kit Resolvers (panel & dashboard)', () => {
  let jiraIssueSeq = 0;
  let confluencePageSeq = 0;
  let confluenceUnavailable = false;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    kvsStore.clear();
    jiraIssueSeq = 0;
    confluencePageSeq = 0;
    confluenceUnavailable = false;
    vi.clearAllMocks();

    mockRequestJira.mockImplementation(
      async (url: string, init?: { method?: string; body?: string }) => {
        if (url.startsWith('/rest/api/3/project/')) {
          return jsonResponse({
            issueTypes: [
              { id: '10001', name: 'Task', subtask: false },
              { id: '10009', name: 'Incident', subtask: false },
            ],
          });
        }

        if (url === '/rest/api/3/issue' && init?.method === 'POST') {
          jiraIssueSeq += 1;
          return jsonResponse({ id: String(3000 + jiraIssueSeq), key: `EHS-${jiraIssueSeq}` }, 201);
        }

        return jsonResponse({ error: `Unhandled Jira route: ${url}` }, 404);
      },
    );

    mockRequestConfluence.mockImplementation(
      async (url: string, init?: { method?: string; body?: string }) => {
        if (confluenceUnavailable) {
          return jsonResponse({ message: 'Forbidden' }, 403);
        }

        if (url.startsWith('/wiki/api/v2/spaces')) {
          return jsonResponse({ results: [{ id: 'space-1', name: 'Plant EHS' }] });
        }

        if (url === '/wiki/api/v2/pages' && init?.method === 'POST') {
          confluencePageSeq += 1;
          const parsed = JSON.parse(init.body ?? '{}') as {
            title: string;
            status: string;
            body: { value: string };
          };
          return jsonResponse({
            id: `conf-${confluencePageSeq}`,
            title: parsed.title,
            status: parsed.status,
            body: { storage: { value: parsed.body.value } },
          });
        }

        return jsonResponse({ error: `Unhandled Confluence route: ${url}` }, 404);
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns unseeded Command Center state cleanly before seeding and seeds 100 / 30 / 5 scorecard via seedDemoPlant', async () => {
    const empty = await invokeDashboard<CommandCenterData>('getCommandCenterData');
    expect(empty.projectKey).toBe('EHS');
    expect(empty.seeded).toBe(false);
    expect(empty.bays).toEqual([]);
    expect(empty.chartData).toEqual([]);
    expect(empty.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);

    const seeded = await invokeDashboard<SeedDemoPlantResponse>('seedDemoPlant', {
      forceReset: false,
    });
    expect(seeded.seedStatus).toBe('seeded');
    expect(seeded.seeded).toBe(true);
    expect(seeded.storageMode).toBe('CONFLUENCE');
    expect(seeded.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);

    const scorecard = new Map(seeded.bays.map((b) => [b.workstationId, b]));
    expect(scorecard.get('BAY-04-PRESS')?.evaluation.score).toBe(100);
    expect(scorecard.get('BAY-04-PRESS')?.evaluation.tier).toBe('CRITICAL_DRIFT');
    expect(scorecard.get('BAY-04-PRESS')?.evaluation.driftConfirmed).toBe(true);
    expect(scorecard.get('BAY-04-PRESS')?.unreviewedMocLabels).toEqual(['ENG-412']);

    expect(scorecard.get('BAY-07-ASSY')?.evaluation.score).toBe(30);
    expect(scorecard.get('BAY-07-ASSY')?.evaluation.tier).toBe('ELEVATED_WATCH');
    expect(scorecard.get('BAY-07-ASSY')?.evaluation.driftConfirmed).toBe(false);
    expect(scorecard.get('BAY-07-ASSY')?.unreviewedMocLabels).toEqual([]);

    expect(scorecard.get('BAY-02-WELD')?.evaluation.score).toBe(5);
    expect(scorecard.get('BAY-02-WELD')?.evaluation.tier).toBe('LOW_SIGNAL');
    expect(scorecard.get('BAY-02-WELD')?.evaluation.driftConfirmed).toBe(false);

    expect(seeded.chartData).toEqual([
      { workstationId: 'BAY-04-PRESS', mechanism: 'fluid_leak', count: 3 },
      { workstationId: 'BAY-07-ASSY', mechanism: 'ergonomic', count: 1 },
      { workstationId: 'BAY-07-ASSY', mechanism: 'housekeeping', count: 1 },
      { workstationId: 'BAY-07-ASSY', mechanism: 'lighting', count: 1 },
      { workstationId: 'BAY-02-WELD', mechanism: 'housekeeping', count: 1 },
    ]);

    const second = await invokeDashboard<SeedDemoPlantResponse>('seedDemoPlant', {
      forceReset: false,
    });
    expect(second.seedStatus).toBe('already_seeded');
    expect(jiraIssueSeq).toBe(8);

    const reset = await invokeDashboard<SeedDemoPlantResponse>('seedDemoPlant', {
      forceReset: true,
    });
    expect(reset.seedStatus).toBe('seeded');
    expect(jiraIssueSeq).toBe(16);
  });

  it('resolves linked issues and unlinked fallback cleanly in getIssueDriftContext and getWorkstationDrift', async () => {
    await invokeDashboard<SeedDemoPlantResponse>('seedDemoPlant', { forceReset: false });

    const linkedPress = await invokePanel<IssueDriftContextResponse>(
      'getIssueDriftContext',
      {},
      { issue: { key: 'EHS-1' }, project: { key: 'EHS' } },
    );
    expect(linkedPress.linked).toBe(true);
    if (linkedPress.linked) {
      expect(linkedPress.workstationId).toBe('BAY-04-PRESS');
      expect(linkedPress.evaluation.score).toBe(100);
      expect(linkedPress.evaluation.tier).toBe('CRITICAL_DRIFT');
      expect(linkedPress.evaluation.breakdown).toEqual({
        mechanismClusterPts: 40,
        unreviewedChangePts: 35,
        sopStalenessPts: 15,
        severityEscalationPts: 10,
      });
      expect(linkedPress.unreviewedChanges).toHaveLength(1);
      expect(linkedPress.unreviewedChanges[0]?.code).toBe('ENG-412');
      expect(linkedPress.changes).toHaveLength(1);
      expect(linkedPress.storageMode).toBe('CONFLUENCE');
      expect(linkedPress.sop.pageId).toBe('conf-1');
      expect(linkedPress.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }

    const unlinked = await invokePanel<IssueDriftContextResponse>(
      'getIssueDriftContext',
      {},
      { issue: { key: 'UNLINKED-42' }, project: { key: 'EHS' } },
    );
    expect(unlinked.linked).toBe(false);
    if (!unlinked.linked) {
      expect(unlinked.issueKey).toBe('UNLINKED-42');
      expect(unlinked.projectKey).toBe('EHS');
      expect(unlinked.availableBays).toEqual(['BAY-04-PRESS', 'BAY-07-ASSY', 'BAY-02-WELD']);
      expect(unlinked.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }

    const emptyCtx = await invokePanel<IssueDriftContextResponse>('getIssueDriftContext', {}, {});
    expect(emptyCtx.linked).toBe(false);
    expect(emptyCtx.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);

    const inspectedAssy = await invokePanel<WorkstationDriftResponse>(
      'getWorkstationDrift',
      { workstationId: 'BAY-07-ASSY' },
      { issue: { key: 'UNLINKED-42' }, project: { key: 'EHS' } },
    );
    expect(inspectedAssy.found).toBe(true);
    if (inspectedAssy.found) {
      expect(inspectedAssy.workstationId).toBe('BAY-07-ASSY');
      expect(inspectedAssy.evaluation.score).toBe(30);
      expect(inspectedAssy.evaluation.tier).toBe('ELEVATED_WATCH');
      expect(inspectedAssy.evaluation.driftConfirmed).toBe(false);
      expect(inspectedAssy.changes).toEqual([]);
      expect(inspectedAssy.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }

    const missingBay = await invokePanel<WorkstationDriftResponse>(
      'getWorkstationDrift',
      { workstationId: 'BAY-NONEXISTENT' },
      { project: { key: 'EHS' } },
    );
    expect(missingBay.found).toBe(false);
    if (!missingBay.found) {
      expect(missingBay.availableBays).toEqual(['BAY-04-PRESS', 'BAY-07-ASSY', 'BAY-02-WELD']);
      expect(missingBay.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }
  });

  it('validates and ingests external CMMS near-misses, dynamically recomputing scores and chart data', async () => {
    await invokeDashboard<SeedDemoPlantResponse>('seedDemoPlant', { forceReset: false });

    await expect(
      invokeDashboard('submitExternalCmmsNearMiss', {
        workstationId: 'BAY-02-WELD',
        mechanism: 'fluid_leak',
        highEnergyOrLineStop: false,
        summary: '   ',
      }),
    ).rejects.toThrow('non-empty strings');

    await expect(
      invokeDashboard('submitExternalCmmsNearMiss', {
        workstationId: 'BAY-02-WELD',
        mechanism: 'fluid_leak',
        highEnergyOrLineStop: 'yes',
        summary: 'Invalid boolean',
      }),
    ).rejects.toThrow('boolean');

    const ingested = await invokeDashboard<SubmitExternalCmmsNearMissResponse>(
      'submitExternalCmmsNearMiss',
      {
        workstationId: 'BAY-02-WELD',
        mechanism: 'housekeeping',
        highEnergyOrLineStop: true,
        summary: 'Weld slag cable trip triggered emergency cell stop',
      },
    );

    expect(ingested.createdIssueKey).toBe('EHS-9');
    expect(ingested.evaluation.workstationId).toBe('BAY-02-WELD');
    expect(ingested.evaluation.score).toBe(35);
    expect(ingested.evaluation.tier).toBe('ELEVATED_WATCH');
    expect(ingested.evaluation.driftConfirmed).toBe(true);
    expect(ingested.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);

    const updatedBay02 = ingested.commandCenterData.bays.find(
      (b) => b.workstationId === 'BAY-02-WELD',
    );
    expect(updatedBay02?.evaluation.score).toBe(35);
    expect(updatedBay02?.evaluation.tier).toBe('ELEVATED_WATCH');

    expect(ingested.commandCenterData.chartData).toContainEqual({
      workstationId: 'BAY-02-WELD',
      mechanism: 'housekeeping',
      count: 2,
    });

    const newlyLinkedPanel = await invokePanel<IssueDriftContextResponse>(
      'getIssueDriftContext',
      {},
      { issue: { key: 'EHS-9' }, project: { key: 'EHS' } },
    );
    expect(newlyLinkedPanel.linked).toBe(true);
    if (newlyLinkedPanel.linked) {
      expect(newlyLinkedPanel.workstationId).toBe('BAY-02-WELD');
      expect(newlyLinkedPanel.evaluation.score).toBe(35);
    }
  });

  it('surfaces KVS_FALLBACK_NO_CONFLUENCE cleanly when Confluence is unavailable and avoids prohibited claims', async () => {
    confluenceUnavailable = true;
    const seeded = await invokeDashboard<SeedDemoPlantResponse>('seedDemoPlant', {
      forceReset: false,
    });
    expect(seeded.storageMode).toBe('KVS_FALLBACK_NO_CONFLUENCE');

    const panelCtx = await invokePanel<IssueDriftContextResponse>(
      'getIssueDriftContext',
      {},
      { issue: { key: 'EHS-1' }, project: { key: 'EHS' } },
    );
    expect(panelCtx.linked).toBe(true);
    if (panelCtx.linked) {
      expect(panelCtx.storageMode).toBe('KVS_FALLBACK_NO_CONFLUENCE');
      expect(panelCtx.sop.pageId).toBe('KVS-SOP-BAY-04-PRESS');
    }

    const serialized = JSON.stringify([seeded, panelCtx]).toLowerCase();
    expect(serialized).not.toContain('safe to operate');
    expect(serialized).not.toContain('cleared for production');
  });
});

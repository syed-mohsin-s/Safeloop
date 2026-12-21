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
  type RecordEhsSignOffResponse,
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
  return (await panelHandler(
    {
      call: { functionKey, payload },
      context: { extension, accountId: 'acc-ehs-lead-1' },
    },
    { principal: { accountId: 'acc-ehs-lead-1' } },
  )) as T;
}

async function invokeDashboard<T>(
  functionKey: string,
  payload: Record<string, unknown> = {},
  extension: Record<string, unknown> = { project: { key: 'EHS' } },
): Promise<T> {
  return (await dashboardHandler(
    {
      call: { functionKey, payload },
      context: { extension, accountId: 'acc-ehs-lead-1' },
    },
    { principal: { accountId: 'acc-ehs-lead-1' } },
  )) as T;
}

describe('SafeLoop UI Kit Resolvers (panel & dashboard)', () => {
  let jiraIssueSeq = 0;
  let confluencePageSeq = 0;
  let confluenceUnavailable = false;
  let pageVersion = 1;
  let failSecondPage = false;
  let allowAdminPermission = true;
  let createdIssuesByKey: Map<
    string,
    {
      id: string;
      key: string;
      summary: string;
      labels?: string[];
      created: string;
      resolutiondate?: string | null;
    }
  >;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    kvsStore.clear();
    jiraIssueSeq = 0;
    confluencePageSeq = 0;
    confluenceUnavailable = false;
    pageVersion = 1;
    failSecondPage = false;
    allowAdminPermission = true;
    createdIssuesByKey = new Map();
    vi.clearAllMocks();

    mockRequestJira.mockImplementation(
      async (url: string, init?: { method?: string; body?: string }) => {
        if (url.startsWith('/rest/api/3/mypermissions')) {
          return jsonResponse({
            permissions: {
              BROWSE_PROJECTS: { havePermission: true },
              EDIT_ISSUES: { havePermission: true },
              ADMINISTER_PROJECTS: { havePermission: allowAdminPermission },
            },
          });
        }

        if (url.startsWith('/rest/api/3/project/')) {
          return jsonResponse({
            issueTypes: [
              { id: '10001', name: 'Task', subtask: false },
              { id: '10009', name: 'Incident', subtask: false },
            ],
          });
        }

        if (url === '/rest/api/3/search/jql' && init?.method === 'POST') {
          const parsed = JSON.parse(init.body ?? '{}') as {
            jql: string;
            maxResults: number;
            nextPageToken?: string;
            fields: string[];
          };
          const labelMatch = parsed.jql.match(/labels = "([^"]+)"/);
          const bayLabel = labelMatch?.[1];
          const mocOnly = parsed.jql.includes('labels = "moc-change"');
          const start = Number(parsed.nextPageToken ?? 0);
          if (start && failSecondPage) return jsonResponse({}, 503);
          const matched = [...createdIssuesByKey.values()]
            .filter((issue) => !bayLabel || (issue.labels ?? []).includes(bayLabel))
            .filter((issue) => (issue.labels ?? []).includes('moc-change') === mocOnly)
            .filter(
              (issue) =>
                !parsed.jql.includes('created >= -30d') ||
                Date.parse(issue.created) >= Date.now() - 30 * 86_400_000,
            )
            .map((issue) => ({
              id: issue.id,
              key: issue.key,
              fields: {
                summary: issue.summary,
                labels: issue.labels,
                created: issue.created,
                resolutiondate: parsed.fields.includes('resolutiondate')
                  ? issue.resolutiondate
                  : undefined,
              },
            }));
          const end = start + parsed.maxResults;
          return jsonResponse({
            issues: matched.slice(start, end),
            isLast: end >= matched.length,
            nextPageToken: end < matched.length ? String(end) : undefined,
          });
        }

        if (url.startsWith('/rest/api/3/issue/') && (!init?.method || init.method === 'GET')) {
          const key = url.split('?')[0]!.split('/').pop() ?? '';
          const existing = createdIssuesByKey.get(key);
          if (!existing) {
            return jsonResponse({ error: 'Not found' }, 404);
          }
          return jsonResponse({
            id: existing.id,
            key: existing.key,
            fields: {
              summary: existing.summary,
              labels: existing.labels,
              created: existing.created,
            },
          });
        }

        if (url === '/rest/api/3/issue' && init?.method === 'POST') {
          jiraIssueSeq += 1;
          const parsed = JSON.parse(init.body ?? '{}') as {
            fields: { summary: string; labels?: string[] };
          };
          const key = `EHS-${jiraIssueSeq}`;
          createdIssuesByKey.set(key, {
            id: String(3000 + jiraIssueSeq),
            key,
            summary: parsed.fields.summary,
            labels: parsed.fields.labels,
            created: new Date().toISOString(),
          });
          return jsonResponse({ id: String(3000 + jiraIssueSeq), key }, 201);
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

        if (url.startsWith('/wiki/api/v2/pages/') && (!init?.method || init.method === 'GET')) {
          const id = url.split('?')[0]!.split('/').pop() ?? 'conf-1';
          return jsonResponse({
            id,
            title: 'Seeded SOP',
            status: 'current',
            version: { number: pageVersion, createdAt: new Date().toISOString() },
            body: { storage: { value: '<p>SOP body</p>' } },
            _links: { base: 'https://demo.atlassian.net/wiki', webui: `/spaces/EHS/pages/${id}` },
          });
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
            version: { number: 1, createdAt: FIXED_NOW.toISOString() },
            body: { storage: { value: parsed.body.value } },
            _links: {
              base: 'https://demo.atlassian.net/wiki',
              webui: `/spaces/EHS/pages/conf-${confluencePageSeq}`,
            },
          });
        }

        return jsonResponse({ error: `Unhandled Confluence route: ${url}` }, 404);
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('preserves Confluence baseline scores, enforces admin sign-off with partial MoC coverage, and clears pre-reset CMMS tickets', async () => {
    const empty = await invokeDashboard<CommandCenterData>('getCommandCenterData');
    expect(empty.projectKey).toBe('EHS');
    expect(empty.seeded).toBe(false);

    const seeded = await invokeDashboard<SeedDemoPlantResponse>('seedDemoPlant', {
      forceReset: false,
    });
    expect(seeded.seedStatus).toBe('seeded');
    expect(seeded.storageMode).toBe('CONFLUENCE');

    const scorecard = new Map(seeded.bays.map((b) => [b.workstationId, b]));
    expect(scorecard.get('BAY-04-PRESS')?.evaluation.score).toBe(100);
    expect(scorecard.get('BAY-07-ASSY')?.evaluation.score).toBe(30);
    expect(scorecard.get('BAY-02-WELD')?.evaluation.score).toBe(5);
    expect(scorecard.get('BAY-04-PRESS')?.unreviewedMocLabels).toEqual(['EHS-4 (ENG-412)']);
    expect(scorecard.get('BAY-04-PRESS')?.outOfSyncDays).toBe(21);
    expect(scorecard.get('BAY-07-ASSY')?.outOfSyncDays).toBeNull();
    expect(seeded.plantWideRecurrence).toEqual([]);

    // Sign-off requires ADMINISTER_PROJECTS, verified accountId, and a non-empty review note.
    allowAdminPermission = false;
    await expect(
      invokeDashboard('recordEhsSignOff', {
        workstationId: 'BAY-04-PRESS',
        note: 'Unauthorized attempt',
      }),
    ).rejects.toThrow('ADMINISTER_PROJECTS');

    allowAdminPermission = true;
    await expect(
      invokeDashboard('recordEhsSignOff', { workstationId: 'BAY-04-PRESS', note: '   ' }),
    ).rejects.toThrow('note is required');

    await expect(
      dashboardHandler({
        call: {
          functionKey: 'recordEhsSignOff',
          payload: { workstationId: 'BAY-04-PRESS', note: 'Missing identity' },
        },
        context: { extension: { project: { key: 'EHS' } } },
      }),
    ).rejects.toThrow('accountId');

    // Add a second pending MoC ticket on BAY-04-PRESS so we can verify partial sign-off preserves the uncovered MoC.
    createdIssuesByKey.set('EHS-50', {
      id: '3050',
      key: 'EHS-50',
      summary: 'Manual MoC: secondary accumulator valve retrofit',
      labels: ['BAY-04-PRESS', 'moc-change'],
      created: new Date(FIXED_NOW.getTime() + 10_000).toISOString(),
    });

    await expect(
      invokeDashboard('recordEhsSignOff', {
        workstationId: 'BAY-04-PRESS',
        note: 'Nothing selected',
        changeIds: [],
      }),
    ).rejects.toThrow('Select at least one pending equipment change');

    const partial = await invokeDashboard<RecordEhsSignOffResponse>('recordEhsSignOff', {
      workstationId: 'BAY-04-PRESS',
      note: 'Covered ENG-412 manifold seals only; EHS-50 valve still pending review',
      changeIds: ['EHS-4'],
    });
    expect(partial.partialSignOff).toBe(true);
    expect(partial.remainingUnreviewedCount).toBe(1);
    expect(partial.evaluation.unreviewedChangesCount).toBe(1);
    expect(partial.evaluation.breakdown.unreviewedChangePts).toBe(35);
    expect(partial.evaluation.score).toBe(100);
    expect(partial.signOffEntry.reviewedChangeIds).toEqual(['EHS-4']);

    // Completing sign-off on the remaining MoC advances SOP review date and drops score to 50.
    const completed = await invokeDashboard<RecordEhsSignOffResponse>('recordEhsSignOff', {
      workstationId: 'BAY-04-PRESS',
      note: 'Published SOP v2 covering EHS-50 accumulator valve and LOTO check',
      changeIds: ['EHS-50'],
    });
    expect(completed.partialSignOff).toBe(false);
    expect(completed.remainingUnreviewedCount).toBe(0);
    expect(completed.evaluation.unreviewedChangesCount).toBe(0);
    expect(completed.evaluation.sopAgeDays).toBe(0);
    expect(completed.evaluation.score).toBe(50);
    expect(completed.signOffEntry.signedOffByAccountId).toBe('acc-ehs-lead-1');
    expect(completed.signOffEntry.reviewedChangeIds).toEqual(['EHS-50']);
    const bay04AfterSignOff = completed.commandCenterData.bays.find(
      (b) => b.workstationId === 'BAY-04-PRESS',
    );
    expect(bay04AfterSignOff?.outOfSyncDays).toBeNull();

    // Import a fluid_leak CMMS near-miss into BAY-02-WELD -> triggers plant-wide recurrence across BAY-04-PRESS (3) and BAY-02-WELD (1).
    vi.setSystemTime(new Date(FIXED_NOW.getTime() + 60_000));
    const ingested = await invokeDashboard<SubmitExternalCmmsNearMissResponse>(
      'submitExternalCmmsNearMiss',
      {
        workstationId: 'BAY-02-WELD',
        mechanism: 'fluid_leak',
        highEnergyOrLineStop: true,
        summary: 'Hydraulic coolant hose weep forced weld cell emergency stop',
      },
    );
    expect(ingested.evaluation.score).toBe(20);
    expect(ingested.commandCenterData.plantWideRecurrence).toEqual([
      {
        mechanism: 'fluid_leak',
        totalTickets: 4,
        maxBayCount: 3,
        bayCount: 2,
        bays: [
          { workstationId: 'BAY-04-PRESS', count: 3 },
          { workstationId: 'BAY-02-WELD', count: 1 },
        ],
      },
    ]);

    vi.setSystemTime(new Date(FIXED_NOW.getTime() + 120_000));
    const reset = await invokeDashboard<SeedDemoPlantResponse>('seedDemoPlant', {
      forceReset: true,
    });
    const bay02AfterReset = reset.bays.find((b) => b.workstationId === 'BAY-02-WELD');
    expect(bay02AfterReset?.evaluation.score).toBe(5);
    expect(reset.plantWideRecurrence).toEqual([]);
  });

  it('keeps edits separate from reviews before and after sign-off', async () => {
    await invokeDashboard('seedDemoPlant');
    const workstationId = 'BAY-04-PRESS';
    pageVersion = 2;
    const readPanel = () => invokePanel<WorkstationDriftResponse>(
      'getWorkstationDrift', { workstationId }, { project: { key: 'EHS' } },
    );
    expect(await readPanel()).toMatchObject({
      evaluation: { score: 100, sopAgeDays: 425 },
      unreviewedChanges: [{ code: 'ENG-412' }],
    });
    await expect(invokeDashboard('recordEhsSignOff', { workstationId, note: 'No selection' }))
      .rejects.toThrow('Select at least one pending equipment change');
    const signed = await invokeDashboard<RecordEhsSignOffResponse>('recordEhsSignOff', {
      workstationId, note: 'Reviewed the pump change', changeIds: ['EHS-4'],
    });
    expect(signed.evaluation.score).toBe(50);
    pageVersion = 3;
    vi.setSystemTime(new Date(FIXED_NOW.getTime() + 2 * 86_400_000));
    expect(await readPanel()).toMatchObject({
      sop: { lastReviewedAt: signed.signedOffAt },
      evaluation: { score: 50, sopAgeDays: 2 },
      unreviewedChanges: [],
    });
  });

  it('finds older pending MoCs on later pages and refuses sign-off on incomplete history', async () => {
    await invokeDashboard('seedDemoPlant');
    const workstationId = 'BAY-07-ASSY';
    const readBay = async () => {
      const data = await invokeDashboard<CommandCenterData>('getCommandCenterData');
      return data.bays.find((bay) => bay.workstationId === workstationId);
    };
    const daysAgo = (days: number) => new Date(FIXED_NOW.getTime() - days * 86_400_000).toISOString();
    const change = {
      labels: [workstationId, 'moc-change'],
      summary: 'Equipment modification',
      created: daysAgo(300),
    };
    // The SOP was reviewed 210 days ago. These older changes are already covered.
    for (let id = 100; id < 150; id++) {
      createdIssuesByKey.set(`EHS-${id}`, {
        ...change, id: String(id), key: `EHS-${id}`, resolutiondate: daysAgo(220),
      });
    }
    createdIssuesByKey.set('EHS-150', {
      ...change, id: '150', key: 'EHS-150', resolutiondate: daysAgo(45),
    });
    createdIssuesByKey.set('EHS-151', {
      ...change, id: '151', key: 'EHS-151', created: daysAgo(40), resolutiondate: null,
    });
    expect(await readBay()).toMatchObject({
      outOfSyncDays: 45,
      evaluation: { unreviewedChangesCount: 2, recentTicketCount: 3, score: 65 },
      unreviewedChanges: [
        { issueKey: 'EHS-150', completedAt: daysAgo(45) },
        { issueKey: 'EHS-151', completedAt: null, reportedAt: daysAgo(40) },
      ],
    });

    const payload = { workstationId, note: 'Reviewed both changes', changeIds: ['EHS-150', 'EHS-151'] };
    failSecondPage = true;
    await expect(invokeDashboard('recordEhsSignOff', payload)).rejects.toThrow('Jira search failed');
    // A dashboard refresh failure in another bay must not report failure after writing a sign-off.
    await expect(invokeDashboard('recordEhsSignOff', {
      workstationId: 'BAY-04-PRESS', note: 'Review pump', changeIds: ['EHS-4'],
    })).rejects.toThrow('Jira search failed');
    failSecondPage = false;
    const dashboard = await invokeDashboard<CommandCenterData>('getCommandCenterData');
    expect(dashboard.bays.every((bay) => bay.lastSignOff === null)).toBe(true);
    expect(await readBay()).toMatchObject({ lastSignOff: null, outOfSyncDays: 45 });
    await invokeDashboard('recordEhsSignOff', payload);
    expect(await readBay()).toMatchObject({ unreviewedChanges: [], outOfSyncDays: null });

    // Resolution after sign-off is new evidence. It must not be hidden by the stored issue key.
    vi.setSystemTime(new Date(FIXED_NOW.getTime() + 2 * 86_400_000));
    createdIssuesByKey.get('EHS-151')!.resolutiondate = new Date().toISOString();
    expect(await readBay()).toMatchObject({
      unreviewedChanges: [{ issueKey: 'EHS-151', completedAt: new Date().toISOString() }],
    });
  });

  it('resolves linked issues, manually labeled issues, and unlinked fallback cleanly in panel', async () => {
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
    }

    createdIssuesByKey.set('EHS-77', {
      id: '3077',
      key: 'EHS-77',
      summary: 'Manual judge near-miss ticket',
      labels: ['BAY-04-PRESS', 'hydraulic-leak'],
      created: new Date(FIXED_NOW.getTime() + 60_000).toISOString(),
    });
    const manualLinked = await invokePanel<IssueDriftContextResponse>(
      'getIssueDriftContext',
      {},
      { issue: { key: 'EHS-77' }, project: { key: 'EHS' } },
    );
    expect(manualLinked.linked).toBe(true);
    if (manualLinked.linked) {
      expect(manualLinked.workstationId).toBe('BAY-04-PRESS');
    }

    const unlinked = await invokePanel<IssueDriftContextResponse>(
      'getIssueDriftContext',
      {},
      { issue: { key: 'UNLINKED-42' }, project: { key: 'EHS' } },
    );
    expect(unlinked.linked).toBe(false);

    const inspectedAssy = await invokePanel<WorkstationDriftResponse>(
      'getWorkstationDrift',
      { workstationId: 'BAY-07-ASSY' },
      { issue: { key: 'UNLINKED-42' }, project: { key: 'EHS' } },
    );
    expect(inspectedAssy.found).toBe(true);
    if (inspectedAssy.found) {
      expect(inspectedAssy.evaluation.score).toBe(30);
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

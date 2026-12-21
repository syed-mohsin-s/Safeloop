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
  const route = (strings: TemplateStringsArray, ...values: unknown[]) => {
    let inQuery = false;
    return strings.reduce((acc, part, idx) => {
      if (part.includes('?') || part.includes('#')) {
        inQuery = true;
      }
      if (idx >= values.length) {
        return acc + part;
      }
      const raw = String(values[idx]);
      return acc + part + (inQuery ? encodeURIComponent(raw) : raw);
    }, '');
  };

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

import { evaluateWorkstationDriftAction } from '../src/actions/drift';
import { createPmWorkOrderAction } from '../src/actions/maintenance';
import { draftSopRevisionAction, fetchActiveSopAction } from '../src/actions/sop';
import { HUMAN_DECISION_NOTICE } from '../src/domain/driftEngine';
import { seedAutoPressDemo } from '../src/services/seeder';

const FIXED_NOW = new Date('2026-12-07T12:00:00.000Z');
const AFTER_SEED = new Date('2026-12-07T13:00:00.000Z').toISOString();

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'ERR',
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe('Forge Rovo & MCP Actions', () => {
  let jiraIssueSeq = 0;
  let confluencePageSeq = 0;
  let jiraPermissionAllowed = true;
  let confluenceGetStatus = 200;
  let confluencePostStatus = 200;
  let confluencePageVersion = 1;
  let confluencePageUpdatedAt = FIXED_NOW.toISOString();
  let liveJqlIssues: Array<{
    id: string;
    key: string;
    fields: { summary: string; labels: string[]; created: string };
  }> = [];
  let linkedPairs: Array<{ inward: string; outward: string }>;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(FIXED_NOW);
    kvsStore.clear();
    jiraIssueSeq = 0;
    confluencePageSeq = 0;
    jiraPermissionAllowed = true;
    confluenceGetStatus = 200;
    confluencePostStatus = 200;
    confluencePageVersion = 1;
    confluencePageUpdatedAt = FIXED_NOW.toISOString();
    liveJqlIssues = [];
    linkedPairs = [];
    vi.clearAllMocks();

    mockRequestJira.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
      if (url.startsWith('/rest/api/3/mypermissions')) {
        return jsonResponse({
          permissions: {
            BROWSE_PROJECTS: { havePermission: jiraPermissionAllowed },
            EDIT_ISSUES: { havePermission: jiraPermissionAllowed },
            ADMINISTER_PROJECTS: { havePermission: jiraPermissionAllowed },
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

      if (url === '/rest/api/3/issue' && init?.method === 'POST') {
        jiraIssueSeq += 1;
        return jsonResponse({ id: String(2000 + jiraIssueSeq), key: `EHS-${jiraIssueSeq}` }, 201);
      }

      if (url === '/rest/api/3/search/jql' && init?.method === 'POST') {
        return jsonResponse({ issues: liveJqlIssues });
      }

      if (url === '/rest/api/3/issueLink' && init?.method === 'POST') {
        const parsed = JSON.parse(init.body ?? '{}') as {
          inwardIssue: { key: string };
          outwardIssue: { key: string };
        };
        linkedPairs.push({
          inward: parsed.inwardIssue.key,
          outward: parsed.outwardIssue.key,
        });
        return jsonResponse({}, 201);
      }

      return jsonResponse({ error: 'Not found' }, 404);
    });

    mockRequestConfluence.mockImplementation(
      async (url: string, init?: { method?: string; body?: string }) => {
        if (url.startsWith('/wiki/api/v2/spaces')) {
          return jsonResponse({ results: [{ id: 'space-1', name: 'Plant EHS' }] });
        }

        if (url.startsWith('/wiki/api/v2/pages/') && (!init?.method || init.method === 'GET')) {
          if (confluenceGetStatus !== 200) {
            return jsonResponse({ message: 'Error' }, confluenceGetStatus);
          }
          return jsonResponse({
            id: 'conf-1',
            title: 'Live Confluence SOP-B04',
            status: 'current',
            version: { number: confluencePageVersion, createdAt: confluencePageUpdatedAt },
            body: { storage: { value: '<p>Live Confluence SOP storage HTML (2,500 PSI).</p>' } },
            _links: { base: 'https://demo.atlassian.net/wiki', webui: '/spaces/EHS/pages/conf-1' },
          });
        }

        if (url === '/wiki/api/v2/pages' && init?.method === 'POST') {
          if (confluencePostStatus !== 200) {
            return jsonResponse({ message: 'Forbidden' }, confluencePostStatus);
          }
          const parsed = JSON.parse(init.body ?? '{}') as {
            title: string;
            status: string;
            body: { value: string };
          };
          confluencePageSeq += 1;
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

        return jsonResponse({ error: 'Unhandled Confluence route' }, 404);
      },
    );

    await seedAutoPressDemo('EHS', { now: FIXED_NOW });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('ingests live Jira tickets and MoCs without false clusters', async () => {
    // Newly seeded Confluence page (version 1, createdAt=now) must preserve backdated demo baseline.
    const bay04 = await evaluateWorkstationDriftAction({ workstationId: 'BAY-04-PRESS' });
    expect('error' in bay04).toBe(false);
    if (!('error' in bay04)) {
      expect(bay04.score).toBe(100);
      expect(bay04.tier).toBe('CRITICAL_DRIFT');
      expect(bay04.unreviewedChanges).toHaveLength(1);
    }

    // Non-mechanism label 'urgent' before a known mechanism, 'Emergency exit sign light out' without high-energy label, and manual moc-change ingestion.
    liveJqlIssues = [
      {
        id: '9001',
        key: 'EHS-99',
        fields: {
          summary: 'Emergency exit sign light out above bay',
          labels: ['BAY-02-WELD', 'urgent', 'lighting'],
          created: AFTER_SEED,
        },
      },
      {
        id: '9002',
        key: 'EHS-100',
        fields: {
          summary: 'Manual MoC: upgraded weld gas regulator',
          labels: ['BAY-02-WELD', 'moc-change'],
          created: AFTER_SEED,
        },
      },
    ];
    const bay02 = await evaluateWorkstationDriftAction({ workstationId: 'BAY-02-WELD' });
    expect('error' in bay02).toBe(false);
    if (!('error' in bay02)) {
      expect(bay02.breakdown.severityEscalationPts).toBe(0);
      expect(bay02.unreviewedChangesCount).toBe(1);
      expect(bay02.breakdown.unreviewedChangePts).toBe(35);
      expect(bay02.score).toBe(45);
    }

    // Generic 'leak' label on a compressed-air ticket + hydraulic leak must NOT cluster as fluid_leak,
    // and routine 'Shock absorber' / 'Strain gauge' maintenance tickets must stay unclassified.
    liveJqlIssues = [
      {
        id: '9012',
        key: 'EHS-112',
        fields: {
          summary: 'Compressed air leak at weld regulator',
          labels: ['BAY-02-WELD', 'leak'],
          created: AFTER_SEED,
        },
      },
      {
        id: '9013',
        key: 'EHS-113',
        fields: {
          summary: 'Hydraulic leak under coolant pump',
          labels: ['BAY-02-WELD', 'hydraulic_leak'],
          created: AFTER_SEED,
        },
      },
      {
        id: '9014',
        key: 'EHS-114',
        fields: {
          summary: 'Shock absorber cushion inspection',
          labels: ['BAY-02-WELD'],
          created: AFTER_SEED,
        },
      },
      {
        id: '9015',
        key: 'EHS-115',
        fields: {
          summary: 'Shock absorber mounting bolt retorqued',
          labels: ['BAY-02-WELD'],
          created: AFTER_SEED,
        },
      },
      {
        id: '9016',
        key: 'EHS-116',
        fields: {
          summary: 'Strain gauge calibration check',
          labels: ['BAY-02-WELD'],
          created: AFTER_SEED,
        },
      },
      {
        id: '9017',
        key: 'EHS-117',
        fields: {
          summary: 'Strain gauge zeroing complete',
          labels: ['BAY-02-WELD'],
          created: AFTER_SEED,
        },
      },
    ];
    const bay02EdgeCases = await evaluateWorkstationDriftAction({ workstationId: 'BAY-02-WELD' });
    expect('error' in bay02EdgeCases).toBe(false);
    if (!('error' in bay02EdgeCases)) {
      expect(bay02EdgeCases.driftConfirmed).toBe(false);
      expect(bay02EdgeCases.dominantMechanism).toBeNull();
      expect(bay02EdgeCases.unclassifiedTicketCount).toBe(4);
      expect(bay02EdgeCases.isoClausesTriggered).toEqual([]);
    }

    // Two unclassifiable tickets sharing only an 'urgent' label must NOT cluster or confirm drift.
    liveJqlIssues = [
      {
        id: '9010',
        key: 'EHS-110',
        fields: {
          summary: 'Odd noise from gearbox',
          labels: ['BAY-02-WELD', 'urgent'],
          created: AFTER_SEED,
        },
      },
      {
        id: '9011',
        key: 'EHS-111',
        fields: {
          summary: 'Strange smell near panel',
          labels: ['BAY-02-WELD', 'urgent'],
          created: AFTER_SEED,
        },
      },
    ];
    const bay02Noise = await evaluateWorkstationDriftAction({ workstationId: 'BAY-02-WELD' });
    expect('error' in bay02Noise).toBe(false);
    if (!('error' in bay02Noise)) {
      expect(bay02Noise.driftConfirmed).toBe(false);
      expect(bay02Noise.dominantMechanism).toBeNull();
      expect(bay02Noise.isoClausesTriggered).toEqual([]);
    }

    jiraPermissionAllowed = false;
    const denied = await evaluateWorkstationDriftAction({ workstationId: 'BAY-04-PRESS' });
    expect('error' in denied).toBe(true);
    if ('error' in denied) {
      expect(denied.error).toBe('FORBIDDEN');
    }
  });

  it('shows the latest SOP edit without accepting it as an EHS review', async () => {
    const bay = { workstationId: 'BAY-04-PRESS' };
    vi.setSystemTime(new Date(AFTER_SEED));
    confluencePageVersion = 2;
    confluencePageUpdatedAt = AFTER_SEED;

    expect(await fetchActiveSopAction(bay)).toMatchObject({
      lastReviewedAt: new Date(FIXED_NOW.getTime() - 425 * 86_400_000).toISOString(),
      lastModifiedAt: AFTER_SEED,
      title: 'Live Confluence SOP-B04',
      content: expect.stringContaining('Live Confluence SOP storage HTML'),
    });
    expect(await evaluateWorkstationDriftAction(bay)).toMatchObject({
      score: 100,
      sopAgeDays: 425,
      unreviewedChanges: [{ code: 'ENG-412' }],
      breakdown: { sopStalenessPts: 15, unreviewedChangePts: 35 },
    });
  });

  it('fetches live Confluence SOP with full URL, returns CONFLUENCE_FORBIDDEN on 403, and falls back on 404', async () => {
    const live = await fetchActiveSopAction({ workstationId: 'BAY-04-PRESS' });
    expect('error' in live).toBe(false);
    if (!('error' in live)) {
      expect(live.storageMode).toBe('CONFLUENCE');
      expect(live.pageUrl).toBe('https://demo.atlassian.net/wiki/spaces/EHS/pages/conf-1');
      expect(live.content).toContain('Live Confluence SOP storage HTML');
      expect(live.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }

    confluenceGetStatus = 403;
    const forbidden = await fetchActiveSopAction({ workstationId: 'BAY-04-PRESS' });
    expect('error' in forbidden).toBe(true);
    if ('error' in forbidden) {
      expect(forbidden.error).toBe('CONFLUENCE_FORBIDDEN');
      expect(JSON.stringify(forbidden)).not.toContain('2,500 PSI');
    }

    confluenceGetStatus = 404;
    const fallback = await fetchActiveSopAction({ workstationId: 'BAY-04-PRESS' });
    expect('error' in fallback).toBe(false);
    if (!('error' in fallback)) {
      expect(fallback.storageMode).toBe('KVS_FALLBACK_NO_CONFLUENCE');
      expect(fallback.content).toContain('2,500 PSI');
    }
  });

  it('creates timestamped reviewer-visible SOP revision with full pageUrl and surfaces Confluence 403 errors', async () => {
    const draft = await draftSopRevisionAction({
      workstationId: 'BAY-04-PRESS',
      parentPageId: 'conf-1',
      proposedChanges: 'Install 3,500 PSI rated Viton manifold seals and pressure relief interlock.',
    });

    expect('error' in draft).toBe(false);
    if (!('error' in draft)) {
      expect(draft.storageMode).toBe('CONFLUENCE');
      expect(draft.status).toBe('current');
      expect(draft.title).toMatch(/UTC\)$/);
      expect(draft.pageUrl).toContain('https://demo.atlassian.net/wiki/spaces/EHS/pages/conf-');
      expect(draft.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }

    confluencePostStatus = 403;
    const deniedDraft = await draftSopRevisionAction({
      workstationId: 'BAY-04-PRESS',
      parentPageId: 'conf-1',
      proposedChanges: 'Unauthorized write test.',
    });

    expect('error' in deniedDraft).toBe(true);
    if ('error' in deniedDraft) {
      expect(deniedDraft.error).toBe('CONFLUENCE_FORBIDDEN');
      expect(deniedDraft.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }
  });

  it('creates PM work order issue and links recurring near-miss and MoC issues', async () => {
    const pm = await createPmWorkOrderAction({
      workstationId: 'BAY-04-PRESS',
      summary: 'Upgrade manifold seals and calibrate pressure relief valve for ENG-412',
      evidence: '3 fluid_leak near-misses + ENG-412 pressure increase to 3,200 PSI',
    });

    expect('error' in pm).toBe(false);
    if (!('error' in pm)) {
      expect(pm.issueKey).toBe('EHS-9');
      expect(pm.linkedIssues).toEqual(['EHS-1', 'EHS-2', 'EHS-3', 'EHS-4']);
      expect(linkedPairs).toHaveLength(4);
      expect(pm.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }
  });

  it('ensures all 4 action payloads include humanDecisionNotice and never claim a bay is safe to operate', async () => {
    const results = await Promise.all([
      evaluateWorkstationDriftAction({ workstationId: 'BAY-04-PRESS' }),
      fetchActiveSopAction({ workstationId: 'BAY-04-PRESS' }),
      draftSopRevisionAction({
        workstationId: 'BAY-04-PRESS',
        parentPageId: 'conf-1',
        proposedChanges: 'Engineering seal upgrade',
      }),
      createPmWorkOrderAction({
        workstationId: 'BAY-04-PRESS',
        summary: 'Inspect seal assembly',
        evidence: 'Drift evaluation score 100',
      }),
    ]);

    for (const payload of results) {
      expect(payload.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
      const serialized = JSON.stringify(payload).toLowerCase();
      expect(serialized).not.toContain('safe to operate');
      expect(serialized).not.toContain('cleared for production');
    }
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import { getWorkstationRecord } from '../src/services/storage';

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

describe('Forge Rovo & MCP Actions', () => {
  let jiraIssueSeq = 0;
  let confluencePageSeq = 0;
  let confluenceGetShouldFail = false;
  let confluencePostDraftShouldFail = false;
  let linkedPairs: Array<{ inward: string; outward: string }>;

  beforeEach(async () => {
    kvsStore.clear();
    jiraIssueSeq = 0;
    confluencePageSeq = 0;
    confluenceGetShouldFail = false;
    confluencePostDraftShouldFail = false;
    linkedPairs = [];
    vi.clearAllMocks();

    mockRequestJira.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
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
          if (confluenceGetShouldFail) {
            return jsonResponse({ message: 'Not Found' }, 404);
          }
          return jsonResponse({
            id: 'conf-1',
            title: 'Live Confluence SOP-B04',
            status: 'current',
            body: { storage: { value: '<p>Live Confluence SOP storage HTML (2,500 PSI).</p>' } },
          });
        }

        if (url === '/wiki/api/v2/pages' && init?.method === 'POST') {
          const parsed = JSON.parse(init.body ?? '{}') as {
            title: string;
            status: string;
            body: { value: string };
          };
          if (parsed.status === 'draft' && confluencePostDraftShouldFail) {
            return jsonResponse({ message: 'Forbidden' }, 403);
          }
          confluencePageSeq += 1;
          return jsonResponse({
            id: `conf-${confluencePageSeq}`,
            title: parsed.title,
            status: parsed.status,
            body: { storage: { value: parsed.body.value } },
          });
        }

        return jsonResponse({ error: 'Unhandled Confluence route' }, 404);
      },
    );

    await seedAutoPressDemo('EHS', { now: FIXED_NOW });
  });

  it('evaluates workstation drift dynamically via evaluateWorkstationDriftAction and resolves unknown bays cleanly', async () => {
    const bay04 = await evaluateWorkstationDriftAction({ workstationId: 'BAY-04-PRESS' });
    expect('error' in bay04).toBe(false);
    if (!('error' in bay04)) {
      expect(bay04.score).toBe(100);
      expect(bay04.tier).toBe('CRITICAL_DRIFT');
      expect(bay04.isoClausesTriggered).toEqual(['10.2', '8.1.3', '8.1.2']);
      expect(bay04.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
      expect(bay04.unreviewedChanges).toHaveLength(1);
      expect(bay04.unreviewedChanges[0]?.code).toBe('ENG-412');
      expect(bay04.unreviewedChanges[0]?.description).toContain('3,200 PSI');
      expect(bay04.unreviewedChanges[0]?.issueKey).toBeTruthy();
    }

    const bay07 = await evaluateWorkstationDriftAction({ workstationId: 'BAY-07-ASSY' });
    expect('error' in bay07).toBe(false);
    if (!('error' in bay07)) {
      expect(bay07.score).toBe(30);
      expect(bay07.driftConfirmed).toBe(false);
      expect(bay07.unreviewedChanges).toEqual([]);
    }

    const unknown = await evaluateWorkstationDriftAction({ workstationId: 'BAY-MISSING' });
    expect('error' in unknown).toBe(true);
    if ('error' in unknown) {
      expect(unknown.availableBays).toEqual(['BAY-04-PRESS', 'BAY-07-ASSY', 'BAY-02-WELD']);
      expect(unknown.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }
  });

  it('fetches live Confluence SOP content and falls back cleanly to KVS on Confluence 404', async () => {
    const live = await fetchActiveSopAction({ workstationId: 'BAY-04-PRESS' });
    expect('error' in live).toBe(false);
    if (!('error' in live)) {
      expect(live.storageMode).toBe('CONFLUENCE');
      expect(live.content).toContain('Live Confluence SOP storage HTML');
      expect(live.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }

    confluenceGetShouldFail = true;
    const fallback = await fetchActiveSopAction({ workstationId: 'BAY-04-PRESS' });
    expect('error' in fallback).toBe(false);
    if (!('error' in fallback)) {
      expect(fallback.storageMode).toBe('KVS_FALLBACK_NO_CONFLUENCE');
      expect(fallback.content).toContain('2,500 PSI');
      expect(fallback.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }
  });

  it('creates draft SOP child page in Confluence and falls back to KVS draft on Confluence 403', async () => {
    const draft = await draftSopRevisionAction({
      workstationId: 'BAY-04-PRESS',
      parentPageId: 'conf-1',
      proposedChanges: 'Install 3,500 PSI rated Viton manifold seals and pressure relief interlock.',
    });

    expect('error' in draft).toBe(false);
    if (!('error' in draft)) {
      expect(draft.storageMode).toBe('CONFLUENCE');
      expect(draft.status).toBe('draft');
      expect(draft.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }

    confluencePostDraftShouldFail = true;
    const kvsDraft = await draftSopRevisionAction({
      workstationId: 'BAY-04-PRESS',
      parentPageId: 'conf-1',
      proposedChanges: 'Fallback redline update pending EHS engineer sign-off.',
    });

    expect('error' in kvsDraft).toBe(false);
    if (!('error' in kvsDraft)) {
      expect(kvsDraft.storageMode).toBe('KVS_FALLBACK_NO_CONFLUENCE');
      expect(kvsDraft.pageId).toBe('KVS-DRAFT-BAY-04-PRESS-1');
      expect(kvsDraft.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
    }

    const saved = await getWorkstationRecord('BAY-04-PRESS');
    expect(saved?.draftRevisions).toHaveLength(1);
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

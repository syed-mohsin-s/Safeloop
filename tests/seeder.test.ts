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

import { searchJiraIssuesByJql, selectPreferredIssueType } from '../src/services/atlassianClient';
import { importExternalCmmsNearMiss } from '../src/services/cmmsIntake';
import { seedAutoPressDemo } from '../src/services/seeder';
import {
  getActiveProjectKey,
  getWorkstationIdByIssueKey,
  getWorkstationRecord,
  setWorkstationRecord,
} from '../src/services/storage';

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

describe('seedAutoPressDemo and importExternalCmmsNearMiss', () => {
  let jiraCounter = 0;
  let confluenceCounter = 0;
  let createdIssuesByKey: Map<string, { id: string; key: string; summary: string; labels?: string[] }>;
  let createdJiraPayloads: Array<{ summary: string; labels?: string[]; description: unknown; issuetypeId: string }>;

  beforeEach(() => {
    kvsStore.clear();
    jiraCounter = 0;
    confluenceCounter = 0;
    createdIssuesByKey = new Map();
    createdJiraPayloads = [];
    vi.clearAllMocks();

    mockRequestJira.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
      if (url.startsWith('/rest/api/3/mypermissions')) {
        return jsonResponse({ permissions: { BROWSE_PROJECTS: { havePermission: true } } });
      }

      if (url.startsWith('/rest/api/3/project/')) {
        return jsonResponse({
          issueTypes: [
            { id: '10002', name: 'Sub-task', subtask: true },
            { id: '10001', name: 'Task', subtask: false },
            { id: '10009', name: 'Incident', subtask: false },
          ],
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
          fields: { summary: existing.summary, labels: existing.labels },
        });
      }

      if (url === '/rest/api/3/issue' && init?.method === 'POST') {
        jiraCounter += 1;
        const parsed = JSON.parse(init.body ?? '{}') as {
          fields: {
            project: { key: string };
            summary: string;
            labels?: string[];
            description: unknown;
            issuetype: { id: string };
          };
        };
        const key = `${parsed.fields.project.key}-${jiraCounter}`;
        createdJiraPayloads.push({
          summary: parsed.fields.summary,
          labels: parsed.fields.labels,
          description: parsed.fields.description,
          issuetypeId: parsed.fields.issuetype.id,
        });
        createdIssuesByKey.set(key, {
          id: String(1000 + jiraCounter),
          key,
          summary: parsed.fields.summary,
          labels: parsed.fields.labels,
        });
        return jsonResponse({ id: String(1000 + jiraCounter), key }, 201);
      }

      if (url === '/rest/api/3/search/jql' && init?.method === 'POST') {
        return jsonResponse({ issues: [{ id: '1001', key: 'EHS-1' }] });
      }

      return jsonResponse({ error: `Unhandled Jira route: ${url}` }, 404);
    });

    mockRequestConfluence.mockImplementation(
      async (url: string, init?: { method?: string; body?: string }) => {
        if (url.startsWith('/wiki/api/v2/spaces')) {
          return jsonResponse({ results: [{ id: 'space-1', name: 'Plant Safety' }] });
        }

        if (url === '/wiki/api/v2/pages' && init?.method === 'POST') {
          confluenceCounter += 1;
          const parsed = JSON.parse(init.body ?? '{}') as {
            title: string;
            status: string;
            body: { value: string };
          };
          return jsonResponse(
            {
              id: `conf-${confluenceCounter}`,
              title: parsed.title,
              status: parsed.status,
              body: { storage: { value: parsed.body.value } },
            },
            200,
          );
        }

        return jsonResponse({ error: 'Not found' }, 404);
      },
    );
  });

  it('seeds all 3 bays idempotently with exact 100 / 30 / 5 evaluations and isolates projects', async () => {
    const first = await seedAutoPressDemo('EHS', { now: FIXED_NOW });

    expect(first.status).toBe('seeded');
    expect(first.projectKey).toBe('EHS');
    expect(first.storageMode).toBe('CONFLUENCE');
    expect(jiraCounter).toBe(8);
    expect(confluenceCounter).toBe(3);

    expect(createdJiraPayloads.every((p) => p.issuetypeId === '10009')).toBe(true);
    expect(
      createdJiraPayloads.every(
        (p) =>
          typeof p.description === 'object' &&
          p.description !== null &&
          (p.description as { type: string; version: number }).type === 'doc' &&
          (p.description as { type: string; version: number }).version === 1,
      ),
    ).toBe(true);

    const byBay = new Map(first.bays.map((b) => [b.workstationId, b]));
    expect(byBay.get('BAY-04-PRESS')?.evaluation.score).toBe(100);
    expect(byBay.get('BAY-04-PRESS')?.evaluation.tier).toBe('CRITICAL_DRIFT');
    expect(byBay.get('BAY-04-PRESS')?.evaluation.driftConfirmed).toBe(true);

    expect(byBay.get('BAY-07-ASSY')?.evaluation.score).toBe(30);
    expect(byBay.get('BAY-07-ASSY')?.evaluation.tier).toBe('ELEVATED_WATCH');
    expect(byBay.get('BAY-07-ASSY')?.evaluation.driftConfirmed).toBe(false);

    expect(byBay.get('BAY-02-WELD')?.evaluation.score).toBe(5);
    expect(byBay.get('BAY-02-WELD')?.evaluation.tier).toBe('LOW_SIGNAL');
    expect(byBay.get('BAY-02-WELD')?.evaluation.driftConfirmed).toBe(false);

    expect(await getActiveProjectKey()).toBe('EHS');
    expect(await getWorkstationIdByIssueKey('EHS-1')).toBe('BAY-04-PRESS');
    expect(await getWorkstationIdByIssueKey('EHS-8')).toBe('BAY-02-WELD');

    const second = await seedAutoPressDemo('EHS', { now: FIXED_NOW });
    expect(second.status).toBe('already_seeded');
    expect(jiraCounter).toBe(8);

    // Seeding a second project must not overwrite EHS workstation records.
    await seedAutoPressDemo('OPS', { now: FIXED_NOW });
    const ehsBay = await getWorkstationRecord('BAY-04-PRESS', 'EHS');
    const opsBay = await getWorkstationRecord('BAY-04-PRESS', 'OPS');
    expect(ehsBay?.projectKey).toBe('EHS');
    expect(opsBay?.projectKey).toBe('OPS');
    expect(ehsBay?.nearMisses[0]?.issueKey).toBe('EHS-1');
    expect(opsBay?.nearMisses[0]?.issueKey).toBe('OPS-9');
  });

  it('gracefully falls back to KVS when Confluence returns 403/404 during seeding', async () => {
    mockRequestConfluence.mockResolvedValue(jsonResponse({ message: 'Forbidden' }, 403));

    const result = await seedAutoPressDemo('EHS', { now: FIXED_NOW });

    expect(result.status).toBe('seeded');
    expect(result.storageMode).toBe('KVS_FALLBACK_NO_CONFLUENCE');
    expect(result.bays.every((b) => b.storageMode === 'KVS_FALLBACK_NO_CONFLUENCE')).toBe(true);
    expect(result.bays.map((b) => b.evaluation.score)).toEqual([100, 30, 5]);

    const bay04 = await getWorkstationRecord('BAY-04-PRESS', 'EHS');
    expect(bay04?.storageMode).toBe('KVS_FALLBACK_NO_CONFLUENCE');
    expect(bay04?.sopBodyHtml).toContain('2,500 PSI');
  });

  it('reuses existing Jira issues and Confluence SOP pages on forceReset', async () => {
    const pagesById = new Map<string, { id: string; title: string; status: string; bodyHtml: string }>();
    const pagesByTitle = new Map<string, { id: string; title: string; status: string; bodyHtml: string }>();
    let seq = 0;

    mockRequestConfluence.mockImplementation(
      async (url: string, init?: { method?: string; body?: string }) => {
        if (url.startsWith('/wiki/api/v2/spaces')) {
          return jsonResponse({ results: [{ id: 'space-1', name: 'Plant Safety' }] });
        }

        if (url === '/wiki/api/v2/pages' && init?.method === 'POST') {
          const parsed = JSON.parse(init.body ?? '{}') as {
            title: string;
            status: string;
            body: { value: string };
          };
          if (pagesByTitle.has(parsed.title)) {
            return jsonResponse({ message: 'A page with this title already exists' }, 400);
          }
          seq += 1;
          const created = {
            id: `conf-${seq}`,
            title: parsed.title,
            status: parsed.status ?? 'current',
            bodyHtml: parsed.body.value,
          };
          pagesById.set(created.id, created);
          pagesByTitle.set(created.title, created);
          return jsonResponse({
            id: created.id,
            title: created.title,
            status: created.status,
            body: { storage: { value: created.bodyHtml } },
          });
        }

        const parsedUrl = new URL(url, 'https://example.atlassian.net');
        if (parsedUrl.pathname === '/wiki/api/v2/pages' && (!init?.method || init.method === 'GET')) {
          const requestedTitle = parsedUrl.searchParams.get('title') ?? '';
          const found = pagesByTitle.get(requestedTitle);
          return jsonResponse({
            results: found
              ? [
                  {
                    id: found.id,
                    title: found.title,
                    status: found.status,
                    body: { storage: { value: found.bodyHtml } },
                  },
                ]
              : [],
          });
        }

        if (parsedUrl.pathname.startsWith('/wiki/api/v2/pages/') && (!init?.method || init.method === 'GET')) {
          const pageId = parsedUrl.pathname.split('/').pop() ?? '';
          const found = pagesById.get(pageId);
          if (!found) {
            return jsonResponse({ message: 'Not Found' }, 404);
          }
          return jsonResponse({
            id: found.id,
            title: found.title,
            status: found.status,
            body: { storage: { value: found.bodyHtml } },
          });
        }

        return jsonResponse({ error: 'Not found' }, 404);
      },
    );

    const initial = await seedAutoPressDemo('EHS', { now: FIXED_NOW });
    expect(initial.storageMode).toBe('CONFLUENCE');
    expect(jiraCounter).toBe(8);
    const initialPageIds = initial.bays.map((b) => b.sopPageId);
    expect(initialPageIds).toEqual(['conf-1', 'conf-2', 'conf-3']);

    // Reset reuses both existing Jira issues (no 8 duplicate issues) and Confluence SOP pages.
    const resetWithIds = await seedAutoPressDemo('EHS', { forceReset: true, now: FIXED_NOW });
    expect(resetWithIds.status).toBe('seeded');
    expect(jiraCounter).toBe(8);
    expect(resetWithIds.storageMode).toBe('CONFLUENCE');
    expect(resetWithIds.bays.map((b) => b.sopPageId)).toEqual(initialPageIds);

    // Reset even if KVS previously held KVS-SOP-* fallback IDs while Confluence still has the pages.
    for (const bayId of ['BAY-04-PRESS', 'BAY-07-ASSY', 'BAY-02-WELD']) {
      const existing = await getWorkstationRecord(bayId, 'EHS');
      if (existing) {
        await setWorkstationRecord({
          ...existing,
          storageMode: 'KVS_FALLBACK_NO_CONFLUENCE',
          sop: { ...existing.sop, pageId: `KVS-SOP-${bayId}` },
        });
      }
    }

    const resetFromFallback = await seedAutoPressDemo('EHS', { forceReset: true, now: FIXED_NOW });
    expect(resetFromFallback.status).toBe('seeded');
    expect(jiraCounter).toBe(8);
    expect(resetFromFallback.storageMode).toBe('CONFLUENCE');
    expect(resetFromFallback.bays.map((b) => b.sopPageId)).toEqual(initialPageIds);
  });

  it('ingests live External CMMS near-miss with near-miss/mechanism labels and dynamically raises BAY-02-WELD score', async () => {
    await seedAutoPressDemo('EHS', { now: FIXED_NOW });

    const updated = await importExternalCmmsNearMiss(
      'EHS',
      {
        workstationId: 'BAY-02-WELD',
        mechanism: 'housekeeping',
        highEnergyOrLineStop: true,
        summary: 'Weld robot cell cable trip caused emergency E-stop',
      },
      { now: FIXED_NOW },
    );

    expect(updated.workstationId).toBe('BAY-02-WELD');
    expect(updated.ingestedIssueKey).toBe('EHS-9');
    expect(updated.score).toBe(35);
    expect(updated.tier).toBe('ELEVATED_WATCH');
    expect(updated.driftConfirmed).toBe(true);
    expect(updated.dominantMechanism).toBe('housekeeping');
    expect(await getWorkstationIdByIssueKey('EHS-9')).toBe('BAY-02-WELD');

    const latestPayload = createdJiraPayloads[createdJiraPayloads.length - 1];
    expect(latestPayload?.labels).toEqual([
      'safeloop',
      'near-miss',
      'external-cmms',
      'BAY-02-WELD',
      'housekeeping',
      'high-energy',
    ]);
  });

  it('throws clear error listing available bays on CMMS intake for unknown workstationId', async () => {
    await seedAutoPressDemo('EHS', { now: FIXED_NOW });

    await expect(
      importExternalCmmsNearMiss('EHS', {
        workstationId: 'BAY-99-UNKNOWN',
        mechanism: 'fluid_leak',
        highEnergyOrLineStop: false,
        summary: 'Test',
      }),
    ).rejects.toThrow('BAY-04-PRESS, BAY-07-ASSY, BAY-02-WELD');
  });

  it('follows opaque page tokens, including empty pages, and counts each issue once', async () => {
    const first = { id: '1', key: 'EHS-1' };
    const second = { id: '2', key: 'EHS-2' };
    mockRequestJira
      .mockResolvedValueOnce(jsonResponse({ issues: [first], nextPageToken: 'page=2&' }))
      .mockResolvedValueOnce(jsonResponse({ issues: [], nextPageToken: 'page=3&' }))
      .mockResolvedValueOnce(jsonResponse({ issues: [first, second], isLast: true }));

    const jql = 'project = EHS AND created >= -30d';
    expect(await searchJiraIssuesByJql(jql, 2)).toEqual([first, second]);
    const requests = mockRequestJira.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(requests.map((request) => request.nextPageToken)).toEqual([undefined, 'page=2&', 'page=3&']);
    for (const request of requests) {
      expect(request).toMatchObject({ jql, maxResults: 2 });
    }
  });

  it('rejects missing or repeated pagination tokens instead of returning partial results', async () => {
    mockRequestJira.mockResolvedValueOnce(jsonResponse({ issues: [], isLast: false }));
    await expect(searchJiraIssuesByJql('project = EHS')).rejects.toThrow('Incomplete Jira search');

    const repeated = jsonResponse({ issues: [], nextPageToken: 'repeat' });
    mockRequestJira.mockResolvedValueOnce(repeated).mockResolvedValueOnce(repeated);
    await expect(searchJiraIssuesByJql('project = EHS')).rejects.toThrow('Incomplete Jira search');
  });

  it('selects Incident -> Task -> first non-subtask dynamically and queries /rest/api/3/search/jql', async () => {
    expect(
      selectPreferredIssueType([
        { id: '1', name: 'Sub-task', subtask: true },
        { id: '2', name: 'Story', subtask: false },
        { id: '3', name: 'Task', subtask: false },
      ]).id,
    ).toBe('3');

    expect(
      selectPreferredIssueType([
        { id: '1', name: 'Sub-task', subtask: true },
        { id: '2', name: 'Bug', subtask: false },
      ]).id,
    ).toBe('2');

    expect(() => selectPreferredIssueType([{ id: '1', name: 'Sub-task', subtask: true }])).toThrow();

    const issues = await searchJiraIssuesByJql('project = EHS');
    expect(issues).toHaveLength(1);
    expect(mockRequestJira).toHaveBeenCalledWith(
      '/rest/api/3/search/jql',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});

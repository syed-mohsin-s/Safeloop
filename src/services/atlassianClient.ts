import api, { route } from '@forge/api';

export interface AdfTextNode {
  type: 'text';
  text: string;
}

export interface AdfParagraphNode {
  type: 'paragraph';
  content: AdfTextNode[];
}

export interface AdfDocument {
  version: 1;
  type: 'doc';
  content: AdfParagraphNode[];
}

export interface JiraIssueTypeOption {
  id: string;
  name: string;
  subtask: boolean;
}

export interface CreateJiraIssueParams {
  projectKey: string;
  summary: string;
  descriptionParagraphs: string[];
  labels?: string[];
}

export interface JiraSearchResultIssue {
  id: string;
  key: string;
  fields?: {
    summary?: string;
    labels?: string[];
    created?: string;
    resolutiondate?: string | null;
  };
}

export interface ConfluenceSpaceSummary {
  id: string;
  key?: string;
  name: string;
}

export interface ConfluencePageResult {
  id: string;
  title: string;
  status: string;
  bodyHtml: string;
  versionNumber?: number;
  lastUpdatedAt?: string;
  webUiPath?: string;
  pageUrl?: string;
}

export type JiraProjectPermission = 'BROWSE_PROJECTS' | 'EDIT_ISSUES' | 'ADMINISTER_PROJECTS';

export type ConfluenceProbeResult<T> =
  | { available: true; data: T }
  | { available: false; statusCode?: number; reason: string };

const CONFLUENCE_FALLBACK_STATUSES = new Set([401, 403, 404]);

function buildConfluencePageUrl(links?: { base?: string; webui?: string }): string | undefined {
  const webui = links?.webui?.trim();
  if (!webui) {
    return undefined;
  }
  const base = links?.base?.trim().replace(/\/+$/, '');
  if (base) {
    return `${base}${webui.startsWith('/') ? webui : `/${webui}`}`;
  }
  return webui.startsWith('/wiki') ? webui : `/wiki${webui.startsWith('/') ? webui : `/${webui}`}`;
}

export function buildAdfDocument(paragraphs: string[]): AdfDocument {
  const nonEmpty = paragraphs.map((text) => text.trim()).filter(Boolean);
  const content: AdfParagraphNode[] = (nonEmpty.length > 0 ? nonEmpty : ['No details provided.']).map(
    (text) => ({
      type: 'paragraph',
      content: [{ type: 'text', text }],
    }),
  );

  return {
    version: 1,
    type: 'doc',
    content,
  };
}

export function selectPreferredIssueType(issueTypes: JiraIssueTypeOption[]): JiraIssueTypeOption {
  const nonSubtasks = issueTypes.filter((issueType) => !issueType.subtask);
  if (nonSubtasks.length === 0) {
    throw new Error('No non-subtask Jira issue types are available in the target project.');
  }

  const incident = nonSubtasks.find((t) => t.name.trim().toLowerCase() === 'incident');
  if (incident) {
    return incident;
  }

  const task = nonSubtasks.find((t) => t.name.trim().toLowerCase() === 'task');
  if (task) {
    return task;
  }

  return nonSubtasks[0]!;
}

export async function userHasProjectPermission(
  projectKey: string,
  permission: JiraProjectPermission,
): Promise<boolean> {
  try {
    const response = await api
      .asUser()
      .requestJira(
        route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=${permission}`,
        { headers: { Accept: 'application/json' } },
      );

    if (response.ok) {
      const data = (await response.json()) as {
        permissions?: Record<string, { havePermission?: boolean }>;
      };
      return Boolean(data.permissions?.[permission]?.havePermission);
    }

    if (response.status === 401 || response.status === 403) {
      return false;
    }

    if (permission === 'BROWSE_PROJECTS') {
      const projectResp = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}`, {
        headers: { Accept: 'application/json' },
      });
      return projectResp.ok;
    }

    return false;
  } catch {
    return false;
  }
}

export async function userCanAccessProject(projectKey: string): Promise<boolean> {
  return userHasProjectPermission(projectKey, 'BROWSE_PROJECTS');
}

export async function getJiraIssue(issueKey: string): Promise<JiraSearchResultIssue | null> {
  try {
    const response = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,labels,created`, {
        headers: { Accept: 'application/json' },
      });

    if (!response.ok) {
      return null;
    }

    return (await response.json()) as JiraSearchResultIssue;
  } catch {
    return null;
  }
}

export async function getProjectIssueType(projectKey: string): Promise<JiraIssueTypeOption> {
  const response = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}`, {
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `Jira project lookup failed for ${projectKey} (${response.status}): ${text}`,
    );
  }

  const data = (await response.json()) as { issueTypes?: JiraIssueTypeOption[] };
  return selectPreferredIssueType(data.issueTypes ?? []);
}

export async function createJiraIssue(params: CreateJiraIssueParams): Promise<{ id: string; key: string }> {
  const issueType = await getProjectIssueType(params.projectKey);
  const response = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        project: { key: params.projectKey },
        summary: params.summary,
        issuetype: { id: issueType.id },
        description: buildAdfDocument(params.descriptionParagraphs),
        ...(params.labels && params.labels.length > 0 ? { labels: params.labels } : {}),
      },
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Jira issue creation failed (${response.status}): ${text}`);
  }

  const created = (await response.json()) as { id: string; key: string };
  return created;
}

export async function linkJiraIssues(
  inwardIssueKey: string,
  outwardIssueKey: string,
  linkTypeName = 'Relates',
): Promise<boolean> {
  const response = await api.asUser().requestJira(route`/rest/api/3/issueLink`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      type: { name: linkTypeName },
      inwardIssue: { key: inwardIssueKey },
      outwardIssue: { key: outwardIssueKey },
    }),
  });

  return response.ok;
}

export async function searchJiraIssuesByJql(
  jql: string,
  pageSize = 50,
): Promise<JiraSearchResultIssue[]> {
  const issues = new Map<string, JiraSearchResultIssue>();
  const seenTokens = new Set<string>();
  let nextPageToken: string | undefined;

  do {
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jql,
        maxResults: pageSize,
        fields: ['summary', 'labels', 'created', 'resolutiondate'],
        nextPageToken,
      }),
    });

    if (!response.ok) {
      throw new Error(`Jira search failed (${response.status}). Refresh before reviewing changes.`);
    }

    const page = (await response.json()) as {
      issues?: JiraSearchResultIssue[];
      nextPageToken?: string;
      isLast?: boolean;
    };
    if (!Array.isArray(page.issues)) {
      throw new Error('Jira returned an invalid search page.');
    }
    for (const issue of page.issues) {
      issues.set(issue.key, issue);
    }

    nextPageToken = page.nextPageToken;
    if (page.isLast === true) break;
    if ((!nextPageToken && page.isLast === false) || (nextPageToken && seenTokens.has(nextPageToken))) {
      throw new Error('Incomplete Jira search. Refresh before reviewing changes.');
    }
    if (nextPageToken) seenTokens.add(nextPageToken);
  } while (nextPageToken);

  return [...issues.values()];
}

function toUnavailableResult<T>(statusCode: number | undefined, reason: string): ConfluenceProbeResult<T> {
  return {
    available: false,
    ...(statusCode !== undefined ? { statusCode } : {}),
    reason,
  };
}

export async function getConfluenceSpaces(): Promise<ConfluenceProbeResult<ConfluenceSpaceSummary[]>> {
  try {
    const response = await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?limit=10`, {
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) {
      if (CONFLUENCE_FALLBACK_STATUSES.has(response.status)) {
        return toUnavailableResult(response.status, `Confluence returned ${response.status}`);
      }
      return toUnavailableResult(response.status, `Confluence spaces error (${response.status})`);
    }

    const data = (await response.json()) as { results?: ConfluenceSpaceSummary[] };
    return { available: true, data: data.results ?? [] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return toUnavailableResult(undefined, `Confluence unavailable: ${message}`);
  }
}

export async function getConfluencePage(
  pageId: string,
): Promise<ConfluenceProbeResult<ConfluencePageResult>> {
  try {
    const response = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`, {
        headers: { Accept: 'application/json' },
      });

    if (!response.ok) {
      if (CONFLUENCE_FALLBACK_STATUSES.has(response.status)) {
        return toUnavailableResult(response.status, `Confluence returned ${response.status}`);
      }
      return toUnavailableResult(response.status, `Confluence page read failed (${response.status})`);
    }

    const page = (await response.json()) as {
      id: string;
      title: string;
      status?: string;
      body?: { storage?: { value?: string } };
      version?: { createdAt?: string; number?: number };
      _links?: { base?: string; webui?: string };
    };
    const pageUrl = buildConfluencePageUrl(page._links);

    return {
      available: true,
      data: {
        id: page.id,
        title: page.title,
        status: page.status ?? 'current',
        bodyHtml: page.body?.storage?.value ?? '',
        ...(typeof page.version?.number === 'number' ? { versionNumber: page.version.number } : {}),
        ...(page.version?.createdAt ? { lastUpdatedAt: page.version.createdAt } : {}),
        ...(page._links?.webui ? { webUiPath: page._links.webui } : {}),
        ...(pageUrl ? { pageUrl } : {}),
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return toUnavailableResult(undefined, `Confluence unavailable: ${message}`);
  }
}

export async function findConfluencePageByTitle(
  spaceId: string,
  title: string,
): Promise<ConfluenceProbeResult<ConfluencePageResult | null>> {
  try {
    const response = await api
      .asUser()
      .requestConfluence(
        route`/wiki/api/v2/pages?space-id=${spaceId}&title=${title}&status=current&body-format=storage`,
        { headers: { Accept: 'application/json' } },
      );

    if (!response.ok) {
      if (CONFLUENCE_FALLBACK_STATUSES.has(response.status)) {
        return toUnavailableResult(response.status, `Confluence returned ${response.status}`);
      }
      return toUnavailableResult(response.status, `Confluence page lookup failed (${response.status})`);
    }

    const data = (await response.json()) as {
      results?: Array<{
        id: string;
        title: string;
        status?: string;
        body?: { storage?: { value?: string } };
        version?: { createdAt?: string; number?: number };
        _links?: { base?: string; webui?: string };
      }>;
      _links?: { base?: string };
    };

    const match = (data.results ?? []).find(
      (page) => page.title === title && page.status !== 'trashed',
    );
    if (!match) {
      return { available: true, data: null };
    }

    const pageUrl = buildConfluencePageUrl({
      base: match._links?.base ?? data._links?.base,
      webui: match._links?.webui,
    });

    return {
      available: true,
      data: {
        id: match.id,
        title: match.title,
        status: match.status ?? 'current',
        bodyHtml: match.body?.storage?.value ?? '',
        ...(typeof match.version?.number === 'number' ? { versionNumber: match.version.number } : {}),
        ...(match.version?.createdAt ? { lastUpdatedAt: match.version.createdAt } : {}),
        ...(match._links?.webui ? { webUiPath: match._links.webui } : {}),
        ...(pageUrl ? { pageUrl } : {}),
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return toUnavailableResult(undefined, `Confluence unavailable: ${message}`);
  }
}

export async function createConfluencePage(params: {
  spaceId: string;
  title: string;
  bodyHtml: string;
  status?: 'current' | 'draft';
  parentId?: string;
}): Promise<ConfluenceProbeResult<ConfluencePageResult>> {
  try {
    const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        spaceId: params.spaceId,
        status: params.status ?? 'current',
        title: params.title,
        ...(params.parentId ? { parentId: params.parentId } : {}),
        body: {
          representation: 'storage',
          value: params.bodyHtml,
        },
      }),
    });

    if (!response.ok) {
      if (CONFLUENCE_FALLBACK_STATUSES.has(response.status)) {
        return toUnavailableResult(response.status, `Confluence returned ${response.status}`);
      }
      return toUnavailableResult(response.status, `Confluence page creation failed (${response.status})`);
    }

    const page = (await response.json()) as {
      id: string;
      title: string;
      status?: string;
      body?: { storage?: { value?: string } };
      version?: { createdAt?: string; number?: number };
      _links?: { base?: string; webui?: string };
    };
    const pageUrl = buildConfluencePageUrl(page._links);

    return {
      available: true,
      data: {
        id: page.id,
        title: page.title,
        status: page.status ?? (params.status ?? 'current'),
        bodyHtml: page.body?.storage?.value ?? params.bodyHtml,
        ...(typeof page.version?.number === 'number' ? { versionNumber: page.version.number } : {}),
        ...(page.version?.createdAt ? { lastUpdatedAt: page.version.createdAt } : {}),
        ...(page._links?.webui ? { webUiPath: page._links.webui } : {}),
        ...(pageUrl ? { pageUrl } : {}),
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return toUnavailableResult(undefined, `Confluence unavailable: ${message}`);
  }
}

import {
  evaluateWorkstationDrift,
  HUMAN_DECISION_NOTICE,
  ISO_45001_CATALOG,
} from '../domain/driftEngine';
import type { ActionResponseMeta, DriftTier } from '../domain/types';
import {
  createConfluencePage,
  getConfluencePage,
  getConfluenceSpaces,
  userCanAccessProject,
} from '../services/atlassianClient';
import {
  getIssueWorkstationMapping,
  getPlantState,
  getWorkstationRecord,
  listSeededWorkstationIds,
  setWorkstationRecord,
  toDriftEvaluationInput,
  type StorageMode,
  type WorkstationRecord,
} from '../services/storage';
import { hydrateLiveAtlassianSignals } from '../services/workstationService';

export interface FetchActiveSopInput {
  workstationId?: string;
  projectKey?: string;
  inputs?: {
    workstationId?: string;
    projectKey?: string;
  };
}

export interface FetchActiveSopResult {
  workstationId: string;
  pageId: string | null;
  pageUrl: string | null;
  title: string;
  lastReviewedAt: string;
  content: string;
  storageMode: StorageMode;
  humanDecisionNotice: string;
}

export interface SopActionErrorResult {
  error: 'WORKSTATION_NOT_FOUND' | 'FORBIDDEN' | 'CONFLUENCE_FORBIDDEN' | 'CONFLUENCE_WRITE_FAILED';
  workstationId: string;
  availableBays: string[];
  message: string;
  humanDecisionNotice: string;
}

export type SopActionNotFoundResult = SopActionErrorResult;

export interface DraftSopRevisionInput {
  parentPageId?: string;
  workstationId?: string;
  projectKey?: string;
  proposedChanges?: string;
  inputs?: {
    parentPageId?: string;
    workstationId?: string;
    projectKey?: string;
    proposedChanges?: string;
  };
}

export interface DraftSopRevisionResult extends ActionResponseMeta {
  workstationId: string;
  parentPageId: string;
  pageId: string;
  pageUrl: string | null;
  title: string;
  status: string;
  storageMode: StorageMode;
  score: number;
  tier: DriftTier;
}

async function resolveWorkstationRecord(
  requestedId: string,
  projectKey?: string,
): Promise<WorkstationRecord | undefined> {
  const direct = await getWorkstationRecord(requestedId, projectKey);
  if (direct) {
    return direct;
  }
  const mapping = await getIssueWorkstationMapping(requestedId);
  return mapping ? getWorkstationRecord(mapping.workstationId, mapping.projectKey) : undefined;
}

function formatReviewedTimestamp(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : value;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatUtcTitleStamp(now: Date): string {
  return `${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export async function fetchActiveSopAction(
  payload: FetchActiveSopInput = {},
): Promise<FetchActiveSopResult | SopActionErrorResult> {
  const requestedId =
    (payload.workstationId ?? payload.inputs?.workstationId ?? '').trim() ||
    'UNSPECIFIED-WORKSTATION';
  const requestedProjectKey =
    (payload.projectKey ?? payload.inputs?.projectKey ?? '').trim() || undefined;
  const record = await resolveWorkstationRecord(requestedId, requestedProjectKey);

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
      message: `Access denied: you do not have Jira permission to view project ${record.projectKey}.`,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  let content = record.sopBodyHtml;
  let title = record.sop.title ?? `Active SOP (${record.workstationId})`;
  let storageMode: StorageMode = record.storageMode;
  let lastReviewedAt = formatReviewedTimestamp(record.sop.lastReviewedAt);
  let pageUrl: string | null = null;
  const pageId = record.sop.pageId ?? null;

  if (record.storageMode === 'CONFLUENCE' && pageId) {
    const livePage = await getConfluencePage(pageId);
    if (livePage.available) {
      content = livePage.data.bodyHtml || record.sopBodyHtml;
      title = livePage.data.title || title;
      storageMode = 'CONFLUENCE';
      pageUrl = livePage.data.webUiPath ? `/wiki${livePage.data.webUiPath}` : null;
      if (livePage.data.lastUpdatedAt) {
        const liveMs = Date.parse(livePage.data.lastUpdatedAt);
        const storedMs = Date.parse(lastReviewedAt);
        if (Number.isFinite(liveMs) && (!Number.isFinite(storedMs) || liveMs > storedMs)) {
          lastReviewedAt = livePage.data.lastUpdatedAt;
        }
      }
    } else if (livePage.statusCode === 401 || livePage.statusCode === 403) {
      return {
        error: 'CONFLUENCE_FORBIDDEN',
        workstationId: record.workstationId,
        availableBays: [],
        message: `Access denied to Confluence SOP page ${pageId} (${livePage.statusCode}). Cached SOP content is withheld when Confluence denies access.`,
        humanDecisionNotice: HUMAN_DECISION_NOTICE,
      };
    } else {
      storageMode = 'KVS_FALLBACK_NO_CONFLUENCE';
    }
  }

  return {
    workstationId: record.workstationId,
    pageId,
    pageUrl,
    title,
    lastReviewedAt,
    content,
    storageMode,
    humanDecisionNotice: HUMAN_DECISION_NOTICE,
  };
}

export async function draftSopRevisionAction(
  payload: DraftSopRevisionInput = {},
): Promise<DraftSopRevisionResult | SopActionErrorResult> {
  const requestedId =
    (payload.workstationId ?? payload.inputs?.workstationId ?? '').trim() ||
    'UNSPECIFIED-WORKSTATION';
  const requestedProjectKey =
    (payload.projectKey ?? payload.inputs?.projectKey ?? '').trim() || undefined;
  const parentPageId =
    (payload.parentPageId ?? payload.inputs?.parentPageId ?? '').trim() || 'UNSPECIFIED-PAGE';
  const proposedChanges = (
    payload.proposedChanges ??
    payload.inputs?.proposedChanges ??
    ''
  ).trim();

  const record = await resolveWorkstationRecord(requestedId, requestedProjectKey);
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
      message: `Access denied: you do not have Jira permission to draft SOP revisions for project ${record.projectKey}.`,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const hydrated = await hydrateLiveAtlassianSignals(record);
  const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(hydrated));
  const now = new Date();
  const title = `[DRAFT - Pending EHS Sign-Off] SOP Revision for ${record.workstationId} (${formatUtcTitleStamp(now)})`;
  const isoReferences = [
    { clause: '8.1.2' as const, title: ISO_45001_CATALOG['8.1.2'] },
    { clause: '8.1.3' as const, title: ISO_45001_CATALOG['8.1.3'] },
    { clause: '10.2' as const, title: ISO_45001_CATALOG['10.2'] },
  ];

  const draftHtml =
    `<ac:structured-macro ac:name="warning"><ac:rich-text-body>` +
    `<p><strong>MANDATORY EHS SIGN-OFF HEADER:</strong> ${escapeHtml(HUMAN_DECISION_NOTICE)}</p>` +
    `</ac:rich-text-body></ac:structured-macro>` +
    `<h2>Proposed SOP Revision — ${escapeHtml(record.workstationId)}</h2>` +
    `<p><strong>Deterministic Drift Score:</strong> ${evaluation.score} (${evaluation.tier}) | ` +
    `<strong>Dominant Mechanism:</strong> ${escapeHtml(evaluation.dominantMechanism ?? 'None')}</p>` +
    `<h3>ISO 45001:2018 Citations</h3><ul>` +
    isoReferences
      .map((ref) => `<li><strong>Clause ${ref.clause}:</strong> ${escapeHtml(ref.title)}</li>`)
      .join('') +
    `</ul><h3>Proposed Engineering &amp; Administrative Redlines</h3>` +
    `<p>${escapeHtml(proposedChanges || 'No proposed redline details supplied.')}</p>`;

  const plantState = await getPlantState(record.projectKey);
  let spaceId = plantState?.confluenceSpaceId ?? null;
  if (!spaceId && record.storageMode === 'CONFLUENCE') {
    const spaces = await getConfluenceSpaces();
    if (spaces.available && spaces.data.length > 0) {
      spaceId = spaces.data[0]!.id;
    }
  }

  const resolvedParentId =
    parentPageId !== 'UNSPECIFIED-PAGE'
      ? parentPageId
      : record.sop.pageId ?? 'UNSPECIFIED-PAGE';

  if (spaceId && record.storageMode === 'CONFLUENCE') {
    const createdPage = await createConfluencePage({
      spaceId,
      title,
      bodyHtml: draftHtml,
      status: 'current',
      ...(resolvedParentId !== 'UNSPECIFIED-PAGE' && !resolvedParentId.startsWith('KVS-')
        ? { parentId: resolvedParentId }
        : {}),
    });

    if (createdPage.available) {
      return {
        workstationId: record.workstationId,
        parentPageId: resolvedParentId,
        pageId: createdPage.data.id,
        pageUrl: createdPage.data.webUiPath ? `/wiki${createdPage.data.webUiPath}` : null,
        title: createdPage.data.title,
        status: createdPage.data.status,
        storageMode: 'CONFLUENCE',
        score: evaluation.score,
        tier: evaluation.tier,
        iso45001References: isoReferences,
        humanDecisionNotice: HUMAN_DECISION_NOTICE,
      };
    }

    if (createdPage.statusCode === 401 || createdPage.statusCode === 403) {
      return {
        error: 'CONFLUENCE_FORBIDDEN',
        workstationId: record.workstationId,
        availableBays: [],
        message: `Access denied creating Confluence SOP draft (${createdPage.statusCode}): ${createdPage.reason}`,
        humanDecisionNotice: HUMAN_DECISION_NOTICE,
      };
    }

    return {
      error: 'CONFLUENCE_WRITE_FAILED',
      workstationId: record.workstationId,
      availableBays: [],
      message: `Confluence SOP draft creation failed (${createdPage.statusCode ?? 'unknown'}): ${createdPage.reason}`,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const draftId = `KVS-DRAFT-${record.workstationId}-${(record.draftRevisions?.length ?? 0) + 1}`;
  const updatedRecord: WorkstationRecord = {
    ...record,
    draftRevisions: [
      ...(record.draftRevisions ?? []),
      {
        draftId,
        parentPageId: resolvedParentId,
        title,
        proposedChanges,
        contentHtml: draftHtml,
        createdAt: now.toISOString(),
        storageMode: 'KVS_FALLBACK_NO_CONFLUENCE',
      },
    ],
  };
  await setWorkstationRecord(updatedRecord);

  return {
    workstationId: record.workstationId,
    parentPageId: resolvedParentId,
    pageId: draftId,
    pageUrl: null,
    title,
    status: 'draft',
    storageMode: 'KVS_FALLBACK_NO_CONFLUENCE',
    score: evaluation.score,
    tier: evaluation.tier,
    iso45001References: isoReferences,
    humanDecisionNotice: HUMAN_DECISION_NOTICE,
  };
}

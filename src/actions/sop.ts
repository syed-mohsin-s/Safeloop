import {
  evaluateWorkstationDrift,
  HUMAN_DECISION_NOTICE,
  ISO_45001_CATALOG,
} from '../domain/driftEngine';
import type { ActionResponseMeta, DriftTier } from '../domain/types';
import { createConfluencePage, getConfluencePage, getConfluenceSpaces } from '../services/atlassianClient';
import {
  getPlantState,
  getWorkstationIdByIssueKey,
  getWorkstationRecord,
  listSeededWorkstationIds,
  setWorkstationRecord,
  toDriftEvaluationInput,
  type StorageMode,
  type WorkstationRecord,
} from '../services/storage';

export interface FetchActiveSopInput {
  workstationId?: string;
  inputs?: {
    workstationId?: string;
  };
}

export interface FetchActiveSopResult {
  workstationId: string;
  pageId: string | null;
  title: string;
  lastReviewedAt: string;
  content: string;
  storageMode: StorageMode;
  humanDecisionNotice: string;
}

export interface SopActionNotFoundResult {
  error: 'WORKSTATION_NOT_FOUND';
  workstationId: string;
  availableBays: string[];
  message: string;
  humanDecisionNotice: string;
}

export interface DraftSopRevisionInput {
  parentPageId?: string;
  workstationId?: string;
  proposedChanges?: string;
  inputs?: {
    parentPageId?: string;
    workstationId?: string;
    proposedChanges?: string;
  };
}

export interface DraftSopRevisionResult extends ActionResponseMeta {
  workstationId: string;
  parentPageId: string;
  pageId: string;
  title: string;
  status: string;
  storageMode: StorageMode;
  score: number;
  tier: DriftTier;
}

async function resolveWorkstationRecord(
  requestedId: string,
): Promise<WorkstationRecord | undefined> {
  const direct = await getWorkstationRecord(requestedId);
  if (direct) {
    return direct;
  }
  const mappedId = await getWorkstationIdByIssueKey(requestedId);
  return mappedId ? getWorkstationRecord(mappedId) : undefined;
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

export async function fetchActiveSopAction(
  payload: FetchActiveSopInput = {},
): Promise<FetchActiveSopResult | SopActionNotFoundResult> {
  const requestedId =
    (payload.workstationId ?? payload.inputs?.workstationId ?? '').trim() ||
    'UNSPECIFIED-WORKSTATION';
  const record = await resolveWorkstationRecord(requestedId);

  if (!record) {
    const availableBays = await listSeededWorkstationIds();
    const baysText = availableBays.length > 0 ? availableBays.join(', ') : 'none seeded';
    return {
      error: 'WORKSTATION_NOT_FOUND',
      workstationId: requestedId,
      availableBays,
      message: `Unknown workstationId "${requestedId}". Available seeded bays: ${baysText}.`,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  let content = record.sopBodyHtml;
  let title = record.sop.title ?? `Active SOP (${record.workstationId})`;
  let storageMode: StorageMode = record.storageMode;
  const pageId = record.sop.pageId ?? null;

  if (record.storageMode === 'CONFLUENCE' && pageId) {
    const livePage = await getConfluencePage(pageId);
    if (livePage.available) {
      content = livePage.data.bodyHtml || record.sopBodyHtml;
      title = livePage.data.title || title;
      storageMode = 'CONFLUENCE';
    } else {
      storageMode = 'KVS_FALLBACK_NO_CONFLUENCE';
    }
  }

  return {
    workstationId: record.workstationId,
    pageId,
    title,
    lastReviewedAt: formatReviewedTimestamp(record.sop.lastReviewedAt),
    content,
    storageMode,
    humanDecisionNotice: HUMAN_DECISION_NOTICE,
  };
}

export async function draftSopRevisionAction(
  payload: DraftSopRevisionInput = {},
): Promise<DraftSopRevisionResult | SopActionNotFoundResult> {
  const requestedId =
    (payload.workstationId ?? payload.inputs?.workstationId ?? '').trim() ||
    'UNSPECIFIED-WORKSTATION';
  const parentPageId =
    (payload.parentPageId ?? payload.inputs?.parentPageId ?? '').trim() || 'UNSPECIFIED-PAGE';
  const proposedChanges = (
    payload.proposedChanges ??
    payload.inputs?.proposedChanges ??
    ''
  ).trim();

  const record = await resolveWorkstationRecord(requestedId);
  if (!record) {
    const availableBays = await listSeededWorkstationIds();
    const baysText = availableBays.length > 0 ? availableBays.join(', ') : 'none seeded';
    return {
      error: 'WORKSTATION_NOT_FOUND',
      workstationId: requestedId,
      availableBays,
      message: `Unknown workstationId "${requestedId}". Available seeded bays: ${baysText}.`,
      humanDecisionNotice: HUMAN_DECISION_NOTICE,
    };
  }

  const evaluation = evaluateWorkstationDrift(toDriftEvaluationInput(record));
  const title = `[DRAFT - Pending EHS Sign-Off] SOP Revision for ${record.workstationId}`;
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
      status: 'draft',
      ...(resolvedParentId !== 'UNSPECIFIED-PAGE' && !resolvedParentId.startsWith('KVS-')
        ? { parentId: resolvedParentId }
        : {}),
    });

    if (createdPage.available) {
      return {
        workstationId: record.workstationId,
        parentPageId: resolvedParentId,
        pageId: createdPage.data.id,
        title: createdPage.data.title,
        status: createdPage.data.status,
        storageMode: 'CONFLUENCE',
        score: evaluation.score,
        tier: evaluation.tier,
        iso45001References: isoReferences,
        humanDecisionNotice: HUMAN_DECISION_NOTICE,
      };
    }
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
        createdAt: new Date().toISOString(),
        storageMode: 'KVS_FALLBACK_NO_CONFLUENCE',
      },
    ],
  };
  await setWorkstationRecord(updatedRecord);

  return {
    workstationId: record.workstationId,
    parentPageId: resolvedParentId,
    pageId: draftId,
    title,
    status: 'draft',
    storageMode: 'KVS_FALLBACK_NO_CONFLUENCE',
    score: evaluation.score,
    tier: evaluation.tier,
    iso45001References: isoReferences,
    humanDecisionNotice: HUMAN_DECISION_NOTICE,
  };
}

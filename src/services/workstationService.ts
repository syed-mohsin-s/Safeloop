import {
  evaluateWorkstationDrift,
  isPendingChange,
  matchKnownMechanism,
  matchKnownMechanismInText,
} from '../domain/driftEngine';
import type { DriftEvaluationInput, DriftEvaluationResult } from '../domain/types';
import {
  getConfluencePage,
  searchJiraIssuesByJql,
  type JiraSearchResultIssue,
} from './atlassianClient';
import {
  getIssueWorkstationMapping,
  getWorkstationRecord,
  toDriftEvaluationInput,
  type EquipmentChangeRecord,
  type WorkstationRecord,
} from './storage';

const RESERVED_LABELS = new Set([
  'safeloop',
  'near-miss',
  'external-cmms',
  'moc-change',
  'preventive-maintenance',
  'high-energy',
  'line-stop',
  'e-stop',
]);

function inferMechanismFromJiraIssue(
  labels: string[],
  summary: string,
  workstationId: string,
): string {
  const bayLower = workstationId.toLowerCase();
  const candidateLabels = labels.filter((label) => {
    const lower = label.toLowerCase();
    return lower !== bayLower && !RESERVED_LABELS.has(lower);
  });

  // 1. Prefer the first label that maps to a known controlled-vocabulary mechanism.
  for (const label of candidateLabels) {
    const known = matchKnownMechanism(label);
    if (known) {
      return known;
    }
  }

  // 2. Fall back to known mechanism phrases in the issue summary.
  const fromSummary = matchKnownMechanismInText(summary);
  if (fromSummary) {
    return fromSummary;
  }

  // 3. Unclassifiable tickets remain 'unspecified' so arbitrary labels never form false clusters.
  return 'unspecified';
}

function mergeEquipmentChanges(
  record: WorkstationRecord,
  issues: JiraSearchResultIssue[],
  resetAtMs: number,
): EquipmentChangeRecord[] {
  const changes = new Map(record.changes.map((c) => [c.issueKey ?? c.id, c]));
  const lastReviewedMs = new Date(record.sop.lastReviewedAt).getTime();
  const reviewedAt = new Map<string, number>();
  for (const entry of record.signOffHistory ?? []) {
    for (const id of entry.reviewedChangeIds) reviewedAt.set(id, Date.parse(entry.signedOffAt));
  }

  for (const { key, fields } of issues) {
    const labels = (fields?.labels ?? []).map((label) => label.toLowerCase());
    if (!key || !labels.includes('moc-change') || labels.includes('preventive-maintenance')) {
      continue;
    }
    const stored = changes.get(key);
    // Older demo records have a separate engineering code (e.g. ENG-412) but no source field.
    if (stored?.source === 'SEED' || (!stored?.source && stored?.code && stored.code !== key)) {
      continue;
    }

    const resolved = fields?.resolutiondate;
    const signalAt = resolved ?? fields?.created;
    if (!signalAt || !Number.isFinite(Date.parse(signalAt))) {
      throw new Error(`Missing or invalid Jira change date for ${key}.`);
    }
    // Reset only discards demo history. Real MoCs can predate installation.
    if (labels.includes('safeloop') && Date.parse(signalAt) < resetAtMs) continue;

    // A later resolution is a new signal, even if the original report was reviewed.
    const signedAt = reviewedAt.get(key);
    if (
      stored?.reviewedInSop &&
      (!resolved || signedAt === undefined || Date.parse(resolved) <= signedAt)
    ) {
      continue;
    }

    const change: EquipmentChangeRecord = {
      id: key,
      issueKey: key,
      code: key,
      description: fields?.summary ?? '',
      source: 'JIRA',
      reviewedInSop: false,
      ...(resolved ? { completedAt: resolved } : { completedAt: null, reportedAt: signalAt }),
    };
    // Keep older history out of the stored workstation and PM work-order links.
    if (isPendingChange(change, lastReviewedMs)) changes.set(key, change);
  }
  return [...changes.values()];
}

/**
 * Merges live Jira near-miss & MoC issues (via JQL) and Confluence SOP edits
 * onto the stored WorkstationRecord without flattening seeded baseline versions
 * or re-ingesting pre-reset demo tickets.
 */
export async function hydrateLiveAtlassianSignals(
  record: WorkstationRecord,
): Promise<WorkstationRecord> {
  const scope = `project = "${record.projectKey}" AND labels = "${record.workstationId}"`;
  // A failed page must stop the evaluation, especially before a sign-off writes a new baseline.
  const [recentIssues, equipmentIssues] = await Promise.all([
    searchJiraIssuesByJql(
      `${scope} AND labels != "moc-change" AND created >= -30d ORDER BY created DESC, key DESC`,
    ),
    searchJiraIssuesByJql(`${scope} AND labels = "moc-change" ORDER BY created DESC, key DESC`),
  ]);

  const resetAtMs = record.resetAt ? Date.parse(record.resetAt) : Number.NEGATIVE_INFINITY;
  const nearMisses = [...record.nearMisses];
  const knownKeys = new Set([...record.nearMisses, ...record.changes].map((item) => item.issueKey));
  for (const { key, fields } of recentIssues) {
    if (!key || knownKeys.has(key) || !fields?.created || Date.parse(fields.created) < resetAtMs) {
      continue;
    }
    const labels = (fields.labels ?? []).map((label) => label.toLowerCase());
    if (labels.includes('preventive-maintenance') || labels.includes('moc-change')) continue;

    const summary = fields.summary ?? '';
    nearMisses.push({
      id: key,
      issueKey: key,
      mechanism: inferMechanismFromJiraIssue(labels, summary, record.workstationId),
      reportedAt: fields.created,
      highEnergyOrLineStop: labels.some((l) => ['high-energy', 'line-stop', 'e-stop'].includes(l)),
      summary,
      source: 'JIRA',
    });
  }

  const changes = mergeEquipmentChanges(record, equipmentIssues, resetAtMs);

  let sop = record.sop;
  let sopBodyHtml = record.sopBodyHtml;

  if (
    record.storageMode === 'CONFLUENCE' &&
    record.sop.pageId &&
    !record.sop.pageId.startsWith('KVS-')
  ) {
    const livePage = await getConfluencePage(record.sop.pageId);
    if (livePage.available) {
      sopBodyHtml = livePage.data.bodyHtml || sopBodyHtml;
      // Document edits are independent of the review recorded by recordEhsSignOff.
      const { title, versionNumber, lastUpdatedAt } = livePage.data;
      sop = {
        ...record.sop,
        ...(title && { title }),
        ...(versionNumber !== undefined && { versionNumber }),
        ...(lastUpdatedAt && { lastModifiedAt: lastUpdatedAt }),
      };
    }
  }

  return {
    ...record,
    nearMisses,
    changes,
    sop,
    sopBodyHtml,
  };
}

/**
 * Resolves a workstation record (by workstationId or linked Jira issueKey) from KVS,
 * hydrates live Jira/Confluence signals, and evaluates deterministic drift.
 */
export async function getWorkstationDriftReport(
  workstationIdOrIssueKey: string,
  signals?: Omit<DriftEvaluationInput, 'workstationId'> & { projectKey?: string },
): Promise<DriftEvaluationResult> {
  const trimmed = workstationIdOrIssueKey.trim();
  const directRecord = await getWorkstationRecord(trimmed, signals?.projectKey);
  if (directRecord) {
    const hydrated = await hydrateLiveAtlassianSignals(directRecord);
    return evaluateWorkstationDrift(toDriftEvaluationInput(hydrated, signals?.now));
  }

  const mapping = await getIssueWorkstationMapping(trimmed);
  if (mapping) {
    const mappedRecord = await getWorkstationRecord(mapping.workstationId, mapping.projectKey);
    if (mappedRecord) {
      const hydrated = await hydrateLiveAtlassianSignals(mappedRecord);
      return evaluateWorkstationDrift(toDriftEvaluationInput(hydrated, signals?.now));
    }
  }

  return evaluateWorkstationDrift({
    workstationId: trimmed || 'UNSPECIFIED-WORKSTATION',
    nearMissTickets: signals?.nearMissTickets ?? [],
    mocChanges: signals?.mocChanges ?? [],
    sop: signals?.sop ?? { lastReviewedAt: new Date() },
    now: signals?.now,
  });
}

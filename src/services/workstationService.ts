import {
  canonicalizeMechanism,
  evaluateWorkstationDrift,
  matchKnownMechanism,
  matchKnownMechanismInText,
} from '../domain/driftEngine';
import type { DriftEvaluationInput, DriftEvaluationResult } from '../domain/types';
import { getConfluencePage, searchJiraIssuesByJql } from './atlassianClient';
import {
  getIssueWorkstationMapping,
  getWorkstationRecord,
  toDriftEvaluationInput,
  type EquipmentChangeRecord,
  type NearMissRecord,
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

  // 3. Last resort: first non-reserved label (if any), else 'unspecified'.
  if (candidateLabels[0]) {
    return canonicalizeMechanism(candidateLabels[0]);
  }
  return 'unspecified';
}

/**
 * Merges live Jira near-miss & MoC issues (via JQL) and Confluence SOP edits
 * onto the stored WorkstationRecord without flattening seeded baseline versions
 * or re-ingesting pre-reset demo tickets.
 */
export async function hydrateLiveAtlassianSignals(
  record: WorkstationRecord,
): Promise<WorkstationRecord> {
  let nearMisses: NearMissRecord[] = record.nearMisses;
  let changes: EquipmentChangeRecord[] = record.changes;
  const resetAtMs = record.resetAt ? Date.parse(record.resetAt) : Number.NaN;

  try {
    const jql = `project = "${record.projectKey}" AND labels = "${record.workstationId}" AND created >= -30d ORDER BY created DESC`;
    const liveIssues = await searchJiraIssuesByJql(jql, 50);

    if (liveIssues.length > 0) {
      const knownNearMissKeys = new Set(
        record.nearMisses.map((item) => item.issueKey).filter(Boolean),
      );
      const knownMocKeys = new Set(record.changes.map((item) => item.issueKey).filter(Boolean));
      const mergedNearMisses: NearMissRecord[] = [...record.nearMisses];
      const mergedChanges: EquipmentChangeRecord[] = [...record.changes];

      for (const issue of liveIssues) {
        if (!issue.key || knownNearMissKeys.has(issue.key) || knownMocKeys.has(issue.key)) {
          continue;
        }

        const createdIso = issue.fields?.created ?? new Date().toISOString();
        const createdMs = Date.parse(createdIso);
        if (Number.isFinite(resetAtMs) && Number.isFinite(createdMs) && createdMs < resetAtMs) {
          continue;
        }

        const rawLabels = issue.fields?.labels ?? [];
        const lowerLabels = rawLabels.map((l) => l.toLowerCase());
        if (lowerLabels.includes('preventive-maintenance')) {
          continue;
        }

        const summary = issue.fields?.summary ?? '';

        if (lowerLabels.includes('moc-change')) {
          mergedChanges.push({
            id: issue.key,
            issueKey: issue.key,
            code: issue.key,
            description: summary,
            completedAt: createdIso,
            reviewedInSop: false,
          });
          continue;
        }

        const hasSeverityFlag =
          lowerLabels.includes('high-energy') ||
          lowerLabels.includes('line-stop') ||
          lowerLabels.includes('e-stop');

        mergedNearMisses.push({
          id: issue.key,
          issueKey: issue.key,
          mechanism: inferMechanismFromJiraIssue(rawLabels, summary, record.workstationId),
          reportedAt: createdIso,
          highEnergyOrLineStop: hasSeverityFlag,
          summary,
          source: 'JIRA',
        });
      }

      nearMisses = mergedNearMisses;
      changes = mergedChanges;
    }
  } catch {
    // Keep existing KVS records if JQL search fails transiently.
  }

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
      const baselineVersion = record.sop.versionNumber;
      const liveVersion = livePage.data.versionNumber;
      const hasNewerVersion =
        typeof liveVersion === 'number' &&
        typeof baselineVersion === 'number' &&
        liveVersion > baselineVersion;

      if (hasNewerVersion && livePage.data.lastUpdatedAt) {
        sop = {
          ...record.sop,
          title: livePage.data.title || record.sop.title,
          lastReviewedAt: livePage.data.lastUpdatedAt,
          versionNumber: liveVersion,
        };
      } else if (livePage.data.title && livePage.data.title !== record.sop.title) {
        sop = {
          ...record.sop,
          title: livePage.data.title,
        };
      }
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

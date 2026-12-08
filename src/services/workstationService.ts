import { canonicalizeMechanism, evaluateWorkstationDrift } from '../domain/driftEngine';
import type { DriftEvaluationInput, DriftEvaluationResult } from '../domain/types';
import { getConfluencePage, searchJiraIssuesByJql } from './atlassianClient';
import {
  getIssueWorkstationMapping,
  getWorkstationRecord,
  toDriftEvaluationInput,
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
]);

function inferMechanismFromJiraIssue(
  labels: string[],
  summary: string,
  workstationId: string,
): string {
  const bayLower = workstationId.toLowerCase();
  const mechanismLabel = labels.find((label) => {
    const lower = label.toLowerCase();
    return lower !== bayLower && !RESERVED_LABELS.has(lower);
  });
  if (mechanismLabel) {
    return canonicalizeMechanism(mechanismLabel);
  }
  return canonicalizeMechanism(summary);
}

/**
 * Merges live Jira near-miss issues (via JQL) and Confluence SOP version dates
 * onto the stored WorkstationRecord so manual tickets and SOP edits affect scoring.
 */
export async function hydrateLiveAtlassianSignals(
  record: WorkstationRecord,
): Promise<WorkstationRecord> {
  let nearMisses: NearMissRecord[] = record.nearMisses;

  try {
    const jql = `project = "${record.projectKey}" AND labels = "${record.workstationId}" AND created >= -30d ORDER BY created DESC`;
    const liveIssues = await searchJiraIssuesByJql(jql, 50);

    if (liveIssues.length > 0) {
      const knownNearMissKeys = new Set(
        record.nearMisses.map((item) => item.issueKey).filter(Boolean),
      );
      const knownMocKeys = new Set(record.changes.map((item) => item.issueKey).filter(Boolean));
      const merged: NearMissRecord[] = [...record.nearMisses];

      for (const issue of liveIssues) {
        if (!issue.key || knownNearMissKeys.has(issue.key) || knownMocKeys.has(issue.key)) {
          continue;
        }
        const rawLabels = issue.fields?.labels ?? [];
        const lowerLabels = rawLabels.map((l) => l.toLowerCase());
        if (
          lowerLabels.includes('preventive-maintenance') ||
          lowerLabels.includes('moc-change')
        ) {
          continue;
        }

        const summary = issue.fields?.summary ?? '';
        const hasSeverityFlag =
          lowerLabels.includes('high-energy') ||
          lowerLabels.includes('line-stop') ||
          /high[- ]pressure|line stop|emergency/i.test(summary);

        merged.push({
          id: issue.key,
          issueKey: issue.key,
          mechanism: inferMechanismFromJiraIssue(rawLabels, summary, record.workstationId),
          reportedAt: issue.fields?.created ?? new Date().toISOString(),
          highEnergyOrLineStop: hasSeverityFlag,
          summary,
          source: 'JIRA',
        });
      }

      nearMisses = merged;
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
      const liveUpdatedMs = livePage.data.lastUpdatedAt
        ? Date.parse(livePage.data.lastUpdatedAt)
        : Number.NaN;
      const storedReviewedMs = Date.parse(
        record.sop.lastReviewedAt instanceof Date
          ? record.sop.lastReviewedAt.toISOString()
          : record.sop.lastReviewedAt,
      );

      if (
        Number.isFinite(liveUpdatedMs) &&
        (!Number.isFinite(storedReviewedMs) || liveUpdatedMs > storedReviewedMs)
      ) {
        sop = {
          ...record.sop,
          title: livePage.data.title || record.sop.title,
          lastReviewedAt: livePage.data.lastUpdatedAt!,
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

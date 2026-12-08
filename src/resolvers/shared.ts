import {
  getWorkstationIdByIssueKey,
  getWorkstationRecord,
  listSeededWorkstationIds,
  type EquipmentChangeRecord,
  type WorkstationRecord,
} from '../services/storage';

export interface UnreviewedChangeSummary {
  id: string;
  issueKey: string | null;
  code: string;
  description: string;
  completedAt: string;
  reviewedInSop: boolean;
}

export interface SopSummary {
  pageId: string | null;
  title: string;
  lastReviewedAt: string;
}

export function toIsoTimestamp(value: string | Date): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  const parsedMs = Date.parse(value);
  return Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : value;
}

export function extractUnreviewedChanges(record: WorkstationRecord): UnreviewedChangeSummary[] {
  const sopReviewedMs = Date.parse(toIsoTimestamp(record.sop.lastReviewedAt));
  return record.changes
    .filter((change: EquipmentChangeRecord) => {
      const completedMs = Date.parse(toIsoTimestamp(change.completedAt));
      return (
        Number.isFinite(completedMs) &&
        Number.isFinite(sopReviewedMs) &&
        completedMs > sopReviewedMs &&
        !change.reviewedInSop
      );
    })
    .map((change: EquipmentChangeRecord) => ({
      id: change.id,
      issueKey: change.issueKey ?? null,
      code: change.code ?? change.issueKey ?? change.id,
      description: change.description ?? '',
      completedAt: toIsoTimestamp(change.completedAt),
      reviewedInSop: Boolean(change.reviewedInSop),
    }));
}

export function buildSopSummary(record: WorkstationRecord): SopSummary {
  return {
    pageId: record.sop.pageId ?? null,
    title: record.sop.title ?? `Active SOP (${record.workstationId})`,
    lastReviewedAt: toIsoTimestamp(record.sop.lastReviewedAt),
  };
}

export async function resolveAvailableBays(projectKey?: string): Promise<string[]> {
  if (projectKey) {
    const projectBays = await listSeededWorkstationIds(projectKey);
    if (projectBays.length > 0) {
      return projectBays;
    }
  }
  return listSeededWorkstationIds();
}

export async function resolveRecordByIdOrIssue(
  identifier: string,
): Promise<WorkstationRecord | undefined> {
  if (!identifier) {
    return undefined;
  }
  const directRecord = await getWorkstationRecord(identifier);
  if (directRecord) {
    return directRecord;
  }
  const mappedWorkstationId = await getWorkstationIdByIssueKey(identifier);
  return mappedWorkstationId ? getWorkstationRecord(mappedWorkstationId) : undefined;
}

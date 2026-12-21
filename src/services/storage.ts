import kvs from '@forge/kvs';
import type {
  DriftEvaluationInput,
  MocChange,
  NearMissTicket,
  SopMetadata,
} from '../domain/types';

export type StorageMode = 'CONFLUENCE' | 'KVS_FALLBACK_NO_CONFLUENCE';

export interface NearMissRecord extends NearMissTicket {
  id: string;
  issueKey?: string;
  summary?: string;
  source: 'SEED' | 'EXTERNAL_CMMS' | 'JIRA';
}

export type EquipmentChangeRecord = MocChange & {
  id: string;
  issueKey?: string;
  code?: string;
  source?: 'JIRA' | 'SEED';
};

export interface SopDraftRevisionRecord {
  draftId: string;
  parentPageId: string;
  title: string;
  proposedChanges: string;
  contentHtml: string;
  createdAt: string;
  storageMode: StorageMode;
}

export interface EhsSignOffAuditEntry {
  signedOffByAccountId: string;
  signedOffAt: string;
  note: string;
  reviewedChangeIds: string[];
}

export interface WorkstationRecord {
  workstationId: string;
  projectKey: string;
  nearMisses: NearMissRecord[];
  changes: EquipmentChangeRecord[];
  sop: SopMetadata;
  sopBodyHtml: string;
  storageMode: StorageMode;
  resetAt?: string;
  draftRevisions?: SopDraftRevisionRecord[];
  signOffHistory?: EhsSignOffAuditEntry[];
}

export interface PlantSeedState {
  projectKey: string;
  seeded: boolean;
  seededAt: string;
  storageMode: StorageMode;
  confluenceSpaceId: string | null;
  bays: string[];
}

export interface IssueWorkstationMapping {
  projectKey: string;
  workstationId: string;
}

export const ACTIVE_PROJECT_KEY = 'plant:activeProjectKey';

export function plantStateKey(projectKey: string): string {
  return `plant:${projectKey}:state`;
}

export function workstationKey(projectKey: string, workstationId: string): string {
  return `plant:${projectKey}:workstation:${workstationId}`;
}

export function issueLookupKey(issueKey: string): string {
  return `issue:${issueKey}`;
}

export async function getPlantState(projectKey: string): Promise<PlantSeedState | undefined> {
  return kvs.get<PlantSeedState>(plantStateKey(projectKey));
}

export async function setPlantState(projectKey: string, state: PlantSeedState): Promise<void> {
  await kvs.set(plantStateKey(projectKey), state);
}

export async function getActiveProjectKey(): Promise<string | undefined> {
  return kvs.get<string>(ACTIVE_PROJECT_KEY);
}

export async function setActiveProjectKey(projectKey: string): Promise<void> {
  await kvs.set(ACTIVE_PROJECT_KEY, projectKey);
}

export async function getWorkstationRecord(
  workstationId: string,
  projectKey?: string,
): Promise<WorkstationRecord | undefined> {
  const resolvedProjectKey = projectKey?.trim() || (await getActiveProjectKey());
  if (!resolvedProjectKey) {
    return undefined;
  }
  return kvs.get<WorkstationRecord>(workstationKey(resolvedProjectKey, workstationId));
}

export async function setWorkstationRecord(record: WorkstationRecord): Promise<void> {
  await kvs.set(workstationKey(record.projectKey, record.workstationId), record);
}

export async function getIssueWorkstationMapping(
  issueKey: string,
): Promise<IssueWorkstationMapping | undefined> {
  const raw = await kvs.get<IssueWorkstationMapping | string>(issueLookupKey(issueKey));
  if (!raw) {
    return undefined;
  }
  if (typeof raw === 'string') {
    const activeProject = await getActiveProjectKey();
    return activeProject ? { projectKey: activeProject, workstationId: raw } : undefined;
  }
  return raw;
}

export async function getWorkstationIdByIssueKey(issueKey: string): Promise<string | undefined> {
  const mapping = await getIssueWorkstationMapping(issueKey);
  return mapping?.workstationId;
}

export async function setIssueWorkstationMapping(
  issueKey: string,
  workstationId: string,
  projectKey?: string,
): Promise<void> {
  const resolvedProjectKey = projectKey?.trim() || (await getActiveProjectKey()) || '';
  if (resolvedProjectKey) {
    await kvs.set(issueLookupKey(issueKey), {
      projectKey: resolvedProjectKey,
      workstationId,
    } satisfies IssueWorkstationMapping);
    return;
  }
  await kvs.set(issueLookupKey(issueKey), workstationId);
}

export async function listSeededWorkstationIds(projectKey?: string): Promise<string[]> {
  const resolvedProjectKey = projectKey?.trim() || (await getActiveProjectKey());
  if (!resolvedProjectKey) {
    return [];
  }
  const state = await getPlantState(resolvedProjectKey);
  return state?.bays ?? [];
}

export function toDriftEvaluationInput(
  record: WorkstationRecord,
  now?: Date,
): DriftEvaluationInput {
  return {
    workstationId: record.workstationId,
    nearMissTickets: record.nearMisses,
    mocChanges: record.changes,
    sop: record.sop,
    now,
  };
}

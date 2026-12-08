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

export interface EquipmentChangeRecord extends MocChange {
  id: string;
  issueKey?: string;
  code?: string;
}

export interface SopDraftRevisionRecord {
  draftId: string;
  parentPageId: string;
  title: string;
  proposedChanges: string;
  contentHtml: string;
  createdAt: string;
  storageMode: StorageMode;
}

export interface WorkstationRecord {
  workstationId: string;
  projectKey: string;
  nearMisses: NearMissRecord[];
  changes: EquipmentChangeRecord[];
  sop: SopMetadata;
  sopBodyHtml: string;
  storageMode: StorageMode;
  draftRevisions?: SopDraftRevisionRecord[];
}

export interface PlantSeedState {
  projectKey: string;
  seeded: boolean;
  seededAt: string;
  storageMode: StorageMode;
  confluenceSpaceId: string | null;
  bays: string[];
}

export const ACTIVE_PROJECT_KEY = 'plant:activeProjectKey';

export function plantStateKey(projectKey: string): string {
  return `plant:${projectKey}:state`;
}

export function workstationKey(workstationId: string): string {
  return `workstation:${workstationId}`;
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
): Promise<WorkstationRecord | undefined> {
  return kvs.get<WorkstationRecord>(workstationKey(workstationId));
}

export async function setWorkstationRecord(record: WorkstationRecord): Promise<void> {
  await kvs.set(workstationKey(record.workstationId), record);
}

export async function getWorkstationIdByIssueKey(issueKey: string): Promise<string | undefined> {
  return kvs.get<string>(issueLookupKey(issueKey));
}

export async function setIssueWorkstationMapping(
  issueKey: string,
  workstationId: string,
): Promise<void> {
  await kvs.set(issueLookupKey(issueKey), workstationId);
}

export async function listSeededWorkstationIds(projectKey?: string): Promise<string[]> {
  const resolvedProjectKey = projectKey ?? (await getActiveProjectKey());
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

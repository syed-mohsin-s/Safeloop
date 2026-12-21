export type DriftTier = 'LOW_SIGNAL' | 'ELEVATED_WATCH' | 'CRITICAL_DRIFT';

export type Iso45001Clause = '10.2' | '8.1.3' | '8.1.2';

export interface NearMissTicket {
  id?: string;
  mechanism: string;
  reportedAt: string | Date;
  highEnergyOrLineStop?: boolean;
}

export type MocChange = {
  id?: string;
  description?: string;
  reviewedInSop?: boolean;
} & (
  | { completedAt: string | Date }
  | { completedAt: null; reportedAt: string }
);

export interface SopMetadata {
  pageId?: string | null;
  title?: string;
  /** Formal review baseline. Only a full EHS sign-off advances it after seeding. */
  lastReviewedAt: string | Date;
  lastModifiedAt?: string;
  versionNumber?: number;
}

export interface DriftEvaluationInput {
  workstationId: string;
  nearMissTickets: NearMissTicket[];
  mocChanges: MocChange[];
  sop: SopMetadata;
  now?: Date;
}

export interface DriftScoreBreakdown {
  mechanismClusterPts: number;
  unreviewedChangePts: number;
  sopStalenessPts: number;
  severityEscalationPts: number;
}

export interface Iso45001Reference {
  clause: Iso45001Clause;
  title: string;
}

export interface DriftEvaluationResult {
  workstationId: string;
  score: number;
  tier: DriftTier;
  driftConfirmed: boolean;
  dominantMechanism: string | null;
  dominantClusterCount: number;
  recentTicketCount: number;
  unclassifiedTicketCount: number;
  unreviewedChangesCount: number;
  sopAgeDays: number;
  breakdown: DriftScoreBreakdown;
  isoClausesTriggered: Iso45001Clause[];
  iso45001References: Iso45001Reference[];
  humanDecisionNotice: string;
}

export interface ActiveSopRecord {
  workstationId: string;
  pageId: string | null;
  title: string;
  lastReviewedAt: string | null;
  summary: string;
  humanDecisionNotice: string;
}

export interface ActionResponseMeta {
  humanDecisionNotice: string;
  iso45001References: Iso45001Reference[];
}

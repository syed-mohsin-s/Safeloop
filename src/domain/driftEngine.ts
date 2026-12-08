import type {
  DriftEvaluationInput,
  DriftEvaluationResult,
  DriftTier,
  Iso45001Clause,
  Iso45001Reference,
} from './types';

export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const WINDOW_DAYS = 30;

export const HUMAN_DECISION_NOTICE =
  'Advisory hazard signal only — qualified EHS human review and formal sign-off are required before authorizing production changes or operation (ISO 45001:2018 Clauses 8.1.2, 8.1.3, and 10.2).';

export const ISO_45001_CATALOG: Record<Iso45001Clause, string> = {
  '10.2': 'Incident, nonconformity and corrective action',
  '8.1.3': 'Management of Change',
  '8.1.2': 'Eliminating hazards and reducing OH&S risks (Hierarchy of Controls)',
};

const MECHANISM_ALIASES: Record<string, string> = {
  fluid_leak: 'fluid_leak',
  hydraulic_leak: 'fluid_leak',
  hydraulic_fluid_leak: 'fluid_leak',
  oil_leak: 'fluid_leak',
  coolant_leak: 'fluid_leak',
  pinch_point: 'pinch_point',
  crush: 'pinch_point',
  entanglement: 'pinch_point',
  electrical: 'electrical',
  arc_flash: 'electrical',
  shock: 'electrical',
  ergonomic: 'ergonomic',
  ergonomics: 'ergonomic',
  strain: 'ergonomic',
  lighting: 'lighting',
  visibility: 'lighting',
  housekeeping: 'housekeeping',
  slip: 'housekeeping',
  trip: 'housekeeping',
  slip_trip: 'housekeeping',
};

export function canonicalizeMechanism(raw: string | undefined): string {
  const cleaned = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[-/]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!cleaned) {
    return 'unspecified';
  }
  const underscored = cleaned.replace(/\s+/g, '_');
  const alias = MECHANISM_ALIASES[underscored];
  if (alias) {
    return alias;
  }
  if (cleaned.includes('leak') || cleaned.includes('spray') || cleaned.includes('weeping')) {
    return 'fluid_leak';
  }
  if (cleaned.includes('pinch') || cleaned.includes('crush')) {
    return 'pinch_point';
  }
  return underscored;
}

function toTimestampMs(value: string | Date): number {
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new RangeError(`Invalid timestamp value: ${String(value)}`);
  }
  return ms;
}

function scoreMechanismCluster(dominantClusterCount: number, recentTicketCount: number): number {
  if (dominantClusterCount >= 3) {
    return 40;
  }
  if (dominantClusterCount === 2) {
    return 25;
  }
  if (recentTicketCount >= 3) {
    return 20;
  }
  if (recentTicketCount === 2) {
    return 10;
  }
  if (recentTicketCount === 1) {
    return 5;
  }
  return 0;
}

function scoreSopStaleness(sopAgeDays: number): number {
  if (sopAgeDays > 365) {
    return 15;
  }
  if (sopAgeDays >= 181) {
    return 10;
  }
  if (sopAgeDays >= 91) {
    return 5;
  }
  return 0;
}

function classifyTier(score: number): DriftTier {
  if (score >= 70) {
    return 'CRITICAL_DRIFT';
  }
  if (score >= 25) {
    return 'ELEVATED_WATCH';
  }
  return 'LOW_SIGNAL';
}

/**
 * Deterministically evaluates 4-factor SOP drift for a manufacturing workstation:
 * mechanismClusterPts (0-40), unreviewedChangePts (0-35),
 * sopStalenessPts (0-15), and severityEscalationPts (0-10).
 */
export function evaluateWorkstationDrift(input: DriftEvaluationInput): DriftEvaluationResult {
  const nowMs = (input.now ?? new Date()).getTime();
  const cutoffMs = nowMs - WINDOW_DAYS * MS_PER_DAY;
  const sopLastReviewedMs = toTimestampMs(input.sop.lastReviewedAt);

  const recentTickets = input.nearMissTickets.filter(
    (ticket) => toTimestampMs(ticket.reportedAt) >= cutoffMs,
  );

  const mechanismCounts = new Map<string, number>();
  let hasHighEnergyOrLineStop = false;

  for (const ticket of recentTickets) {
    const normalized = canonicalizeMechanism(ticket.mechanism);
    mechanismCounts.set(normalized, (mechanismCounts.get(normalized) ?? 0) + 1);
    if (ticket.highEnergyOrLineStop) {
      hasHighEnergyOrLineStop = true;
    }
  }

  const sortedMechanisms = [...mechanismCounts.entries()].sort((a, b) => {
    if (b[1] !== a[1]) {
      return b[1] - a[1];
    }
    return a[0].localeCompare(b[0]);
  });

  const topEntry = sortedMechanisms[0];
  const dominantClusterCount = topEntry ? topEntry[1] : 0;
  const dominantMechanism = topEntry && topEntry[1] >= 2 ? topEntry[0] : null;

  const unreviewedChanges = input.mocChanges.filter(
    (change) => toTimestampMs(change.completedAt) > sopLastReviewedMs && !change.reviewedInSop,
  );

  const sopAgeDays = Math.max(0, Math.floor((nowMs - sopLastReviewedMs) / MS_PER_DAY));

  const mechanismClusterPts = scoreMechanismCluster(dominantClusterCount, recentTickets.length);
  const unreviewedChangePts = unreviewedChanges.length > 0 ? 35 : 0;
  const sopStalenessPts = scoreSopStaleness(sopAgeDays);
  const severityEscalationPts = hasHighEnergyOrLineStop ? 10 : 0;

  const score = Math.min(
    100,
    mechanismClusterPts + unreviewedChangePts + sopStalenessPts + severityEscalationPts,
  );

  const driftConfirmed = dominantClusterCount >= 2 || unreviewedChanges.length > 0;
  const tier = classifyTier(score);

  const isoClausesTriggered: Iso45001Clause[] = [];
  if (dominantClusterCount >= 2) {
    isoClausesTriggered.push('10.2');
  }
  if (unreviewedChanges.length > 0) {
    isoClausesTriggered.push('8.1.3');
  }
  if (driftConfirmed || severityEscalationPts > 0) {
    isoClausesTriggered.push('8.1.2');
  }

  const iso45001References: Iso45001Reference[] = isoClausesTriggered.map((clause) => ({
    clause,
    title: ISO_45001_CATALOG[clause],
  }));

  return {
    workstationId: input.workstationId,
    score,
    tier,
    driftConfirmed,
    dominantMechanism,
    dominantClusterCount,
    recentTicketCount: recentTickets.length,
    unreviewedChangesCount: unreviewedChanges.length,
    sopAgeDays,
    breakdown: {
      mechanismClusterPts,
      unreviewedChangePts,
      sopStalenessPts,
      severityEscalationPts,
    },
    isoClausesTriggered,
    iso45001References,
    humanDecisionNotice: HUMAN_DECISION_NOTICE,
  };
}

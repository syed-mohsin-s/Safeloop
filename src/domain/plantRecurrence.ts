import { canonicalizeMechanism, NON_CLUSTERABLE_MECHANISMS } from './driftEngine';

export interface BayMechanismCount {
  workstationId: string;
  mechanism: string;
  count: number;
}

export interface PlantWideRecurrenceBayBreakdown {
  workstationId: string;
  count: number;
}

export interface PlantWideRecurrenceAlert {
  mechanism: string;
  totalTickets: number;
  maxBayCount: number;
  bayCount: number;
  bays: PlantWideRecurrenceBayBreakdown[];
}

/**
 * Deterministically flags a hazard mechanism as a plant-wide recurrence when it appears
 * in at least 2 bays within the 30-day window, with at least 3 tickets in total and
 * at least 2 tickets in one bay. Excludes non-clusterable mechanisms (unspecified, other).
 */
export function detectPlantWideRecurrence(
  points: BayMechanismCount[],
): PlantWideRecurrenceAlert[] {
  const byMechanism = new Map<string, Map<string, number>>();

  for (const point of points) {
    if (point.count <= 0) {
      continue;
    }
    const mechanism = canonicalizeMechanism(point.mechanism);
    if (NON_CLUSTERABLE_MECHANISMS.has(mechanism)) {
      continue;
    }
    let bayCounts = byMechanism.get(mechanism);
    if (!bayCounts) {
      bayCounts = new Map<string, number>();
      byMechanism.set(mechanism, bayCounts);
    }
    bayCounts.set(point.workstationId, (bayCounts.get(point.workstationId) ?? 0) + point.count);
  }

  const alerts: PlantWideRecurrenceAlert[] = [];

  for (const [mechanism, bayCounts] of byMechanism.entries()) {
    const bays: PlantWideRecurrenceBayBreakdown[] = [...bayCounts.entries()]
      .map(([workstationId, count]) => ({ workstationId, count }))
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.workstationId.localeCompare(b.workstationId)));

    const bayCount = bays.length;
    const totalTickets = bays.reduce((sum, entry) => sum + entry.count, 0);
    const maxBayCount = bays[0]?.count ?? 0;

    if (bayCount >= 2 && totalTickets >= 3 && maxBayCount >= 2) {
      alerts.push({
        mechanism,
        totalTickets,
        maxBayCount,
        bayCount,
        bays,
      });
    }
  }

  return alerts.sort((a, b) =>
    b.totalTickets !== a.totalTickets
      ? b.totalTickets - a.totalTickets
      : a.mechanism.localeCompare(b.mechanism),
  );
}

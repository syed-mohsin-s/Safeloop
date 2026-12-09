import { describe, expect, it } from 'vitest';
import {
  canonicalizeMechanism,
  evaluateWorkstationDrift,
  HUMAN_DECISION_NOTICE,
  matchKnownMechanism,
  matchKnownMechanismInText,
  MS_PER_DAY,
} from '../src/domain/driftEngine';

const FIXED_NOW = new Date('2026-12-07T12:00:00.000Z');

function daysAgo(days: number, now: Date = FIXED_NOW): string {
  return new Date(now.getTime() - days * MS_PER_DAY).toISOString();
}

function daysAhead(days: number, now: Date = FIXED_NOW): string {
  return new Date(now.getTime() + days * MS_PER_DAY).toISOString();
}

describe('evaluateWorkstationDrift (deterministic 4-factor engine)', () => {
  it('scores BAY-04-PRESS as CRITICAL_DRIFT (100) with all 3 ISO 45001 clauses triggered', () => {
    const result = evaluateWorkstationDrift({
      workstationId: 'BAY-04-PRESS',
      now: FIXED_NOW,
      nearMissTickets: [
        { id: 'EHS-101', mechanism: 'fluid_leak', reportedAt: daysAgo(3) },
        { id: 'EHS-102', mechanism: 'fluid_leak', reportedAt: daysAgo(11), highEnergyOrLineStop: true },
        { id: 'EHS-103', mechanism: 'fluid_leak', reportedAt: daysAgo(19) },
      ],
      mocChanges: [
        { id: 'MOC-44', description: 'Hydraulic manifold retrofit', completedAt: daysAgo(21) },
      ],
      sop: {
        pageId: '104001',
        title: 'SOP-PRESS-04',
        lastReviewedAt: daysAgo(425),
      },
    });

    expect(result.workstationId).toBe('BAY-04-PRESS');
    expect(result.score).toBe(100);
    expect(result.tier).toBe('CRITICAL_DRIFT');
    expect(result.driftConfirmed).toBe(true);
    expect(result.dominantMechanism).toBe('fluid_leak');
    expect(result.dominantClusterCount).toBe(3);
    expect(result.recentTicketCount).toBe(3);
    expect(result.unreviewedChangesCount).toBe(1);
    expect(result.sopAgeDays).toBe(425);
    expect(result.breakdown).toEqual({
      mechanismClusterPts: 40,
      unreviewedChangePts: 35,
      sopStalenessPts: 15,
      severityEscalationPts: 10,
    });
    expect(result.isoClausesTriggered).toEqual(['10.2', '8.1.3', '8.1.2']);
    expect(result.iso45001References.map((ref) => ref.clause)).toEqual(['10.2', '8.1.3', '8.1.2']);
    expect(result.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
  });

  it('clusters liquid leak aliases as fluid_leak without conflating compressed air leaks', () => {
    expect(matchKnownMechanism('hydraulic leak')).toBe('fluid_leak');
    expect(matchKnownMechanism('Oil-Leak')).toBe('fluid_leak');
    expect(matchKnownMechanism('compressed air leak')).toBe('pneumatic_leak');
    expect(matchKnownMechanism('slip')).toBe('housekeeping');
    expect(matchKnownMechanism('leak')).toBeNull();
    expect(matchKnownMechanism('urgent')).toBeNull();
    expect(matchKnownMechanism(undefined)).toBeNull();
    expect(matchKnownMechanismInText('Hydraulic leak near manifold')).toBe('fluid_leak');
    expect(matchKnownMechanismInText('Operator slipped on oil')).toBe('fluid_leak');
    expect(matchKnownMechanismInText('Hydraulic hose burst, oil spraying')).toBe('fluid_leak');
    expect(matchKnownMechanismInText('Oil dripping from cylinder')).toBe('fluid_leak');
    expect(matchKnownMechanismInText('Coolant puddle')).toBe('fluid_leak');
    expect(matchKnownMechanismInText('Operator tripped over cable')).toBe('housekeeping');
    expect(matchKnownMechanismInText('Compressed air leak at regulator')).toBe('pneumatic_leak');
    expect(matchKnownMechanismInText('Main panel breaker trip during cycle')).toBe('electrical');
    expect(matchKnownMechanismInText('Operator received electric shock at cabinet')).toBe('electrical');
    expect(matchKnownMechanismInText('Operator strained back lifting die')).toBe('ergonomic');
    expect(matchKnownMechanismInText('Shock absorber worn on press frame')).toBeNull();
    expect(matchKnownMechanismInText('Strain gauge calibration drift')).toBeNull();
    expect(matchKnownMechanismInText('Cable strain relief frayed')).toBeNull();
    expect(matchKnownMechanismInText('Unrelated note')).toBeNull();
    expect(matchKnownMechanismInText('')).toBeNull();
    expect(canonicalizeMechanism('   ')).toBe('unspecified');

    const liquidCluster = evaluateWorkstationDrift({
      workstationId: 'BAY-ALIAS',
      now: FIXED_NOW,
      nearMissTickets: [
        { id: 'EHS-1', mechanism: 'fluid_leak', reportedAt: daysAgo(2) },
        { id: 'EHS-2', mechanism: 'hydraulic leak', reportedAt: daysAgo(5) },
        { id: 'EHS-3', mechanism: 'oil_leak', reportedAt: daysAgo(9) },
      ],
      mocChanges: [],
      sop: { lastReviewedAt: daysAgo(20) },
    });

    expect(liquidCluster.dominantMechanism).toBe('fluid_leak');
    expect(liquidCluster.dominantClusterCount).toBe(3);
    expect(liquidCluster.breakdown.mechanismClusterPts).toBe(40);
    expect(liquidCluster.driftConfirmed).toBe(true);

    // Compressed air leak + hydraulic leak must NOT cluster as fluid_leak.
    const mixedLeaks = evaluateWorkstationDrift({
      workstationId: 'BAY-MIXED-LEAK',
      now: FIXED_NOW,
      nearMissTickets: [
        { id: 'EHS-10', mechanism: 'compressed air leak', reportedAt: daysAgo(2) },
        { id: 'EHS-11', mechanism: 'hydraulic leak', reportedAt: daysAgo(3) },
      ],
      mocChanges: [],
      sop: { lastReviewedAt: daysAgo(20) },
    });

    expect(mixedLeaks.driftConfirmed).toBe(false);
    expect(mixedLeaks.dominantMechanism).toBeNull();
    expect(mixedLeaks.breakdown.mechanismClusterPts).toBe(10);

    // Unspecified / unclassifiable tickets must never cluster into a dominant mechanism.
    const unclassified = evaluateWorkstationDrift({
      workstationId: 'BAY-UNCLASSIFIED',
      now: FIXED_NOW,
      nearMissTickets: [
        { id: 'EHS-20', mechanism: 'unspecified', reportedAt: daysAgo(1) },
        { id: 'EHS-21', mechanism: '   ', reportedAt: daysAgo(2) },
      ],
      mocChanges: [],
      sop: { lastReviewedAt: daysAgo(20) },
    });

    expect(unclassified.driftConfirmed).toBe(false);
    expect(unclassified.dominantMechanism).toBeNull();
    expect(unclassified.dominantClusterCount).toBe(0);
    expect(unclassified.unclassifiedTicketCount).toBe(2);
    expect(unclassified.breakdown.mechanismClusterPts).toBe(10);
    expect(unclassified.isoClausesTriggered).toEqual([]);
  });

  it('scores BAY-07-ASSY as ELEVATED_WATCH (30) with driftConfirmed false and no dominant mechanism', () => {
    const result = evaluateWorkstationDrift({
      workstationId: 'BAY-07-ASSY',
      now: FIXED_NOW,
      nearMissTickets: [
        { id: 'EHS-201', mechanism: 'housekeeping', reportedAt: daysAgo(4) },
        { id: 'EHS-202', mechanism: 'lighting', reportedAt: daysAgo(10) },
        { id: 'EHS-203', mechanism: 'ergonomic', reportedAt: daysAgo(17) },
      ],
      mocChanges: [],
      sop: {
        pageId: '107001',
        title: 'SOP-ASSY-07',
        lastReviewedAt: daysAgo(210),
      },
    });

    expect(result.score).toBe(30);
    expect(result.tier).toBe('ELEVATED_WATCH');
    expect(result.driftConfirmed).toBe(false);
    expect(result.dominantMechanism).toBeNull();
    expect(result.dominantClusterCount).toBe(1);
    expect(result.breakdown).toEqual({
      mechanismClusterPts: 20,
      unreviewedChangePts: 0,
      sopStalenessPts: 10,
      severityEscalationPts: 0,
    });
    expect(result.isoClausesTriggered).toEqual([]);
    expect(result.iso45001References).toEqual([]);
    expect(result.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
  });

  it('scores BAY-02-WELD as LOW_SIGNAL (5) with driftConfirmed false', () => {
    const result = evaluateWorkstationDrift({
      workstationId: 'BAY-02-WELD',
      now: FIXED_NOW,
      nearMissTickets: [
        { id: 'EHS-301', mechanism: 'housekeeping', reportedAt: daysAgo(8) },
      ],
      mocChanges: [],
      sop: {
        pageId: '102001',
        title: 'SOP-WELD-02',
        lastReviewedAt: daysAgo(45),
      },
    });

    expect(result.score).toBe(5);
    expect(result.tier).toBe('LOW_SIGNAL');
    expect(result.driftConfirmed).toBe(false);
    expect(result.dominantMechanism).toBeNull();
    expect(result.breakdown).toEqual({
      mechanismClusterPts: 5,
      unreviewedChangePts: 0,
      sopStalenessPts: 0,
      severityEscalationPts: 0,
    });
    expect(result.isoClausesTriggered).toEqual([]);
    expect(result.humanDecisionNotice).toBe(HUMAN_DECISION_NOTICE);
  });

  it('ignores near-miss tickets older than 30 days (31 days old) while including 30 days old', () => {
    const result = evaluateWorkstationDrift({
      workstationId: 'BAY-BOUNDARY-WINDOW',
      now: FIXED_NOW,
      nearMissTickets: [
        {
          id: 'EHS-OLD',
          mechanism: 'fluid_leak',
          reportedAt: daysAgo(31),
          highEnergyOrLineStop: true,
        },
        {
          id: 'EHS-EDGE',
          mechanism: 'housekeeping',
          reportedAt: daysAgo(30),
        },
      ],
      mocChanges: [],
      sop: { lastReviewedAt: daysAgo(10) },
    });

    expect(result.recentTicketCount).toBe(1);
    expect(result.score).toBe(5);
    expect(result.breakdown.severityEscalationPts).toBe(0);
    expect(result.dominantMechanism).toBeNull();
  });

  it('ignores MoC changes completed before or at sop.lastReviewedAt and already reviewed changes', () => {
    const reviewedAt = daysAgo(50);
    const result = evaluateWorkstationDrift({
      workstationId: 'BAY-BOUNDARY-MOC',
      now: FIXED_NOW,
      nearMissTickets: [],
      mocChanges: [
        { id: 'MOC-BEFORE', completedAt: daysAgo(60) },
        { id: 'MOC-AT-REVIEW', completedAt: reviewedAt },
        { id: 'MOC-REVIEWED', completedAt: daysAgo(15), reviewedInSop: true },
      ],
      sop: { lastReviewedAt: reviewedAt },
    });

    expect(result.unreviewedChangesCount).toBe(0);
    expect(result.breakdown.unreviewedChangePts).toBe(0);
    expect(result.driftConfirmed).toBe(false);
    expect(result.score).toBe(0);
    expect(result.tier).toBe('LOW_SIGNAL');
    expect(result.isoClausesTriggered).toEqual([]);
  });

  it('confirms drift via unreviewed MoC change alone (Clause 8.1.3 & 8.1.2)', () => {
    const result = evaluateWorkstationDrift({
      workstationId: 'BAY-MOC-ONLY',
      now: FIXED_NOW,
      nearMissTickets: [],
      mocChanges: [{ id: 'MOC-NEW', completedAt: new Date(daysAgo(5)) }],
      sop: { lastReviewedAt: new Date(daysAgo(30)) },
    });

    expect(result.unreviewedChangesCount).toBe(1);
    expect(result.breakdown.unreviewedChangePts).toBe(35);
    expect(result.driftConfirmed).toBe(true);
    expect(result.score).toBe(35);
    expect(result.tier).toBe('ELEVATED_WATCH');
    expect(result.isoClausesTriggered).toEqual(['8.1.3', '8.1.2']);
  });

  it('awards mechanismClusterPts=25 and driftConfirmed=true for 2 same-mechanism tickets', () => {
    const result = evaluateWorkstationDrift({
      workstationId: 'BAY-PAIR',
      now: FIXED_NOW,
      nearMissTickets: [
        { mechanism: ' Pinch_Point ', reportedAt: daysAgo(2) },
        { mechanism: 'pinch_point', reportedAt: daysAgo(12) },
      ],
      mocChanges: [],
      sop: { lastReviewedAt: daysAgo(20) },
    });

    expect(result.breakdown.mechanismClusterPts).toBe(25);
    expect(result.driftConfirmed).toBe(true);
    expect(result.dominantMechanism).toBe('pinch_point');
    expect(result.dominantClusterCount).toBe(2);
    expect(result.score).toBe(25);
    expect(result.tier).toBe('ELEVATED_WATCH');
    expect(result.isoClausesTriggered).toEqual(['10.2', '8.1.2']);
  });

  it('scores 2 unrelated mechanisms as 10 mechanismClusterPts without confirming drift', () => {
    const result = evaluateWorkstationDrift({
      workstationId: 'BAY-TWO-UNRELATED',
      now: FIXED_NOW,
      nearMissTickets: [
        { mechanism: 'lighting', reportedAt: daysAgo(2) },
        { mechanism: 'ergonomic', reportedAt: daysAgo(4) },
      ],
      mocChanges: [],
      sop: { lastReviewedAt: daysAgo(20) },
    });

    expect(result.breakdown.mechanismClusterPts).toBe(10);
    expect(result.driftConfirmed).toBe(false);
    expect(result.dominantMechanism).toBeNull();
  });

  it('scores SOP staleness across 0-90 (0), 91-180 (5), 181-365 (10), and >365 (15)', () => {
    const evalSopAge = (ageDays: number) =>
      evaluateWorkstationDrift({
        workstationId: `BAY-SOP-${ageDays}`,
        now: FIXED_NOW,
        nearMissTickets: [],
        mocChanges: [],
        sop: { lastReviewedAt: daysAgo(ageDays) },
      });

    expect(evalSopAge(90).breakdown.sopStalenessPts).toBe(0);
    expect(evalSopAge(91).breakdown.sopStalenessPts).toBe(5);
    expect(evalSopAge(180).breakdown.sopStalenessPts).toBe(5);
    expect(evalSopAge(181).breakdown.sopStalenessPts).toBe(10);
    expect(evalSopAge(365).breakdown.sopStalenessPts).toBe(10);
    expect(evalSopAge(366).breakdown.sopStalenessPts).toBe(15);
  });

  it('clamps future sop.lastReviewedAt to sopAgeDays=0 and 0 staleness points', () => {
    const result = evaluateWorkstationDrift({
      workstationId: 'BAY-FUTURE-SOP',
      now: FIXED_NOW,
      nearMissTickets: [],
      mocChanges: [],
      sop: { lastReviewedAt: daysAhead(14) },
    });

    expect(result.sopAgeDays).toBe(0);
    expect(result.breakdown.sopStalenessPts).toBe(0);
    expect(result.score).toBe(0);
  });

  it('uses deterministic alphabetical tie-breaker when two mechanisms tie for dominant cluster', () => {
    const result = evaluateWorkstationDrift({
      workstationId: 'BAY-TIE',
      now: FIXED_NOW,
      nearMissTickets: [
        { mechanism: 'thermal_burn', reportedAt: daysAgo(1) },
        { mechanism: 'electrical_arc', reportedAt: daysAgo(2) },
        { mechanism: 'thermal_burn', reportedAt: daysAgo(3) },
        { mechanism: 'electrical_arc', reportedAt: daysAgo(4) },
      ],
      mocChanges: [],
      sop: { lastReviewedAt: daysAgo(10) },
    });

    expect(result.dominantClusterCount).toBe(2);
    expect(result.dominantMechanism).toBe('electrical_arc');
  });

  it('normalizes blank mechanism strings and triggers Clause 8.1.2 on isolated high-energy event', () => {
    const result = evaluateWorkstationDrift({
      workstationId: 'BAY-HIGH-ENERGY-SINGLE',
      nearMissTickets: [
        { mechanism: '   ', reportedAt: new Date(), highEnergyOrLineStop: true },
      ],
      mocChanges: [],
      sop: { lastReviewedAt: new Date() },
    });

    expect(result.breakdown.mechanismClusterPts).toBe(5);
    expect(result.breakdown.severityEscalationPts).toBe(10);
    expect(result.driftConfirmed).toBe(false);
    expect(result.isoClausesTriggered).toEqual(['8.1.2']);
    expect(result.score).toBe(15);
  });

  it('ranks unequal mechanism counts correctly and rejects invalid timestamps', () => {
    const unequal = evaluateWorkstationDrift({
      workstationId: 'BAY-UNEQUAL',
      now: FIXED_NOW,
      nearMissTickets: [
        { mechanism: 'housekeeping', reportedAt: daysAgo(1) },
        { mechanism: 'fluid_leak', reportedAt: daysAgo(2) },
        { mechanism: 'fluid_leak', reportedAt: daysAgo(3) },
      ],
      mocChanges: [],
      sop: { lastReviewedAt: daysAgo(10) },
    });

    expect(unequal.dominantMechanism).toBe('fluid_leak');
    expect(unequal.dominantClusterCount).toBe(2);

    expect(() =>
      evaluateWorkstationDrift({
        workstationId: 'BAY-BAD-DATE',
        now: FIXED_NOW,
        nearMissTickets: [],
        mocChanges: [],
        sop: { lastReviewedAt: 'not-a-valid-date' },
      }),
    ).toThrow(RangeError);
  });
});

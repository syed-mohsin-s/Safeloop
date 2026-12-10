import { describe, expect, it } from 'vitest';
import { detectPlantWideRecurrence } from '../src/domain/plantRecurrence';

describe('detectPlantWideRecurrence', () => {
  it('flags a mechanism with 4 tickets across 2 bays (3 in one bay, 1 in another)', () => {
    const alerts = detectPlantWideRecurrence([
      { workstationId: 'BAY-04-PRESS', mechanism: 'fluid_leak', count: 3 },
      { workstationId: 'BAY-02-WELD', mechanism: 'fluid_leak', count: 1 },
      { workstationId: 'BAY-07-ASSY', mechanism: 'lighting', count: 1 },
    ]);

    expect(alerts).toEqual([
      {
        mechanism: 'fluid_leak',
        totalTickets: 4,
        maxBayCount: 3,
        bayCount: 2,
        bays: [
          { workstationId: 'BAY-04-PRESS', count: 3 },
          { workstationId: 'BAY-02-WELD', count: 1 },
        ],
      },
    ]);
  });

  it('ignores unspecified and other mechanisms even when spread across multiple bays', () => {
    const alerts = detectPlantWideRecurrence([
      { workstationId: 'BAY-04-PRESS', mechanism: 'unspecified', count: 3 },
      { workstationId: 'BAY-02-WELD', mechanism: 'unspecified', count: 2 },
      { workstationId: 'BAY-04-PRESS', mechanism: 'other', count: 2 },
      { workstationId: 'BAY-07-ASSY', mechanism: 'other', count: 2 },
      { workstationId: 'BAY-04-PRESS', mechanism: '   ', count: 2 },
    ]);

    expect(alerts).toEqual([]);
  });

  it('ignores one ticket in each bay (2 bays, 2 total tickets)', () => {
    const alerts = detectPlantWideRecurrence([
      { workstationId: 'BAY-07-ASSY', mechanism: 'housekeeping', count: 1 },
      { workstationId: 'BAY-02-WELD', mechanism: 'housekeeping', count: 1 },
    ]);

    expect(alerts).toEqual([]);
  });

  it('ignores multi-bay mechanisms with no single-bay cluster and single-bay clusters', () => {
    const alerts = detectPlantWideRecurrence([
      // 3 bays with 1 ticket each -> total 3, but maxBayCount is 1 (no cluster).
      { workstationId: 'BAY-04-PRESS', mechanism: 'housekeeping', count: 1 },
      { workstationId: 'BAY-07-ASSY', mechanism: 'housekeeping', count: 1 },
      { workstationId: 'BAY-02-WELD', mechanism: 'housekeeping', count: 1 },
      // Single bay with 3 tickets -> not plant-wide.
      { workstationId: 'BAY-04-PRESS', mechanism: 'fluid_leak', count: 3 },
      // Non-positive count is ignored.
      { workstationId: 'BAY-02-WELD', mechanism: 'fluid_leak', count: 0 },
    ]);

    expect(alerts).toEqual([]);
  });

  it('aggregates aliases deterministically and sorts multiple flagged mechanisms by total count then name', () => {
    const alerts = detectPlantWideRecurrence([
      { workstationId: 'BAY-02-WELD', mechanism: 'pinch_point', count: 2 },
      { workstationId: 'BAY-07-ASSY', mechanism: 'crush', count: 1 },
      { workstationId: 'BAY-02-WELD', mechanism: 'oil_leak', count: 1 },
      { workstationId: 'BAY-04-PRESS', mechanism: 'hydraulic_leak', count: 2 },
      { workstationId: 'BAY-04-PRESS', mechanism: 'fluid_leak', count: 1 },
      { workstationId: 'BAY-07-ASSY', mechanism: 'electrical', count: 2 },
      { workstationId: 'BAY-02-WELD', mechanism: 'shock', count: 1 },
    ]);

    expect(alerts.map((a) => [a.mechanism, a.totalTickets])).toEqual([
      ['fluid_leak', 4],
      ['electrical', 3],
      ['pinch_point', 3],
    ]);
  });
});

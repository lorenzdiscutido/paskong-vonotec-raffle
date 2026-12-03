import { describe, expect, it } from 'vitest';
import { RegistrationRecord } from '../registrationService';
import {
  MAX_MANUAL_SEAT_NUMBER,
  buildSeatingMap,
  findNextOpenSeat,
  packGuestsIntoTables,
  planMoveGuestToSeat,
  resolveTableSeatAssignment,
} from '../seatingMap';

function makeGuest(
  id: string,
  name: string,
  project: string,
  table: number | null,
  seat: number | null,
  verified = false
): RegistrationRecord {
  return {
    id,
    full_name: name,
    email: null,
    contact_number: null,
    source: 'mobile',
    project_name: project,
    table_number: table,
    seat_number: seat,
    door_checked_in_at: verified ? '2026-12-01T10:00:00Z' : null,
    created_at: '2026-12-01T09:00:00Z',
  };
}

describe('seatingMap', () => {
  it('groups guests into 10-seat tables, tracks verified counts, and flags mixed tables', () => {
    const records: RegistrationRecord[] = [
      makeGuest('g1', 'Ana', 'Project Alpha', 1, 1, true),
      makeGuest('g2', 'Ben', 'Project Alpha', 1, 2, false),
      makeGuest('g3', 'Cara', 'Project Beta', 2, 1, true),
      makeGuest('g4', 'Dan', 'Project Gamma', 2, 2, false),
      makeGuest('g5', 'Unseated', 'Project Alpha', null, null, false),
    ];

    const snapshot = buildSeatingMap(records, { minTables: 3 });
    expect(snapshot.tables).toHaveLength(3);
    expect(snapshot.unassigned).toHaveLength(1);
    expect(snapshot.totalAssigned).toBe(4);
    expect(snapshot.totalVerified).toBe(2);

    expect(snapshot.tables[0]).toMatchObject({
      tableNumber: 1,
      projectName: 'Project Alpha',
      isMixedProject: false,
      occupiedCount: 2,
      verifiedCount: 1,
    });
    expect(snapshot.tables[0].seats[0].guest?.full_name).toBe('Ana');
    expect(snapshot.tables[0].seats[2].guest).toBeNull();

    expect(snapshot.tables[1]).toMatchObject({
      tableNumber: 2,
      projectName: 'Mixed (Project Beta, Project Gamma)',
      isMixedProject: true,
      occupiedCount: 2,
      verifiedCount: 1,
    });

    expect(snapshot.tables[2]).toMatchObject({
      tableNumber: 3,
      projectName: null,
      occupiedCount: 0,
    });
  });

  it('finds the next open seat in the matching project table or allocates a free table', () => {
    const records: RegistrationRecord[] = [
      makeGuest('g1', 'Ana', 'Project Alpha', 1, 1),
      makeGuest('g2', 'Ben', 'Project Beta', 2, 1),
    ];
    const snapshot = buildSeatingMap(records);

    expect(findNextOpenSeat(snapshot, 'Project Alpha')).toEqual({ tableNumber: 1, seatNumber: 2 });
    expect(findNextOpenSeat(snapshot, 'Project Gamma')).toEqual({ tableNumber: 3, seatNumber: 1 });
  });

  it('plans single moves and two-guest swaps while rejecting occupied targets without allowSwap', () => {
    const records: RegistrationRecord[] = [
      makeGuest('g1', 'Ana', 'Project Alpha', 1, 1),
      makeGuest('g2', 'Ben', 'Project Alpha', 1, 2),
    ];

    const openMove = planMoveGuestToSeat(records, 'g1', 2, 5);
    expect(openMove.ok).toBe(true);
    expect(openMove.updates).toEqual([{ id: 'g1', tableNumber: 2, seatNumber: 5 }]);

    const blockedMove = planMoveGuestToSeat(records, 'g1', 1, 2);
    expect(blockedMove.ok).toBe(false);
    expect(blockedMove.error).toContain('Ben');

    const swapMove = planMoveGuestToSeat(records, 'g1', 1, 2, { allowSwap: true });
    expect(swapMove.ok).toBe(true);
    expect(swapMove.swappedWith?.id).toBe('g2');
    expect(swapMove.updates).toEqual([
      { id: 'g1', tableNumber: 1, seatNumber: 2 },
      { id: 'g2', tableNumber: 1, seatNumber: 1 },
    ]);
  });

  it('uses two passes so earlier unseated guests never steal an explicit seat number', () => {
    const records: RegistrationRecord[] = [
      makeGuest('unseated', 'Unseated Earlier', 'Project Alpha', 1, null),
      makeGuest('seat1', 'Rightful Seat 1', 'Project Alpha', 1, 1),
    ];

    const snapshot = buildSeatingMap(records);
    const table1 = snapshot.tables[0];
    expect(table1.seats[0].guest?.id).toBe('seat1');
    expect(table1.seats[0].overflowGuests).toHaveLength(0);
    expect(table1.seats[1].guest?.id).toBe('unseated');
  });

  it('enforces table capacity when assigning a table without an explicit seat and rejects seat without table', () => {
    const fullTableRecords: RegistrationRecord[] = Array.from({ length: 10 }, (_, idx) =>
      makeGuest(`g${idx + 1}`, `Guest ${idx + 1}`, 'Project Alpha', 1, idx + 1)
    );
    fullTableRecords.push(makeGuest('extra', 'Extra Guest', 'Project Alpha', null, null));

    const overflowAttempt = resolveTableSeatAssignment(fullTableRecords, 'extra', 1, null);
    expect(overflowAttempt.ok).toBe(false);
    expect(overflowAttempt.error).toContain('full');

    const seatWithoutTable = resolveTableSeatAssignment(fullTableRecords, 'extra', null, 3);
    expect(seatWithoutTable.ok).toBe(false);

    const openTableAssign = resolveTableSeatAssignment(fullTableRecords, 'extra', 2, null);
    expect(openTableAssign).toMatchObject({
      ok: true,
      targetTable: 2,
      targetSeat: 1,
    });

    const hugeTableAssign = resolveTableSeatAssignment(fullTableRecords, 'extra', 99999999, null);
    expect(hugeTableAssign.ok).toBe(false);
    expect(hugeTableAssign.error).toContain('200');
  });

  it('packs >=10 projects onto dedicated tables first and combines <10 projects together within 13 tables', () => {
    const records: RegistrationRecord[] = [
      // 13 members in Alpha -> 10 on Table 1, 3 remainder grouped with small teams
      ...Array.from({ length: 13 }, (_, i) =>
        makeGuest(`a${i}`, `Alpha ${i}`, 'Project Alpha', i + 1, 1)
      ),
      // 6 members in Beta (<10)
      ...Array.from({ length: 6 }, (_, i) =>
        makeGuest(`b${i}`, `Beta ${i}`, 'Project Beta', 14, 1)
      ),
      // 4 members in Gamma (<10) -> fits with Beta (6 + 4 = 10) on Table 2!
      ...Array.from({ length: 4 }, (_, i) =>
        makeGuest(`g${i}`, `Gamma ${i}`, 'Project Gamma', 15, 1)
      ),
      // 3 members in Delta (<10) -> fits with Alpha's 3 remainder (3 + 3 = 6) on Table 3!
      ...Array.from({ length: 3 }, (_, i) =>
        makeGuest(`d${i}`, `Delta ${i}`, 'Project Delta', 16, 1)
      ),
    ];

    const packed = packGuestsIntoTables(records, { maxTables: 15, seatsPerTable: 10 });
    expect(packed.tablesUsed).toBe(3);
    expect(packed.seatedCount).toBe(26);
    expect(packed.overflowCount).toBe(0);

    // Every Beta member sits on the exact same table, and every Gamma member sits on the exact same table
    const updateById = new Map(packed.updates.map((u) => [u.id, u]));
    const tableOf = (id: string) => {
      const u = updateById.get(id);
      if (u) return u.tableNumber;
      return records.find((r) => r.id === id)?.table_number ?? null;
    };

    const betaTables = new Set(Array.from({ length: 6 }, (_, i) => tableOf(`b${i}`)));
    const gammaTables = new Set(Array.from({ length: 4 }, (_, i) => tableOf(`g${i}`)));
    const deltaTables = new Set(Array.from({ length: 3 }, (_, i) => tableOf(`d${i}`)));
    expect(betaTables.size).toBe(1);
    expect(gammaTables.size).toBe(1);
    expect(deltaTables.size).toBe(1);
  });

  it('allows manual seat assignment beyond 10 on a full table up to MAX_MANUAL_SEAT_NUMBER', () => {
    const fullTableRecords: RegistrationRecord[] = Array.from({ length: 10 }, (_, idx) =>
      makeGuest(`g${idx + 1}`, `Guest ${idx + 1}`, 'Project Alpha', 1, idx + 1)
    );
    fullTableRecords.push(makeGuest('extra', 'Extra Guest', 'Project Alpha', null, null));

    const manualAssign = resolveTableSeatAssignment(fullTableRecords, 'extra', 1, null, {
      seatsPerTable: MAX_MANUAL_SEAT_NUMBER,
    });
    expect(manualAssign).toMatchObject({
      ok: true,
      targetTable: 1,
      targetSeat: 11,
    });

    const withExtra = [
      ...fullTableRecords.slice(0, 10),
      makeGuest('extra', 'Extra Guest', 'Project Alpha', 1, 11),
    ];
    const snapshot = buildSeatingMap(withExtra);
    expect(snapshot.tables[0].occupiedCount).toBe(11);
    expect(snapshot.tables[0].seats[10].guest?.id).toBe('extra');
  });
});

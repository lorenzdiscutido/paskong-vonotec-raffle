import { describe, expect, it } from 'vitest';
import { RegistrationRecord } from '../registrationService';
import {
  buildSeatingMap,
  findNextOpenSeat,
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
      projectName: 'Mixed Projects',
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
  });
});

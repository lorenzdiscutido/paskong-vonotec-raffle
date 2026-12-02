import { RegistrationRecord } from './registrationService';

export const DEFAULT_SEATS_PER_TABLE = 10;

export interface SeatingSlot {
  seatNumber: number;
  guest: RegistrationRecord | null;
  overflowGuests: RegistrationRecord[];
}

export interface SeatingTable {
  tableNumber: number;
  projectName: string | null;
  isMixedProject: boolean;
  capacity: number;
  occupiedCount: number;
  verifiedCount: number;
  seats: SeatingSlot[];
}

export interface SeatingMapSnapshot {
  tables: SeatingTable[];
  unassigned: RegistrationRecord[];
  totalAssigned: number;
  totalVerified: number;
}

export function buildSeatingMap(
  records: RegistrationRecord[],
  options?: { seatsPerTable?: number; minTables?: number }
): SeatingMapSnapshot {
  const capacity = Math.max(1, options?.seatsPerTable ?? DEFAULT_SEATS_PER_TABLE);
  const minTables = Math.max(0, options?.minTables ?? 0);

  const byTable = new Map<number, RegistrationRecord[]>();
  const unassigned: RegistrationRecord[] = [];
  let maxTable = minTables;

  for (const rec of records) {
    if (rec.table_number == null || rec.table_number < 1) {
      unassigned.push(rec);
      continue;
    }
    if (rec.table_number > maxTable) {
      maxTable = rec.table_number;
    }
    const list = byTable.get(rec.table_number);
    if (list) {
      list.push(rec);
    } else {
      byTable.set(rec.table_number, [rec]);
    }
  }

  const tables: SeatingTable[] = [];
  let totalAssigned = 0;
  let totalVerified = 0;

  for (let t = 1; t <= maxTable; t++) {
    const guests = byTable.get(t) ?? [];
    const seats: SeatingSlot[] = Array.from({ length: capacity }, (_, idx) => ({
      seatNumber: idx + 1,
      guest: null,
      overflowGuests: [],
    }));

    const projectCounts = new Map<string, number>();
    const unseatedGuests: RegistrationRecord[] = [];
    let verifiedCount = 0;

    // Pass 1: place guests who already have explicit valid seat numbers so unseated guests cannot steal their seats
    for (const guest of guests) {
      totalAssigned += 1;
      if (guest.door_checked_in_at) {
        verifiedCount += 1;
        totalVerified += 1;
      }
      const proj = guest.project_name?.trim() || 'Other / Walk-in';
      projectCounts.set(proj, (projectCounts.get(proj) ?? 0) + 1);

      const seatIdx = (guest.seat_number ?? 0) - 1;
      if (seatIdx >= 0 && seatIdx < capacity) {
        const slot = seats[seatIdx];
        if (!slot.guest) {
          slot.guest = guest;
        } else {
          slot.overflowGuests.push(guest);
        }
      } else {
        unseatedGuests.push(guest);
      }
    }

    // Pass 2: place unseated or out-of-range guests into remaining empty slots (or overflow if table is full)
    for (const guest of unseatedGuests) {
      const firstEmpty = seats.find((s) => s.guest === null);
      if (firstEmpty) {
        firstEmpty.guest = guest;
      } else {
        seats[capacity - 1].overflowGuests.push(guest);
      }
    }

    const distinctProjects = Array.from(projectCounts.keys());
    tables.push({
      tableNumber: t,
      projectName:
        distinctProjects.length === 0
          ? null
          : distinctProjects.length === 1
            ? distinctProjects[0]
            : 'Mixed Projects',
      isMixedProject: distinctProjects.length > 1,
      capacity,
      occupiedCount: guests.length,
      verifiedCount,
      seats,
    });
  }

  return {
    tables,
    unassigned,
    totalAssigned,
    totalVerified,
  };
}

export function findNextOpenSeat(
  snapshot: SeatingMapSnapshot,
  preferredProject?: string
): { tableNumber: number; seatNumber: number } {
  const normalizedPref = preferredProject?.trim().toLowerCase();

  if (normalizedPref) {
    for (const table of snapshot.tables) {
      if (
        table.projectName?.toLowerCase() === normalizedPref &&
        table.occupiedCount < table.capacity
      ) {
        const openSlot = table.seats.find((s) => s.guest === null);
        if (openSlot) {
          return { tableNumber: table.tableNumber, seatNumber: openSlot.seatNumber };
        }
      }
    }
  }

  const emptyTable = snapshot.tables.find((t) => t.occupiedCount === 0);
  if (emptyTable) {
    return { tableNumber: emptyTable.tableNumber, seatNumber: 1 };
  }

  return {
    tableNumber: snapshot.tables.length + 1,
    seatNumber: 1,
  };
}

export interface MoveGuestSeatResult {
  ok: boolean;
  error?: string;
  updates: Array<{ id: string; tableNumber: number; seatNumber: number }>;
  swappedWith?: RegistrationRecord | null;
}

export function planMoveGuestToSeat(
  records: RegistrationRecord[],
  guestId: string,
  targetTable: number,
  targetSeat: number,
  options?: { allowSwap?: boolean; seatsPerTable?: number }
): MoveGuestSeatResult {
  const capacity = Math.max(1, options?.seatsPerTable ?? DEFAULT_SEATS_PER_TABLE);
  if (!Number.isInteger(targetTable) || targetTable < 1) {
    return { ok: false, error: 'Table number must be 1 or greater.', updates: [] };
  }
  if (!Number.isInteger(targetSeat) || targetSeat < 1 || targetSeat > capacity) {
    return { ok: false, error: `Seat number must be between 1 and ${capacity}.`, updates: [] };
  }

  const moving = records.find((r) => r.id === guestId);
  if (!moving) {
    return { ok: false, error: 'Guest record not found.', updates: [] };
  }

  if (moving.table_number === targetTable && moving.seat_number === targetSeat) {
    return { ok: true, updates: [], swappedWith: null };
  }

  const occupant = records.find(
    (r) => r.id !== guestId && r.table_number === targetTable && r.seat_number === targetSeat
  );

  if (occupant) {
    if (!options?.allowSwap) {
      return {
        ok: false,
        error: `Table ${targetTable}, Seat ${targetSeat} is already occupied by ${occupant.full_name}.`,
        updates: [],
      };
    }
    if (moving.table_number == null || moving.seat_number == null) {
      return {
        ok: false,
        error: `${moving.full_name} has no current seat to swap with ${occupant.full_name}.`,
        updates: [],
      };
    }
    return {
      ok: true,
      updates: [
        { id: moving.id, tableNumber: targetTable, seatNumber: targetSeat },
        { id: occupant.id, tableNumber: moving.table_number, seatNumber: moving.seat_number },
      ],
      swappedWith: occupant,
    };
  }

  return {
    ok: true,
    updates: [{ id: moving.id, tableNumber: targetTable, seatNumber: targetSeat }],
    swappedWith: null,
  };
}

export interface TableSeatAssignmentResult {
  ok: boolean;
  error?: string;
  targetTable: number | null;
  targetSeat: number | null;
  updates: Array<{ id: string; tableNumber: number | null; seatNumber: number | null }>;
  swappedWith?: RegistrationRecord | null;
}

export function resolveTableSeatAssignment(
  records: RegistrationRecord[],
  guestId: string,
  targetTable: number | null,
  targetSeat: number | null,
  options?: { allowSwap?: boolean; seatsPerTable?: number }
): TableSeatAssignmentResult {
  const capacity = Math.max(1, options?.seatsPerTable ?? DEFAULT_SEATS_PER_TABLE);

  if (targetTable === null && targetSeat === null) {
    const moving = records.find((r) => r.id === guestId);
    if (!moving) {
      return { ok: false, error: 'Guest record not found.', targetTable: null, targetSeat: null, updates: [] };
    }
    return {
      ok: true,
      targetTable: null,
      targetSeat: null,
      updates: [{ id: guestId, tableNumber: null, seatNumber: null }],
      swappedWith: null,
    };
  }

  if (targetTable === null && targetSeat !== null) {
    return {
      ok: false,
      error: 'Specify a table number when assigning a seat, or clear both to unassign.',
      targetTable: null,
      targetSeat: null,
      updates: [],
    };
  }

  const tableNum = targetTable as number;
  if (!Number.isInteger(tableNum) || tableNum < 1) {
    return { ok: false, error: 'Table number must be 1 or greater.', targetTable: null, targetSeat: null, updates: [] };
  }

  if (targetSeat === null) {
    const others = records.filter((r) => r.id !== guestId);
    const snapshot = buildSeatingMap(others, { seatsPerTable: capacity, minTables: tableNum });
    const tableInfo = snapshot.tables.find((t) => t.tableNumber === tableNum);
    if (tableInfo && tableInfo.occupiedCount >= capacity) {
      return {
        ok: false,
        error: `Table ${tableNum} is already full (${capacity}/${capacity} seats).`,
        targetTable: null,
        targetSeat: null,
        updates: [],
      };
    }
    const openSlot = tableInfo?.seats.find((s) => s.guest === null);
    if (!openSlot) {
      return {
        ok: false,
        error: `Table ${tableNum} has no open seats available.`,
        targetTable: null,
        targetSeat: null,
        updates: [],
      };
    }
    const planned = planMoveGuestToSeat(records, guestId, tableNum, openSlot.seatNumber, options);
    return {
      ok: planned.ok,
      error: planned.error,
      targetTable: tableNum,
      targetSeat: openSlot.seatNumber,
      updates: planned.updates,
      swappedWith: planned.swappedWith,
    };
  }

  const planned = planMoveGuestToSeat(records, guestId, tableNum, targetSeat, options);
  return {
    ok: planned.ok,
    error: planned.error,
    targetTable: tableNum,
    targetSeat,
    updates: planned.updates,
    swappedWith: planned.swappedWith,
  };
}

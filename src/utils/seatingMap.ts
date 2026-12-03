import { RegistrationRecord } from './registrationService';

export const DEFAULT_SEATS_PER_TABLE = 10;
export const DEFAULT_MAX_TABLES = 15;
export const MAX_TABLE_NUMBER = 200;
export const MAX_MANUAL_SEAT_NUMBER = 20;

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
    const maxExplicitSeat = guests.reduce(
      (acc, g) =>
        g.seat_number != null && g.seat_number > acc && g.seat_number <= MAX_MANUAL_SEAT_NUMBER
          ? g.seat_number
          : acc,
      capacity
    );
    const seats: SeatingSlot[] = Array.from({ length: maxExplicitSeat }, (_, idx) => ({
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
      if (seatIdx >= 0 && seatIdx < maxExplicitSeat) {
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
            : `Mixed (${distinctProjects.join(', ')})`,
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
  if (!Number.isInteger(tableNum) || tableNum < 1 || tableNum > MAX_TABLE_NUMBER) {
    return {
      ok: false,
      error: `Table number must be between 1 and ${MAX_TABLE_NUMBER}.`,
      targetTable: null,
      targetSeat: null,
      updates: [],
    };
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

export interface PackedSeatUpdate {
  id: string;
  tableNumber: number | null;
  seatNumber: number | null;
}

export interface PackGuestsIntoTablesResult {
  updates: PackedSeatUpdate[];
  tablesUsed: number;
  maxTables: number;
  seatedCount: number;
  overflowCount: number;
}

/**
 * Packs guests into at most `maxTables` (default 15) x `seatsPerTable` (default 10):
 * 1. Projects with >= 10 attendees get dedicated full tables first.
 * 2. Remaining groups (< 10) are bin-packed (largest first) onto tables where every member fits together.
 * 3. If total tables would exceed `maxTables`, any leftover guests fill remaining open seats across 1..maxTables.
 */
export function packGuestsIntoTables(
  records: RegistrationRecord[],
  options?: { maxTables?: number; seatsPerTable?: number }
): PackGuestsIntoTablesResult {
  const maxTables = Math.max(1, options?.maxTables ?? DEFAULT_MAX_TABLES);
  const capacity = Math.max(1, options?.seatsPerTable ?? DEFAULT_SEATS_PER_TABLE);

  if (records.length === 0) {
    return { updates: [], tablesUsed: 0, maxTables, seatedCount: 0, overflowCount: 0 };
  }

  const byProject = new Map<string, RegistrationRecord[]>();
  for (const rec of records) {
    const proj = rec.project_name?.trim() || 'Other / Walk-in';
    const key = proj.toLowerCase();
    const list = byProject.get(key);
    if (list) {
      list.push(rec);
    } else {
      byProject.set(key, [rec]);
    }
  }

  const projectGroups = Array.from(byProject.values()).map((group) =>
    [...group].sort(
      (a, b) => a.created_at.localeCompare(b.created_at) || a.full_name.localeCompare(b.full_name)
    )
  );
  projectGroups.sort((a, b) => b.length - a.length);

  // Table occupancy: array of seat counts per opened table (1-indexed via idx + 1)
  const tableOccupancy: number[] = [];
  const assignments = new Map<string, { tableNumber: number | null; seatNumber: number | null }>();
  const smallGroups: RegistrationRecord[][] = [];

  const assignToTable = (tableIdx: number, guests: RegistrationRecord[]) => {
    const startSeat = tableOccupancy[tableIdx] + 1;
    for (let i = 0; i < guests.length; i++) {
      assignments.set(guests[i].id, {
        tableNumber: tableIdx + 1,
        seatNumber: startSeat + i,
      });
    }
    tableOccupancy[tableIdx] += guests.length;
  };

  // Phase 1: Dedicated full tables for projects with >= capacity members
  for (const group of projectGroups) {
    let offset = 0;
    while (group.length - offset >= capacity && tableOccupancy.length < maxTables) {
      tableOccupancy.push(0);
      assignToTable(tableOccupancy.length - 1, group.slice(offset, offset + capacity));
      offset += capacity;
    }
    if (offset < group.length) {
      smallGroups.push(group.slice(offset));
    }
  }

  // Phase 2: Pack <10 groups (largest first) together on a table where all members fit
  smallGroups.sort((a, b) => b.length - a.length);
  const spillGuests: RegistrationRecord[] = [];

  for (const group of smallGroups) {
    if (group.length <= capacity) {
      const existingIdx = tableOccupancy.findIndex((used) => capacity - used >= group.length);
      if (existingIdx !== -1) {
        assignToTable(existingIdx, group);
        continue;
      }
      if (tableOccupancy.length < maxTables) {
        tableOccupancy.push(0);
        assignToTable(tableOccupancy.length - 1, group);
        continue;
      }
    }
    spillGuests.push(...group);
  }

  // Phase 3: Fill any remaining open seats across tables 1..maxTables before overflowing
  let overflowCount = 0;
  for (const guest of spillGuests) {
    const openIdx = tableOccupancy.findIndex((used) => used < capacity);
    if (openIdx !== -1) {
      assignToTable(openIdx, [guest]);
    } else if (tableOccupancy.length < maxTables) {
      tableOccupancy.push(0);
      assignToTable(tableOccupancy.length - 1, [guest]);
    } else {
      assignments.set(guest.id, { tableNumber: null, seatNumber: null });
      overflowCount += 1;
    }
  }

  const updates: PackedSeatUpdate[] = [];
  let seatedCount = 0;
  for (const rec of records) {
    const next = assignments.get(rec.id) ?? { tableNumber: null, seatNumber: null };
    if (next.tableNumber !== null && next.seatNumber !== null) {
      seatedCount += 1;
    }
    if (rec.table_number !== next.tableNumber || rec.seat_number !== next.seatNumber) {
      updates.push({
        id: rec.id,
        tableNumber: next.tableNumber,
        seatNumber: next.seatNumber,
      });
    }
  }

  return {
    updates,
    tablesUsed: tableOccupancy.filter((c) => c > 0).length,
    maxTables,
    seatedCount,
    overflowCount,
  };
}

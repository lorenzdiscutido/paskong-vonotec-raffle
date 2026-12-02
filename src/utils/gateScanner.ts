import { getSupabaseClient } from './supabaseClient';

const GATE_QUEUE_KEY = 'vonotec_gate_queue_v1';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface GateQueueItem {
  id: string;
  ts: number;
}

export type GateCheckInOutcome =
  | 'checked_in'
  | 'already_in'
  | 'not_found'
  | 'forbidden'
  | 'invalid'
  | 'queued';

export interface GateCheckInResult {
  outcome: GateCheckInOutcome;
  id?: string;
  fullName?: string;
  email?: string | null;
  contactNumber?: string | null;
  doorCheckedInAt?: string | null;
  projectName?: string | null;
  tableNumber?: number | null;
  seatNumber?: number | null;
  storageWarning?: boolean;
}

export function formatQrPayload(registrationId: string): string {
  return `PV2026:${registrationId}`;
}

export function parseQrPayload(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const candidate = trimmed.toUpperCase().startsWith('PV2026:')
    ? trimmed.slice('PV2026:'.length).trim()
    : trimmed;
  return UUID_REGEX.test(candidate) ? candidate.toLowerCase() : null;
}

let memoryFallbackQueue: GateQueueItem[] = [];
let memoryQueueDirty = false;

function isValidQueueItem(item: unknown): item is GateQueueItem {
  return (
    Boolean(item) &&
    typeof item === 'object' &&
    typeof (item as GateQueueItem).id === 'string' &&
    UUID_REGEX.test((item as GateQueueItem).id) &&
    typeof (item as GateQueueItem).ts === 'number' &&
    Number.isFinite((item as GateQueueItem).ts)
  );
}

function readQueue(): GateQueueItem[] {
  if (memoryQueueDirty) {
    return [...memoryFallbackQueue];
  }
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return [...memoryFallbackQueue];
    }
    const raw = window.localStorage.getItem(GATE_QUEUE_KEY);
    if (!raw) {
      memoryFallbackQueue = [];
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      memoryFallbackQueue = [];
      return [];
    }
    const valid = parsed.filter(isValidQueueItem);
    memoryFallbackQueue = valid;
    return valid;
  } catch (err) {
    console.warn('[gateScanner] Failed to read gate queue:', err);
    return [...memoryFallbackQueue];
  }
}

function writeQueue(items: GateQueueItem[]): boolean {
  memoryFallbackQueue = [...items];
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      memoryQueueDirty = true;
      return false;
    }
    window.localStorage.setItem(GATE_QUEUE_KEY, JSON.stringify(items));
    memoryQueueDirty = false;
    return true;
  } catch (err) {
    console.warn('[gateScanner] Failed to persist gate queue:', err);
    memoryQueueDirty = true;
    return false;
  }
}

function isAuthError(error: { code?: string; message?: string; status?: number }): boolean {
  if (error.status === 401 || error.status === 403 || error.code === '42501') return true;
  const msg = (error.message ?? '').toLowerCase();
  return msg.includes('jwt') || msg.includes('not authorized') || msg.includes('permission');
}

export function getGateQueueCount(): number {
  return readQueue().length;
}

function enqueueGateScan(id: string): boolean {
  const q = readQueue();
  if (!q.some((item) => item.id === id)) {
    q.push({ id, ts: Date.now() });
    return writeQueue(q);
  }
  return writeQueue(q);
}

export async function checkInGate(rawOrId: string): Promise<GateCheckInResult> {
  const id = parseQrPayload(rawOrId);
  if (!id) {
    return { outcome: 'invalid' };
  }

  const client = getSupabaseClient();
  if (!client) {
    return { outcome: 'invalid' };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const persisted = enqueueGateScan(id);
    return persisted ? { outcome: 'queued', id } : { outcome: 'queued', id, storageWarning: true };
  }

  try {
    const { data, error } = await client.rpc('check_in_gate', { p_id: id });
    if (error) {
      if (isAuthError(error as { code?: string; message?: string; status?: number })) {
        return { outcome: 'forbidden', id };
      }
      const persisted = enqueueGateScan(id);
      return persisted ? { outcome: 'queued', id } : { outcome: 'queued', id, storageWarning: true };
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          outcome?: GateCheckInOutcome;
          id?: string | null;
          full_name?: string | null;
          email?: string | null;
          contact_number?: string | null;
          door_checked_in_at?: string | null;
          project_name?: string | null;
          table_number?: number | null;
          seat_number?: number | null;
        }
      | undefined;

    if (!row || !row.outcome) {
      return { outcome: 'not_found' };
    }

    return {
      outcome: row.outcome,
      id: row.id ?? id,
      fullName: row.full_name ?? undefined,
      email: row.email ?? null,
      contactNumber: row.contact_number ?? null,
      doorCheckedInAt: row.door_checked_in_at ?? null,
      projectName: row.project_name ?? null,
      tableNumber: row.table_number ?? null,
      seatNumber: row.seat_number ?? null,
    };
  } catch (err) {
    console.warn('[gateScanner] Network error during check-in, queueing offline:', err);
    const persisted = enqueueGateScan(id);
    return persisted ? { outcome: 'queued', id } : { outcome: 'queued', id, storageWarning: true };
  }
}

let flushing = false;

export interface FlushGateQueueResult {
  syncedCount: number;
  remaining: number;
  forbiddenCount: number;
  droppedCount: number;
}

export async function flushGateQueue(): Promise<FlushGateQueueResult> {
  if (flushing) {
    return { syncedCount: 0, remaining: readQueue().length, forbiddenCount: 0, droppedCount: 0 };
  }
  const client = getSupabaseClient();
  if (!client) {
    return { syncedCount: 0, remaining: readQueue().length, forbiddenCount: 0, droppedCount: 0 };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { syncedCount: 0, remaining: readQueue().length, forbiddenCount: 0, droppedCount: 0 };
  }

  const queue = readQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, remaining: 0, forbiddenCount: 0, droppedCount: 0 };
  }

  flushing = true;
  let syncedCount = 0;
  let forbiddenCount = 0;
  let droppedCount = 0;
  const retryItems: GateQueueItem[] = [];
  const resolvedIds = new Map<string, { outcome: 'synced' | 'dropped'; ts: number }>();

  try {
    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      try {
        const { data, error } = await client.rpc('check_in_gate', { p_id: item.id });
        if (error) {
          console.warn('[gateScanner] Failed to flush queued scan:', error.message);
          if (isAuthError(error as { code?: string; message?: string; status?: number })) {
            forbiddenCount += 1;
            retryItems.push(...queue.slice(i));
            break;
          }
          retryItems.push(item);
          continue;
        }
        const row = (Array.isArray(data) ? data[0] : data) as
          | { outcome?: GateCheckInOutcome }
          | undefined;
        const outcome = row?.outcome;
        if (outcome === 'checked_in' || outcome === 'already_in') {
          syncedCount += 1;
          resolvedIds.set(item.id, { outcome: 'synced', ts: item.ts });
        } else if (outcome === 'forbidden') {
          forbiddenCount += 1;
          retryItems.push(...queue.slice(i));
          break;
        } else {
          droppedCount += 1;
          resolvedIds.set(item.id, { outcome: 'dropped', ts: item.ts });
        }
      } catch (err) {
        console.warn('[gateScanner] Network error flushing queued scan:', err);
        retryItems.push(item);
      }
    }

    // Re-read the live queue so scans appended during async RPCs are preserved
    const latestQueue = readQueue();
    const seenIds = new Set(retryItems.map((item) => item.id));
    const mergedRemaining = [...retryItems];
    for (const liveItem of latestQueue) {
      if (seenIds.has(liveItem.id)) continue;
      const resolved = resolvedIds.get(liveItem.id);
      if (!resolved || (resolved.outcome === 'dropped' && liveItem.ts > resolved.ts)) {
        seenIds.add(liveItem.id);
        mergedRemaining.push(liveItem);
      }
    }
    writeQueue(mergedRemaining);
    return {
      syncedCount,
      remaining: mergedRemaining.length,
      forbiddenCount,
      droppedCount,
    };
  } finally {
    flushing = false;
  }
}

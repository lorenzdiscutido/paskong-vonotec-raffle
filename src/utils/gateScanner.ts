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

function readQueue(): GateQueueItem[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const parsed = JSON.parse(window.localStorage.getItem(GATE_QUEUE_KEY) || '[]');
    return Array.isArray(parsed) ? (parsed as GateQueueItem[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(items: GateQueueItem[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(GATE_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage errors
  }
}

export function getGateQueueCount(): number {
  return readQueue().length;
}

function enqueueGateScan(id: string): void {
  const q = readQueue();
  if (!q.some((item) => item.id === id)) {
    q.push({ id, ts: Date.now() });
    writeQueue(q);
  }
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
    enqueueGateScan(id);
    return { outcome: 'queued', id };
  }

  try {
    const { data, error } = await client.rpc('check_in_gate', { p_id: id });
    if (error) {
      enqueueGateScan(id);
      return { outcome: 'queued', id };
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          outcome?: GateCheckInOutcome;
          id?: string | null;
          full_name?: string | null;
          email?: string | null;
          contact_number?: string | null;
          door_checked_in_at?: string | null;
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
    };
  } catch {
    enqueueGateScan(id);
    return { outcome: 'queued', id };
  }
}

let flushing = false;

export async function flushGateQueue(): Promise<{ syncedCount: number; remaining: number }> {
  if (flushing) return { syncedCount: 0, remaining: readQueue().length };
  const client = getSupabaseClient();
  if (!client) return { syncedCount: 0, remaining: readQueue().length };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { syncedCount: 0, remaining: readQueue().length };
  }

  const queue = readQueue();
  if (queue.length === 0) return { syncedCount: 0, remaining: 0 };

  flushing = true;
  let syncedCount = 0;
  const remaining: GateQueueItem[] = [];

  try {
    for (const item of queue) {
      try {
        const { error } = await client.rpc('check_in_gate', { p_id: item.id });
        if (error) {
          remaining.push(item);
        } else {
          syncedCount += 1;
        }
      } catch {
        remaining.push(item);
      }
    }
    writeQueue(remaining);
  } finally {
    flushing = false;
  }

  return { syncedCount, remaining: remaining.length };
}

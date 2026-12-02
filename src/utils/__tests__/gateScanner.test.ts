import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import * as supabaseClientModule from '../supabaseClient';
import {
  checkInGate,
  flushGateQueue,
  formatQrPayload,
  getGateQueueCount,
  parseQrPayload,
} from '../gateScanner';

function createStorageMock(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('gateScanner', () => {
  it('formats and parses PV2026 QR pass payloads and raw UUIDs', () => {
    const id = '123e4567-e89b-12d3-a456-426614174000';
    const payload = formatQrPayload(id);
    expect(payload).toBe(`PV2026:${id}`);
    expect(parseQrPayload(payload)).toBe(id);
    expect(parseQrPayload(`  pv2026:${id.toUpperCase()}  `)).toBe(id);
    expect(parseQrPayload(id)).toBe(id);
  });

  it('rejects empty or invalid QR payloads', () => {
    expect(parseQrPayload('')).toBeNull();
    expect(parseQrPayload('PV2026:not-a-uuid')).toBeNull();
    expect(parseQrPayload('https://example.com')).toBeNull();
  });

  it('returns forbidden without queueing on auth errors, queues offline scans, and flushes valid outcomes', async () => {
    const storage = createStorageMock();
    vi.stubGlobal('window', { localStorage: storage });
    vi.stubGlobal('navigator', { onLine: true });

    const fakeClient = createClient(
      'https://example.supabase.co',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.placeholder'
    );
    const rpcSpy = vi.spyOn(fakeClient, 'rpc');
    vi.spyOn(supabaseClientModule, 'getSupabaseClient').mockReturnValue(fakeClient);

    const id1 = '123e4567-e89b-12d3-a456-426614174001';
    const id2 = '123e4567-e89b-12d3-a456-426614174002';

    // Auth error should return 'forbidden' and NOT enqueue
    rpcSpy.mockResolvedValueOnce({
      data: null,
      error: {
        code: '42501',
        message: 'permission denied',
        details: '',
        hint: '',
        name: 'PostgrestError',
        toJSON: () => ({
          code: '42501',
          message: 'permission denied',
          details: '',
          hint: '',
          name: 'PostgrestError',
        }),
      },
      count: null,
      status: 403,
      statusText: 'Forbidden',
      success: false,
    });
    const authRes = await checkInGate(`PV2026:${id1}`);
    expect(authRes).toEqual({ outcome: 'forbidden', id: id1 });
    expect(getGateQueueCount()).toBe(0);

    // Offline scan should enqueue
    vi.stubGlobal('navigator', { onLine: false });
    const offlineRes1 = await checkInGate(`PV2026:${id1}`);
    const offlineRes2 = await checkInGate(`PV2026:${id2}`);
    expect(offlineRes1).toEqual({ outcome: 'queued', id: id1 });
    expect(offlineRes2).toEqual({ outcome: 'queued', id: id2 });
    expect(getGateQueueCount()).toBe(2);

    // Flush online: id1 succeeds ('checked_in'), id2 returns 'forbidden' and stays queued
    vi.stubGlobal('navigator', { onLine: true });
    rpcSpy
      .mockResolvedValueOnce({
        data: [{ outcome: 'checked_in', id: id1, full_name: 'Guest 1' }],
        error: null,
        count: null,
        status: 200,
        statusText: 'OK',
        success: true,
      })
      .mockResolvedValueOnce({
        data: [{ outcome: 'forbidden' }],
        error: null,
        count: null,
        status: 200,
        statusText: 'OK',
        success: true,
      });

    const flushed = await flushGateQueue();
    expect(flushed).toEqual({
      syncedCount: 1,
      remaining: 1,
      forbiddenCount: 1,
      droppedCount: 0,
    });
    expect(getGateQueueCount()).toBe(1);

    // Online scan maps project & table seating fields from check_in_gate
    rpcSpy.mockResolvedValueOnce({
      data: [
        {
          outcome: 'checked_in',
          id: id2,
          full_name: 'Guest 2',
          project_name: 'Project Alpha',
          table_number: 3,
          seat_number: 4,
        },
      ],
      error: null,
      count: null,
      status: 200,
      statusText: 'OK',
      success: true,
    });
    const onlineRes = await checkInGate(`PV2026:${id2}`);
    expect(onlineRes).toMatchObject({
      outcome: 'checked_in',
      id: id2,
      fullName: 'Guest 2',
      projectName: 'Project Alpha',
      tableNumber: 3,
      seatNumber: 4,
    });
  });
});

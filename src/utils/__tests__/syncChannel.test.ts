import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient, REALTIME_SUBSCRIBE_STATES } from '@supabase/supabase-js';
import * as supabaseClientModule from '../supabaseClient';
import { createWishSyncChannel, SyncMessage } from '../syncChannel';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('syncChannel', () => {
  it('returns safe no-op stubs when BroadcastChannel is unavailable', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const ch = createWishSyncChannel(() => {});
    expect(() => ch.post({ type: 'REQUEST_STATE' })).not.toThrow();
    expect(() => ch.close()).not.toThrow();
  });

  it('forwards valid messages, closes cleanly, and warns when postMessage fails', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const postSpy = vi.fn();
    const closeSpy = vi.fn();

    const instances: MockBroadcastChannel[] = [];
    class MockBroadcastChannel {
      onmessage: ((event: MessageEvent<SyncMessage>) => void) | null = null;
      postMessage = postSpy;
      close = closeSpy;
      constructor() {
        instances.push(this);
      }
    }

    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);

    const received: SyncMessage[] = [];
    const ch = createWishSyncChannel((msg) => received.push(msg));

    const instance = instances[0];
    expect(instance).toBeDefined();
    instance?.onmessage?.({ data: { type: 'CMD_SKIP_RACE' } } as MessageEvent<SyncMessage>);
    expect(received).toEqual([{ type: 'CMD_SKIP_RACE' }]);

    ch.post({ type: 'REQUEST_STATE' });
    expect(postSpy).toHaveBeenCalledWith({ type: 'REQUEST_STATE' });

    postSpy.mockImplementationOnce(() => {
      throw new Error('Channel closed');
    });
    ch.post({ type: 'CMD_ADVANCE_REVEAL' });
    expect(warnSpy).toHaveBeenCalledOnce();

    ch.close();
    expect(closeSpy).toHaveBeenCalledOnce();
  });

  it('multiplexes the shared Supabase Realtime channel across coexisting consumers until the last closes', () => {
    vi.stubGlobal('BroadcastChannel', undefined);

    const fakeClient = createClient(
      'https://example.supabase.co',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.placeholder'
    );
    const fakeChannel = fakeClient.channel('test_remote_hub');
    let broadcastHandler: ((envelope: { payload?: SyncMessage }) => void) | undefined;

    vi.spyOn(fakeChannel, 'on').mockImplementation((...args: unknown[]) => {
      const cb = args[2];
      if (typeof cb === 'function') {
        broadcastHandler = cb as (envelope: { payload?: SyncMessage }) => void;
      }
      return fakeChannel;
    });
    vi.spyOn(fakeChannel, 'subscribe').mockImplementation((cb) => {
      cb?.(REALTIME_SUBSCRIBE_STATES.SUBSCRIBED, undefined);
      return fakeChannel;
    });
    const sendSpy = vi.spyOn(fakeChannel, 'send').mockResolvedValue('ok');
    const channelSpy = vi.spyOn(fakeClient, 'channel').mockReturnValue(fakeChannel);
    const removeChannelSpy = vi.spyOn(fakeClient, 'removeChannel').mockResolvedValue('ok');
    vi.spyOn(supabaseClientModule, 'getSupabaseClient').mockReturnValue(fakeClient);

    const receivedA: SyncMessage[] = [];
    const receivedB: SyncMessage[] = [];
    const chA = createWishSyncChannel((msg) => receivedA.push(msg));
    const chB = createWishSyncChannel((msg) => receivedB.push(msg));

    expect(channelSpy).toHaveBeenCalledTimes(1);

    broadcastHandler?.({ payload: { type: 'CMD_SKIP_RACE' } });
    expect(receivedA).toEqual([{ type: 'CMD_SKIP_RACE' }]);
    expect(receivedB).toEqual([{ type: 'CMD_SKIP_RACE' }]);

    chA.close();
    expect(removeChannelSpy).not.toHaveBeenCalled();

    chB.post({ type: 'PROJECTOR_HEARTBEAT', senderId: 'proj-1' });
    expect(sendSpy).toHaveBeenCalledWith({
      type: 'broadcast',
      event: 'sync',
      payload: { type: 'PROJECTOR_HEARTBEAT', senderId: 'proj-1' },
    });

    chB.post({ type: 'CMD_ADVANCE_REVEAL' });
    expect(sendSpy).toHaveBeenCalledWith({
      type: 'broadcast',
      event: 'sync',
      payload: { type: 'CMD_ADVANCE_REVEAL' },
    });

    broadcastHandler?.({ payload: { type: 'REQUEST_STATE' } });
    expect(receivedA).toHaveLength(1);
    expect(receivedB).toHaveLength(2);

    chB.close();
    expect(removeChannelSpy).toHaveBeenCalledTimes(1);
    expect(removeChannelSpy).toHaveBeenCalledWith(fakeChannel);
  });
});

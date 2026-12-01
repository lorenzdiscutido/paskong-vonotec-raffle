import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { Participant, PullResult, RaffleSettings, WishStage } from '../types/raffle';
import { getSupabaseClient } from './supabaseClient';

export const WISH_SYNC_CHANNEL = 'celestia_wish_sync_v2';
export const REMOTE_SYNC_CHANNEL = 'vonotec_raffle_remote_v1';

interface RemoteHub {
  channel: RealtimeChannel;
  listeners: Set<(msg: SyncMessage) => void>;
  subscribed: boolean;
  pendingInitialRequest: boolean;
}

const remoteHubs = new WeakMap<SupabaseClient, RemoteHub>();

function getOrCreateRemoteHub(supabase: SupabaseClient): RemoteHub {
  const existing = remoteHubs.get(supabase);
  if (existing) return existing;

  const listeners = new Set<(msg: SyncMessage) => void>();
  const hub: RemoteHub = {
    channel: supabase.channel(REMOTE_SYNC_CHANNEL, {
      config: { broadcast: { self: false } },
    }),
    listeners,
    subscribed: false,
    pendingInitialRequest: false,
  };

  hub.channel
    .on('broadcast', { event: 'sync' }, (envelope) => {
      const payload = envelope?.payload as SyncMessage | undefined;
      if (payload && typeof payload.type === 'string') {
        for (const listener of hub.listeners) {
          listener(payload);
        }
      }
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        hub.subscribed = true;
        if (hub.pendingInitialRequest) {
          hub.pendingInitialRequest = false;
          void hub.channel.send({
            type: 'broadcast',
            event: 'sync',
            payload: { type: 'REQUEST_STATE' } satisfies SyncMessage,
          });
        }
      }
    });

  remoteHubs.set(supabase, hub);
  return hub;
}

export interface SyncStateSnapshot {
  stage: WishStage;
  currentBatch: PullResult[];
  revealIndex: number;
  wishCaption: string;
  activeCount: number;
  participants: Participant[];
  history: PullResult[];
  settings: RaffleSettings;
  dataVersion?: number;
}

export type SyncMessage =
  | { type: 'REQUEST_STATE' }
  | { type: 'STATE_SNAPSHOT'; payload: SyncStateSnapshot }
  | { type: 'STAGE_CAPTION'; wishCaption: string }
  | { type: 'PROJECTOR_HEARTBEAT'; senderId?: string }
  | { type: 'PROJECTOR_RELEASE'; senderId?: string }
  | { type: 'CMD_START_RACE'; count: number }
  | { type: 'CMD_SKIP_RACE' }
  | { type: 'CMD_ADVANCE_REVEAL' }
  | { type: 'CMD_SKIP_TO_END' }
  | { type: 'CMD_CLOSE_SUMMARY' }
  | { type: 'CMD_MARK_ABSENT'; pullId: string }
  | { type: 'CMD_RERACE_ABSENT'; pullId: string }
  | {
      type: 'CMD_UPDATE_DATA';
      participants?: Participant[];
      history?: PullResult[];
      settings?: RaffleSettings;
      dataVersion?: number;
    };

export function createWishSyncChannel(onMessage: (msg: SyncMessage) => void): {
  post: (msg: SyncMessage) => void;
  close: () => void;
} {
  const localChannel =
    typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(WISH_SYNC_CHANNEL) : null;

  if (localChannel) {
    localChannel.onmessage = (event: MessageEvent<SyncMessage>) => {
      if (event.data && typeof event.data.type === 'string') {
        onMessage(event.data);
      }
    };
  }

  // Bridge cross-device remote control via shared ref-counted Supabase Realtime hub when configured
  const supabase = getSupabaseClient();
  const listener = (msg: SyncMessage) => onMessage(msg);
  const remoteHub = supabase ? getOrCreateRemoteHub(supabase) : null;
  if (remoteHub) {
    remoteHub.listeners.add(listener);
  }

  return {
    post: (msg: SyncMessage) => {
      if (localChannel) {
        try {
          localChannel.postMessage(msg);
        } catch (err) {
          console.warn('[syncChannel] Failed to post message:', err);
        }
      }

      // Relay all state, commands, and projector arbitration across both local and remote channels
      if (remoteHub) {
        if (remoteHub.subscribed) {
          void remoteHub.channel.send({
            type: 'broadcast',
            event: 'sync',
            payload: msg,
          });
        } else if (msg.type === 'REQUEST_STATE') {
          remoteHub.pendingInitialRequest = true;
        }
      }
    },
    close: () => {
      localChannel?.close();
      if (supabase && remoteHub) {
        remoteHub.listeners.delete(listener);
        if (remoteHub.listeners.size === 0) {
          remoteHubs.delete(supabase);
          void supabase.removeChannel(remoteHub.channel);
        }
      }
    },
  };
}

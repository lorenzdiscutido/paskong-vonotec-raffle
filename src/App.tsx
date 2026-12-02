import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Flag,
  Maximize2,
  MonitorUp,
  Plus,
  Settings2,
  Trophy,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Participant, PullResult, RaffleSettings, WishStage } from './types/raffle';
import { DEFAULT_PARTICIPANTS, DEFAULT_SETTINGS } from './data/defaults';
import { createId } from './utils/rng';
import { RappellerState } from './utils/raceEngine';
import { wishSound } from './utils/soundEngine';
import { STORAGE_KEYS, loadFromStorage, saveToStorage } from './utils/storage';
import { SyncMessage, createWishSyncChannel } from './utils/syncChannel';
import { ClimbDurationInput } from './components/ClimbDurationInput';
import { WinnerCountInput } from './components/WinnerCountInput';
import { RegistrationMobileView } from './components/RegistrationMobileView';
import { isSupabaseConfigured } from './utils/supabaseClient';
import {
  fetchRegistrations,
  mergeRegistrationsIntoParticipants,
  subscribeToRegistrations,
} from './utils/registrationService';

const SummitRaceCanvas = lazy(() =>
  import('./components/SummitRaceCanvas').then((m) => ({ default: m.SummitRaceCanvas }))
);
const SplashRevealOverlay = lazy(() =>
  import('./components/SplashRevealOverlay').then((m) => ({ default: m.SplashRevealOverlay }))
);
const ManageModal = lazy(() =>
  import('./components/ManageModal').then((m) => ({ default: m.ManageModal }))
);
const HostControllerView = lazy(() =>
  import('./components/HostControllerView').then((m) => ({ default: m.HostControllerView }))
);
const RegistrationKioskView = lazy(() =>
  import('./components/RegistrationKioskView').then((m) => ({ default: m.RegistrationKioskView }))
);
const GateScannerView = lazy(() =>
  import('./components/GateScannerView').then((m) => ({ default: m.GateScannerView }))
);
const AdminPortal = lazy(() =>
  import('./components/AdminPortal').then((m) => ({ default: m.AdminPortal }))
);
const AdminAuthGate = lazy(() =>
  import('./components/AdminAuthGate').then((m) => ({ default: m.AdminAuthGate }))
);

function RouteLoadingFallback() {
  return (
    <div className="min-h-dvh w-full bg-slate-950 text-slate-200 flex items-center justify-center p-6">
      <div className="text-xs font-semibold tracking-widest uppercase text-amber-300 animate-pulse">
        Loading Paskong Vonotec...
      </div>
    </div>
  );
}

type ViewMode = 'admin' | 'stage' | 'controller' | 'projector' | 'kiosk' | 'scanner' | 'register';

function getViewMode(): ViewMode | null {
  if (typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get('view');
  if (
    v === 'admin' ||
    v === 'stage' ||
    v === 'controller' ||
    v === 'projector' ||
    v === 'kiosk' ||
    v === 'scanner' ||
    v === 'register'
  ) {
    return v;
  }
  return null;
}

export function App() {
  const viewMode = useMemo(() => getViewMode(), []);

  if (viewMode === 'controller') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <AdminAuthGate
          title="Host Remote Controller"
          subtitle="Sign in with your organizer account to control the live raffle stage."
        >
          <HostControllerView />
        </AdminAuthGate>
      </Suspense>
    );
  }
  if (viewMode === 'kiosk') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <AdminAuthGate
          title="Usher Check-In Kiosk"
          subtitle="Sign in with your organizer account to check in walk-in guests."
        >
          <RegistrationKioskView />
        </AdminAuthGate>
      </Suspense>
    );
  }
  if (viewMode === 'scanner') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <AdminAuthGate
          title="Door QR Gate Scanner"
          subtitle="Sign in with your organizer account to scan guest QR passes at the entrance."
        >
          <GateScannerView />
        </AdminAuthGate>
      </Suspense>
    );
  }
  if (viewMode === 'projector') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <AdminAuthGate
          title="Clean Projector Display"
          subtitle="Sign in once to unlock the synchronized projector feed."
        >
          <MainStageApp isProjector />
        </AdminAuthGate>
      </Suspense>
    );
  }
  if (viewMode === 'admin' || viewMode === 'stage') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <AdminAuthGate
          title="Paskong Vonotec Organizer Portal"
          subtitle="Sign in with your organizer account to manage check-ins, scan passes, and run the raffle stage."
        >
          <AdminPortal renderStage={() => <MainStageApp isProjector={false} embeddedInPortal />} />
        </AdminAuthGate>
      </Suspense>
    );
  }

  return <RegistrationMobileView />;
}

const DEFAULT_DEMO_IDS = new Set(DEFAULT_PARTICIPANTS.map((p) => p.id));

function MainStageApp({
  isProjector,
  embeddedInPortal = false,
}: {
  isProjector: boolean;
  embeddedInPortal?: boolean;
}) {
  const [participants, setParticipants] = useState<Participant[]>(() => {
    const fallback = isSupabaseConfigured() ? [] : DEFAULT_PARTICIPANTS;
    const loaded = loadFromStorage(STORAGE_KEYS.participants, fallback);
    if (isSupabaseConfigured() && loaded.length > 0 && loaded.every((p) => DEFAULT_DEMO_IDS.has(p.id))) {
      return [];
    }
    return loaded;
  });
  const [history, setHistory] = useState<PullResult[]>(() =>
    loadFromStorage(STORAGE_KEYS.history, [])
  );
  const [settings, setSettings] = useState<RaffleSettings>(() => {
    const loaded = loadFromStorage(STORAGE_KEYS.settings, DEFAULT_SETTINGS);
    if (
      !loaded.eventTitle ||
      loaded.eventTitle === 'Holiday Skyscraper Rappelling Race' ||
      loaded.eventTitle === 'Skyscraper Rappelling Race' ||
      loaded.eventTitle === 'Celestia Wish'
    ) {
      return {
        ...loaded,
        eventTitle: DEFAULT_SETTINGS.eventTitle,
        eventSubtitle: DEFAULT_SETTINGS.eventSubtitle,
      };
    }
    return {
      ...DEFAULT_SETTINGS,
      ...loaded,
    };
  });

  // Active race & winner spotlight state
  const [stage, setStage] = useState<WishStage>('idle');
  const [winnerCount, setWinnerCount] = useState(1);
  const [targetWinnerCount, setTargetWinnerCount] = useState(1);
  const [currentBatch, setCurrentBatch] = useState<PullResult[]>([]);
  const [revealIndex, setRevealIndex] = useState(0);
  const [sequenceKey, setSequenceKey] = useState(0);
  const stageRootRef = useRef<HTMLDivElement | null>(null);
  const [skipNonce, setSkipNonce] = useState(0);
  const [wishCaption, setWishCaption] = useState('');

  // Modal & alert state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'participants' | 'history' | 'settings'>('participants');
  const [alertBanner, setAlertBanner] = useState<string | null>(null);
  const [externalProjectorActive, setExternalProjectorActive] = useState(false);
  const [remoteProjectorStage, setRemoteProjectorStage] = useState<WishStage>('idle');

  const syncRef = useRef<ReturnType<typeof createWishSyncChannel> | null>(null);
  const completedSeqRef = useRef(-1);
  const externalProjectorSeenRef = useRef(0);
  const projectorInstanceIdRef = useRef(createId());
  const dataVersionRef = useRef(0);
  const lastLocalEditAtRef = useRef(0);
  const dataStateRef = useRef({ participants, history, settings });
  useEffect(() => {
    dataStateRef.current = { participants, history, settings };
  }, [participants, history, settings]);
  const reRaceSlotRef = useRef<{
    replacePullId: string;
    returnToSummary: boolean;
    prevBatch: PullResult[];
  } | null>(null);
  const returnToSummaryAfterSingleRef = useRef(false);

  const persistWithQuotaGuard = useCallback(<T,>(key: string, value: T) => {
    const res = saveToStorage(key, value);
    if (res.quotaExceeded) {
      setAlertBanner('Browser storage is full — export Winners CSV or clear older history.');
    }
  }, []);

  useEffect(() => {
    persistWithQuotaGuard(STORAGE_KEYS.participants, participants);
  }, [participants, persistWithQuotaGuard]);

  useEffect(() => {
    persistWithQuotaGuard(STORAGE_KEYS.history, history);
  }, [history, persistWithQuotaGuard]);

  useEffect(() => {
    persistWithQuotaGuard(STORAGE_KEYS.settings, settings);
    wishSound.enabled = settings.soundEnabled;
  }, [settings, persistWithQuotaGuard]);

  // Cross-tab backup listener
  useEffect(() => {
    const handleStorageEvent = (e: StorageEvent) => {
      if (!e.newValue) return;
      try {
        const parsed: unknown = JSON.parse(e.newValue);
        if (e.key === STORAGE_KEYS.participants && Array.isArray(parsed)) {
          setParticipants(parsed as Participant[]);
        } else if (e.key === STORAGE_KEYS.history && Array.isArray(parsed)) {
          setHistory(parsed as PullResult[]);
        } else if (
          e.key === STORAGE_KEYS.settings &&
          parsed &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed)
        ) {
          setSettings({ ...DEFAULT_SETTINGS, ...(parsed as Partial<RaffleSettings>) });
        }
      } catch (err) {
        console.warn('[storage] Ignored malformed cross-tab write:', err);
      }
    };
    window.addEventListener('storage', handleStorageEvent);
    return () => window.removeEventListener('storage', handleStorageEvent);
  }, []);

  // Auto-sync live Supabase venue registrations into the active pool while idle
  useEffect(() => {
    if (!isSupabaseConfigured() || stage !== 'idle') return;
    let cancelled = false;

    const syncCloud = async () => {
      const { records, error } = await fetchRegistrations();
      if (cancelled || error) return;
      const verifiedOnly = settings.rafflePoolMode !== 'all_registered';
      setParticipants((prev) => {
        const { merged, addedCount, removedCount, updatedCount } = mergeRegistrationsIntoParticipants(
          prev,
          records,
          { verifiedOnly }
        );
        return addedCount > 0 || removedCount > 0 || updatedCount > 0 ? merged : prev;
      });
    };

    void syncCloud();
    const unsubscribe = subscribeToRegistrations(() => {
      void syncCloud();
    });
    const pollTimer = window.setInterval(() => {
      void syncCloud();
    }, 10000);

    return () => {
      cancelled = true;
      unsubscribe();
      window.clearInterval(pollTimer);
    };
  }, [stage, settings.rafflePoolMode]);

  const eligibleParticipants = useMemo(
    () => participants.filter((p) => p.active && p.weight > 0),
    [participants]
  );

  const cloudRegisteredCount = useMemo(
    () => eligibleParticipants.filter((p) => p.id.startsWith('reg_')).length,
    [eligibleParticipants]
  );

  const hasWeightedEntries = useMemo(
    () => eligibleParticipants.some((p) => p.weight > 1),
    [eligibleParticipants]
  );

  const openModalWithTab = useCallback(
    (tab: 'participants' | 'history' | 'settings') => {
      if (isProjector) return;
      wishSound.playUiClick();
      setModalTab(tab);
      setModalOpen(true);
    },
    [isProjector]
  );

  const triggerRace = useCallback(
    (requestedCount: number) => {
      if (stage !== 'idle') return;
      if (eligibleParticipants.length === 0) {
        setAlertBanner('No active rappellers left! Paste names or upload a CSV list.');
        if (!isProjector) openModalWithTab('participants');
        return;
      }

      const clampedCount = Math.max(1, Math.min(requestedCount, eligibleParticipants.length));
      setAlertBanner(null);
      setTargetWinnerCount(clampedCount);
      setSequenceKey((k) => k + 1);
      setStage('racing');
    },
    [stage, eligibleParticipants.length, isProjector, openModalWithTab]
  );

  const handleRaceComplete = useCallback(
    (finishedRappellers: RappellerState[]) => {
      if (completedSeqRef.current === sequenceKey) return;
      completedSeqRef.current = sequenceKey;

      const winCount = Math.min(finishedRappellers.length, targetWinnerCount);
      if (winCount === 0) {
        reRaceSlotRef.current = null;
        returnToSummaryAfterSingleRef.current = false;
        setStage('idle');
        return;
      }

      const trimmedRound = settings.currentRoundLabel.trim() || undefined;
      const results: PullResult[] = [];
      const winnerIds = new Set<string>();

      for (let i = 0; i < winCount; i++) {
        const rappeller = finishedRappellers[i];
        winnerIds.add(rappeller.participant.id);
        results.push({
          id: createId(),
          participant: {
            ...rappeller.participant,
            active: settings.removeWinnerOnDraw ? false : rappeller.participant.active,
          },
          timestamp: Date.now() + i,
          status: 'won',
          finishRank: rappeller.finishRank ?? i + 1,
          finishTimeSeconds: rappeller.finishTime,
          roundLabel: trimmedRound,
        });
      }

      if (settings.removeWinnerOnDraw) {
        setParticipants((prev) =>
          prev.map((p) => (winnerIds.has(p.id) ? { ...p, active: false } : p))
        );
      }

      const slot = reRaceSlotRef.current;
      reRaceSlotRef.current = null;

      if (slot && results.length === 1) {
        const replaceIdx = slot.prevBatch.findIndex((item) => item.id === slot.replacePullId);
        if (replaceIdx >= 0) {
          const replacement: PullResult = {
            ...results[0],
            finishRank: slot.prevBatch[replaceIdx].finishRank,
          };
          const patchedBatch = slot.prevBatch.map((item, idx) =>
            idx === replaceIdx ? replacement : item
          );
          setHistory((prev) => [replacement, ...prev]);
          setCurrentBatch(patchedBatch);
          setRevealIndex(replaceIdx);
          returnToSummaryAfterSingleRef.current = slot.returnToSummary;
          wishSound.playSummitVictory(settings.theme === 'christmas');
          setStage('reveal_single');
          return;
        }
      }

      setHistory((prev) => [...results, ...prev]);
      returnToSummaryAfterSingleRef.current = false;
      setCurrentBatch(results);
      setRevealIndex(0);
      wishSound.playSummitVictory(settings.theme === 'christmas');
      setStage('reveal_single');
    },
    [
      sequenceKey,
      targetWinnerCount,
      settings.removeWinnerOnDraw,
      settings.theme,
      settings.currentRoundLabel,
    ]
  );

  const handleSkipRace = useCallback(() => {
    if (stage !== 'racing') return;
    wishSound.playUiClick();
    setSkipNonce((n) => n + 1);
  }, [stage]);

  const handleAdvanceSingle = useCallback(() => {
    wishSound.playUiClick();
    if (returnToSummaryAfterSingleRef.current) {
      returnToSummaryAfterSingleRef.current = false;
      setStage('summary_multi');
      return;
    }
    if (revealIndex + 1 < currentBatch.length) {
      setRevealIndex((i) => i + 1);
    } else if (currentBatch.length > 1) {
      setStage('summary_multi');
    } else {
      setStage('idle');
    }
  }, [revealIndex, currentBatch.length]);

  const handleSkipRevealToEnd = useCallback(() => {
    wishSound.playUiClick();
    returnToSummaryAfterSingleRef.current = false;
    if (currentBatch.length > 1) {
      setStage('summary_multi');
    } else {
      setStage('idle');
    }
  }, [currentBatch.length]);

  const handleMarkAbsent = useCallback(
    (pullId: string) => {
      wishSound.playUiClick();
      const target = currentBatch.find((item) => item.id === pullId);
      if (!target || target.status === 'absent') return;

      setCurrentBatch((prev) =>
        prev.map((item) => (item.id === pullId ? { ...item, status: 'absent' } : item))
      );
      setHistory((prev) =>
        prev.map((item) => (item.id === pullId ? { ...item, status: 'absent' } : item))
      );
    },
    [currentBatch]
  );

  const handleReRaceAbsent = useCallback(
    (pullId: string) => {
      if (stage === 'racing') return;
      const target = currentBatch.find((item) => item.id === pullId);
      if (!target) return;

      const updatedBatch = currentBatch.map((item) =>
        item.id === pullId ? { ...item, status: 'absent' as const } : item
      );
      if (target.status !== 'absent') {
        setCurrentBatch(updatedBatch);
        setHistory((prev) =>
          prev.map((item) => (item.id === pullId ? { ...item, status: 'absent' } : item))
        );
      }

      if (eligibleParticipants.length === 0) {
        setAlertBanner('No active rappellers left to run a replacement race!');
        setStage('idle');
        if (!isProjector) openModalWithTab('participants');
        return;
      }

      wishSound.playUiClick();

      reRaceSlotRef.current =
        updatedBatch.length > 1
          ? {
              replacePullId: pullId,
              returnToSummary: stage === 'summary_multi',
              prevBatch: updatedBatch,
            }
          : null;
      returnToSummaryAfterSingleRef.current = false;

      setTargetWinnerCount(1);
      setSequenceKey((k) => k + 1);
      setStage('racing');
    },
    [currentBatch, stage, eligibleParticipants.length, isProjector, openModalWithTab]
  );

  // Escape skips live race (Spacebar intentionally excluded to prevent accidental skips)
  useEffect(() => {
    if (stage !== 'racing') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (stageRootRef.current && stageRootRef.current.getClientRects().length === 0) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        handleSkipRace();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, handleSkipRace]);

  const latestRef = useRef({
    stage,
    currentBatch,
    revealIndex,
    wishCaption,
    activeCount: eligibleParticipants.length,
    participants,
    history,
    settings,
    triggerRace,
    handleSkipRace,
    handleAdvanceSingle,
    handleSkipRevealToEnd,
    handleMarkAbsent,
    handleReRaceAbsent,
  });

  useEffect(() => {
    latestRef.current = {
      stage,
      currentBatch,
      revealIndex,
      wishCaption,
      activeCount: eligibleParticipants.length,
      participants,
      history,
      settings,
      triggerRace,
      handleSkipRace,
      handleAdvanceSingle,
      handleSkipRevealToEnd,
      handleMarkAbsent,
      handleReRaceAbsent,
    };
  });

  const postSnapshot = useCallback(() => {
    if (!isProjector && Date.now() - externalProjectorSeenRef.current < 5000) {
      return;
    }
    const cur = latestRef.current;
    syncRef.current?.post({
      type: 'STATE_SNAPSHOT',
      payload: {
        stage: cur.stage,
        currentBatch: cur.currentBatch,
        revealIndex: cur.revealIndex,
        wishCaption: cur.wishCaption,
        activeCount: cur.activeCount,
        participants: cur.participants,
        history: cur.history,
        settings: cur.settings,
        dataVersion: dataVersionRef.current,
      },
    });
  }, [isProjector]);

  useEffect(() => {
    const instanceId = projectorInstanceIdRef.current;
    const channel = createWishSyncChannel((msg: SyncMessage) => {
      if (msg.type === 'PROJECTOR_HEARTBEAT') {
        if (msg.senderId && msg.senderId === instanceId) return;
        if (!isProjector) {
          const wasActive = externalProjectorSeenRef.current > 0;
          externalProjectorSeenRef.current = Date.now();
          setExternalProjectorActive(true);
          if (!wasActive) {
            channel.post({ type: 'REQUEST_STATE' });
          }
        }
        return;
      }
      if (msg.type === 'PROJECTOR_RELEASE') {
        if (msg.senderId && msg.senderId === instanceId) return;
        if (!isProjector) {
          externalProjectorSeenRef.current = 0;
          setExternalProjectorActive(false);
          setRemoteProjectorStage('idle');
        }
        return;
      }

      const yieldedToProjector =
        !isProjector && Date.now() - externalProjectorSeenRef.current < 5000;
      const cur = latestRef.current;
      switch (msg.type) {
        case 'STAGE_CAPTION':
          if (yieldedToProjector) {
            setWishCaption((prev) => (prev === msg.wishCaption ? prev : msg.wishCaption));
          }
          break;
        case 'STATE_SNAPSHOT':
          if (yieldedToProjector) {
            const snap = msg.payload;
            setRemoteProjectorStage((prev) => (prev === snap.stage ? prev : snap.stage));
            setCurrentBatch((prev) =>
              JSON.stringify(prev) === JSON.stringify(snap.currentBatch) ? prev : snap.currentBatch
            );
            setRevealIndex((prev) => (prev === snap.revealIndex ? prev : snap.revealIndex));
            setWishCaption((prev) => (prev === snap.wishCaption ? prev : snap.wishCaption));

            const snapVer = snap.dataVersion ?? 0;
            const canApplyData =
              Date.now() - lastLocalEditAtRef.current > 1500 &&
              (snapVer === 0 || snapVer >= lastLocalEditAtRef.current);
            if (canApplyData) {
              const curData = dataStateRef.current;
              if (JSON.stringify(curData.participants) !== JSON.stringify(snap.participants)) {
                dataStateRef.current.participants = snap.participants;
                setParticipants(snap.participants);
              }
              if (JSON.stringify(curData.history) !== JSON.stringify(snap.history)) {
                dataStateRef.current.history = snap.history;
                setHistory(snap.history);
              }
              if (JSON.stringify(curData.settings) !== JSON.stringify(snap.settings)) {
                dataStateRef.current.settings = snap.settings;
                setSettings(snap.settings);
              }
            }
          }
          break;
        case 'REQUEST_STATE':
          if (!yieldedToProjector) postSnapshot();
          break;
        case 'CMD_START_RACE':
          if (!yieldedToProjector) cur.triggerRace(msg.count);
          break;
        case 'CMD_SKIP_RACE':
          if (!yieldedToProjector) cur.handleSkipRace();
          break;
        case 'CMD_ADVANCE_REVEAL':
          if (!yieldedToProjector) cur.handleAdvanceSingle();
          break;
        case 'CMD_SKIP_TO_END':
          if (!yieldedToProjector) cur.handleSkipRevealToEnd();
          break;
        case 'CMD_CLOSE_SUMMARY':
          if (!yieldedToProjector) {
            wishSound.playUiClick();
            setStage('idle');
          }
          break;
        case 'CMD_MARK_ABSENT':
          if (!yieldedToProjector) cur.handleMarkAbsent(msg.pullId);
          break;
        case 'CMD_RERACE_ABSENT':
          if (!yieldedToProjector) cur.handleReRaceAbsent(msg.pullId);
          break;
        case 'CMD_UPDATE_DATA':
          dataVersionRef.current = Math.max(
            dataVersionRef.current + 1,
            msg.dataVersion ?? Date.now()
          );
          if (msg.participants) setParticipants(msg.participants);
          if (msg.history) setHistory(msg.history);
          if (msg.settings) setSettings(msg.settings);
          break;
      }
    });

    syncRef.current = channel;

    let heartbeatId: number | undefined;
    let expiryId: number | undefined;
    const handleBeforeUnload = () => {
      if (isProjector) {
        channel.post({ type: 'PROJECTOR_RELEASE', senderId: instanceId });
      }
    };

    if (isProjector) {
      channel.post({ type: 'PROJECTOR_HEARTBEAT', senderId: instanceId });
      heartbeatId = window.setInterval(() => {
        channel.post({ type: 'PROJECTOR_HEARTBEAT', senderId: instanceId });
      }, 2000);
      window.addEventListener('beforeunload', handleBeforeUnload);
    } else {
      expiryId = window.setInterval(() => {
        if (
          externalProjectorSeenRef.current > 0 &&
          Date.now() - externalProjectorSeenRef.current >= 5000
        ) {
          externalProjectorSeenRef.current = 0;
          setExternalProjectorActive(false);
          setRemoteProjectorStage('idle');
        }
      }, 2500);
    }

    return () => {
      if (heartbeatId !== undefined) window.clearInterval(heartbeatId);
      if (expiryId !== undefined) window.clearInterval(expiryId);
      if (isProjector) {
        window.removeEventListener('beforeunload', handleBeforeUnload);
        channel.post({ type: 'PROJECTOR_RELEASE', senderId: instanceId });
      }
      channel.close();
      syncRef.current = null;
    };
  }, [postSnapshot, isProjector]);

  useEffect(() => {
    dataVersionRef.current = Math.max(dataVersionRef.current + 1, Date.now());
  }, [participants, history, settings]);

  useEffect(() => {
    postSnapshot();
  }, [stage, currentBatch, revealIndex, participants, history, settings, postSnapshot]);

  useEffect(() => {
    if (!isProjector && Date.now() - externalProjectorSeenRef.current < 5000) return;
    syncRef.current?.post({ type: 'STAGE_CAPTION', wishCaption });
  }, [wishCaption, isProjector]);

  const broadcastAdminDataUpdate = useCallback(
    (patch: {
      participants?: Participant[];
      history?: PullResult[];
      settings?: RaffleSettings;
    }) => {
      const version = Math.max(dataVersionRef.current + 1, lastLocalEditAtRef.current + 1, Date.now());
      lastLocalEditAtRef.current = version;
      dataVersionRef.current = version;
      if (!isProjector && Date.now() - externalProjectorSeenRef.current < 5000) {
        syncRef.current?.post({ type: 'CMD_UPDATE_DATA', ...patch, dataVersion: version });
      }
    },
    [isProjector]
  );

  const handleSetParticipants: React.Dispatch<React.SetStateAction<Participant[]>> = useCallback(
    (updater) => {
      const next =
        typeof updater === 'function' ? updater(dataStateRef.current.participants) : updater;
      dataStateRef.current = { ...dataStateRef.current, participants: next };
      setParticipants(next);
      broadcastAdminDataUpdate({ participants: next });
    },
    [broadcastAdminDataUpdate]
  );

  const handleSetHistory: React.Dispatch<React.SetStateAction<PullResult[]>> = useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(dataStateRef.current.history) : updater;
      dataStateRef.current = { ...dataStateRef.current, history: next };
      setHistory(next);
      broadcastAdminDataUpdate({ history: next });
    },
    [broadcastAdminDataUpdate]
  );

  const handleSetSettings: React.Dispatch<React.SetStateAction<RaffleSettings>> = useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(dataStateRef.current.settings) : updater;
      dataStateRef.current = { ...dataStateRef.current, settings: next };
      setSettings(next);
      broadcastAdminDataUpdate({ settings: next });
    },
    [broadcastAdminDataUpdate]
  );

  const isYieldedToProjector = () =>
    !isProjector && Date.now() - externalProjectorSeenRef.current < 5000;

  const handleStageStartRace = (requestedCount: number) => {
    if (isYieldedToProjector()) {
      if (eligibleParticipants.length === 0) {
        setAlertBanner('No active rappellers left! Paste names or upload a CSV list.');
        openModalWithTab('participants');
        return;
      }
      wishSound.playUiClick();
      syncRef.current?.post({
        type: 'CMD_START_RACE',
        count: Math.max(1, Math.min(requestedCount, eligibleParticipants.length)),
      });
      return;
    }
    triggerRace(requestedCount);
  };

  const handleStageSkipRace = () => {
    if (isYieldedToProjector()) {
      wishSound.playUiClick();
      syncRef.current?.post({ type: 'CMD_SKIP_RACE' });
      return;
    }
    handleSkipRace();
  };

  const handleStageAdvanceSingle = () => {
    if (isYieldedToProjector()) {
      wishSound.playUiClick();
      syncRef.current?.post({ type: 'CMD_ADVANCE_REVEAL' });
      return;
    }
    handleAdvanceSingle();
  };

  const handleStageSkipRevealToEnd = () => {
    if (isYieldedToProjector()) {
      wishSound.playUiClick();
      syncRef.current?.post({ type: 'CMD_SKIP_TO_END' });
      return;
    }
    handleSkipRevealToEnd();
  };

  const handleStageCloseSummary = () => {
    if (isYieldedToProjector()) {
      wishSound.playUiClick();
      syncRef.current?.post({ type: 'CMD_CLOSE_SUMMARY' });
      return;
    }
    wishSound.playUiClick();
    setStage('idle');
  };

  const handleStageMarkAbsent = (pullId: string) => {
    if (isYieldedToProjector()) {
      wishSound.playUiClick();
      syncRef.current?.post({ type: 'CMD_MARK_ABSENT', pullId });
      return;
    }
    handleMarkAbsent(pullId);
  };

  const handleStageReRaceAbsent = (pullId: string) => {
    if (isYieldedToProjector()) {
      wishSound.playUiClick();
      syncRef.current?.post({ type: 'CMD_RERACE_ABSENT', pullId });
      return;
    }
    handleReRaceAbsent(pullId);
  };

  const handleResetDemo = () => {
    handleSetParticipants(DEFAULT_PARTICIPANTS);
    handleSetHistory([]);
    handleSetSettings(DEFAULT_SETTINGS);
  };

  const toggleFullscreen = () => {
    wishSound.playUiClick();
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch((err) => {
        console.warn('[fullscreen] Toggle failed:', err);
      });
    } else {
      document.exitFullscreen().catch((err) => {
        console.warn('[fullscreen] Exit failed:', err);
      });
    }
  };

  const openHostControllerWindow = () => {
    wishSound.playUiClick();
    const url = new URL(window.location.href);
    url.searchParams.set('view', 'controller');
    window.open(url.toString(), 'CelestiaHostController', 'width=1140,height=840');
  };

  const titleWords = settings.eventTitle.trim().split(/\s+/);
  const titleLine1 = titleWords.slice(0, Math.ceil(titleWords.length / 2)).join(' ');
  const titleLine2 = titleWords.slice(Math.ceil(titleWords.length / 2)).join(' ');

  const isXmas = settings.theme === 'christmas';
  const clampedWinnerCount = Math.max(
    1,
    Math.min(winnerCount, Math.max(1, eligibleParticipants.length))
  );

  return (
    <div
      ref={stageRootRef}
      className={`relative overflow-hidden select-none ${
        embeddedInPortal ? 'w-full h-full' : 'w-screen h-screen'
      }`}
    >
      {/* 1. Live 100-Story Skyscraper & Rappelling Race Canvas */}
      <Suspense fallback={null}>
        <SummitRaceCanvas
          theme={settings.theme}
          stage={stage}
          participants={participants}
          targetWinnerCount={targetWinnerCount}
          dramaIntensity={settings.dramaIntensity}
          raceDurationSeconds={settings.raceDurationSeconds}
          roundLabel={settings.currentRoundLabel}
          sequenceKey={sequenceKey}
          skipNonce={skipNonce}
          onRaceComplete={handleRaceComplete}
          onCaptionChange={setWishCaption}
          onSkipRace={handleSkipRace}
        />
      </Suspense>

      {/* 2. Skyscraper Ground Lobby Launcher (Idle Stage) */}
      {stage === 'idle' && (
        <div className="relative z-10 w-full h-full flex flex-col justify-between px-4 sm:px-8 py-4 sm:py-5">
          {/* Top Header */}
          <header className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="font-display font-black text-lg sm:text-xl text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
                Paskong Vonotec
              </span>
              <span className="hidden sm:inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#d63f22]/20 border border-[#d63f22]/50 text-[11px] font-black text-amber-200 tracking-wider uppercase">
                Standing Tall Together
              </span>
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5">
              <button
                type="button"
                onClick={() => openModalWithTab('participants')}
                title={isProjector ? 'Ready Rappellers' : 'Add or paste rappellers'}
                className={`flex items-center gap-2 ${
                  isProjector ? 'px-3' : 'pl-3 pr-1'
                } py-1 rounded-full bg-slate-950/70 hover:bg-slate-950/90 border border-white/20 backdrop-blur-md text-white text-xs sm:text-sm font-bold ${
                  isProjector ? 'cursor-default' : 'cursor-pointer'
                } transition`}
              >
                <Users className="w-4 h-4 text-sky-300" />
                <span>{eligibleParticipants.length} Rappellers</span>
                {cloudRegisteredCount > 0 && (
                  <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    {cloudRegisteredCount} Live
                  </span>
                )}
                {!isProjector && (
                  <span className="w-5 h-5 rounded-full bg-[#ede5d5] text-slate-900 flex items-center justify-center">
                    <Plus className="w-3.5 h-3.5 stroke-[2.8]" />
                  </span>
                )}
              </button>

              <button
                type="button"
                aria-label="Toggle Audio"
                onClick={() => handleSetSettings((s) => ({ ...s, soundEnabled: !s.soundEnabled }))}
                className="w-8 h-8 rounded-full bg-slate-950/60 hover:bg-slate-900 border border-white/25 flex items-center justify-center text-white cursor-pointer transition"
              >
                {settings.soundEnabled ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4 text-slate-400" />
                )}
              </button>

              {!isProjector && (
                <button
                  type="button"
                  aria-label="Open Backstage Host Controller Window"
                  title="Open Backstage Host Controller Window"
                  onClick={openHostControllerWindow}
                  className="hidden sm:flex w-8 h-8 rounded-full bg-slate-950/60 hover:bg-slate-900 border border-white/25 items-center justify-center text-amber-200 cursor-pointer transition"
                >
                  <MonitorUp className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                aria-label="Toggle Fullscreen"
                onClick={toggleFullscreen}
                className="hidden sm:flex w-8 h-8 rounded-full bg-slate-950/60 hover:bg-slate-900 border border-white/25 items-center justify-center text-white cursor-pointer transition"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>

              {!isProjector ? (
                <button
                  type="button"
                  aria-label="Open Settings"
                  onClick={() => openModalWithTab('settings')}
                  className="w-8 h-8 rounded-full bg-[#ede6d8] hover:bg-white border-2 border-[#cfc4ae] flex items-center justify-center text-[#3b4354] shadow-md cursor-pointer transition"
                >
                  <Settings2 className="w-4 h-4" />
                </button>
              ) : (
                <a
                  href={window.location.pathname}
                  title="Exit Clean Projector Mode"
                  className="px-2.5 py-1 rounded-full bg-slate-950/40 hover:bg-slate-900/90 border border-white/15 text-[10px] text-white/50 hover:text-white transition"
                >
                  Exit Projector
                </a>
              )}
            </div>
          </header>

          {alertBanner && (
            <div className="mx-auto px-5 py-1.5 rounded-full bg-rose-950/90 border border-rose-400/50 text-rose-100 text-xs font-medium shadow-lg">
              {alertBanner}
            </div>
          )}

          {!isProjector && externalProjectorActive && (
            <div className="mx-auto px-5 py-1.5 rounded-full bg-sky-950/90 border border-sky-400/50 text-sky-100 text-xs font-medium shadow-lg flex items-center gap-3">
              <span>
                {remoteProjectorStage === 'racing'
                  ? `Projector Racing Live${wishCaption ? `: ${wishCaption}` : '...'}`
                  : 'Clean Projector window active — controls & edits sync live to the Projector.'}
              </span>
              {remoteProjectorStage === 'racing' && (
                <button
                  type="button"
                  onClick={handleStageSkipRace}
                  className="px-2.5 py-0.5 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-bold cursor-pointer transition"
                >
                  Skip to Photo Finish
                </button>
              )}
            </div>
          )}

          {/* Center Launch Card (Pure Name Picker) */}
          <main className="my-auto flex items-center justify-center py-2">
            <div className="relative w-full max-w-2xl rounded-3xl border-2 border-[#18355e]/90 bg-[#0e1f38]/92 backdrop-blur-md p-6 sm:p-9 shadow-[0_24px_80px_rgba(14,31,56,0.85)] text-center space-y-6">
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#d63f22]/20 border border-[#d63f22]/60 text-xs font-bold uppercase tracking-widest text-amber-200 shadow-[0_0_15px_rgba(214,63,34,0.35)]">
                <Trophy className="w-3.5 h-3.5 text-amber-300" /> Paskong Vonotec • Raffle Name Picker
              </div>

              <div className="space-y-3">
                <h1 className="font-display text-3xl sm:text-5xl font-black leading-[1.1] tracking-tight drop-shadow-[0_2px_12px_rgba(0,0,0,0.85)]">
                  <span className="text-white">{titleLine1} </span>
                  {titleLine2 && (
                    <span className={isXmas ? 'text-[#fbbf24]' : 'text-[#38bdf8]'}>{titleLine2}</span>
                  )}
                </h1>

                {/* Theme Tagline Banner (Vonotec Navy & Festive Crimson Gradient) */}
                <div className="inline-block px-5 py-2 rounded-xl bg-gradient-to-r from-[#18355e]/95 via-[#d63f22]/85 to-[#18355e]/95 border-2 border-amber-300/60 shadow-[0_4px_22px_rgba(214,63,34,0.35)]">
                  <span className="font-display font-black text-xs sm:text-sm tracking-[0.18em] text-white uppercase drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
                    {settings.eventSubtitle}
                  </span>
                </div>

                <p className="text-xs sm:text-sm text-slate-200/90 max-w-lg mx-auto leading-relaxed">
                  All{' '}
                  <strong className="text-amber-300">{eligibleParticipants.length} Vonotec rappellers</strong>{' '}
                  scale the 100-story tower together — speed bursts & sudden rope slips
                  decide who reaches the summit first!
                </p>
              </div>

              {/* Winners per Race Selector */}
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <span className="text-xs font-semibold text-slate-300 mr-1">Winners to Pick:</span>
                {[1, 3, 5, 10].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => {
                      wishSound.playUiClick();
                      setWinnerCount(num);
                    }}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer transition ${
                      winnerCount === num
                        ? 'bg-[#ece5d8] text-[#2b3245] shadow-md'
                        : 'bg-slate-900/80 border border-slate-700 text-slate-200 hover:border-amber-300/60'
                    }`}
                  >
                    {num} Winner{num > 1 ? 's' : ''}
                  </button>
                ))}
                <WinnerCountInput
                  value={winnerCount}
                  min={1}
                  max={100}
                  onChange={setWinnerCount}
                  className="w-16 px-2.5 py-1.5 rounded-full bg-slate-950 border border-slate-600 text-xs text-center text-amber-200 font-bold focus:outline-none focus:border-amber-400"
                />
              </div>

              {/* Climb Duration Selector */}
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="text-xs font-semibold text-slate-300 mr-1">Climb Time:</span>
                {[10, 20, 30, 45, 60].map((secs) => (
                  <button
                    key={secs}
                    type="button"
                    onClick={() => {
                      wishSound.playUiClick();
                      handleSetSettings((s) => ({ ...s, raceDurationSeconds: secs }));
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer transition ${
                      settings.raceDurationSeconds === secs
                        ? 'bg-amber-400 text-slate-950 shadow-md'
                        : 'bg-slate-900/80 border border-slate-700 text-slate-200 hover:border-amber-300/60'
                    }`}
                  >
                    {secs}s
                  </button>
                ))}
                <ClimbDurationInput
                  value={settings.raceDurationSeconds}
                  min={5}
                  max={300}
                  onChange={(secs) => handleSetSettings((s) => ({ ...s, raceDurationSeconds: secs }))}
                  inputClassName="w-16 px-2.5 py-1.5 rounded-full bg-slate-950 border border-slate-600 text-xs text-center text-amber-200 font-bold focus:outline-none focus:border-amber-400"
                />
              </div>

              {/* Optional Round Label & Weighted Entries Notice */}
              {!isProjector && (
                <div className="flex flex-col items-center gap-2">
                  <div className="flex items-center justify-center gap-2 w-full max-w-sm">
                    <label htmlFor="round-label-input" className="text-xs font-semibold text-slate-300 shrink-0">
                      Round:
                    </label>
                    <input
                      id="round-label-input"
                      type="text"
                      maxLength={48}
                      value={settings.currentRoundLabel}
                      onChange={(e) =>
                        handleSetSettings((s) => ({ ...s, currentRoundLabel: e.target.value }))
                      }
                      placeholder="Optional round label (e.g. Minor Prize 1)"
                      className="flex-1 px-3 py-1.5 rounded-full bg-slate-950/90 border border-slate-700 text-xs text-amber-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  {hasWeightedEntries && (
                    <button
                      type="button"
                      onClick={() => openModalWithTab('participants')}
                      className="px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/45 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer transition"
                    >
                      Weighted entries active — some rappellers have &gt;1 ticket (manage)
                    </button>
                  )}
                </div>
              )}

              {/* Primary CTA Buttons */}
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                {!isProjector && (
                  <button
                    type="button"
                    onClick={() => openModalWithTab('participants')}
                    className="vonotec-navy-pill px-5 py-3.5 rounded-full text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4 text-amber-300" />
                    <span>Add / Paste Rappellers ({eligibleParticipants.length})</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={
                    eligibleParticipants.length < 1 ||
                    (!isProjector && externalProjectorActive && remoteProjectorStage !== 'idle')
                  }
                  onClick={() => handleStageStartRace(clampedWinnerCount)}
                  className="vonotec-festive-btn px-8 py-3.5 rounded-full text-sm sm:text-base font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Flag className="w-4 h-4 text-amber-200" />
                  <span>
                    {!isProjector && externalProjectorActive && remoteProjectorStage !== 'idle'
                      ? 'Race In Progress on Projector...'
                      : `Start Rappelling Race${clampedWinnerCount > 1 ? ` (Top ${clampedWinnerCount})` : ''}`}
                  </span>
                </button>
              </div>
            </div>
          </main>

          {/* Bottom Utility Bar */}
          <footer className="flex flex-wrap items-center justify-between gap-4">
            {!isProjector ? (
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => openModalWithTab('participants')}
                  className="vonotec-navy-pill px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer"
                >
                  Rappellers ({participants.length})
                </button>
                <button
                  type="button"
                  onClick={() => openModalWithTab('history')}
                  className="vonotec-navy-pill px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer"
                >
                  Winners Log ({history.length})
                </button>
                <button
                  type="button"
                  onClick={() => openModalWithTab('settings')}
                  className="vonotec-navy-pill px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer"
                >
                  Settings
                </button>
              </div>
            ) : (
              <div className="text-xs font-semibold text-slate-300/80">
                {eligibleParticipants.length} active rappellers ready for ascent
              </div>
            )}

            <div className="text-xs text-slate-300/80 hidden sm:block">
              Supports 100s of rappellers • Live surges, rope slips & 100F photo finish
            </div>
          </footer>
        </div>
      )}

      {/* 3. Rooftop Champion Spotlight & Multi-Winner Podium */}
      <Suspense fallback={null}>
        <SplashRevealOverlay
          stage={!isProjector && externalProjectorActive ? remoteProjectorStage : stage}
          results={currentBatch}
          currentIndex={revealIndex}
          theme={settings.theme}
          onAdvanceSingle={handleStageAdvanceSingle}
          onSkipToEnd={handleStageSkipRevealToEnd}
          onCloseSummary={handleStageCloseSummary}
          onMarkAbsent={handleStageMarkAbsent}
          onReRaceAbsent={handleStageReRaceAbsent}
          onCardUnveiled={() => wishSound.playCardUnveil()}
        />
      </Suspense>

      {/* 4. Rappellers & Race Management Modal */}
      {!isProjector && modalOpen && (
        <Suspense fallback={null}>
          <ManageModal
            isOpen={modalOpen}
            initialTab={modalTab}
            onClose={() => setModalOpen(false)}
            participants={participants}
            setParticipants={handleSetParticipants}
            history={history}
            setHistory={handleSetHistory}
            settings={settings}
            setSettings={handleSetSettings}
            onResetDemo={handleResetDemo}
            onPlayClick={() => wishSound.playUiClick()}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;

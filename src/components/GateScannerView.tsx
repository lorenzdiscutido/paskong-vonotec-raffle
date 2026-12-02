import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  ExternalLink,
  Flashlight,
  LogOut,
  RefreshCw,
  Search,
  UserCheck,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { AnimatedWinterBackdrop } from './AnimatedWinterBackdrop';
import { isSupabaseConfigured } from '../utils/supabaseClient';
import {
  RegistrationRecord,
  fetchRegistrations,
  signOutAdmin,
  subscribeToRegistrations,
} from '../utils/registrationService';
import {
  GateCheckInResult,
  checkInGate,
  flushGateQueue,
  getGateQueueCount,
} from '../utils/gateScanner';
import { wishSound } from '../utils/soundEngine';

const SCANNER_REGION_ID = 'vonotec-qr-reader';

interface GateScannerViewProps {
  embedded?: boolean;
}

export const GateScannerView: React.FC<GateScannerViewProps> = ({ embedded = false }) => {
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<Array<{ id: string; label: string }>>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [lastResult, setLastResult] = useState<GateCheckInResult | null>(null);
  const [stats, setStats] = useState({ verified: 0, duplicates: 0 });
  const [queueCount, setQueueCount] = useState(() => getGateQueueCount());
  const [syncingQueue, setSyncingQueue] = useState(false);

  const [records, setRecords] = useState<RegistrationRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [manualBusyId, setManualBusyId] = useState<string | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const mountedRef = useRef(true);
  const cameraChainRef = useRef<Promise<void>>(Promise.resolve());
  const camerasRef = useRef(cameras);
  useEffect(() => {
    camerasRef.current = cameras;
  }, [cameras]);
  const recordsRef = useRef<RegistrationRecord[]>(records);
  useEffect(() => {
    recordsRef.current = records;
  }, [records]);
  const lastScanRef = useRef<{ raw: string; at: number }>({ raw: '', at: 0 });
  const supabaseReady = isSupabaseConfigured();

  const refreshRoster = useCallback(async () => {
    if (!supabaseReady) return;
    const { records: rows, error } = await fetchRegistrations();
    if (!mountedRef.current) return;
    if (error) {
      console.warn('[gateScanner] Failed to refresh roster:', error);
      return;
    }
    setRecords(rows);
  }, [supabaseReady]);

  const handleFlushQueue = useCallback(async () => {
    if (!supabaseReady) return;
    if (mountedRef.current) setSyncingQueue(true);
    const { syncedCount, remaining, forbiddenCount, droppedCount } = await flushGateQueue();
    if (!mountedRef.current) return;
    setSyncingQueue(false);
    setQueueCount(remaining);
    if (forbiddenCount > 0) {
      setCameraError('Admin session expired — please sign in again to sync queued passes.');
    } else if (droppedCount > 0) {
      setCameraError(
        `${droppedCount} queued scan${droppedCount > 1 ? 's were' : ' was'} not found in live registrations and could not be checked in.`
      );
    }
    if (syncedCount > 0) {
      setStats((s) => ({ ...s, verified: s.verified + syncedCount }));
      void refreshRoster();
    }
    if (remaining === 0) {
      if (syncedCount > 0) {
        setLastResult((prev) =>
          prev?.outcome === 'queued'
            ? {
                ...prev,
                outcome: 'checked_in',
                fullName:
                  prev.fullName ??
                  `${syncedCount} Queued Pass${syncedCount > 1 ? 'es' : ''} Synced`,
              }
            : prev
        );
      } else if (droppedCount > 0) {
        setLastResult((prev) => (prev?.outcome === 'queued' ? { outcome: 'not_found' } : prev));
      }
    }
  }, [supabaseReady, refreshRoster]);

  useEffect(() => {
    if (!supabaseReady) return;
    void refreshRoster();
    void handleFlushQueue();

    const unsub = subscribeToRegistrations(() => {
      void refreshRoster();
    });
    const onOnline = () => {
      void handleFlushQueue();
    };
    window.addEventListener('online', onOnline);
    const interval = window.setInterval(() => {
      if (getGateQueueCount() > 0) {
        void handleFlushQueue();
      }
    }, 20000);

    return () => {
      unsub();
      window.removeEventListener('online', onOnline);
      window.clearInterval(interval);
    };
  }, [supabaseReady, refreshRoster, handleFlushQueue]);

  const processScan = useCallback(
    async (raw: string) => {
      const now = Date.now();
      if (raw === lastScanRef.current.raw && now - lastScanRef.current.at < 2500) {
        return;
      }
      lastScanRef.current = { raw, at: now };

      const rawResult = await checkInGate(raw);
      if (!mountedRef.current) return;
      if (rawResult.storageWarning) {
        setCameraError(
          'Browser storage is full or restricted — keep this tab open until queued scans finish syncing.'
        );
      }
      const cachedMatch =
        rawResult.outcome === 'queued' && rawResult.id
          ? recordsRef.current.find((r) => r.id === rawResult.id)
          : undefined;
      const result: GateCheckInResult = cachedMatch
        ? {
            ...rawResult,
            fullName: rawResult.fullName ?? cachedMatch.full_name,
            projectName: rawResult.projectName ?? cachedMatch.project_name ?? null,
            tableNumber: rawResult.tableNumber ?? cachedMatch.table_number ?? null,
            seatNumber: rawResult.seatNumber ?? cachedMatch.seat_number ?? null,
          }
        : rawResult;
      setLastResult(result);
      setQueueCount(getGateQueueCount());

      if (result.outcome === 'checked_in') {
        wishSound.playCardUnveil();
        setStats((s) => ({ ...s, verified: s.verified + 1 }));
        void refreshRoster();
      } else if (result.outcome === 'already_in') {
        wishSound.playCountdownTick(false);
        setStats((s) => ({ ...s, duplicates: s.duplicates + 1 }));
      } else if (result.outcome === 'queued') {
        wishSound.playUiClick();
      } else {
        wishSound.playSlipSfx();
      }
    },
    [refreshRoster]
  );

  const stopCameraInternal = useCallback(async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (mountedRef.current) {
      setCameraActive(false);
      setTorchSupported(false);
      setTorchOn(false);
    }
    if (instance) {
      try {
        const torch = instance.getRunningTrackCameraCapabilities().torchFeature();
        if (torch.isSupported() && torch.value()) {
          await torch.apply(false);
        }
      } catch {
        // Torch capability unavailable or stream already ended
      }
      try {
        await instance.stop();
      } catch (err) {
        console.warn('[gateScanner] Failed to stop camera:', err);
      }
      try {
        instance.clear();
      } catch (err) {
        console.warn('[gateScanner] Failed to clear scanner:', err);
      }
    }
  }, []);

  const enqueueCameraOp = useCallback((op: () => Promise<void>) => {
    if (mountedRef.current) setCameraBusy(true);
    const next = cameraChainRef.current.then(op, op).finally(() => {
      if (mountedRef.current) setCameraBusy(false);
    });
    cameraChainRef.current = next;
    return next;
  }, []);

  const stopCamera = useCallback(
    () => enqueueCameraOp(stopCameraInternal),
    [enqueueCameraOp, stopCameraInternal]
  );

  const startCamera = useCallback(
    (explicitCameraId?: string) =>
      enqueueCameraOp(async () => {
        if (!mountedRef.current) return;
        setCameraError(null);
        await stopCameraInternal();
        if (!mountedRef.current) return;

        let qr: Html5Qrcode | null = null;
        try {
          let activeList = camerasRef.current;
          if (activeList.length === 0) {
            try {
              const devices = await Html5Qrcode.getCameras();
              if (!mountedRef.current) return;
              if (devices.length > 0) {
                activeList = devices.map((d, idx) => ({
                  id: d.id,
                  label: d.label?.trim() || `Camera ${idx + 1}`,
                }));
                camerasRef.current = activeList;
                setCameras(activeList);
              }
            } catch (camErr) {
              console.warn('[gateScanner] Could not enumerate cameras:', camErr);
            }
          }
          if (!mountedRef.current) return;

          const chosenId = explicitCameraId ?? selectedCameraId;
          const cameraConfig: string | MediaTrackConstraints = chosenId
            ? chosenId
            : { facingMode: 'environment' };

          qr = new Html5Qrcode(SCANNER_REGION_ID);
          scannerRef.current = qr;
          await qr.start(
            cameraConfig,
            { fps: 10, qrbox: { width: 240, height: 240 } },
            (decodedText) => {
              void processScan(decodedText);
            },
            () => {
              // Ignore per-frame decode misses
            }
          );
          if (!mountedRef.current) {
            await stopCameraInternal();
            return;
          }
          setCameraActive(true);
          try {
            const caps = qr.getRunningTrackCameraCapabilities();
            const torch = caps.torchFeature();
            setTorchSupported(torch.isSupported());
            setTorchOn(Boolean(torch.value()));
          } catch (torchErr) {
            console.warn('[gateScanner] Torch capability check unavailable:', torchErr);
            setTorchSupported(false);
          }
        } catch (err) {
          if (scannerRef.current === qr) {
            scannerRef.current = null;
          }
          if (qr) {
            try {
              qr.clear();
            } catch {
              // Ignore cleanup failure when start rejected
            }
          }
          if (!mountedRef.current) return;
          setCameraActive(false);
          const msg =
            err instanceof Error
              ? err.message
              : typeof err === 'string' && err.trim()
              ? err
              : 'Could not access camera. Check browser camera permissions or use manual lookup below.';
          setCameraError(msg);
        }
      }),
    [enqueueCameraOp, stopCameraInternal, selectedCameraId, processScan]
  );

  const handleToggleTorch = useCallback(async () => {
    const instance = scannerRef.current;
    if (!instance || !cameraActive || !torchSupported) return;
    const next = !torchOn;
    try {
      await instance.getRunningTrackCameraCapabilities().torchFeature().apply(next);
      if (mountedRef.current) setTorchOn(next);
    } catch (err) {
      console.warn('[gateScanner] Failed to toggle flashlight:', err);
      if (mountedRef.current) setCameraError('Could not toggle flashlight on this camera.');
    }
  }, [cameraActive, torchSupported, torchOn]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void enqueueCameraOp(stopCameraInternal);
    };
  }, [enqueueCameraOp, stopCameraInternal]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? records.filter(
          (r) =>
            r.full_name.toLowerCase().includes(q) ||
            (r.email?.toLowerCase().includes(q) ?? false) ||
            (r.contact_number?.toLowerCase().includes(q) ?? false)
        )
      : records;
    return list.slice(0, 60);
  }, [records, searchQuery]);

  const doorVerifiedTotal = useMemo(
    () => records.filter((r) => Boolean(r.door_checked_in_at)).length,
    [records]
  );

  return (
    <div
      className={`relative w-full min-w-0 overflow-x-hidden bg-slate-950 text-slate-100 flex flex-col ${
        embedded ? 'min-h-full flex-1' : 'min-h-dvh'
      }`}
    >
      {!embedded && <AnimatedWinterBackdrop theme="christmas" />}

      {!embedded && (
        <header className="relative z-10 border-b border-slate-800/80 bg-slate-900/85 backdrop-blur-md px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-white/95 shadow-sm">
              <img src="/vonotec-logo.png" alt="Vonotec" className="h-5 w-auto object-contain" />
            </span>
            <div>
              <h1 className="font-display text-lg font-bold text-white leading-tight">
                Door QR Gate Scanner
              </h1>
              <p className="text-[11px] text-slate-400">
                Scan guest QR passes to verify attendance &amp; unlock raffle entry
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-xs font-bold text-emerald-200">
              {doorVerifiedTotal} / {records.length} At Door
            </div>
            {queueCount > 0 && (
              <button
                type="button"
                disabled={syncingQueue}
                onClick={() => void handleFlushQueue()}
                className="px-3 py-1.5 rounded-full bg-sky-500/20 border border-sky-400/40 text-xs font-bold text-sky-200 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin' : ''}`} />
                Offline · {queueCount} Queued
              </button>
            )}
            <a
              href="?view=kiosk"
              className="px-3 py-1.5 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-xs font-semibold text-amber-200 flex items-center gap-1.5 transition"
            >
              <span>Usher Kiosk</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href="?view=admin"
              className="px-3 py-1.5 rounded-full bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-xs font-semibold text-sky-200 flex items-center gap-1.5 transition"
            >
              <span>Organizer Portal</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            {supabaseReady && (
              <button
                type="button"
                onClick={() => void signOutAdmin()}
                className="px-3 py-1.5 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out
              </button>
            )}
          </div>
        </header>
      )}

      {embedded && (
        <div className="relative z-10 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-xs font-bold text-emerald-200">
            {doorVerifiedTotal} / {records.length} Verified at Door
          </div>
          {queueCount > 0 && (
            <button
              type="button"
              disabled={syncingQueue}
              onClick={() => void handleFlushQueue()}
              className="px-3 py-1.5 rounded-full bg-sky-500/20 border border-sky-400/40 text-xs font-bold text-sky-200 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin' : ''}`} />
              Offline · {queueCount} Queued (Sync Now)
            </button>
          )}
        </div>
      )}

      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Live Camera QR Scanner + Result Feedback */}
        <section className="lg:col-span-5 min-w-0 space-y-4">
          <div className="rounded-2xl border border-slate-700/80 bg-slate-900/90 p-5 shadow-xl backdrop-blur-xl space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs font-semibold text-slate-300">
                Session: <strong className="text-emerald-300">{stats.verified} Verified</strong> ·{' '}
                <strong className="text-amber-300">{stats.duplicates} Duplicates</strong>
              </div>
              <div className="flex items-center gap-2">
                {cameraActive && torchSupported && (
                  <button
                    type="button"
                    onClick={() => void handleToggleTorch()}
                    title="Toggle Flashlight"
                    className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                      torchOn
                        ? 'bg-amber-400 text-slate-950 border-amber-300'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600'
                    }`}
                  >
                    <Flashlight className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{torchOn ? 'Light On' : 'Flashlight'}</span>
                  </button>
                )}
                {cameraActive ? (
                  <button
                    type="button"
                    disabled={cameraBusy}
                    onClick={() => void stopCamera()}
                    className="px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <CameraOff className="w-4 h-4" /> Stop Camera
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={cameraBusy}
                    onClick={() => void startCamera()}
                    className="vonotec-festive-btn px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Camera className="w-4 h-4" /> {cameraBusy ? 'Starting...' : 'Start Camera'}
                  </button>
                )}
              </div>
            </div>

            {cameras.length > 1 && (
              <div className="flex items-center gap-2">
                <label
                  htmlFor="scanner-camera-select"
                  className="text-[11px] font-bold uppercase tracking-wider text-slate-400 shrink-0"
                >
                  Lens
                </label>
                <select
                  id="scanner-camera-select"
                  disabled={cameraBusy}
                  value={selectedCameraId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedCameraId(nextId);
                    if (cameraActive) {
                      void startCamera(nextId);
                    }
                  }}
                  className="flex-1 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400 disabled:opacity-50"
                >
                  <option value="">Auto (Rear Camera)</option>
                  {cameras.map((cam) => (
                    <option key={cam.id} value={cam.id}>
                      {cam.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800 min-h-[260px] flex items-center justify-center relative">
              <div id={SCANNER_REGION_ID} className="w-full" />
              {!cameraActive && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-2 pointer-events-none">
                  <Camera className="w-10 h-10 text-slate-600" />
                  <p className="text-xs text-slate-400">
                    Tap <strong>Start Camera</strong> to scan guest QR passes.
                  </p>
                </div>
              )}
            </div>

            {cameraError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-xs text-rose-200">
                {cameraError}
              </div>
            )}

            {lastResult && (
              <div
                className={`rounded-xl p-4 border flex items-start gap-3 ${
                  lastResult.outcome === 'checked_in'
                    ? 'bg-emerald-950/70 border-emerald-400/50 text-emerald-100'
                    : lastResult.outcome === 'already_in'
                      ? 'bg-amber-950/70 border-amber-400/50 text-amber-100'
                      : lastResult.outcome === 'queued'
                        ? 'bg-sky-950/70 border-sky-400/50 text-sky-100'
                        : 'bg-rose-950/70 border-rose-400/50 text-rose-100'
                }`}
              >
                {lastResult.outcome === 'checked_in' ? (
                  <CheckCircle2 className="w-6 h-6 shrink-0 text-emerald-300 mt-0.5" />
                ) : lastResult.outcome === 'already_in' ? (
                  <AlertTriangle className="w-6 h-6 shrink-0 text-amber-300 mt-0.5" />
                ) : lastResult.outcome === 'queued' ? (
                  <WifiOff className="w-6 h-6 shrink-0 text-sky-300 mt-0.5" />
                ) : (
                  <XCircle className="w-6 h-6 shrink-0 text-rose-300 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-black uppercase tracking-wider">
                    {lastResult.outcome === 'checked_in'
                      ? 'CHECKED IN — WELCOME!'
                      : lastResult.outcome === 'already_in'
                        ? 'ALREADY SCANNED'
                        : lastResult.outcome === 'queued'
                          ? 'QUEUED OFFLINE'
                          : 'INVALID OR NOT FOUND'}
                  </div>
                  {lastResult.fullName && (
                    <div className="text-base font-bold text-white truncate">
                      {lastResult.fullName}
                    </div>
                  )}
                  {(lastResult.tableNumber != null || lastResult.projectName) && (
                    <div className="mt-1 inline-flex flex-wrap items-center gap-2 px-2.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-300/40 text-xs font-bold text-amber-200">
                      {lastResult.tableNumber != null && (
                        <span>
                          Table {lastResult.tableNumber}
                          {lastResult.seatNumber != null ? ` · Seat ${lastResult.seatNumber}` : ''}
                        </span>
                      )}
                      {lastResult.projectName && (
                        <span className="font-medium text-amber-100/90">
                          {lastResult.projectName}
                        </span>
                      )}
                    </div>
                  )}
                  {lastResult.outcome === 'already_in' && lastResult.doorCheckedInAt && (
                    <div className="text-xs opacity-80">
                      First scanned at{' '}
                      {new Date(lastResult.doorCheckedInAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right: Manual Guest Lookup & Door Check-In */}
        <section className="lg:col-span-7 flex flex-col rounded-2xl border border-slate-700/80 bg-slate-900/90 p-5 shadow-xl backdrop-blur-xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3 mb-4">
            <h2 className="font-display text-base font-bold text-white">
              Manual Door Lookup
            </h2>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search guest name or contact..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[520px] space-y-2 pr-1">
            {filteredRecords.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">No matching guests found.</p>
            ) : (
              filteredRecords.map((rec) => {
                const isVerified = Boolean(rec.door_checked_in_at);
                const meta = [rec.email, rec.contact_number].filter(Boolean).join(' • ');
                return (
                  <div
                    key={rec.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">
                        {rec.full_name}
                      </div>
                      {(rec.table_number != null || rec.project_name) && (
                        <p className="text-[11px] font-semibold text-amber-300/90 truncate">
                          {rec.table_number != null
                            ? `Table ${rec.table_number}${rec.seat_number != null ? ` · Seat ${rec.seat_number}` : ''}`
                            : ''}
                          {rec.table_number != null && rec.project_name ? ' • ' : ''}
                          {rec.project_name ?? ''}
                        </p>
                      )}
                      {meta && <p className="text-xs text-slate-400 truncate">{meta}</p>}
                    </div>

                    {isVerified ? (
                      <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[11px] font-bold text-emerald-300 shrink-0 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Verified
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={manualBusyId === rec.id}
                        onClick={async () => {
                          setManualBusyId(rec.id);
                          await processScan(rec.id);
                          setManualBusyId(null);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        Verify
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </main>
    </div>
  );
};

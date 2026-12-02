import React, { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import QRCode from 'qrcode';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  Lock,
  Printer,
  Search,
  Share2,
  Sparkles,
  Ticket,
  UserCheck,
} from 'lucide-react';
import { AnimatedWinterBackdrop } from './AnimatedWinterBackdrop';
import { EventPosterCard } from './EventPosterCard';
import { GuestLandingPage } from './GuestLandingPage';
import { EVENT_LANDING_CONFIG, EventLandingConfig, PROJECT_GROUPS } from '../data/eventLanding';
import { isSupabaseConfigured } from '../utils/supabaseClient';
import {
  RegistrationRecord,
  fetchAppSettingsSnapshot,
  getGuestPassStatus,
  recoverGuestPass,
  registerAttendee,
  subscribeToAppSettings,
} from '../utils/registrationService';
import { formatQrPayload } from '../utils/gateScanner';
import {
  downloadPartyPassPng,
  prewarmPartyPassPng,
  printPartyPass,
  sharePartyPassPng,
  shouldUseNativeShare,
} from '../utils/passImage';
import { STORAGE_KEYS, loadFromStorage, saveToStorage } from '../utils/storage';

const GUEST_PASS_KEY = `${STORAGE_KEYS.settings}_guest_pass_v1`;

export const RegistrationMobileView: React.FC = () => {
  const [showForm, setShowForm] = useState(false);
  const [savedPass, setSavedPass] = useState<RegistrationRecord | null>(() =>
    loadFromStorage<RegistrationRecord | null>(GUEST_PASS_KEY, null)
  );
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [projectName, setProjectName] = useState('');
  const [recoverMode, setRecoverMode] = useState(false);
  const [recoverName, setRecoverName] = useState('');
  const [recoverProject, setRecoverProject] = useState('');
  const [recoverContact, setRecoverContact] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [registrationOpen, setRegistrationOpen] = useState(true);
  const [projectGroups, setProjectGroups] = useState<string[]>(() => [...PROJECT_GROUPS]);
  const [eventConfig, setEventConfig] = useState<EventLandingConfig>(EVENT_LANDING_CONFIG);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [downloadingPng, setDownloadingPng] = useState(false);
  const doorCheckedInRef = useRef(Boolean(savedPass?.door_checked_in_at));

  useEffect(() => {
    doorCheckedInRef.current = Boolean(savedPass?.door_checked_in_at);
  }, [savedPass?.door_checked_in_at]);

  const supabaseReady = isSupabaseConfigured();

  useEffect(() => {
    if (!savedPass?.id) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(formatQrPayload(savedPass.id), {
      width: 360,
      margin: 1,
      color: { dark: '#0e1f38', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch((err) => {
        console.warn('[pass] Failed to render QR preview:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [savedPass?.id]);

  useEffect(() => {
    if (!supabaseReady) return;
    let cancelled = false;
    void fetchAppSettingsSnapshot().then((snap) => {
      if (cancelled) return;
      setRegistrationOpen(snap.registrationOpen);
      setProjectGroups(snap.projectGroups);
      setEventConfig(snap.eventConfig);
    });
    const unsubSettings = subscribeToAppSettings((update) => {
      if (typeof update.registrationOpen === 'boolean') {
        setRegistrationOpen(update.registrationOpen);
      }
      if (update.projectGroups) {
        setProjectGroups(update.projectGroups);
      }
      if (update.eventConfig) {
        setEventConfig(update.eventConfig);
      }
    });
    return () => {
      cancelled = true;
      unsubSettings();
    };
  }, [supabaseReady]);

  useEffect(() => {
    if (savedPass) {
      saveToStorage(GUEST_PASS_KEY, savedPass);
      void prewarmPartyPassPng(savedPass, eventConfig);
    }
  }, [savedPass, eventConfig]);

  // Sync pass existence & door check-in status with Supabase; clear stale local pass if deleted
  useEffect(() => {
    if (!supabaseReady || !savedPass?.id) return;
    let cancelled = false;

    const checkStatus = async () => {
      const { exists, doorCheckedInAt, projectName: srvProj, tableNumber, seatNumber } =
        await getGuestPassStatus(savedPass.id);
      if (cancelled) return;
      if (!exists) {
        setSavedPass(null);
        try {
          window.localStorage.removeItem(GUEST_PASS_KEY);
        } catch (err) {
          console.warn('[storage] Failed to remove stale guest pass:', err);
        }
        return;
      }
      if (srvProj !== undefined || tableNumber !== undefined || seatNumber !== undefined) {
        setSavedPass((prev) => {
          if (!prev) return prev;
          const nextProj = srvProj !== undefined ? srvProj : prev.project_name;
          const nextTable = tableNumber !== undefined ? tableNumber : prev.table_number;
          const nextSeat = seatNumber !== undefined ? seatNumber : prev.seat_number;
          if (
            nextProj === prev.project_name &&
            nextTable === prev.table_number &&
            nextSeat === prev.seat_number
          ) {
            return prev;
          }
          return {
            ...prev,
            project_name: nextProj,
            table_number: nextTable,
            seat_number: nextSeat,
          };
        });
      }
      if (doorCheckedInAt && !doorCheckedInRef.current) {
        doorCheckedInRef.current = true;
        setSavedPass((prev) => (prev ? { ...prev, door_checked_in_at: doorCheckedInAt } : prev));
        confetti({
          particleCount: 80,
          spread: 75,
          origin: { y: 0.6 },
          colors: ['#10b981', '#fbbf24', '#ffffff'],
        });
      }
    };

    void checkStatus();
    const timer = window.setInterval(() => {
      void checkStatus();
    }, 8000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [supabaseReady, savedPass?.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    const res = await registerAttendee({
      fullName,
      email,
      contactNumber,
      projectName,
      source: 'mobile',
    });

    setSubmitting(false);

    if (!res.ok || !res.record) {
      setErrorMsg(res.error ?? 'Could not complete registration.');
      return;
    }

    setSavedPass(res.record);
    confetti({
      particleCount: 75,
      spread: 70,
      origin: { y: 0.6 },
      colors: ['#18355e', '#d63f22', '#fbbf24', '#10b981', '#ffffff'],
    });
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    const res = await recoverGuestPass(recoverName, recoverContact, recoverProject);
    setSubmitting(false);

    if (!res.ok || !res.record) {
      setErrorMsg(res.error ?? 'Could not find your pass.');
      return;
    }

    setSavedPass(res.record);
    setRecoverMode(false);
  };

  if (!showForm) {
    return (
      <GuestLandingPage
        hasSavedPass={Boolean(savedPass)}
        savedPassName={savedPass?.full_name}
        registrationOpen={registrationOpen}
        eventConfig={eventConfig}
        onProceedToForm={() => {
          setErrorMsg(null);
          setRecoverMode(false);
          setShowForm(true);
        }}
        onFindMyPass={() => {
          setErrorMsg(null);
          setRecoverMode(true);
          setShowForm(true);
        }}
      />
    );
  }

  return (
    <div className="relative min-h-dvh w-full overflow-x-hidden bg-slate-950 text-slate-100 flex flex-col items-center justify-start sm:justify-center px-4 sm:px-10 py-6 sm:py-14">
      <AnimatedWinterBackdrop theme="christmas" />

      <div className="relative z-10 w-full max-w-5xl min-w-0 space-y-6 sm:space-y-8">
        <div className="flex justify-start">
          <button
            type="button"
            onClick={() => setShowForm(false)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300 hover:text-amber-200 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Event Details</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          {/* Left Side: Event Poster */}
          <div className="lg:col-span-5 flex justify-center">
            <EventPosterCard config={eventConfig} />
          </div>

          {/* Right Side: Header + Registration Form / Party Pass */}
          <div className="lg:col-span-7 w-full min-w-0 max-w-md mx-auto lg:max-w-none space-y-6">
            {/* Header */}
            <div className="text-center space-y-2.5">
          <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-slate-900/85 border border-amber-300/35 shadow-lg backdrop-blur-md">
            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-white/95 shadow-sm">
              <img
                src={eventConfig.logoUrl}
                alt="Vonotec"
                className="h-4 w-auto object-contain"
              />
            </span>
            <span className="text-xs font-bold tracking-wider text-amber-200 uppercase">
              {eventConfig.eventTitlePrimary} {eventConfig.eventTitleAccent}
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-wide">
            Christmas Party Check-In
          </h1>
          <p className="text-xs text-slate-300 tracking-wide">
            {eventConfig.tagline}
          </p>
        </div>

        {!supabaseReady && (
          <div className="rounded-xl border border-amber-400/40 bg-amber-950/60 px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5 backdrop-blur-md">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
            <span>
              Live registration database is not connected yet. Ask the event host to finish
              configuring Supabase, or check in at the Usher Desk.
            </span>
          </div>
        )}

        {savedPass ? (
          /* Official Christmas Party QR Pass */
          <div className="rounded-2xl border border-amber-300/40 bg-slate-900/90 p-7 sm:p-8 shadow-2xl backdrop-blur-xl space-y-5 text-center">
            <div className="flex items-center justify-center gap-2">
              {savedPass.door_checked_in_at ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-xs font-bold text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Checked In at Door
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-xs font-bold text-amber-200">
                  <Clock className="w-3.5 h-3.5" />
                  Pending Door Scan
                </span>
              )}
            </div>

            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-emerald-300">
                <Ticket className="w-3.5 h-3.5" />
                <span>Official Christmas Party Pass</span>
              </div>
              <h2 className="font-display text-2xl font-bold text-white">
                {savedPass.full_name}
              </h2>
              {savedPass.email && (
                <p className="text-xs text-amber-200">{savedPass.email}</p>
              )}
              {savedPass.contact_number && (
                <p className="text-xs text-slate-400">{savedPass.contact_number}</p>
              )}
            </div>

            {(savedPass.table_number != null || savedPass.project_name) && (
              <div className="rounded-xl bg-amber-400/10 border border-amber-300/35 px-4 py-2.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs">
                {savedPass.table_number != null && (
                  <span className="font-display font-black text-amber-200 tracking-wide">
                    Table {savedPass.table_number}
                    {savedPass.seat_number != null ? ` · Seat ${savedPass.seat_number}` : ''}
                  </span>
                )}
                {savedPass.project_name && (
                  <span className="text-slate-300 font-medium">{savedPass.project_name}</span>
                )}
              </div>
            )}

            {qrDataUrl && (
              <div className="mx-auto w-fit p-3 rounded-2xl bg-white shadow-lg">
                <img
                  src={qrDataUrl}
                  alt={`QR Pass for ${savedPass.full_name}`}
                  className="w-44 h-44 sm:w-48 sm:h-48 block"
                />
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {(() => {
                const useNativeShare = shouldUseNativeShare();
                return (
                  <button
                    type="button"
                    disabled={downloadingPng}
                    onClick={async () => {
                      setErrorMsg(null);
                      setDownloadingPng(true);
                      try {
                        if (useNativeShare) {
                          await sharePartyPassPng(savedPass, eventConfig);
                        } else {
                          await downloadPartyPassPng(savedPass, eventConfig);
                        }
                      } catch (err) {
                        console.warn('[pass] Failed to save/share PNG pass:', err);
                        setErrorMsg(
                          'Could not auto-save the PNG on this browser. Take a screenshot of your QR pass above.'
                        );
                      } finally {
                        setDownloadingPng(false);
                      }
                    }}
                    className="vonotec-festive-btn flex-1 min-w-[180px] py-3 px-4 rounded-xl font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {useNativeShare ? (
                      <Share2 className="w-4 h-4" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    <span>
                      {downloadingPng
                        ? 'Preparing Pass...'
                        : useNativeShare
                          ? 'Save / Share Pass'
                          : 'Download Pass'}
                    </span>
                  </button>
                );
              })()}
              <button
                type="button"
                disabled={downloadingPng}
                onClick={async () => {
                  setErrorMsg(null);
                  try {
                    await printPartyPass(savedPass, eventConfig);
                  } catch (err) {
                    setErrorMsg(
                      err instanceof Error ? err.message : 'Could not open print preview.'
                    );
                  }
                }}
                className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold text-slate-100 flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-50"
              >
                <Printer className="w-4 h-4" />
                <span>Print</span>
              </button>
            </div>

            {errorMsg && (
              <p className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/40 rounded-lg px-3 py-2">
                {errorMsg}
              </p>
            )}

            <div className="rounded-xl bg-slate-950/70 border border-slate-800 px-4 py-3 text-xs text-slate-300 space-y-1">
              <p className="font-semibold text-white flex items-center justify-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                {savedPass.door_checked_in_at
                  ? 'Verified! You are in the raffle pool.'
                  : 'Present this QR at the door to enter the raffle'}
              </p>
              <p className="text-slate-400">
                Registered at{' '}
                {new Date(savedPass.created_at).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                .
              </p>
            </div>
          </div>
        ) : !recoverMode ? (
          /* Registration Form */
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-slate-700/80 bg-slate-900/90 p-5 sm:p-8 shadow-2xl backdrop-blur-xl space-y-5"
          >
            <div className="space-y-2">
              <label
                htmlFor="guest-full-name"
                className="block text-xs font-bold uppercase tracking-wider text-slate-300"
              >
                Full Name <span className="text-rose-400">*</span>
              </label>
              <input
                id="guest-full-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Juan Dela Cruz"
                autoComplete="name"
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-base sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="guest-project"
                className="block text-xs font-bold uppercase tracking-wider text-slate-300"
              >
                Project / Group <span className="text-rose-400">*</span>
              </label>
              <select
                id="guest-project"
                required
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
              >
                <option value="" disabled>
                  Select your project...
                </option>
                {projectGroups.map((proj) => (
                  <option key={proj} value={proj}>
                    {proj}
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-xl border border-slate-700/80 bg-slate-950/70 px-4 py-3 text-xs leading-relaxed text-slate-300">
              Provide <strong className="text-amber-200">at least one</strong> verified contact
              below (<span className="text-rose-400">*</span> Email or Mobile Number). One entry per
              person and device.
            </div>

            {!registrationOpen && (
              <div className="rounded-xl border border-amber-400/40 bg-amber-950/60 px-4 py-3 text-xs leading-relaxed text-amber-200 flex items-start gap-2.5">
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                <span>
                  Public check-in is currently paused by the event host. Please check in at the
                  Usher Desk if you need assistance.
                </span>
              </div>
            )}

            <div className="space-y-2">
              <label
                htmlFor="guest-email"
                className="block text-xs font-bold uppercase tracking-wider text-slate-300"
              >
                Email Address{' '}
                <span className="text-slate-400 font-normal">(Required if no mobile #)</span>
              </label>
              <input
                id="guest-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="e.g. juan@email.com"
                autoComplete="email"
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-base sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="guest-contact"
                className="block text-xs font-bold uppercase tracking-wider text-slate-300"
              >
                Mobile Number{' '}
                <span className="text-slate-400 font-normal">(Required if no email)</span>
              </label>
              <input
                id="guest-contact"
                type="tel"
                value={contactNumber}
                onChange={(e) => setContactNumber(e.target.value)}
                placeholder="e.g. 0917 123 4567"
                autoComplete="tel"
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-base sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            {errorMsg && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-xs text-rose-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !supabaseReady || !registrationOpen}
              className="vonotec-festive-btn mt-1 w-full py-3.5 rounded-xl font-display font-bold text-base flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <UserCheck className="w-5 h-5" />
              <span>
                {!registrationOpen
                  ? 'Registration Paused'
                  : submitting
                    ? 'Checking In...'
                    : 'Check In to the Party'}
              </span>
            </button>

            <div className="pt-2 border-t border-slate-800/80 text-center">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setRecoverMode(true);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 hover:text-amber-200 cursor-pointer transition"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Already registered? Find My Pass</span>
              </button>
            </div>
          </form>
        ) : (
          <form
            onSubmit={handleRecoverSubmit}
            className="rounded-2xl border border-slate-700/80 bg-slate-900/90 p-5 sm:p-8 shadow-2xl backdrop-blur-xl space-y-5"
          >
            <div className="space-y-1">
              <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                <Search className="w-4 h-4 text-amber-300" />
                <span>Find Your Party Pass</span>
              </h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                Pre-registered or switched browsers? Enter your exact full name and select your
                project (or enter your email/mobile) to pull up your QR pass &amp; table assignment.
              </p>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="recover-full-name"
                className="block text-xs font-bold uppercase tracking-wider text-slate-300"
              >
                Registered Full Name <span className="text-rose-400">*</span>
              </label>
              <input
                id="recover-full-name"
                type="text"
                required
                value={recoverName}
                onChange={(e) => setRecoverName(e.target.value)}
                placeholder="e.g. Juan Dela Cruz"
                autoComplete="name"
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-base sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="recover-project"
                className="block text-xs font-bold uppercase tracking-wider text-slate-300"
              >
                Project / Group{' '}
                <span className="text-slate-400 font-normal">(Required if no email/mobile)</span>
              </label>
              <select
                id="recover-project"
                value={recoverProject}
                onChange={(e) => setRecoverProject(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
              >
                <option value="">Select your project...</option>
                {projectGroups.map((proj) => (
                  <option key={proj} value={proj}>
                    {proj}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="recover-contact"
                className="block text-xs font-bold uppercase tracking-wider text-slate-300"
              >
                Registered Email or Mobile{' '}
                <span className="text-slate-400 font-normal">(Optional if project selected)</span>
              </label>
              <input
                id="recover-contact"
                type="text"
                value={recoverContact}
                onChange={(e) => setRecoverContact(e.target.value)}
                placeholder="e.g. juan@email.com or 0917 123 4567"
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-base sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            {errorMsg && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-xs text-rose-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !supabaseReady}
              className="vonotec-festive-btn w-full py-3.5 rounded-xl font-display font-bold text-base flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Search className="w-4 h-4" />
              <span>{submitting ? 'Searching...' : 'Retrieve My QR Pass'}</span>
            </button>

            <div className="pt-2 border-t border-slate-800/80 text-center">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setRecoverMode(false);
                  if (!registrationOpen) {
                    setShowForm(false);
                  }
                }}
                className="text-xs font-semibold text-slate-300 hover:text-amber-200 cursor-pointer transition"
              >
                {registrationOpen ? 'New guest? Back to Registration' : 'Back to Event Details'}
              </button>
            </div>
          </form>
        )}
          </div>
        </div>
      </div>
    </div>
  );
};

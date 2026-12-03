import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Layers,
  LogOut,
  PauseCircle,
  Pencil,
  PlayCircle,
  Printer,
  Plus,
  Search,
  Smartphone,
  Tablet,
  Ticket,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AnimatedWinterBackdrop } from './AnimatedWinterBackdrop';
import { EventDetailsEditor } from './EventDetailsEditor';
import { RosterImportModal } from './RosterImportModal';
import { EVENT_LANDING_CONFIG, EventLandingConfig, PROJECT_GROUPS } from '../data/eventLanding';
import { downloadTextFile } from '../utils/csv';
import { formatQrPayload } from '../utils/gateScanner';
import { downloadPartyPassPng, prewarmPartyPassPng, printPartyPass } from '../utils/passImage';
import {
  DEFAULT_MAX_TABLES,
  DEFAULT_SEATS_PER_TABLE,
  MAX_MANUAL_SEAT_NUMBER,
  MAX_TABLE_NUMBER,
  buildSeatingMap,
  packGuestsIntoTables,
  resolveTableSeatAssignment,
} from '../utils/seatingMap';
import { isSupabaseConfigured } from '../utils/supabaseClient';
import {
  RegistrationRecord,
  applyPackedSeating,
  deleteRegistration,
  deleteRegistrationsByIds,
  exportRegistrationsCsv,
  fetchAppSettingsSnapshot,
  fetchRegistrations,
  findSuspiciousDuplicateIds,
  moveOrSwapGuestSeat,
  registerAttendee,
  saveMaxTables,
  saveProjectGroups,
  setRegistrationOpen as updateRegistrationOpen,
  signOutAdmin,
  subscribeToAppSettings,
  subscribeToRegistrations,
} from '../utils/registrationService';

interface RegistrationKioskViewProps {
  embedded?: boolean;
}

export const RegistrationKioskView: React.FC<RegistrationKioskViewProps> = ({
  embedded = false,
}) => {
  const [records, setRecords] = useState<RegistrationRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [registrationOpen, setRegistrationOpen] = useState(true);
  const [togglingOpen, setTogglingOpen] = useState(false);
  const [showFlaggedOnly, setShowFlaggedOnly] = useState(false);
  const [tableFilter, setTableFilter] = useState<number | 'unassigned' | null>(null);
  const [projectGroups, setProjectGroups] = useState<string[]>(() => [...PROJECT_GROUPS]);
  const [editingProjects, setEditingProjects] = useState(false);
  const [projectsDraft, setProjectsDraft] = useState('');
  const [savingProjects, setSavingProjects] = useState(false);

  // Walk-in registration form state
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [projectName, setProjectName] = useState<string>('Other / Walk-in');
  const [editingSeatingId, setEditingSeatingId] = useState<string | null>(null);
  const [editTableNum, setEditTableNum] = useState('');
  const [editSeatNum, setEditSeatNum] = useState('');
  const [issuedPassId, setIssuedPassId] = useState<string | null>(null);
  const [issuedPassFallback, setIssuedPassFallback] = useState<RegistrationRecord | null>(null);
  const [issuedQrDataUrl, setIssuedQrDataUrl] = useState<string | null>(null);
  const [downloadingPass, setDownloadingPass] = useState(false);
  const [eventConfig, setEventConfig] = useState<EventLandingConfig>(EVENT_LANDING_CONFIG);
  const [editingEventDetails, setEditingEventDetails] = useState(false);
  const [importingRoster, setImportingRoster] = useState(false);
  const [packingSeating, setPackingSeating] = useState(false);
  const [clearingRoster, setClearingRoster] = useState(false);
  const [maxTables, setMaxTables] = useState(DEFAULT_MAX_TABLES);
  const [savingMaxTables, setSavingMaxTables] = useState(false);

  const issuedPass = useMemo(() => {
    if (!issuedPassId) return null;
    return records.find((r) => r.id === issuedPassId) ?? issuedPassFallback;
  }, [issuedPassId, records, issuedPassFallback]);

  const openPassPreview = (rec: RegistrationRecord) => {
    setIssuedPassId(rec.id);
    setIssuedPassFallback(rec);
  };

  const closePassPreview = () => {
    setIssuedPassId(null);
    setIssuedPassFallback(null);
  };

  useEffect(() => {
    if (!issuedPass?.id) {
      setIssuedQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(formatQrPayload(issuedPass.id), {
      width: 280,
      margin: 1,
      color: { dark: '#0e1f38', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setIssuedQrDataUrl(url);
      })
      .catch((err) => {
        console.warn('[kiosk] Failed to render QR pass preview:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [issuedPass?.id]);
  const [submitting, setSubmitting] = useState(false);
  const [formFeedback, setFormFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const supabaseReady = isSupabaseConfigured();

  const refreshList = useCallback(async () => {
    if (!supabaseReady) return;
    setLoading(true);
    const { records: rows, error } = await fetchRegistrations();
    setLoading(false);
    if (error) {
      setLoadError(error);
    } else {
      setLoadError(null);
      setRecords(rows);
    }
  }, [supabaseReady]);

  useEffect(() => {
    if (!supabaseReady) return;
    let cancelled = false;
    void refreshList();
    void fetchAppSettingsSnapshot().then((snap) => {
      if (cancelled) return;
      setRegistrationOpen(snap.registrationOpen);
      setProjectGroups(snap.projectGroups);
      setEventConfig(snap.eventConfig);
      setMaxTables(snap.maxTables);
    });
    const unsubRegs = subscribeToRegistrations(() => {
      void refreshList();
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
      if (typeof update.maxTables === 'number') {
        setMaxTables(update.maxTables);
      }
    });
    return () => {
      cancelled = true;
      unsubRegs();
      unsubSettings();
    };
  }, [supabaseReady, refreshList]);

  useEffect(() => {
    if (projectGroups.length > 0 && !projectGroups.includes(projectName)) {
      setProjectName(projectGroups[0]);
    }
  }, [projectGroups, projectName]);

  useEffect(() => {
    if (issuedPass) {
      void prewarmPartyPassPng(issuedPass, eventConfig);
    }
  }, [issuedPass, eventConfig]);

  const handleToggleRegistrationOpen = async () => {
    if (!supabaseReady || togglingOpen) return;
    const nextOpen = !registrationOpen;
    setTogglingOpen(true);
    const res = await updateRegistrationOpen(nextOpen);
    setTogglingOpen(false);
    if (res.ok) {
      setRegistrationOpen(nextOpen);
    } else {
      setLoadError(res.error ?? 'Failed to update registration status.');
    }
  };

  const handleRegisterWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormFeedback(null);
    setLoadError(null);
    setSubmitting(true);

    const res = await registerAttendee({
      fullName,
      email,
      contactNumber,
      projectName,
      source: 'kiosk',
    });

    setSubmitting(false);

    if (!res.ok || !res.record) {
      setFormFeedback({
        type: 'error',
        text: res.error ?? 'Failed to register attendee.',
      });
      return;
    }

    const seatTag =
      res.record.table_number != null
        ? ` (Table ${res.record.table_number}${
            res.record.seat_number != null ? `, Seat ${res.record.seat_number}` : ''
          } • ${res.record.project_name || projectName})`
        : '';

    setFormFeedback({
      type: 'success',
      text: `Checked in ${res.record.full_name}!${seatTag}`,
    });
    openPassPreview(res.record);
    setFullName('');
    setEmail('');
    setContactNumber('');
    void refreshList();
    nameInputRef.current?.focus();
  };

  const handleDelete = async (rec: RegistrationRecord) => {
    if (!window.confirm(`Remove "${rec.full_name}" from live registrations?`)) {
      return;
    }
    const res = await deleteRegistration(rec.id);
    if (res.ok) {
      setRecords((prev) => prev.filter((r) => r.id !== rec.id));
    } else {
      setLoadError(res.error ?? 'Failed to remove registration.');
    }
  };

  const handleBulkClearRoster = async () => {
    if (!supabaseReady || clearingRoster || records.length === 0) return;
    const typed = window.prompt(
      `Permanently delete ALL ${records.length} registration(s) from the live database?\n\nType DELETE to confirm:`
    );
    if (typed !== 'DELETE') return;

    setLoadError(null);
    setClearingRoster(true);
    const ids = records.map((r) => r.id);
    const res = await deleteRegistrationsByIds(ids);
    setClearingRoster(false);
    if (!res.ok) {
      setLoadError(res.error ?? 'Failed to clear registrations.');
      void refreshList();
      return;
    }
    setRecords([]);
    setTableFilter(null);
    closePassPreview();
    setFormFeedback({
      type: 'success',
      text: `Cleared ${res.deletedCount} registration(s) from the database.`,
    });
  };

  const handleSaveSeating = async (rec: RegistrationRecord) => {
    setLoadError(null);
    const parsedTable = editTableNum.trim() ? Number(editTableNum) : null;
    const parsedSeat = editSeatNum.trim() ? Number(editSeatNum) : null;
    if (
      (parsedTable !== null &&
        (!Number.isInteger(parsedTable) || parsedTable < 1 || parsedTable > MAX_TABLE_NUMBER)) ||
      (parsedSeat !== null &&
        (!Number.isInteger(parsedSeat) || parsedSeat < 1 || parsedSeat > MAX_MANUAL_SEAT_NUMBER))
    ) {
      setLoadError(
        `Table must be between 1 and ${MAX_TABLE_NUMBER}, and Seat between 1 and ${MAX_MANUAL_SEAT_NUMBER}.`
      );
      return;
    }

    let plan = resolveTableSeatAssignment(records, rec.id, parsedTable, parsedSeat, {
      allowSwap: false,
      seatsPerTable: MAX_MANUAL_SEAT_NUMBER,
    });
    let allowSwap = false;
    if (!plan.ok && parsedTable !== null && parsedSeat !== null) {
      const swapPlan = resolveTableSeatAssignment(records, rec.id, parsedTable, parsedSeat, {
        allowSwap: true,
        seatsPerTable: MAX_MANUAL_SEAT_NUMBER,
      });
      if (swapPlan.ok && swapPlan.swappedWith) {
        const confirmed = window.confirm(
          `${plan.error} Swap seats with ${swapPlan.swappedWith.full_name}?`
        );
        if (!confirmed) return;
        plan = swapPlan;
        allowSwap = true;
      }
    }

    if (!plan.ok) {
      setLoadError(plan.error ?? 'Cannot move guest to that seat.');
      return;
    }

    if (plan.updates.length === 0) {
      setEditingSeatingId(null);
      return;
    }

    const res = await moveOrSwapGuestSeat(rec, plan.targetTable, plan.targetSeat, {
      allowSwap,
      occupant: plan.swappedWith ?? null,
    });
    if (!res.ok) {
      setLoadError(res.error ?? 'Failed to update seating.');
      void refreshList();
      return;
    }

    const appliedUpdates = res.updates.length > 0 ? res.updates : plan.updates;
    const updateMap = new Map(appliedUpdates.map((u) => [u.id, u]));
    setRecords((prev) =>
      prev.map((r) => {
        const u = updateMap.get(r.id);
        return u ? { ...r, table_number: u.tableNumber, seat_number: u.seatNumber } : r;
      })
    );
    setEditingSeatingId(null);
  };

  const handleUpdateMaxTables = async (nextCount: number) => {
    if (!supabaseReady || savingMaxTables) return;
    const clamped = Math.max(1, Math.min(MAX_TABLE_NUMBER, Math.round(nextCount)));
    setSavingMaxTables(true);
    setLoadError(null);
    const res = await saveMaxTables(clamped);
    setSavingMaxTables(false);
    if (!res.ok) {
      setLoadError(res.error ?? 'Failed to update table count.');
      return;
    }
    setMaxTables(res.maxTables);
    setFormFeedback({
      type: 'success',
      text: `Venue table limit updated to ${res.maxTables} tables (${res.maxTables * DEFAULT_SEATS_PER_TABLE} seats).`,
    });
  };

  const handlePackIntoTables = async () => {
    if (!supabaseReady || packingSeating || records.length === 0) return;
    setLoadError(null);
    const plan = packGuestsIntoTables(records, { maxTables });
    if (plan.updates.length === 0) {
      setFormFeedback({
        type: 'success',
        text: `Seating is already packed into ${plan.tablesUsed} / ${plan.maxTables} tables.`,
      });
      return;
    }
    const overflowNote =
      plan.overflowCount > 0
        ? `\n\nNote: ${plan.overflowCount} guest(s) exceed ${maxTables * DEFAULT_SEATS_PER_TABLE} total seats and will be left unassigned.`
        : '';
    const confirmed = window.confirm(
      `Re-pack ${plan.seatedCount} guests into ${plan.tablesUsed} / ${plan.maxTables} tables?\n\n` +
        `• Projects with ≥ 10 members get dedicated full tables first.\n` +
        `• Smaller projects (< 10) are grouped together so each project stays at one table.${overflowNote}`
    );
    if (!confirmed) return;

    setPackingSeating(true);
    const res = await applyPackedSeating(plan.updates);
    setPackingSeating(false);
    if (!res.ok) {
      setLoadError(res.error ?? 'Failed to pack seating.');
      return;
    }
    const updateMap = new Map(plan.updates.map((u) => [u.id, u]));
    setRecords((prev) =>
      prev.map((r) => {
        const u = updateMap.get(r.id);
        return u ? { ...r, table_number: u.tableNumber, seat_number: u.seatNumber } : r;
      })
    );
    setTableFilter(null);
    setFormFeedback({
      type: 'success',
      text: `Packed ${plan.seatedCount} guests cleanly into ${plan.tablesUsed} / ${plan.maxTables} tables!`,
    });
  };

  const suspiciousMap = useMemo(() => findSuspiciousDuplicateIds(records), [records]);

  const tableSummaries = useMemo(() => {
    const map = buildSeatingMap(records);
    return map.tables
      .filter((t) => t.occupiedCount > 0)
      .map((t) => ({
        table: t.tableNumber,
        project: t.projectName ?? 'Other / Walk-in',
        count: t.occupiedCount,
        capacity: t.capacity,
      }));
  }, [records]);

  const unassignedCount = useMemo(
    () => records.filter((r) => r.table_number == null || r.seat_number == null).length,
    [records]
  );

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((r) => {
      if (showFlaggedOnly && !suspiciousMap.has(r.id)) return false;
      if (tableFilter === 'unassigned') {
        if (r.table_number != null && r.seat_number != null) return false;
      } else if (tableFilter !== null && r.table_number !== tableFilter) {
        return false;
      }
      if (!q) return true;
      return (
        r.full_name.toLowerCase().includes(q) ||
        (r.project_name?.toLowerCase().includes(q) ?? false) ||
        (r.email?.toLowerCase().includes(q) ?? false) ||
        (r.contact_number?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [records, searchQuery, showFlaggedOnly, tableFilter, suspiciousMap]);

  return (
    <div
      className={`relative w-full min-w-0 bg-slate-950 text-slate-100 flex flex-col ${
        embedded ? 'min-h-full flex-1' : 'min-h-dvh'
      }`}
    >
      {!embedded && <AnimatedWinterBackdrop theme="christmas" />}

      {/* Header */}
      {!embedded && (
        <header className="relative z-10 border-b border-slate-800/80 bg-slate-900/80 backdrop-blur-md px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-white/95 shadow-sm">
              <img
                src="/vonotec-logo.png"
                alt="Vonotec"
                className="h-5 w-auto object-contain"
              />
            </span>
            <div>
              <h1 className="font-display text-lg font-bold text-white leading-tight">
                Christmas Party Usher Kiosk
              </h1>
              <p className="text-[11px] text-slate-400">
                Paskong Vonotec check-in desk for walk-in &amp; phone-less guests
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {supabaseReady && (
              <button
                type="button"
                disabled={togglingOpen}
                onClick={handleToggleRegistrationOpen}
                className={`px-3 py-1.5 rounded-full border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50 ${
                  registrationOpen
                    ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/40 text-emerald-200'
                    : 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/50 text-amber-200'
                }`}
                title={
                  registrationOpen
                    ? 'Public mobile check-in is OPEN — click to pause'
                    : 'Public mobile check-in is PAUSED — click to reopen'
                }
              >
                {registrationOpen ? (
                  <>
                    <PauseCircle className="w-3.5 h-3.5" />
                    <span>Registration Open</span>
                  </>
                ) : (
                  <>
                    <PlayCircle className="w-3.5 h-3.5" />
                    <span>Registration Paused</span>
                  </>
                )}
              </button>
            )}
            <div className="px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-xs font-bold text-emerald-200 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              <span>{records.length} Registered</span>
            </div>
            <a
              href="?view=scanner"
              className="px-3 py-1.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-xs font-semibold text-emerald-200 flex items-center gap-1.5 transition"
            >
              <span>Gate Scanner</span>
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

      {embedded && supabaseReady && (
        <div className="relative z-10 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="px-3 py-1.5 rounded-full bg-slate-900 border border-slate-700 font-bold text-slate-200">
              {records.length} Total Registered
            </span>
            <span className="px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 font-bold text-emerald-200">
              {records.filter((r) => Boolean(r.door_checked_in_at)).length} Door Verified
            </span>
          </div>
          <button
            type="button"
            disabled={togglingOpen}
            onClick={handleToggleRegistrationOpen}
            className={`px-3.5 py-1.5 rounded-full border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50 ${
              registrationOpen
                ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/40 text-emerald-200'
                : 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/50 text-amber-200'
            }`}
          >
            {registrationOpen ? (
              <>
                <PauseCircle className="w-3.5 h-3.5" />
                <span>Public Registration: Open (Click to Pause)</span>
              </>
            ) : (
              <>
                <PlayCircle className="w-3.5 h-3.5" />
                <span>Public Registration: Paused (Click to Reopen)</span>
              </>
            )}
          </button>
        </div>
      )}

      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {!supabaseReady && (
          <div className="lg:col-span-12 rounded-xl border border-amber-400/40 bg-amber-950/60 px-4 py-3 text-xs text-amber-200 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-300" />
            <span>
              Supabase environment variables are not configured yet (`VITE_SUPABASE_URL` &amp;
              `VITE_SUPABASE_ANON_KEY`).
            </span>
          </div>
        )}

        {/* Left: Walk-in Form */}
        <section className="lg:col-span-5">
          <form
            onSubmit={handleRegisterWalkIn}
            className="rounded-2xl border border-slate-700/80 bg-slate-900/90 p-5 shadow-xl backdrop-blur-xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-amber-300" />
                <h2 className="font-display text-base font-bold text-white">
                  Register Walk-In Guest
                </h2>
              </div>
              {supabaseReady && (
                <button
                  type="button"
                  onClick={() => setEditingEventDetails(true)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-amber-300 inline-flex items-center gap-1 cursor-pointer transition"
                  title="Edit event date, venue, title, and sponsors"
                >
                  <Calendar className="w-3 h-3" />
                  <span>Edit Event Details</span>
                </button>
              )}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="kiosk-full-name"
                className="block text-xs font-bold uppercase tracking-wider text-slate-300"
              >
                Full Name <span className="text-rose-400">*</span>
              </label>
              <input
                ref={nameInputRef}
                id="kiosk-full-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Maria Santos"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="kiosk-project"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-300"
                >
                  Project / Group <span className="text-rose-400">*</span>
                </label>
                {supabaseReady && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!editingProjects) {
                        setProjectsDraft(projectGroups.join('\n'));
                      }
                      setEditingProjects((v) => !v);
                    }}
                    className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>{editingProjects ? 'Cancel' : 'Edit Projects'}</span>
                  </button>
                )}
              </div>
              {editingProjects ? (
                <div className="rounded-xl border border-amber-400/35 bg-slate-950/90 p-3 space-y-2">
                  <p className="text-[11px] text-slate-300">
                    One project name per line (updates live for all mobile guests &amp; ushers):
                  </p>
                  <textarea
                    rows={5}
                    value={projectsDraft}
                    onChange={(e) => setProjectsDraft(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    disabled={savingProjects}
                    onClick={async () => {
                      const lines = projectsDraft
                        .split(/\r?\n/)
                        .map((s) => s.trim())
                        .filter(Boolean);
                      if (lines.length === 0) {
                        setLoadError('Enter at least one project or group name before saving.');
                        return;
                      }
                      setSavingProjects(true);
                      setLoadError(null);
                      const res = await saveProjectGroups(lines);
                      setSavingProjects(false);
                      if (!res.ok) {
                        setLoadError(res.error ?? 'Failed to save project list.');
                        return;
                      }
                      setProjectGroups(res.projects);
                      if (!res.projects.includes(projectName)) {
                        setProjectName(res.projects[0] ?? 'Other / Walk-in');
                      }
                      setEditingProjects(false);
                      setFormFeedback({
                        type: 'success',
                        text: `Saved ${res.projects.length} project groups live!`,
                      });
                    }}
                    className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {savingProjects ? 'Saving...' : 'Save Project List'}
                  </button>
                </div>
              ) : (
                <select
                  id="kiosk-project"
                  required
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-amber-400"
                >
                  {projectGroups.map((proj) => (
                    <option key={proj} value={proj}>
                      {proj}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="kiosk-email"
                className="block text-xs font-bold uppercase tracking-wider text-slate-300"
              >
                Email Address <span className="text-slate-500 font-normal">(Optional)</span>
              </label>
              <input
                id="kiosk-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="e.g. maria@email.com"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="kiosk-contact"
                className="block text-xs font-bold uppercase tracking-wider text-slate-300"
              >
                Contact Number <span className="text-slate-500 font-normal">(Optional)</span>
              </label>
              <input
                id="kiosk-contact"
                type="tel"
                value={contactNumber}
                onChange={(e) => setContactNumber(e.target.value)}
                placeholder="e.g. 0917 123 4567"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            {formFeedback && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs flex items-start gap-2 border ${
                  formFeedback.type === 'success'
                    ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-950/60 text-rose-200'
                }`}
              >
                {formFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
                )}
                <span>{formFeedback.text}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !supabaseReady}
              className="vonotec-festive-btn w-full py-3 rounded-xl font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <UserPlus className="w-4 h-4" />
              <span>{submitting ? 'Adding Guest...' : 'Check In Guest'}</span>
            </button>
          </form>

          {issuedPass && (
            <div className="rounded-2xl border border-amber-300/45 bg-slate-900/95 p-4 sm:p-5 shadow-xl backdrop-blur-xl space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                    <Ticket className="w-3.5 h-3.5" />
                    <span>Official Party Pass</span>
                  </div>
                  <div className="font-display text-lg font-bold text-white">
                    {issuedPass.full_name}
                  </div>
                  {(issuedPass.table_number != null || issuedPass.project_name) && (
                    <div className="text-xs text-amber-200 font-semibold">
                      {issuedPass.table_number != null
                        ? `Table ${issuedPass.table_number}${
                            issuedPass.seat_number != null ? ` · Seat ${issuedPass.seat_number}` : ''
                          }`
                        : ''}
                      {issuedPass.table_number != null && issuedPass.project_name ? ' • ' : ''}
                      {issuedPass.project_name ?? ''}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={closePassPreview}
                  aria-label="Dismiss party pass"
                  className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                {issuedQrDataUrl && (
                  <div className="p-2 rounded-xl bg-white shadow shrink-0">
                    <img
                      src={issuedQrDataUrl}
                      alt={`QR Pass for ${issuedPass.full_name}`}
                      className="w-24 h-24 block"
                    />
                  </div>
                )}
                <div className="flex-1 min-w-[160px] space-y-2">
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    Save this PNG keepsake or let the guest snap a photo of their pass &amp; table assignment.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={downloadingPass}
                      onClick={async () => {
                        setDownloadingPass(true);
                        try {
                          await downloadPartyPassPng(issuedPass, eventConfig);
                        } catch (err) {
                          console.warn('[kiosk] Failed to download pass PNG:', err);
                          setLoadError('Could not download pass PNG on this browser.');
                        } finally {
                          setDownloadingPass(false);
                        }
                      }}
                      className="flex-1 py-2 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{downloadingPass ? 'Preparing...' : 'Save PNG'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await printPartyPass(issuedPass, eventConfig);
                        } catch (err) {
                          setLoadError(
                            err instanceof Error ? err.message : 'Could not open print preview.'
                          );
                        }
                      }}
                      className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Right: Live Attendee List */}
        <section className="lg:col-span-7 min-w-0 flex flex-col rounded-2xl border border-slate-700/80 bg-slate-900/90 p-4 sm:p-5 shadow-xl backdrop-blur-xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3 mb-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-bold text-white">
                Live Registered Attendees
              </h2>
              {suspiciousMap.size > 0 && (
                <button
                  type="button"
                  onClick={() => setShowFlaggedOnly((v) => !v)}
                  className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition ${
                    showFlaggedOnly
                      ? 'bg-amber-400 text-slate-950 border-amber-300'
                      : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/40 text-amber-200'
                  }`}
                >
                  <AlertTriangle className="w-3 h-3" />
                  <span>{suspiciousMap.size} Potential Duplicate(s)</span>
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {supabaseReady && (
                <button
                  type="button"
                  onClick={() => setImportingRoster(true)}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-[11px] font-semibold text-amber-200 inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import Roster</span>
                </button>
              )}
              {supabaseReady && records.length > 0 && (
                <button
                  type="button"
                  disabled={packingSeating}
                  onClick={() => void handlePackIntoTables()}
                  title={`Keep ≥10-member projects on dedicated tables and pack <10 projects together into ${maxTables} tables`}
                  className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-45 border border-sky-400/40 text-[11px] font-semibold text-sky-200 inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>{packingSeating ? 'Packing...' : `Pack into ${maxTables} Tables`}</span>
                </button>
              )}
              <button
                type="button"
                disabled={records.length === 0}
                onClick={() =>
                  downloadTextFile(
                    `paskong-vonotec-seating-${new Date().toISOString().slice(0, 10)}.csv`,
                    exportRegistrationsCsv(records)
                  )
                }
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-45 border border-slate-700 text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
              {supabaseReady && records.length > 0 && (
                <button
                  type="button"
                  disabled={clearingRoster}
                  onClick={() => void handleBulkClearRoster()}
                  title="Permanently delete all registrations (requires typing DELETE)"
                  className="px-2.5 py-1.5 rounded-lg bg-rose-950/70 hover:bg-rose-900/80 disabled:opacity-45 border border-rose-500/40 text-[11px] font-semibold text-rose-200 inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{clearingRoster ? 'Clearing...' : 'Clear All'}</span>
                </button>
              )}
              <div className="relative flex-1 sm:w-56">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search name, project, contact..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>
          </div>

          {(tableSummaries.length > 0 || unassignedCount > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 pb-3 mb-3 border-b border-slate-800/80">
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                  tableSummaries.some((t) => t.table > maxTables) ||
                  tableSummaries.length > maxTables
                    ? 'bg-rose-950/70 text-rose-200 border-rose-500/50'
                    : 'bg-emerald-950/50 text-emerald-200 border-emerald-500/40'
                }`}
              >
                {tableSummaries.length} / {maxTables} Tables Used
              </span>
              {supabaseReady && (
                <button
                  type="button"
                  disabled={savingMaxTables || maxTables >= MAX_TABLE_NUMBER}
                  onClick={() => void handleUpdateMaxTables(maxTables + 1)}
                  title="Add an extra table for unexpected walk-ins"
                  className="px-2.5 py-1 rounded-full text-[11px] font-semibold border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 inline-flex items-center gap-1 cursor-pointer transition disabled:opacity-45"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Table</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setTableFilter(null)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition ${
                  tableFilter === null
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-slate-500'
                }`}
              >
                All Tables ({records.length})
              </button>
              {unassignedCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setTableFilter((cur) => (cur === 'unassigned' ? null : 'unassigned'))
                  }
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition ${
                    tableFilter === 'unassigned'
                      ? 'bg-amber-400 text-slate-950 border-amber-300'
                      : 'bg-rose-950/60 text-rose-200 border-rose-500/45 hover:border-rose-400'
                  }`}
                >
                  Unassigned ({unassignedCount})
                </button>
              )}
              {tableSummaries.map((t) => (
                <button
                  key={t.table}
                  type="button"
                  onClick={() => setTableFilter((cur) => (cur === t.table ? null : t.table))}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition ${
                    tableFilter === t.table
                      ? 'bg-amber-400 text-slate-950 border-amber-300'
                      : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-slate-500'
                  }`}
                >
                  T{t.table} · {t.project} ({t.count}/10)
                </button>
              ))}
            </div>
          )}

          {loadError && (
            <div className="mb-3 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
              {loadError}
            </div>
          )}

          <div className="flex-1 overflow-y-auto max-h-[520px] space-y-2 pr-1">
            {loading && records.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">Loading registrations...</p>
            ) : filteredRecords.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">
                {records.length === 0
                  ? 'No guests registered yet.'
                  : 'No matching attendees found.'}
              </p>
            ) : (
              filteredRecords.map((rec) => {
                const contactMeta = [rec.email, rec.contact_number].filter(Boolean).join(' • ');
                const duplicateReason = suspiciousMap.get(rec.id);
                return (
                  <div
                    key={rec.id}
                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border transition ${
                      duplicateReason
                        ? 'border-amber-400/50 bg-amber-950/30 hover:border-amber-300/70'
                        : 'bg-slate-950/70 border-slate-800/80 hover:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-white truncate">
                          {rec.full_name}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            rec.source === 'mobile'
                              ? 'bg-sky-500/15 text-sky-300 border border-sky-400/20'
                              : 'bg-amber-500/15 text-amber-300 border border-amber-400/20'
                          }`}
                        >
                          {rec.source === 'mobile' ? (
                            <Smartphone className="w-2.5 h-2.5" />
                          ) : (
                            <Tablet className="w-2.5 h-2.5" />
                          )}
                          {rec.source === 'mobile' ? 'Phone' : 'Kiosk'}
                        </span>
                      {rec.table_number != null && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-400/15 text-amber-200 border border-amber-300/35">
                          Table {rec.table_number}
                          {rec.seat_number != null ? ` · Seat ${rec.seat_number}` : ''}
                        </span>
                      )}
                      {rec.project_name && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-800 text-slate-200 border border-slate-700">
                          {rec.project_name}
                        </span>
                      )}
                      <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            rec.door_checked_in_at
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/25'
                              : 'bg-slate-800 text-slate-400 border border-slate-700'
                          }`}
                        >
                          {rec.door_checked_in_at ? 'Door Verified' : 'Pending Door Scan'}
                        </span>
                      </div>
                      {editingSeatingId === rec.id && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <label className="text-[11px] text-slate-300 flex items-center gap-1">
                            Table
                            <input
                              type="number"
                              min={1}
                              value={editTableNum}
                              onChange={(e) => setEditTableNum(e.target.value)}
                              className="w-14 px-2 py-0.5 rounded bg-slate-900 border border-slate-600 text-xs text-white"
                            />
                          </label>
                          <label className="text-[11px] text-slate-300 flex items-center gap-1">
                            Seat
                            <input
                              type="number"
                              min={1}
                              max={MAX_MANUAL_SEAT_NUMBER}
                              value={editSeatNum}
                              onChange={(e) => setEditSeatNum(e.target.value)}
                              className="w-14 px-2 py-0.5 rounded bg-slate-900 border border-slate-600 text-xs text-white"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => void handleSaveSeating(rec)}
                            className="px-2 py-0.5 rounded bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3 h-3" /> Save
                          </button>
                        </div>
                      )}
                      {contactMeta && (
                        <p className="text-xs text-slate-400 truncate">{contactMeta}</p>
                      )}
                      {duplicateReason && (
                        <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-amber-300">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>{duplicateReason}</span>
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openPassPreview(rec)}
                        title="Issue / View Party Pass"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-300 hover:bg-emerald-500/10 transition cursor-pointer"
                      >
                        <Ticket className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (editingSeatingId === rec.id) {
                            setEditingSeatingId(null);
                          } else {
                            setEditingSeatingId(rec.id);
                            setEditTableNum(rec.table_number != null ? String(rec.table_number) : '');
                            setEditSeatNum(rec.seat_number != null ? String(rec.seat_number) : '');
                          }
                        }}
                        title="Edit table & seat"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-amber-300 hover:bg-amber-500/10 transition cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(rec)}
                        title="Remove entry"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </main>

      {editingEventDetails && (
        <EventDetailsEditor
          config={eventConfig}
          onSaved={(next) => {
            setEventConfig(next);
            setFormFeedback({
              type: 'success',
              text: 'Event details saved live for all guests!',
            });
          }}
          onClose={() => setEditingEventDetails(false)}
        />
      )}

      {importingRoster && (
        <RosterImportModal
          existingRecords={records}
          projectGroups={projectGroups}
          onImported={(result) => {
            void refreshList();
            const projNote =
              result.addedProjects.length > 0
                ? `, added ${result.addedProjects.length} new project(s)`
                : '';
            const dupNote =
              result.skippedDuplicateCount > 0
                ? `, skipped ${result.skippedDuplicateCount} duplicate(s)`
                : '';
            const errNote = result.errorCount > 0 ? `, ${result.errorCount} failed` : '';
            setFormFeedback({
              type: result.errorCount > 0 && result.addedCount === 0 ? 'error' : 'success',
              text: `Imported ${result.addedCount} pre-loaded attendee(s)${projNote}${dupNote}${errNote}.`,
            });
            if (result.errors.length > 0) {
              setLoadError(result.errors.join(' | '));
            }
          }}
          onClose={() => setImportingRoster(false)}
        />
      )}
    </div>
  );
};

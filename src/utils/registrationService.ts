import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import {
  EVENT_LANDING_CONFIG,
  EventLandingConfig,
  PROJECT_GROUPS,
  SponsorItem,
} from '../data/eventLanding';
import { Participant } from '../types/raffle';
import { sanitizeCsvFormula } from './storage';
import { getSupabaseClient } from './supabaseClient';

export type RegistrationSource = 'mobile' | 'kiosk';

export interface RegistrationRecord {
  id: string;
  full_name: string;
  email: string | null;
  contact_number: string | null;
  device_id?: string | null;
  source: RegistrationSource;
  project_name?: string | null;
  table_number?: number | null;
  seat_number?: number | null;
  door_checked_in_at?: string | null;
  created_at: string;
}

export interface RegisterAttendeeInput {
  fullName: string;
  email?: string;
  contactNumber?: string;
  projectName?: string;
  source: RegistrationSource;
  doorVerified?: boolean;
}

export interface RegisterAttendeeResult {
  ok: boolean;
  record?: RegistrationRecord;
  error?: string;
  isDuplicate?: boolean;
}

const DEVICE_ID_STORAGE_KEY = 'vonotec_device_id_v1';
const EMAIL_REGEX = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const BLOCKED_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'fake.com',
  'mailinator.com',
  'tempmail.com',
  'yopmail.com',
  'guerrillamail.com',
]);

export function getKioskPin(): string {
  const raw = import.meta.env.VITE_KIOSK_PIN;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : '1225';
}

export function normalizeNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizePhoneDigits(phone: string): string {
  return phone.replace(/\D/g, '');
}

export function isValidEmail(email: string): boolean {
  const clean = normalizeEmail(email);
  if (!EMAIL_REGEX.test(clean)) return false;
  const domain = clean.split('@')[1] ?? '';
  return !BLOCKED_EMAIL_DOMAINS.has(domain);
}

export function isValidMobileNumber(phone: string): boolean {
  const digits = normalizePhoneDigits(phone);
  let core: string | null = null;
  if (/^09\d{9}$/.test(digits)) {
    core = digits.slice(1);
  } else if (/^639\d{9}$/.test(digits)) {
    core = digits.slice(2);
  } else if (/^9\d{9}$/.test(digits)) {
    core = digits;
  }
  if (!core) return false;
  if (/^9(\d)\1{8}$/.test(core)) return false;
  if (core === '9123456789' || core === '9987654321' || core === '9876543210') return false;
  return true;
}

export function getOrCreateDeviceId(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (existing && existing.trim().length >= 8) {
        return existing;
      }
      const next =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, next);
      return next;
    }
  } catch {
    // Fall back to an in-memory ID if localStorage is blocked
  }
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function registerAttendee(
  input: RegisterAttendeeInput
): Promise<RegisterAttendeeResult> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      ok: false,
      error: 'Registration database is not configured yet. Please ask the event host.',
    };
  }

  const fullName = input.fullName.trim().replace(/\s+/g, ' ');
  const emailRaw = input.email?.trim() ?? '';
  const contactRaw = input.contactNumber?.trim().replace(/\s+/g, ' ') ?? '';
  const email = emailRaw ? normalizeEmail(emailRaw) : null;
  const contactNumber = contactRaw || null;

  if (fullName.length < 2) {
    return { ok: false, error: 'Please enter your full name (at least 2 characters).' };
  }

  if (email && !isValidEmail(email)) {
    return {
      ok: false,
      error: 'Please enter a valid email address (test/disposable domains are not allowed).',
    };
  }

  if (contactNumber && !isValidMobileNumber(contactNumber)) {
    return {
      ok: false,
      error: 'Please enter a valid PH mobile number (e.g. 0917 123 4567 or +63 917 123 4567).',
    };
  }

  if (input.source === 'mobile' && !email && !contactNumber) {
    return {
      ok: false,
      error: 'Please provide your email address or mobile number (at least one is required).',
    };
  }

  const deviceId = input.source === 'mobile' ? getOrCreateDeviceId() : null;
  const projectName = input.projectName?.trim() || 'Other / Walk-in';

  let inserted: RegistrationRecord | null;
  let error: { code?: string; message?: string; details?: string } | null;

  const shouldDoorVerify = input.doorVerified ?? input.source === 'kiosk';
  if (input.source === 'mobile') {
    const res = await client.rpc('register_guest', {
      p_full_name: fullName,
      p_email: email,
      p_contact_number: contactNumber,
      p_device_id: deviceId,
      p_project_name: projectName,
    });
    error = res.error;
    const rows = Array.isArray(res.data) ? res.data : res.data ? [res.data] : [];
    inserted = (rows[0] as RegistrationRecord | undefined) ?? null;
  } else {
    const res = await client
      .from('registrations')
      .insert({
        full_name: fullName,
        email,
        contact_number: contactNumber,
        device_id: null,
        source: input.source,
        project_name: projectName,
        door_checked_in_at: shouldDoorVerify ? new Date().toISOString() : null,
      })
      .select()
      .single();
    error = res.error;
    inserted = (res.data as RegistrationRecord | null) ?? null;
  }

  if (error) {
    const msgUpper = (error.message ?? '').toUpperCase();
    if (msgUpper.includes('REGISTRATION_PAUSED')) {
      return {
        ok: false,
        error:
          'Public registration is currently paused by the event host. Please check in at the Usher Desk.',
      };
    }
    if (msgUpper.includes('CONTACT_REQUIRED')) {
      return {
        ok: false,
        error: 'Please provide your email address or mobile number (at least one is required).',
      };
    }
    if (msgUpper.includes('INVALID_NAME')) {
      return {
        ok: false,
        error: 'Please enter your full name (at least 2 characters).',
      };
    }
    if (msgUpper.includes('INVALID_EMAIL')) {
      return {
        ok: false,
        error: 'Please enter a valid email address (test/disposable domains are not allowed).',
      };
    }
    if (msgUpper.includes('INVALID_PHONE')) {
      return {
        ok: false,
        error:
          'Please enter a valid PH mobile number (e.g. 0917 123 4567 or +63 917 123 4567).',
      };
    }
    if (error.code === '23505') {
      const detail = `${error.message ?? ''} ${error.details ?? ''}`.toLowerCase();
      if (detail.includes('email')) {
        return {
          ok: false,
          isDuplicate: true,
          error: 'This email address is already registered for Paskong Vonotec!',
        };
      }
      if (detail.includes('phone')) {
        return {
          ok: false,
          isDuplicate: true,
          error: 'This contact number is already registered for Paskong Vonotec!',
        };
      }
      if (detail.includes('device')) {
        return {
          ok: false,
          isDuplicate: true,
          error:
            'This device has already been used to check in. Ask the Usher Desk if you need assistance.',
        };
      }
      return {
        ok: false,
        isDuplicate: true,
        error: `"${fullName}" is already checked in for Paskong Vonotec!`,
      };
    }

    if (error.code === '42501') {
      return {
        ok: false,
        error:
          'Public registration is currently paused by the event host. Please check in at the Usher Desk.',
      };
    }

    return { ok: false, error: error.message || 'Could not complete registration.' };
  }

  if (!inserted) {
    return { ok: false, error: 'Could not complete registration.' };
  }

  return { ok: true, record: inserted };
}

export async function checkIsAdmin(): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const { data, error } = await client.rpc('is_admin');
  if (error) return false;
  return Boolean(data);
}

export async function signOutAdmin(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  await client.auth.signOut();
}

export async function recoverGuestPass(
  fullName: string,
  contact: string,
  projectName?: string
): Promise<{ ok: boolean; record?: RegistrationRecord; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      ok: false,
      error: 'Registration database is not configured yet. Please ask the event host.',
    };
  }

  const cleanName = fullName.trim().replace(/\s+/g, ' ');
  const cleanContact = contact.trim();
  const cleanProject = (projectName ?? '').trim().replace(/\s+/g, ' ');
  if (cleanName.length < 2 || (cleanContact.length < 4 && cleanProject.length === 0)) {
    return {
      ok: false,
      error: 'Enter your registered full name and either your project or email/mobile number.',
    };
  }

  try {
    const { data, error } = await client.rpc('recover_guest_pass', {
      p_full_name: cleanName,
      p_contact: cleanContact.length >= 4 ? cleanContact : null,
      p_project_name: cleanContact.length >= 4 ? null : cleanProject,
    });
    if (error) {
      return { ok: false, error: error.message || 'Could not look up your pass right now.' };
    }
    const rows = Array.isArray(data) ? data : data ? [data] : [];
    const found = (rows[0] as RegistrationRecord | undefined) ?? null;
    if (!found) {
      return {
        ok: false,
        error:
          'No matching pass found. Check that your full name and project (or email/mobile) match what is on file.',
      };
    }
    return { ok: true, record: found };
  } catch (err) {
    console.warn('[registration] Network error recovering guest pass:', err);
    return { ok: false, error: 'Network error while looking up your pass. Please try again.' };
  }
}

export interface BulkImportGuestInput {
  fullName: string;
  projectName: string;
  email?: string;
  contactNumber?: string;
}

export interface BulkImportRegistrationsResult {
  addedCount: number;
  skippedDuplicateCount: number;
  errorCount: number;
  addedProjects: string[];
  errors: string[];
}

export async function bulkImportRegistrations(
  rows: BulkImportGuestInput[],
  options?: {
    existingRecords?: RegistrationRecord[];
    existingProjects?: string[];
    autoAddProjects?: boolean;
    onProgress?: (done: number, total: number) => void;
  }
): Promise<BulkImportRegistrationsResult> {
  if (rows.length === 0) {
    return { addedCount: 0, skippedDuplicateCount: 0, errorCount: 0, addedProjects: [], errors: [] };
  }

  const baseRecords = options?.existingRecords ?? (await fetchRegistrations()).records;
  const knownNames = new Set(baseRecords.map((r) => normalizeNameKey(r.full_name)));

  const baseProjects = options?.existingProjects ?? (await fetchProjectGroups()).projects;
  const knownProjectKeys = new Set(baseProjects.map((p) => p.trim().toLowerCase()));
  const addedProjects: string[] = [];

  for (const row of rows) {
    const proj = row.projectName.trim().replace(/\s+/g, ' ');
    if (proj && !knownProjectKeys.has(proj.toLowerCase())) {
      knownProjectKeys.add(proj.toLowerCase());
      addedProjects.push(proj);
    }
  }

  if (options?.autoAddProjects !== false && addedProjects.length > 0) {
    await saveProjectGroups([...baseProjects, ...addedProjects]);
  }

  let addedCount = 0;
  let skippedDuplicateCount = 0;
  let errorCount = 0;
  const errors: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const key = normalizeNameKey(row.fullName);
    if (knownNames.has(key)) {
      skippedDuplicateCount += 1;
      options?.onProgress?.(i + 1, rows.length);
      continue;
    }

    const res = await registerAttendee({
      fullName: row.fullName,
      projectName: row.projectName,
      email: row.email,
      contactNumber: row.contactNumber,
      source: 'kiosk',
      doorVerified: false,
    });

    if (res.ok && res.record) {
      addedCount += 1;
      knownNames.add(key);
    } else if (res.isDuplicate) {
      skippedDuplicateCount += 1;
      knownNames.add(key);
    } else {
      errorCount += 1;
      if (errors.length < 5) {
        errors.push(`${row.fullName}: ${res.error ?? 'Failed to import'}`);
      }
    }
    options?.onProgress?.(i + 1, rows.length);
  }

  return {
    addedCount,
    skippedDuplicateCount,
    errorCount,
    addedProjects,
    errors,
  };
}

export async function verifyGuestPassExists(id: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || !id) return true;
  const { data, error } = await client.rpc('check_guest_pass', { p_id: id });
  if (error) return true;
  return Boolean(data);
}

export async function getGuestPassStatus(id: string): Promise<{
  exists: boolean;
  doorCheckedInAt: string | null;
  projectName?: string | null;
  tableNumber?: number | null;
  seatNumber?: number | null;
}> {
  const client = getSupabaseClient();
  if (!client || !id) return { exists: true, doorCheckedInAt: null };
  try {
    const { data, error } = await client.rpc('get_guest_pass_status', { p_id: id });
    if (error) {
      console.warn('[registration] Failed to check guest pass status:', error.message);
      return { exists: true, doorCheckedInAt: null };
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          exists_in_db?: boolean;
          door_checked_in_at?: string | null;
          project_name?: string | null;
          table_number?: number | null;
          seat_number?: number | null;
        }
      | undefined;
    if (!row) return { exists: true, doorCheckedInAt: null };
    return {
      exists: Boolean(row.exists_in_db),
      doorCheckedInAt: row.door_checked_in_at ?? null,
      projectName: row.project_name ?? null,
      tableNumber: row.table_number ?? null,
      seatNumber: row.seat_number ?? null,
    };
  } catch (err) {
    console.warn('[registration] Network error checking guest pass status:', err);
    return { exists: true, doorCheckedInAt: null };
  }
}

export async function fetchRegistrations(): Promise<{
  records: RegistrationRecord[];
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { records: [], error: 'Supabase is not configured yet.' };
  }

  const { data, error } = await client
    .from('registrations')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    return { records: [], error: error.message };
  }

  return { records: (data ?? []) as RegistrationRecord[] };
}

export async function deleteRegistration(id: string): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Supabase is not configured yet.' };
  }

  const { error } = await client.from('registrations').delete().eq('id', id);
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function deleteRegistrationsByIds(
  ids: string[]
): Promise<{ ok: boolean; deletedCount: number; error?: string }> {
  if (ids.length === 0) return { ok: true, deletedCount: 0 };
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, deletedCount: 0, error: 'Supabase is not configured yet.' };
  }

  let deletedCount = 0;
  const CHUNK_SIZE = 200;
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHUNK_SIZE);
    const { error } = await client.from('registrations').delete().in('id', chunk);
    if (error) {
      return { ok: false, deletedCount, error: error.message };
    }
    deletedCount += chunk.length;
  }
  return { ok: true, deletedCount };
}

export async function updateGuestSeating(
  id: string,
  seating: { projectName?: string; tableNumber?: number | null; seatNumber?: number | null }
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Supabase is not configured yet.' };
  }

  const patch: Record<string, unknown> = {};
  if (seating.projectName !== undefined) {
    patch.project_name = seating.projectName.trim() || 'Other / Walk-in';
  }
  if (seating.tableNumber !== undefined) {
    patch.table_number = seating.tableNumber;
  }
  if (seating.seatNumber !== undefined) {
    patch.seat_number = seating.seatNumber;
  }

  const { data, error } = await client
    .from('registrations')
    .update(patch)
    .eq('id', id)
    .select('id');
  if (error) {
    const code = (error as { code?: string }).code;
    if (code === '23505' || error.message.toLowerCase().includes('unique')) {
      return { ok: false, error: 'That seat was just assigned by another usher. Refreshing list...' };
    }
    return { ok: false, error: error.message };
  }
  if (!Array.isArray(data) || data.length === 0) {
    return { ok: false, error: 'Guest record not found or already deleted.' };
  }
  return { ok: true };
}

export async function moveOrSwapGuestSeat(
  movingGuest: RegistrationRecord,
  targetTable: number | null,
  targetSeat: number | null,
  options?: { allowSwap?: boolean; occupant?: RegistrationRecord | null }
): Promise<{
  ok: boolean;
  updates: Array<{ id: string; tableNumber: number | null; seatNumber: number | null }>;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, updates: [], error: 'Supabase is not configured yet.' };
  }

  const allowSwap = Boolean(options?.allowSwap);
  const { data, error } = await client.rpc('move_or_swap_guest_seat', {
    p_guest_id: movingGuest.id,
    p_target_table: targetTable,
    p_target_seat: targetSeat,
    p_allow_swap: allowSwap,
  });

  if (!error) {
    const rows = Array.isArray(data)
      ? (data as Array<{ updated_id: string; table_number: number | null; seat_number: number | null }>)
      : [];
    return {
      ok: true,
      updates: rows.map((r) => ({
        id: r.updated_id,
        tableNumber: r.table_number,
        seatNumber: r.seat_number,
      })),
    };
  }

  const code = (error as { code?: string }).code;
  const msg = error.message || 'Failed to update seating.';
  const missingRpc =
    code === 'PGRST202' ||
    code === '42883' ||
    msg.toLowerCase().includes('move_or_swap_guest_seat');

  if (!missingRpc) {
    return { ok: false, updates: [], error: msg };
  }

  // Fallback when move_or_swap_guest_seat RPC is not yet deployed: perform reversible swap/move
  const occupant = options?.occupant ?? null;
  if (allowSwap && occupant && movingGuest.table_number != null && movingGuest.seat_number != null) {
    const prevTable = movingGuest.table_number;
    const prevSeat = movingGuest.seat_number;

    const parkRes = await updateGuestSeating(movingGuest.id, { tableNumber: null, seatNumber: null });
    if (!parkRes.ok) {
      return { ok: false, updates: [], error: parkRes.error };
    }
    const moveOccupantRes = await updateGuestSeating(occupant.id, {
      tableNumber: prevTable,
      seatNumber: prevSeat,
    });
    if (!moveOccupantRes.ok) {
      await updateGuestSeating(movingGuest.id, { tableNumber: prevTable, seatNumber: prevSeat });
      return { ok: false, updates: [], error: moveOccupantRes.error };
    }
    const moveTargetRes = await updateGuestSeating(movingGuest.id, {
      tableNumber: targetTable,
      seatNumber: targetSeat,
    });
    if (!moveTargetRes.ok) {
      await updateGuestSeating(occupant.id, { tableNumber: targetTable, seatNumber: targetSeat });
      await updateGuestSeating(movingGuest.id, { tableNumber: prevTable, seatNumber: prevSeat });
      return { ok: false, updates: [], error: moveTargetRes.error };
    }
    return {
      ok: true,
      updates: [
        { id: movingGuest.id, tableNumber: targetTable, seatNumber: targetSeat },
        { id: occupant.id, tableNumber: prevTable, seatNumber: prevSeat },
      ],
    };
  }

  const singleRes = await updateGuestSeating(movingGuest.id, {
    tableNumber: targetTable,
    seatNumber: targetSeat,
  });
  if (!singleRes.ok) {
    return { ok: false, updates: [], error: singleRes.error };
  }
  return {
    ok: true,
    updates: [{ id: movingGuest.id, tableNumber: targetTable, seatNumber: targetSeat }],
  };
}

export async function applyPackedSeating(
  updates: Array<{ id: string; tableNumber: number | null; seatNumber: number | null }>
): Promise<{ ok: boolean; error?: string }> {
  if (updates.length === 0) return { ok: true };
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Supabase is not configured yet.' };
  }

  const payload = updates.map((u) => ({
    id: u.id,
    table_number: u.tableNumber,
    seat_number: u.seatNumber,
  }));

  const { error } = await client.rpc('repack_seating_into_tables', {
    p_updates: payload,
  });

  if (!error) return { ok: true };

  const code = (error as { code?: string }).code;
  const msg = error.message || 'Failed to pack seating.';
  const missingRpc =
    code === 'PGRST202' ||
    code === '42883' ||
    msg.toLowerCase().includes('repack_seating_into_tables');

  if (!missingRpc) {
    return { ok: false, error: msg };
  }

  // Fallback when repack_seating_into_tables RPC is not yet deployed
  const ids = updates.map((u) => u.id);
  const { error: clearErr } = await client
    .from('registrations')
    .update({ table_number: null, seat_number: null })
    .in('id', ids);

  if (clearErr) {
    return { ok: false, error: clearErr.message };
  }

  for (const upd of updates) {
    const res = await updateGuestSeating(upd.id, {
      tableNumber: upd.tableNumber,
      seatNumber: upd.seatNumber,
    });
    if (!res.ok) {
      return { ok: false, error: res.error ?? 'Failed while applying packed seating.' };
    }
  }
  return { ok: true };
}

function escapeCsvCell(value: string): string {
  const safe = sanitizeCsvFormula(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportRegistrationsCsv(records: RegistrationRecord[]): string {
  const header = 'Name,Project,Table,Seat,Email,Phone,Source,Door Verified,Registered At';
  const sorted = [...records].sort((a, b) => {
    const ta = a.table_number ?? 9999;
    const tb = b.table_number ?? 9999;
    if (ta !== tb) return ta - tb;
    const sa = a.seat_number ?? 9999;
    const sb = b.seat_number ?? 9999;
    if (sa !== sb) return sa - sb;
    return a.full_name.localeCompare(b.full_name);
  });

  const rows = sorted.map((r) =>
    [
      r.full_name,
      r.project_name || 'Other / Walk-in',
      r.table_number != null ? `Table ${r.table_number}` : '',
      r.seat_number != null ? `Seat ${r.seat_number}` : '',
      r.email ?? '',
      r.contact_number ?? '',
      r.source === 'kiosk' ? 'Usher Kiosk' : 'Mobile QR',
      r.door_checked_in_at ? 'Verified' : 'Pending',
      new Date(r.created_at).toLocaleString(),
    ]
      .map((cell) => escapeCsvCell(String(cell)))
      .join(',')
  );

  return [header, ...rows].join('\n');
}

let realtimeChannelSeq = 0;

export function subscribeToRegistrations(onChange: () => void): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  const channel = client
    .channel(`registrations_realtime_${++realtimeChannelSeq}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'registrations' },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}

export async function fetchRegistrationOpen(): Promise<{ open: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { open: true };
  }

  const { data, error } = await client
    .from('app_settings')
    .select('registration_open')
    .eq('key', 'event')
    .maybeSingle();

  if (error) {
    return { open: true, error: error.message };
  }

  if (!data) {
    return { open: true };
  }

  return { open: Boolean((data as { registration_open?: boolean }).registration_open) };
}

export async function setRegistrationOpen(
  open: boolean
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'Supabase is not configured yet.' };
  }

  const { error } = await client.from('app_settings').upsert(
    {
      key: 'event',
      registration_open: open,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export interface AppSettingsUpdate {
  registrationOpen?: boolean;
  projectGroups?: string[];
  eventConfig?: EventLandingConfig;
  maxTables?: number;
}

export interface AppSettingsSnapshot {
  registrationOpen: boolean;
  projectGroups: string[];
  eventConfig: EventLandingConfig;
  maxTables: number;
  error?: string;
}

export function normalizeMaxTables(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 15;
  return Math.max(1, Math.min(200, Math.round(raw)));
}

interface AppSettingsHub {
  channel: RealtimeChannel;
  listeners: Set<(update: AppSettingsUpdate) => void>;
}

const appSettingsHubs = new WeakMap<SupabaseClient, AppSettingsHub>();

function parseAppSettingsRow(row: Record<string, unknown> | null): AppSettingsUpdate {
  if (!row) return {};
  const update: AppSettingsUpdate = {};
  if (typeof row.registration_open === 'boolean') {
    update.registrationOpen = row.registration_open;
  }
  if ('project_groups' in row) {
    update.projectGroups = normalizeProjectGroups(row.project_groups);
  }
  if ('event_config' in row) {
    update.eventConfig = normalizeEventLandingConfig(row.event_config);
  }
  if (typeof row.max_tables === 'number') {
    update.maxTables = normalizeMaxTables(row.max_tables);
  }
  return update;
}

export async function fetchAppSettingsSnapshot(): Promise<AppSettingsSnapshot> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      registrationOpen: true,
      projectGroups: [...PROJECT_GROUPS],
      eventConfig: normalizeEventLandingConfig(null),
      maxTables: 15,
    };
  }

  try {
    const { data, error } = await client
      .from('app_settings')
      .select('registration_open, project_groups, event_config, max_tables')
      .eq('key', 'event')
      .maybeSingle();

    if (error) {
      return {
        registrationOpen: true,
        projectGroups: [...PROJECT_GROUPS],
        eventConfig: normalizeEventLandingConfig(null),
        maxTables: 15,
        error: error.message,
      };
    }

    const row = (data as Record<string, unknown> | null) ?? null;
    return {
      registrationOpen:
        row && typeof row.registration_open === 'boolean' ? row.registration_open : true,
      projectGroups: normalizeProjectGroups(row?.project_groups),
      eventConfig: normalizeEventLandingConfig(row?.event_config),
      maxTables: normalizeMaxTables(row?.max_tables),
    };
  } catch (err) {
    console.warn('[registration] Failed to fetch app settings snapshot:', err);
    return {
      registrationOpen: true,
      projectGroups: [...PROJECT_GROUPS],
      eventConfig: normalizeEventLandingConfig(null),
      maxTables: 15,
    };
  }
}

export async function saveMaxTables(
  maxTables: number
): Promise<{ ok: boolean; maxTables: number; error?: string }> {
  const clamped = normalizeMaxTables(maxTables);
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, maxTables: clamped, error: 'Supabase is not configured yet.' };
  }

  const { error } = await client.from('app_settings').upsert(
    {
      key: 'event',
      max_tables: clamped,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );

  if (error) {
    return { ok: false, maxTables: clamped, error: error.message };
  }
  return { ok: true, maxTables: clamped };
}

export function subscribeToAppSettings(
  onChange: (update: AppSettingsUpdate) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  let hub = appSettingsHubs.get(client);
  if (!hub) {
    const listeners = new Set<(update: AppSettingsUpdate) => void>();
    const channel = client
      .channel(`app_settings_shared_${++realtimeChannelSeq}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_settings', filter: 'key=eq.event' },
        (payload) => {
          const nextRow = (payload.new as Record<string, unknown> | null) ?? null;
          const update = parseAppSettingsRow(nextRow);
          if (
            update.registrationOpen === undefined &&
            update.projectGroups === undefined &&
            update.eventConfig === undefined
          ) {
            return;
          }
          for (const listener of listeners) {
            listener(update);
          }
        }
      )
      .subscribe();
    hub = { channel, listeners };
    appSettingsHubs.set(client, hub);
  }

  hub.listeners.add(onChange);

  return () => {
    const activeHub = appSettingsHubs.get(client);
    if (!activeHub) return;
    activeHub.listeners.delete(onChange);
    if (activeHub.listeners.size === 0) {
      appSettingsHubs.delete(client);
      void client.removeChannel(activeHub.channel);
    }
  };
}

export function subscribeToRegistrationStatus(onChange: (open: boolean) => void): () => void {
  return subscribeToAppSettings((update) => {
    if (typeof update.registrationOpen === 'boolean') {
      onChange(update.registrationOpen);
    }
  });
}

export function normalizeProjectGroups(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...PROJECT_GROUPS];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().replace(/\s+/g, ' ');
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(trimmed);
  }
  return cleaned.length > 0 ? cleaned : [...PROJECT_GROUPS];
}

export async function fetchProjectGroups(): Promise<{ projects: string[]; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { projects: [...PROJECT_GROUPS] };
  }

  try {
    const { data, error } = await client
      .from('app_settings')
      .select('project_groups')
      .eq('key', 'event')
      .maybeSingle();

    if (error) {
      return { projects: [...PROJECT_GROUPS], error: error.message };
    }
    const row = data as { project_groups?: unknown } | null;
    return { projects: normalizeProjectGroups(row?.project_groups) };
  } catch (err) {
    console.warn('[registration] Failed to fetch project groups:', err);
    return { projects: [...PROJECT_GROUPS] };
  }
}

export async function saveProjectGroups(
  projects: string[]
): Promise<{ ok: boolean; projects: string[]; error?: string }> {
  const cleaned = normalizeProjectGroups(projects);
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, projects: cleaned, error: 'Supabase is not configured yet.' };
  }

  const { error } = await client.from('app_settings').upsert(
    {
      key: 'event',
      project_groups: cleaned,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );

  if (error) {
    return { ok: false, projects: cleaned, error: error.message };
  }
  return { ok: true, projects: cleaned };
}

export function subscribeToProjectGroups(onChange: (projects: string[]) => void): () => void {
  return subscribeToAppSettings((update) => {
    if (update.projectGroups) {
      onChange(update.projectGroups);
    }
  });
}

function pickString(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function normalizeSponsors(raw: unknown): SponsorItem[] {
  if (!Array.isArray(raw)) {
    return EVENT_LANDING_CONFIG.sponsors.map((s) => ({ ...s }));
  }

  const cleaned: SponsorItem[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name) continue;
    const monogramRaw = typeof obj.monogram === 'string' ? obj.monogram.trim() : '';
    const monogram =
      monogramRaw.length > 0
        ? monogramRaw.slice(0, 4).toUpperCase()
        : name.slice(0, 2).toUpperCase();
    const logoUrl =
      typeof obj.logoUrl === 'string' && obj.logoUrl.trim().length > 0
        ? obj.logoUrl.trim()
        : undefined;
    cleaned.push({
      id: pickString(obj.id, `sponsor-${i + 1}`),
      name,
      ...(logoUrl ? { logoUrl } : {}),
      monogram,
      accentBg: pickString(obj.accentBg, 'bg-[#18355e]'),
      accentText: pickString(obj.accentText, 'text-amber-300'),
    });
  }
  return cleaned;
}

export function normalizeEventLandingConfig(raw: unknown): EventLandingConfig {
  const base = EVENT_LANDING_CONFIG;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...base, sponsors: base.sponsors.map((s) => ({ ...s })) };
  }
  const obj = raw as Record<string, unknown>;

  return {
    logoUrl: pickString(obj.logoUrl, base.logoUrl),
    brandHeaderTitle: pickString(obj.brandHeaderTitle, base.brandHeaderTitle),
    brandHeaderYear: pickString(obj.brandHeaderYear, base.brandHeaderYear),
    brandHeaderSubtitle: pickString(obj.brandHeaderSubtitle, base.brandHeaderSubtitle),
    tagline: pickString(obj.tagline, base.tagline),
    eventTitlePrimary: pickString(obj.eventTitlePrimary, base.eventTitlePrimary),
    eventTitleAccent: pickString(obj.eventTitleAccent, base.eventTitleAccent),
    shortDescription: pickString(obj.shortDescription, base.shortDescription),
    dateLabel: pickString(obj.dateLabel, base.dateLabel),
    dayOfWeek: pickString(obj.dayOfWeek, base.dayOfWeek),
    startTime: pickString(obj.startTime, base.startTime),
    venue: pickString(obj.venue, base.venue),
    dressCode: pickString(obj.dressCode, base.dressCode),
    signInButtonLabel: pickString(obj.signInButtonLabel, base.signInButtonLabel),
    signInInstruction: pickString(obj.signInInstruction, base.signInInstruction),
    posterImageUrl: pickString(obj.posterImageUrl, base.posterImageUrl),
    sponsors: normalizeSponsors(obj.sponsors),
    footerPartnershipNote: pickString(obj.footerPartnershipNote, base.footerPartnershipNote),
  };
}

export async function fetchEventLandingConfig(): Promise<{
  config: EventLandingConfig;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { config: normalizeEventLandingConfig(null) };
  }

  try {
    const { data, error } = await client
      .from('app_settings')
      .select('event_config')
      .eq('key', 'event')
      .maybeSingle();

    if (error) {
      return { config: normalizeEventLandingConfig(null), error: error.message };
    }
    const row = data as { event_config?: unknown } | null;
    return { config: normalizeEventLandingConfig(row?.event_config) };
  } catch (err) {
    console.warn('[registration] Failed to fetch event config:', err);
    return { config: normalizeEventLandingConfig(null) };
  }
}

export async function saveEventLandingConfig(
  config: EventLandingConfig
): Promise<{ ok: boolean; config: EventLandingConfig; error?: string }> {
  const cleaned = normalizeEventLandingConfig(config);
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, config: cleaned, error: 'Supabase is not configured yet.' };
  }

  const { error } = await client.from('app_settings').upsert(
    {
      key: 'event',
      event_config: cleaned,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );

  if (error) {
    return { ok: false, config: cleaned, error: error.message };
  }
  return { ok: true, config: cleaned };
}

export function subscribeToEventLandingConfig(
  onChange: (config: EventLandingConfig) => void
): () => void {
  return subscribeToAppSettings((update) => {
    if (update.eventConfig) {
      onChange(update.eventConfig);
    }
  });
}

function canonicalEmailKey(email: string): string | null {
  const clean = normalizeEmail(email);
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return null;
  const localRaw = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const plusIdx = localRaw.indexOf('+');
  const baseLocal = (plusIdx >= 0 ? localRaw.slice(0, plusIdx) : localRaw).replace(/\./g, '');
  if (!baseLocal || !domain) return null;
  return `${baseLocal}@${domain}`;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return Math.abs(m - n);
  const prev = Array.from({ length: n + 1 }, (_, j) => j);
  const curr = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

function areSimilarNames(nameA: string, nameB: string): boolean {
  const normA = normalizeNameKey(nameA);
  const normB = normalizeNameKey(nameB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  if (normA.length >= 6 && normB.length >= 6 && levenshteinDistance(normA, normB) <= 2) {
    return true;
  }

  const tokensA = normA.split(' ');
  const tokensB = normB.split(' ');
  if (tokensA.length >= 2 && tokensB.length >= 2) {
    const lastA = tokensA[tokensA.length - 1];
    const lastB = tokensB[tokensB.length - 1];
    if (lastA.length >= 3 && lastA === lastB && tokensA[0][0] === tokensB[0][0]) {
      return true;
    }
  }

  return false;
}

/**
 * Flags pairs of distinct registration records that share a phone tail,
 * email alias (dots/+tag), or suspiciously similar name variant.
 */
export function findSuspiciousDuplicateIds(records: RegistrationRecord[]): Map<string, string> {
  const flagged = new Map<string, string>();
  const addFlag = (id: string, reason: string) => {
    if (!flagged.has(id)) flagged.set(id, reason);
  };

  for (let i = 0; i < records.length; i++) {
    const a = records[i];
    const phoneTailA = a.contact_number ? normalizePhoneDigits(a.contact_number).slice(-7) : '';
    const hasPhoneA = a.contact_number ? normalizePhoneDigits(a.contact_number).length >= 7 : false;
    const emailKeyA = a.email ? canonicalEmailKey(a.email) : null;

    for (let j = i + 1; j < records.length; j++) {
      const b = records[j];
      const hasPhoneB = b.contact_number ? normalizePhoneDigits(b.contact_number).length >= 7 : false;
      const phoneTailB = b.contact_number ? normalizePhoneDigits(b.contact_number).slice(-7) : '';

      if (hasPhoneA && hasPhoneB && phoneTailA === phoneTailB) {
        const msg = `Possible duplicate phone with ${b.full_name}`;
        addFlag(a.id, msg);
        addFlag(b.id, `Possible duplicate phone with ${a.full_name}`);
        continue;
      }

      const emailKeyB = b.email ? canonicalEmailKey(b.email) : null;
      if (emailKeyA && emailKeyB && emailKeyA === emailKeyB) {
        addFlag(a.id, `Email alias matches ${b.full_name}`);
        addFlag(b.id, `Email alias matches ${a.full_name}`);
        continue;
      }

      if (areSimilarNames(a.full_name, b.full_name)) {
        addFlag(a.id, `Similar name to ${b.full_name}`);
        addFlag(b.id, `Similar name to ${a.full_name}`);
      }
    }
  }

  return flagged;
}

function formatSeatingTitle(reg: RegistrationRecord): string | undefined {
  if (reg.table_number == null) return undefined;
  return reg.seat_number != null
    ? `Table ${reg.table_number} · Seat ${reg.seat_number}`
    : `Table ${reg.table_number}`;
}

/**
 * Merges cloud registrations into the local Participant pool without
 * duplicating existing entries or overwriting active/won/absent status.
 * Also removes stale `reg_*` entries that were deleted from Supabase
 * (or not yet verified at the door when `verifiedOnly` is true), and
 * syncs project/seating metadata (`department` / `title`) for existing guests.
 */
export function mergeRegistrationsIntoParticipants(
  existing: Participant[],
  registrations: RegistrationRecord[],
  options?: { verifiedOnly?: boolean }
): { merged: Participant[]; addedCount: number; removedCount: number; updatedCount: number } {
  const verifiedOnly = options?.verifiedOnly ?? false;
  const eligibleRegs = verifiedOnly
    ? registrations.filter((r) => Boolean(r.door_checked_in_at))
    : registrations;
  const regById = new Map<string, RegistrationRecord>();
  for (const r of eligibleRegs) {
    regById.set(`reg_${r.id}`, r);
  }
  const kept: Participant[] = [];
  let removedCount = 0;
  let updatedCount = 0;

  for (const p of existing) {
    if (p.id.startsWith('reg_')) {
      const reg = regById.get(p.id);
      if (!reg) {
        removedCount += 1;
        continue;
      }
      const nextDept = reg.project_name?.trim() || undefined;
      const nextTitle = formatSeatingTitle(reg);
      if (p.department !== nextDept || p.title !== nextTitle) {
        updatedCount += 1;
        const patched: Participant = { ...p };
        if (nextDept !== undefined) {
          patched.department = nextDept;
        } else {
          delete patched.department;
        }
        if (nextTitle !== undefined) {
          patched.title = nextTitle;
        } else {
          delete patched.title;
        }
        kept.push(patched);
        continue;
      }
    }
    kept.push(p);
  }

  const byName = new Map<string, Participant>();
  const byRegId = new Set<string>();

  for (const p of kept) {
    byName.set(normalizeNameKey(p.name), p);
    byRegId.add(p.id);
  }

  const additions: Participant[] = [];
  for (const reg of eligibleRegs) {
    const regId = `reg_${reg.id}`;
    const nameKey = normalizeNameKey(reg.full_name);
    if (byRegId.has(regId) || byName.has(nameKey)) {
      continue;
    }
    const department = reg.project_name?.trim() || undefined;
    const title = formatSeatingTitle(reg);
    const newParticipant: Participant = {
      id: regId,
      name: reg.full_name,
      ...(department ? { department } : {}),
      ...(title ? { title } : {}),
      weight: 1,
      active: true,
    };
    byName.set(nameKey, newParticipant);
    byRegId.add(regId);
    additions.push(newParticipant);
  }

  if (additions.length === 0 && removedCount === 0 && updatedCount === 0) {
    return { merged: existing, addedCount: 0, removedCount: 0, updatedCount: 0 };
  }

  return {
    merged: [...kept, ...additions],
    addedCount: additions.length,
    removedCount,
    updatedCount,
  };
}

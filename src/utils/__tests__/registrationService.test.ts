import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import * as supabaseClientModule from '../supabaseClient';
import { EVENT_LANDING_CONFIG, PROJECT_GROUPS } from '../../data/eventLanding';
import { Participant } from '../../types/raffle';
import {
  RegistrationRecord,
  bulkImportRegistrations,
  exportRegistrationsCsv,
  fetchEventLandingConfig,
  fetchProjectGroups,
  findSuspiciousDuplicateIds,
  isValidEmail,
  isValidMobileNumber,
  mergeRegistrationsIntoParticipants,
  normalizeEmail,
  normalizeEventLandingConfig,
  normalizeMaxTables,
  normalizeNameKey,
  normalizePhoneDigits,
  normalizeProjectGroups,
  recoverGuestPass,
  saveEventLandingConfig,
  saveMaxTables,
  saveProjectGroups,
  subscribeToEventLandingConfig,
  subscribeToProjectGroups,
  subscribeToRegistrationStatus,
  updateGuestSeating,
} from '../registrationService';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('registrationService', () => {
  it('normalizes names consistently for duplicate detection', () => {
    expect(normalizeNameKey('  Juan   Dela Cruz  ')).toBe('juan dela cruz');
    expect(normalizeNameKey('MARIA SANTOS')).toBe('maria santos');
  });

  it('merges new Supabase registrations without duplicating existing or inactive entries', () => {
    const existing: Participant[] = [
      {
        id: 'p-1',
        name: 'Juan Dela Cruz',
        weight: 1,
        active: false, // Already won or absent
      },
      {
        id: 'reg_uuid-2',
        name: 'Maria Santos',
        weight: 1,
        active: true,
      },
    ];

    const cloudRecords: RegistrationRecord[] = [
      {
        id: 'uuid-1',
        full_name: '  juan   dela cruz ',
        email: 'juan@example.com',
        contact_number: '09171234567',
        source: 'mobile',
        created_at: '2026-11-27T08:00:00Z',
      },
      {
        id: 'uuid-2',
        full_name: 'Maria Santos',
        email: null,
        contact_number: null,
        source: 'kiosk',
        created_at: '2026-11-27T08:01:00Z',
      },
      {
        id: 'uuid-3',
        full_name: 'Pedro Penduko',
        email: 'pedro@example.com',
        contact_number: null,
        source: 'mobile',
        created_at: '2026-11-27T08:02:00Z',
      },
    ];

    const { merged, addedCount, removedCount } = mergeRegistrationsIntoParticipants(
      existing,
      cloudRecords
    );
    expect(addedCount).toBe(1);
    expect(removedCount).toBe(0);
    expect(merged).toHaveLength(3);
    expect(merged[0].active).toBe(false);
    expect(merged[2]).toEqual({
      id: 'reg_uuid-3',
      name: 'Pedro Penduko',
      weight: 1,
      active: true,
    });
  });

  it('removes stale reg_ entries deleted from Supabase while keeping manual participants', () => {
    const existing: Participant[] = [
      { id: 'p-manual', name: 'Manual Guest', weight: 1, active: true },
      { id: 'reg_deleted-1', name: 'Deleted Guest', weight: 1, active: true },
    ];
    const { merged, removedCount } = mergeRegistrationsIntoParticipants(existing, []);
    expect(removedCount).toBe(1);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe('p-manual');
  });

  it('normalizes emails and phone digits consistently', () => {
    expect(normalizeEmail('  Juan.Cruz@Example.COM  ')).toBe('juan.cruz@example.com');
    expect(normalizePhoneDigits('+63 (917) 123-4567')).toBe('639171234567');
  });

  it('rejects fake or malformed mobile numbers and disposable emails while accepting valid ones', () => {
    expect(isValidMobileNumber('12345678')).toBe(false);
    expect(isValidMobileNumber('09123456789')).toBe(false);
    expect(isValidMobileNumber('09000000000')).toBe(false);
    expect(isValidMobileNumber('0917 123 4567')).toBe(true);
    expect(isValidMobileNumber('+63 917 123 4567')).toBe(true);

    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('fake@example.com')).toBe(false);
    expect(isValidEmail('spam@mailinator.com')).toBe(false);
    expect(isValidEmail('juan.delacruz@vonotec.com')).toBe(true);
  });

  it('flags suspicious duplicates by phone tail, email alias, or similar name while ignoring distinct guests', () => {
    const records: RegistrationRecord[] = [
      {
        id: 'r-phone-1',
        full_name: 'Ana Reyes',
        email: null,
        contact_number: '09171234567',
        source: 'mobile',
        created_at: '2026-12-01T08:00:00Z',
      },
      {
        id: 'r-phone-2',
        full_name: 'A. Santos',
        email: null,
        contact_number: '+63 917 123 4567',
        source: 'mobile',
        created_at: '2026-12-01T08:01:00Z',
      },
      {
        id: 'r-email-1',
        full_name: 'Carlos Mendoza',
        email: 'juan.cruz+2@gmail.com',
        contact_number: null,
        source: 'mobile',
        created_at: '2026-12-01T08:02:00Z',
      },
      {
        id: 'r-email-2',
        full_name: 'Carlito Gomez',
        email: 'juancruz@gmail.com',
        contact_number: null,
        source: 'mobile',
        created_at: '2026-12-01T08:03:00Z',
      },
      {
        id: 'r-name-1',
        full_name: 'Juan Dela Cruz',
        email: 'jdc1@vonotec.com',
        contact_number: null,
        source: 'mobile',
        created_at: '2026-12-01T08:04:00Z',
      },
      {
        id: 'r-name-2',
        full_name: 'Juan D. Cruz',
        email: 'jdc2@vonotec.com',
        contact_number: null,
        source: 'mobile',
        created_at: '2026-12-01T08:05:00Z',
      },
      {
        id: 'r-clean',
        full_name: 'Beatriz Villanueva',
        email: 'beatriz@vonotec.com',
        contact_number: '09189998888',
        source: 'mobile',
        created_at: '2026-12-01T08:06:00Z',
      },
    ];

    const flagged = findSuspiciousDuplicateIds(records);
    expect(flagged.has('r-phone-1')).toBe(true);
    expect(flagged.has('r-phone-2')).toBe(true);
    expect(flagged.has('r-email-1')).toBe(true);
    expect(flagged.has('r-email-2')).toBe(true);
    expect(flagged.has('r-name-1')).toBe(true);
    expect(flagged.has('r-name-2')).toBe(true);
    expect(flagged.has('r-clean')).toBe(false);
  });

  it('excludes unverified guests when verifiedOnly is enabled', () => {
    const cloudRecords: RegistrationRecord[] = [
      {
        id: 'u-1',
        full_name: 'Verified Guest',
        email: 'v@vonotec.com',
        contact_number: null,
        source: 'mobile',
        door_checked_in_at: '2026-12-01T10:00:00Z',
        created_at: '2026-12-01T09:00:00Z',
      },
      {
        id: 'u-2',
        full_name: 'Unscanned Guest',
        email: 'u@vonotec.com',
        contact_number: null,
        source: 'mobile',
        door_checked_in_at: null,
        created_at: '2026-12-01T09:05:00Z',
      },
    ];
    const { merged, addedCount } = mergeRegistrationsIntoParticipants([], cloudRecords, {
      verifiedOnly: true,
    });
    expect(addedCount).toBe(1);
    expect(merged).toHaveLength(1);
    expect(merged[0].name).toBe('Verified Guest');
  });

  it('exports registrations sorted by table and seat with project columns', () => {
    const records: RegistrationRecord[] = [
      {
        id: 'u-2',
        full_name: 'Maria Santos',
        email: 'maria@vonotec.com',
        contact_number: '09171234567',
        source: 'kiosk',
        project_name: 'Project Beta',
        table_number: 2,
        seat_number: 1,
        door_checked_in_at: '2026-12-01T10:00:00Z',
        created_at: '2026-12-01T09:05:00Z',
      },
      {
        id: 'u-1',
        full_name: 'Juan, Jr.',
        email: null,
        contact_number: '09181234567',
        source: 'mobile',
        project_name: 'Project Alpha',
        table_number: 1,
        seat_number: 3,
        door_checked_in_at: null,
        created_at: '2026-12-01T09:00:00Z',
      },
    ];
    const csv = exportRegistrationsCsv(records);
    const lines = csv.split('\n');
    expect(lines[0]).toBe('Name,Project,Table,Seat,Email,Phone,Source,Door Verified,Registered At');
    expect(lines[1]).toContain('"Juan, Jr.",Project Alpha,Table 1,Seat 3');
    expect(lines[2]).toContain('Maria Santos,Project Beta,Table 2,Seat 1');
  });

  it('syncs project and table/seat into department/title for new and updated reg_ participants without altering active/weight', () => {
    const existing: Participant[] = [
      {
        id: 'reg_u-1',
        name: 'Juan Dela Cruz',
        department: 'Project Alpha',
        title: 'Table 1 · Seat 1',
        weight: 3,
        active: false,
      },
    ];
    const cloudRecords: RegistrationRecord[] = [
      {
        id: 'u-1',
        full_name: 'Juan Dela Cruz',
        email: 'juan@vonotec.com',
        contact_number: null,
        source: 'mobile',
        project_name: 'Project Beta',
        table_number: 2,
        seat_number: 5,
        created_at: '2026-12-01T09:00:00Z',
      },
      {
        id: 'u-2',
        full_name: 'Ana Reyes',
        email: 'ana@vonotec.com',
        contact_number: null,
        source: 'mobile',
        project_name: 'Head Office / Admin',
        table_number: 3,
        seat_number: 2,
        created_at: '2026-12-01T09:05:00Z',
      },
    ];

    const res = mergeRegistrationsIntoParticipants(existing, cloudRecords);
    expect(res.addedCount).toBe(1);
    expect(res.updatedCount).toBe(1);
    expect(res.merged[0]).toMatchObject({
      id: 'reg_u-1',
      department: 'Project Beta',
      title: 'Table 2 · Seat 5',
      weight: 3,
      active: false,
    });
    expect(res.merged[1]).toMatchObject({
      id: 'reg_u-2',
      department: 'Head Office / Admin',
      title: 'Table 3 · Seat 2',
      weight: 1,
      active: true,
    });
  });

  it('recovers a guest pass via recover_guest_pass RPC and reports not-found cleanly', async () => {
    const fakeClient = createClient(
      'https://example.supabase.co',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.placeholder'
    );
    const rpcSpy = vi.spyOn(fakeClient, 'rpc');
    vi.spyOn(supabaseClientModule, 'getSupabaseClient').mockReturnValue(fakeClient);

    const record: RegistrationRecord = {
      id: 'pass-1',
      full_name: 'Juan Dela Cruz',
      email: 'juan@vonotec.com',
      contact_number: '09171234567',
      source: 'mobile',
      project_name: 'Project Alpha',
      table_number: 1,
      seat_number: 2,
      created_at: '2026-12-01T09:00:00Z',
    };

    rpcSpy.mockResolvedValueOnce({
      data: [record],
      error: null,
      count: null,
      status: 200,
      statusText: 'OK',
      success: true,
    });
    const found = await recoverGuestPass('  Juan   Dela Cruz ', 'juan@vonotec.com');
    expect(found).toEqual({ ok: true, record });

    rpcSpy.mockResolvedValueOnce({
      data: [],
      error: null,
      count: null,
      status: 200,
      statusText: 'OK',
      success: true,
    });
    const missing = await recoverGuestPass('Nobody', '09170000000');
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain('No matching pass found');
  });

  it('normalizes project groups and saves/fetches custom lists with fallback', async () => {
    expect(normalizeProjectGroups(null)).toEqual([...PROJECT_GROUPS]);
    expect(normalizeProjectGroups(['  BGC  Tower ', 'bgc tower', '', 'Makati HQ'])).toEqual([
      'BGC Tower',
      'Makati HQ',
    ]);

    vi.spyOn(supabaseClientModule, 'getSupabaseClient').mockReturnValue(null);
    const fallback = await fetchProjectGroups();
    expect(fallback.projects).toEqual([...PROJECT_GROUPS]);

    const offlineSave = await saveProjectGroups(['  Team A  ', 'team a', 'Team B']);
    expect(offlineSave.ok).toBe(false);
    expect(offlineSave.projects).toEqual(['Team A', 'Team B']);
  });

  it('normalizes event landing config including sponsors and falls back cleanly', async () => {
    expect(normalizeEventLandingConfig(null)).toEqual(EVENT_LANDING_CONFIG);

    const custom = normalizeEventLandingConfig({
      venue: '  Shangri-La BGC  ',
      dateLabel: '',
      sponsors: [
        { name: '  Acme Corp ', monogram: '', accentBg: 'bg-emerald-600', accentText: 'text-white' },
        { name: '   ', monogram: 'XX' },
      ],
    });
    expect(custom.venue).toBe('Shangri-La BGC');
    expect(custom.dateLabel).toBe(EVENT_LANDING_CONFIG.dateLabel);
    expect(custom.sponsors).toHaveLength(1);
    expect(custom.sponsors[0]).toMatchObject({
      name: 'Acme Corp',
      monogram: 'AC',
      accentBg: 'bg-emerald-600',
      accentText: 'text-white',
    });

    vi.spyOn(supabaseClientModule, 'getSupabaseClient').mockReturnValue(null);
    const fallback = await fetchEventLandingConfig();
    expect(fallback.config).toEqual(EVENT_LANDING_CONFIG);

    const offlineSave = await saveEventLandingConfig(custom);
    expect(offlineSave.ok).toBe(false);
    expect(offlineSave.config.venue).toBe('Shangri-La BGC');
  });

  it('neutralizes CSV formula cells, multiplexes app_settings realtime onto one channel, and rejects 0-row seating updates', async () => {
    const formulaCsv = exportRegistrationsCsv([
      {
        id: 'u-inj',
        full_name: '=HYPERLINK("http://bad")',
        email: '+plus@vonotec.com',
        contact_number: '-09171234567',
        source: 'mobile',
        project_name: '@Alpha',
        table_number: 1,
        seat_number: 1,
        created_at: '2026-12-01T09:00:00Z',
      },
    ]);
    expect(formulaCsv).toContain("'=HYPERLINK");
    expect(formulaCsv).toContain("'+plus@vonotec.com");
    expect(formulaCsv).toContain("'-09171234567");
    expect(formulaCsv).toContain("'@Alpha");

    const fakeChannel = {
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    };
    const fakeClient = createClient(
      'https://example.supabase.co',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.placeholder'
    );
    const channelSpy = vi
      .spyOn(fakeClient, 'channel')
      .mockReturnValue(fakeChannel as unknown as ReturnType<typeof fakeClient.channel>);
    const removeSpy = vi.spyOn(fakeClient, 'removeChannel').mockResolvedValue('ok');
    vi.spyOn(supabaseClientModule, 'getSupabaseClient').mockReturnValue(fakeClient);

    const u1 = subscribeToRegistrationStatus(() => {});
    const u2 = subscribeToProjectGroups(() => {});
    const u3 = subscribeToEventLandingConfig(() => {});
    expect(channelSpy).toHaveBeenCalledTimes(1);

    u1();
    u2();
    expect(removeSpy).not.toHaveBeenCalled();
    u3();
    expect(removeSpy).toHaveBeenCalledTimes(1);

    const selectMock = vi.fn().mockResolvedValue({ data: [], error: null });
    const eqMock = vi.fn().mockReturnValue({ select: selectMock });
    const updateMock = vi.fn().mockReturnValue({ eq: eqMock });
    vi.spyOn(fakeClient, 'from').mockReturnValue({
      update: updateMock,
    } as unknown as ReturnType<typeof fakeClient.from>);

    const missingUpdate = await updateGuestSeating('deleted-id', { tableNumber: 2, seatNumber: 1 });
    expect(missingUpdate.ok).toBe(false);
    expect(missingUpdate.error).toContain('not found');
  });

  it('recovers pre-loaded guest pass by Name + Project and bulk-imports new projects cleanly', async () => {
    const fakeClient = createClient(
      'https://example.supabase.co',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.placeholder'
    );
    const preloadedRecord: RegistrationRecord = {
      id: 'reg-preload-1',
      full_name: 'Jose Rizal',
      email: null,
      contact_number: null,
      source: 'kiosk',
      project_name: 'Project Skyline',
      table_number: 3,
      seat_number: 1,
      created_at: '2026-12-02T07:00:00Z',
    };
    const rpcSpy = vi.spyOn(fakeClient, 'rpc').mockResolvedValueOnce({
      data: [preloadedRecord],
      error: null,
      count: null,
      status: 200,
      statusText: 'OK',
      success: true,
    });
    vi.spyOn(supabaseClientModule, 'getSupabaseClient').mockReturnValue(fakeClient);

    const recovered = await recoverGuestPass('Jose Rizal', '', 'Project Skyline');
    expect(recovered).toEqual({ ok: true, record: preloadedRecord });
    expect(rpcSpy).toHaveBeenCalledWith('recover_guest_pass', {
      p_full_name: 'Jose Rizal',
      p_contact: null,
      p_project_name: 'Project Skyline',
    });

    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    const insertSingleMock = vi.fn().mockResolvedValue({ data: preloadedRecord, error: null });
    const insertSelectMock = vi.fn().mockReturnValue({ single: insertSingleMock });
    const insertMock = vi.fn().mockReturnValue({ select: insertSelectMock });
    vi.spyOn(fakeClient, 'from').mockImplementation((table: string) => {
      if (table === 'app_settings') {
        return { upsert: upsertMock } as unknown as ReturnType<typeof fakeClient.from>;
      }
      return { insert: insertMock } as unknown as ReturnType<typeof fakeClient.from>;
    });

    const bulkRes = await bulkImportRegistrations(
      [
        { fullName: 'Existing Guest', projectName: 'Project Alpha' },
        { fullName: 'Jose Rizal', projectName: 'Project Skyline' },
      ],
      {
        existingRecords: [
          {
            id: 'existing-1',
            full_name: 'Existing Guest',
            email: null,
            contact_number: null,
            source: 'kiosk',
            project_name: 'Project Alpha',
            created_at: '2026-12-02T06:00:00Z',
          },
        ],
        existingProjects: ['Project Alpha'],
        autoAddProjects: true,
      }
    );

    expect(bulkRes).toEqual({
      addedCount: 1,
      skippedDuplicateCount: 1,
      errorCount: 0,
      addedProjects: ['Project Skyline'],
      errors: [],
    });
    expect(upsertMock).toHaveBeenCalledOnce();
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        full_name: 'Jose Rizal',
        source: 'kiosk',
        door_checked_in_at: null,
      })
    );

    expect(normalizeMaxTables(undefined)).toBe(15);
    expect(normalizeMaxTables(18)).toBe(18);
    expect(normalizeMaxTables(999)).toBe(200);
    const savedTables = await saveMaxTables(16);
    expect(savedTables).toEqual({ ok: true, maxTables: 16 });
  });
});

import { describe, expect, it } from 'vitest';
import { Participant } from '../../types/raffle';
import {
  RegistrationRecord,
  exportRegistrationsCsv,
  findSuspiciousDuplicateIds,
  isValidEmail,
  isValidMobileNumber,
  mergeRegistrationsIntoParticipants,
  normalizeEmail,
  normalizeNameKey,
  normalizePhoneDigits,
} from '../registrationService';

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
});

import { describe, expect, it } from 'vitest';
import { formatQrPayload, parseQrPayload } from '../gateScanner';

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
});

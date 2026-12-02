import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadFromStorage, sanitizeCsvFormula, saveToStorage } from '../storage';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('storage utilities', () => {
  it('returns fallback and logs warning on malformed JSON', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => '{bad json'),
      setItem: vi.fn(),
    });

    const fallback = [{ id: 'default' }];
    expect(loadFromStorage('broken_key', fallback)).toBe(fallback);
    expect(warnSpy).toHaveBeenCalledOnce();
  });

  it('saves JSON and detects QuotaExceededError in saveToStorage', () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(),
      setItem,
    });

    expect(saveToStorage('ok_key', { count: 42 })).toEqual({ ok: true, quotaExceeded: false });
    expect(setItem).toHaveBeenCalledWith('ok_key', '{"count":42}');

    vi.stubGlobal('localStorage', {
      getItem: vi.fn(),
      setItem: vi.fn(() => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }),
    });

    expect(saveToStorage('big_key', { data: 'x' })).toEqual({
      ok: false,
      quotaExceeded: true,
    });
  });

  it('returns fallback when stored JSON parses to null and fallback is non-null', () => {
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => 'null'),
      setItem: vi.fn(),
    });
    const fallback = [{ id: 'default' }];
    expect(loadFromStorage('null_key', fallback)).toBe(fallback);
    expect(loadFromStorage<string | null>('nullable_key', null)).toBeNull();
  });

  it('neutralizes CSV formula prefixes without altering normal cells', () => {
    expect(sanitizeCsvFormula('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeCsvFormula('+1234')).toBe("'+1234");
    expect(sanitizeCsvFormula('-1234')).toBe("'-1234");
    expect(sanitizeCsvFormula('@cmd')).toBe("'@cmd");
    expect(sanitizeCsvFormula('\tcmd')).toBe("'\tcmd");
    expect(sanitizeCsvFormula('  =HYPERLINK()')).toBe("'  =HYPERLINK()");
    expect(sanitizeCsvFormula('#1')).toBe('#1');
    expect(sanitizeCsvFormula('Juan Dela Cruz')).toBe('Juan Dela Cruz');
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import QRCode from 'qrcode';
import { EVENT_LANDING_CONFIG } from '../../data/eventLanding';
import { RegistrationRecord } from '../registrationService';
import {
  prewarmPartyPassPng,
  printPartyPass,
  sharePartyPassPng,
  shouldUseNativeShare,
} from '../passImage';

const samplePass: RegistrationRecord = {
  id: '123e4567-e89b-12d3-a456-426614174099',
  full_name: 'Maria Santos',
  email: 'maria@vonotec.com',
  contact_number: '09171234567',
  source: 'mobile',
  project_name: 'Project Alpha',
  table_number: 2,
  seat_number: 4,
  created_at: '2026-12-01T09:00:00Z',
};

function installDomCanvasMocks() {
  const ctxMock = {
    scale: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    fillRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    setLineDash: vi.fn(),
    drawImage: vi.fn(),
    fillText: vi.fn(),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
  };

  const fakeBlob = new Blob(['png'], { type: 'image/png' });
  const canvasEl = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ctxMock),
    toBlob: vi.fn((cb: (b: Blob | null) => void) => cb(fakeBlob)),
    toDataURL: vi.fn(() => 'data:image/png;base64,fake'),
  };
  const linkEl = { download: '', href: '', click: vi.fn() };

  const createElementSpy = vi.fn((tag: string) => (tag === 'canvas' ? canvasEl : linkEl));
  vi.stubGlobal('document', {
    createElement: createElementSpy,
    body: { appendChild: vi.fn(), removeChild: vi.fn() },
  });

  const loadedSrcs: string[] = [];
  class MockImage {
    crossOrigin = '';
    width = 100;
    height = 40;
    onload: (() => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    private _src = '';
    set src(val: string) {
      this._src = val;
      loadedSrcs.push(val);
      queueMicrotask(() => this.onload?.());
    }
    get src() {
      return this._src;
    }
  }
  vi.stubGlobal('Image', MockImage);

  return { createElementSpy, canvasEl, linkEl, loadedSrcs };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('passImage', () => {
  it('opens popup synchronously before rendering canvas in printPartyPass and loads custom logoUrl', async () => {
    const { loadedSrcs } = installDomCanvasMocks();
    const callOrder: string[] = [];

    const docMock = {
      open: vi.fn(),
      write: vi.fn(),
      close: vi.fn(),
      querySelector: vi.fn(() => ({ complete: true, onload: null })),
    };
    const popupMock = {
      document: docMock,
      focus: vi.fn(),
      print: vi.fn(),
      close: vi.fn(),
    };
    const openSpy = vi.fn(() => {
      callOrder.push('window.open');
      return popupMock;
    });
    vi.stubGlobal('window', {
      open: openSpy,
      setTimeout: vi.fn((fn: () => void) => {
        fn();
        return 1;
      }),
    });
    vi.spyOn(QRCode, 'toDataURL').mockImplementation((() => {
      callOrder.push('QRCode.toDataURL');
      return Promise.resolve('data:image/png;base64,qr');
    }) as unknown as typeof QRCode.toDataURL);

    await printPartyPass(samplePass, {
      ...EVENT_LANDING_CONFIG,
      logoUrl: '/custom-brand.png',
    });

    expect(callOrder[0]).toBe('window.open');
    expect(loadedSrcs).toContain('/custom-brand.png');
    expect(popupMock.print).toHaveBeenCalledOnce();
  });

  it('uses prewarmed PNG blob synchronously on sharePartyPassPng without double-rendering on download fallback', async () => {
    const { createElementSpy, linkEl } = installDomCanvasMocks();
    vi.spyOn(QRCode, 'toDataURL').mockImplementation((() =>
      Promise.resolve('data:image/png;base64,qr')) as unknown as typeof QRCode.toDataURL);

    const createObjUrl = vi.fn(() => 'blob:pass');
    vi.stubGlobal('URL', { createObjectURL: createObjUrl, revokeObjectURL: vi.fn() });
    vi.stubGlobal('window', { setTimeout: vi.fn() });
    vi.stubGlobal('navigator', {});

    const prewarmPass = { ...samplePass, id: '123e4567-e89b-12d3-a456-426614174088' };
    await prewarmPartyPassPng(prewarmPass, EVENT_LANDING_CONFIG);
    const canvasCallsAfterPrewarm = createElementSpy.mock.calls.filter(([t]) => t === 'canvas').length;
    expect(canvasCallsAfterPrewarm).toBe(1);

    const outcome = await sharePartyPassPng(prewarmPass, EVENT_LANDING_CONFIG);
    expect(outcome).toBe('downloaded');
    expect(createElementSpy.mock.calls.filter(([t]) => t === 'canvas').length).toBe(1);
    expect(linkEl.click).toHaveBeenCalledOnce();
  });

  it('downloads directly on desktop even when navigator.share exists, and uses Web Share on mobile', async () => {
    const { linkEl } = installDomCanvasMocks();
    vi.spyOn(QRCode, 'toDataURL').mockImplementation(() =>
      Promise.resolve('data:image/png;base64,qr')
    );
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:pass'), revokeObjectURL: vi.fn() });
    vi.stubGlobal('window', {
      setTimeout: vi.fn(),
      matchMedia: vi.fn(() => ({ matches: false })),
    });

    const shareSpy = vi.fn().mockResolvedValue(undefined);
    const canShareSpy = vi.fn(() => true);

    // Desktop Windows Chrome/Edge: navigator.share exists, userAgentData.mobile is false
    vi.stubGlobal('navigator', {
      share: shareSpy,
      canShare: canShareSpy,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0',
      userAgentData: { mobile: false },
    });
    expect(shouldUseNativeShare()).toBe(false);

    const desktopPass = { ...samplePass, id: '123e4567-e89b-12d3-a456-426614174077' };
    const desktopOutcome = await sharePartyPassPng(desktopPass, EVENT_LANDING_CONFIG);
    expect(desktopOutcome).toBe('downloaded');
    expect(shareSpy).not.toHaveBeenCalled();
    expect(linkEl.click).toHaveBeenCalledOnce();

    // Mobile iOS Safari: navigator.share exists + mobile UA
    vi.stubGlobal('navigator', {
      share: shareSpy,
      canShare: canShareSpy,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
    });
    expect(shouldUseNativeShare()).toBe(true);

    const mobilePass = { ...samplePass, id: '123e4567-e89b-12d3-a456-426614174066' };
    const mobileOutcome = await sharePartyPassPng(mobilePass, EVENT_LANDING_CONFIG);
    expect(mobileOutcome).toBe('shared');
    expect(shareSpy).toHaveBeenCalledOnce();
  });
});

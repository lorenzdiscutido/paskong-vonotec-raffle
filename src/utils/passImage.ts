import QRCode from 'qrcode';
import { EVENT_LANDING_CONFIG, EventLandingConfig } from '../data/eventLanding';
import { formatQrPayload } from './gateScanner';
import { RegistrationRecord } from './registrationService';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number | number[]
): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  const [tl, tr, br, bl] = Array.isArray(r)
    ? [r[0] ?? 0, r[1] ?? 0, r[2] ?? 0, r[3] ?? 0]
    : [r, r, r, r];
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

/**
 * Renders the guest's Official Christmas Party Pass with QR code onto an offscreen canvas.
 */
async function renderPartyPassCanvas(
  pass: RegistrationRecord,
  eventConfig: EventLandingConfig = EVENT_LANDING_CONFIG
): Promise<HTMLCanvasElement | null> {
  const scale = 2;
  const W = 540;
  const H = 840;

  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);

  // Outer festive dark navy backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#0b1528');
  bgGrad.addColorStop(0.55, '#122645');
  bgGrad.addColorStop(1, '#1c1222');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Inner ticket card
  const pad = 28;
  const cardX = pad;
  const cardY = pad;
  const cardW = W - pad * 2;
  const cardH = H - pad * 2;

  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.fillStyle = '#0f1c33';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
  ctx.stroke();
  ctx.restore();

  // Top crimson/gold accent bar
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, 12, [28, 28, 0, 0]);
  const barGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY);
  barGrad.addColorStop(0, '#d63f22');
  barGrad.addColorStop(0.5, '#fbbf24');
  barGrad.addColorStop(1, '#d63f22');
  ctx.fillStyle = barGrad;
  ctx.fill();
  ctx.restore();

  // White Vonotec logo pill
  const pillW = 148;
  const pillH = 42;
  const pillX = W / 2 - pillW / 2;
  const pillY = cardY + 34;
  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 21);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  try {
    const requestedUrl = eventConfig.logoUrl.trim() || '/vonotec-logo.png';
    let logo: HTMLImageElement;
    try {
      logo = await loadImage(requestedUrl);
    } catch {
      if (requestedUrl !== '/vonotec-logo.png') {
        logo = await loadImage('/vonotec-logo.png');
      } else {
        throw new Error('Default logo load failed');
      }
    }
    const maxLogoW = 110;
    const maxLogoH = 26;
    const ratio = Math.min(maxLogoW / logo.width, maxLogoH / logo.height);
    const drawW = logo.width * ratio;
    const drawH = logo.height * ratio;
    ctx.drawImage(logo, W / 2 - drawW / 2, pillY + (pillH - drawH) / 2, drawW, drawH);
  } catch {
    ctx.fillStyle = '#18355e';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('VONOTEC', W / 2, pillY + 27);
  }

  // Event Title & Pass Badge
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fbbf24';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('OFFICIAL CHRISTMAS PARTY PASS', W / 2, pillY + 76);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px Georgia, serif';
  ctx.fillText(
    `${eventConfig.eventTitlePrimary} ${eventConfig.eventTitleAccent}`.trim(),
    W / 2,
    pillY + 114,
    cardW - 48
  );

  ctx.fillStyle = '#94a3b8';
  ctx.font = '13px sans-serif';
  ctx.fillText(eventConfig.tagline, W / 2, pillY + 140, cardW - 48);

  // Guest Name, Contact & Seating Assignment
  const infoY = pillY + 178;
  ctx.fillStyle = '#fde68a';
  ctx.font = 'bold 26px Georgia, serif';
  ctx.fillText(pass.full_name, W / 2, infoY, cardW - 48);

  const contactLine = [pass.email, pass.contact_number].filter(Boolean).join('  •  ');
  if (contactLine) {
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '13px sans-serif';
    ctx.fillText(contactLine, W / 2, infoY + 25, cardW - 48);
  }

  const seatParts: string[] = [];
  if (pass.table_number != null) seatParts.push(`TABLE ${pass.table_number}`);
  if (pass.seat_number != null) seatParts.push(`SEAT ${pass.seat_number}`);
  if (pass.project_name) seatParts.push(pass.project_name);

  if (seatParts.length > 0) {
    const seatLabel = seatParts.join('  •  ');
    const seatPillW = Math.min(cardW - 48, Math.max(220, seatLabel.length * 8.5 + 32));
    const seatPillY = infoY + 40;
    ctx.save();
    drawRoundedRect(ctx, W / 2 - seatPillW / 2, seatPillY, seatPillW, 28, 14);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(seatLabel, W / 2, seatPillY + 18, seatPillW - 20);
  }

  // Perforated divider
  const divY = infoY + 84;
  ctx.save();
  ctx.setLineDash([7, 7]);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cardX + 24, divY);
  ctx.lineTo(cardX + cardW - 24, divY);
  ctx.stroke();
  ctx.restore();

  // QR Code inside crisp white frame
  const qrSize = 240;
  const qrBoxSize = qrSize + 28;
  const qrBoxX = W / 2 - qrBoxSize / 2;
  const qrBoxY = divY + 34;

  drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 20);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  const qrPayload = formatQrPayload(pass.id);
  const qrDataUrl = await QRCode.toDataURL(qrPayload, {
    width: qrSize * 2,
    margin: 1,
    color: { dark: '#0e1f38', light: '#ffffff' },
  });
  const qrImg = await loadImage(qrDataUrl);
  ctx.drawImage(qrImg, qrBoxX + 14, qrBoxY + 14, qrSize, qrSize);

  // Footer instructions
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('Present this QR code at the venue entrance', W / 2, qrBoxY + qrBoxSize + 36);

  ctx.fillStyle = '#64748b';
  ctx.font = '11px monospace';
  ctx.fillText(qrPayload, W / 2, qrBoxY + qrBoxSize + 60);

  return canvas;
}

function makePassFilename(pass: RegistrationRecord): string {
  const safeSlug = pass.full_name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `paskong-vonotec-pass-${safeSlug || 'guest'}.png`;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

const MAX_PASS_CACHE_ENTRIES = 10;
const passBlobCache = new Map<string, Blob>();
const passInflightCache = new Map<
  string,
  Promise<{ canvas: HTMLCanvasElement | null; blob: Blob | null }>
>();

function makePassCacheKey(pass: RegistrationRecord, eventConfig: EventLandingConfig): string {
  return JSON.stringify([
    pass.id,
    pass.full_name,
    pass.email ?? '',
    pass.contact_number ?? '',
    pass.project_name ?? '',
    pass.table_number ?? null,
    pass.seat_number ?? null,
    eventConfig.logoUrl,
    eventConfig.eventTitlePrimary,
    eventConfig.eventTitleAccent,
    eventConfig.tagline,
  ]);
}

function storeCachedBlob(key: string, blob: Blob | null): void {
  if (!blob) return;
  if (passBlobCache.has(key)) {
    passBlobCache.delete(key);
  } else if (passBlobCache.size >= MAX_PASS_CACHE_ENTRIES) {
    const oldest = passBlobCache.keys().next().value;
    if (oldest !== undefined) passBlobCache.delete(oldest);
  }
  passBlobCache.set(key, blob);
}

async function getOrRenderPass(
  pass: RegistrationRecord,
  eventConfig: EventLandingConfig = EVENT_LANDING_CONFIG
): Promise<{ canvas: HTMLCanvasElement | null; blob: Blob | null }> {
  const key = makePassCacheKey(pass, eventConfig);
  const existing = passInflightCache.get(key);
  if (existing) return existing;

  const task = (async () => {
    const canvas = await renderPartyPassCanvas(pass, eventConfig);
    if (!canvas) return { canvas: null, blob: null };
    const blob = await canvasToPngBlob(canvas);
    storeCachedBlob(key, blob);
    return { canvas, blob };
  })();

  passInflightCache.set(key, task);
  try {
    return await task;
  } finally {
    passInflightCache.delete(key);
  }
}

export async function prewarmPartyPassPng(
  pass: RegistrationRecord,
  eventConfig: EventLandingConfig = EVENT_LANDING_CONFIG
): Promise<void> {
  const key = makePassCacheKey(pass, eventConfig);
  if (passBlobCache.has(key)) return;
  try {
    await getOrRenderPass(pass, eventConfig);
  } catch (err) {
    console.warn('[pass] Background pass prewarm failed:', err);
  }
}

function triggerBlobOrCanvasDownload(
  blob: Blob | null,
  canvas: HTMLCanvasElement | null,
  filename: string
): void {
  if (!blob && !canvas) return;
  const link = document.createElement('a');
  link.download = filename;

  if (blob) {
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return;
  }

  if (canvas) {
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
}

export async function downloadPartyPassPng(
  pass: RegistrationRecord,
  eventConfig: EventLandingConfig = EVENT_LANDING_CONFIG
): Promise<void> {
  const key = makePassCacheKey(pass, eventConfig);
  const filename = makePassFilename(pass);
  const cachedBlob = passBlobCache.get(key) ?? null;
  if (cachedBlob) {
    triggerBlobOrCanvasDownload(cachedBlob, null, filename);
    return;
  }
  const { canvas, blob } = await getOrRenderPass(pass, eventConfig);
  triggerBlobOrCanvasDownload(blob, canvas, filename);
}

export function shouldUseNativeShare(): boolean {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return false;
  }
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (uaData && typeof uaData.mobile === 'boolean') {
    return uaData.mobile;
  }
  const ua = navigator.userAgent || '';
  const isMobileUa =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1);
  if (isMobileUa) return true;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(pointer: coarse)').matches;
  }
  return false;
}

async function tryNativeShareBlob(
  blob: Blob,
  pass: RegistrationRecord,
  eventConfig: EventLandingConfig,
  filename: string
): Promise<'shared' | 'fallback'> {
  if (!shouldUseNativeShare()) {
    return 'fallback';
  }
  const file = new File([blob], filename, { type: 'image/png' });
  if (!navigator.canShare({ files: [file] })) {
    return 'fallback';
  }
  try {
    await navigator.share({
      title: `${eventConfig.eventTitlePrimary} ${eventConfig.eventTitleAccent} Pass`.trim(),
      text: `${pass.full_name} — Official Christmas Party Pass`,
      files: [file],
    });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'shared';
    }
    console.warn('[pass] Web Share failed, falling back to PNG download:', err);
    return 'fallback';
  }
}

export async function sharePartyPassPng(
  pass: RegistrationRecord,
  eventConfig: EventLandingConfig = EVENT_LANDING_CONFIG
): Promise<'shared' | 'downloaded'> {
  const key = makePassCacheKey(pass, eventConfig);
  const filename = makePassFilename(pass);

  // Use cached blob synchronously when prewarmed so iOS Safari transient activation stays valid
  const cachedBlob = passBlobCache.get(key);
  if (cachedBlob) {
    const shareOutcome = await tryNativeShareBlob(cachedBlob, pass, eventConfig, filename);
    if (shareOutcome === 'shared') return 'shared';
    triggerBlobOrCanvasDownload(cachedBlob, null, filename);
    return 'downloaded';
  }

  const { canvas, blob } = await getOrRenderPass(pass, eventConfig);
  if (!canvas && !blob) return 'downloaded';

  if (blob) {
    const shareOutcome = await tryNativeShareBlob(blob, pass, eventConfig, filename);
    if (shareOutcome === 'shared') return 'shared';
  }

  triggerBlobOrCanvasDownload(blob, canvas, filename);
  return 'downloaded';
}

export async function printPartyPass(
  pass: RegistrationRecord,
  eventConfig: EventLandingConfig = EVENT_LANDING_CONFIG
): Promise<void> {
  // Open popup synchronously inside user click gesture before async canvas/QR work
  const popup = window.open('', '_blank', 'width=640,height=920');
  if (!popup) {
    throw new Error('Pop-up blocked. Please allow pop-ups to print the party pass.');
  }

  const doc = popup.document;
  doc.open();
  doc.write(
    '<!doctype html><html><head><title>Preparing Party Pass...</title></head><body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;color:#0e1f38;">Preparing party pass...</body></html>'
  );
  doc.close();

  let canvas: HTMLCanvasElement | null;
  try {
    canvas = await renderPartyPassCanvas(pass, eventConfig);
  } catch (err) {
    popup.close();
    throw err;
  }

  if (!canvas) {
    popup.close();
    return;
  }

  const dataUrl = canvas.toDataURL('image/png');
  doc.open();
  doc.write(
    `<!doctype html><html><head><title>Paskong Vonotec Pass</title><style>
      @page { margin: 8mm; }
      body { margin: 0; display: flex; align-items: center; justify-content: center; min-height: 100vh; background: #fff; }
      img { max-width: 100%; max-height: 96vh; height: auto; display: block; border-radius: 12px; }
    </style></head><body><img src="${dataUrl}" alt="Party Pass" /></body></html>`
  );
  doc.close();
  const img = doc.querySelector('img');
  const triggerPrint = () => {
    popup.focus();
    popup.print();
  };
  if (img && !img.complete) {
    img.onload = triggerPrint;
  } else {
    window.setTimeout(triggerPrint, 120);
  }
}

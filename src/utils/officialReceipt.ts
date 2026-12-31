import type {
  BusinessProfile,
  Customer,
  ExtraBankAccount,
  PaymentMethodLabels,
  PaymentRecord,
  ReceiptExtraFeeItem,
  ReceiptSettings,
  WifiPackage,
} from '../types/billing';
import {
  formatDateTimeWIB,
  formatRupiah,
  formatTanggalLengkap,
  getMonthYearLabel,
  getPaymentMethodLabel,
  getUsagePeriod,
  normalizePhoneForWA,
} from './billing';

const RECEIPT_SETTINGS_KEY_PREFIX = 'barokahnet_receipt_settings_v1:';
const RECEIPT_EXTRA_FEES_KEY_PREFIX = 'barokahnet_receipt_extra_fees_v1:';
const RECEIPT_WA_SENT_KEY_PREFIX = 'barokahnet_receipt_wa_sent_v1:';

export const DEFAULT_RECEIPT_ACCENT = '#065f46';

export const RECEIPT_ACCENT_PRESETS = [
  { label: 'Emerald', value: '#065f46' },
  { label: 'Navy', value: '#1e3a8a' },
  { label: 'Teal', value: '#0f766e' },
  { label: 'Slate', value: '#0f172a' },
  { label: 'Burgundy', value: '#881337' },
] as const;

export function createDefaultReceiptSettings(
  profile?: Partial<BusinessProfile> | null
): ReceiptSettings {
  return {
    businessName: (profile?.businessName || profile?.waBrandName || '').trim(),
    tagline: '',
    accentColor: DEFAULT_RECEIPT_ACCENT,
    logoUrl: (profile?.logoUrl || '').trim(),
    address: '',
    whatsapp: (profile?.adminWa || '').trim(),
    email: '',
    receiptPrefix: 'KWT',
    signerName: '',
    signatureUrl: '',
    footerNote: (profile?.receiptFooter || '').trim(),
    showPaidStamp: true,
    showTerbilang: true,
    qrisUrl: (profile?.qrisUrl || '').trim(),
    qrisPath: '',
    extraBanks: [],
  };
}

export function normalizeExtraBankAccounts(raw: unknown): ExtraBankAccount[] {
  let list: unknown = raw;
  if (typeof list === 'string') {
    const trimmed = list.trim();
    if (!trimmed) return [];
    try {
      list = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out: ExtraBankAccount[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const bankName = String(obj.bank_name ?? obj.bankName ?? '').trim().slice(0, 60);
    const accountNumber = String(obj.account_number ?? obj.accountNumber ?? '')
      .trim()
      .slice(0, 60);
    const accountHolder = String(obj.account_holder ?? obj.accountHolder ?? '')
      .trim()
      .slice(0, 80);
    const note = String(obj.note ?? '').trim().slice(0, 120);
    const id = String(obj.id ?? '').trim().slice(0, 64) || `bank-${i + 1}`;
    out.push({
      id,
      bank_name: bankName,
      account_number: accountNumber,
      account_holder: accountHolder,
      ...(note ? { note } : {}),
    });
  }
  return out;
}

export function getValidExtraBankAccounts(raw: unknown): ExtraBankAccount[] {
  return normalizeExtraBankAccounts(raw).filter(
    (item) => item.bank_name.trim().length > 0 && item.account_number.trim().length > 0
  );
}

export function normalizeReceiptPrefix(raw?: string): string {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 12);
  return cleaned || 'KWT';
}

export function sanitizeAccentColor(raw?: string): string {
  const value = String(raw || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(value) ? value : DEFAULT_RECEIPT_ACCENT;
}

export function normalizeReceiptSettings(
  raw: Partial<ReceiptSettings> | null | undefined,
  profile?: Partial<BusinessProfile> | null
): ReceiptSettings {
  const base = createDefaultReceiptSettings(profile);
  if (!raw || typeof raw !== 'object') return base;
  return {
    businessName: String(raw.businessName ?? base.businessName).trim(),
    tagline: String(raw.tagline ?? base.tagline).trim(),
    accentColor: sanitizeAccentColor(raw.accentColor ?? base.accentColor),
    logoUrl: typeof raw.logoUrl === 'string' ? raw.logoUrl.trim() : base.logoUrl,
    address: String(raw.address ?? base.address).trim(),
    whatsapp: String(raw.whatsapp ?? base.whatsapp).trim(),
    email: String(raw.email ?? base.email).trim(),
    receiptPrefix: normalizeReceiptPrefix(raw.receiptPrefix ?? base.receiptPrefix),
    signerName: String(raw.signerName ?? base.signerName).trim(),
    signatureUrl: typeof raw.signatureUrl === 'string' ? raw.signatureUrl.trim() : '',
    footerNote: String(raw.footerNote ?? base.footerNote).trim(),
    showPaidStamp: raw.showPaidStamp !== false,
    showTerbilang: raw.showTerbilang !== false,
    qrisUrl: typeof raw.qrisUrl === 'string' ? raw.qrisUrl.trim() : base.qrisUrl,
    qrisPath: typeof raw.qrisPath === 'string' ? raw.qrisPath.trim() : '',
    extraBanks:
      raw.extraBanks !== undefined ? normalizeExtraBankAccounts(raw.extraBanks) : base.extraBanks,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

function strictWorkspaceKey(workspaceId?: string): string {
  return (workspaceId || '').trim();
}

export function loadLocalReceiptSettings(
  workspaceId?: string,
  profile?: Partial<BusinessProfile> | null
): ReceiptSettings {
  const key = strictWorkspaceKey(workspaceId);
  if (!key) return createDefaultReceiptSettings(profile);
  try {
    if (typeof localStorage === 'undefined') {
      return createDefaultReceiptSettings(profile);
    }
    const raw = localStorage.getItem(`${RECEIPT_SETTINGS_KEY_PREFIX}${key}`);
    if (!raw) return createDefaultReceiptSettings(profile);
    const parsed = JSON.parse(raw) as Partial<ReceiptSettings>;
    return normalizeReceiptSettings(parsed, profile);
  } catch {
    return createDefaultReceiptSettings(profile);
  }
}

export function saveLocalReceiptSettings(
  workspaceId: string | undefined,
  settings: ReceiptSettings
): void {
  const key = strictWorkspaceKey(workspaceId);
  if (!key) return;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      `${RECEIPT_SETTINGS_KEY_PREFIX}${key}`,
      JSON.stringify(settings)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearLocalReceiptSettings(workspaceId?: string): void {
  const key = strictWorkspaceKey(workspaceId);
  if (!key) return;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(`${RECEIPT_SETTINGS_KEY_PREFIX}${key}`);
  } catch {
    // Ignore storage errors
  }
}

export function buildPaymentExtraFeeKey(
  customerId: string,
  billingYear: number,
  billingMonth: number
): string {
  return `${customerId.trim().toUpperCase()}::${billingYear}-${String(billingMonth).padStart(2, '0')}`;
}

export const MAX_EXTRA_FEE_SLOTS = 3;

export function parseRupiahInput(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  }
  const cleaned = String(raw ?? '').replace(/[^0-9-]/g, '');
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
}

export function normalizeExtraFees(
  fees?: ReceiptExtraFeeItem[] | null
): ReceiptExtraFeeItem[] {
  if (!Array.isArray(fees)) return [];
  return fees
    .slice(0, MAX_EXTRA_FEE_SLOTS)
    .map((item) => ({
      label: String(item?.label || '').trim(),
      period: String(item?.period || '').trim(),
      amount: parseRupiahInput(item?.amount),
    }))
    .filter((item) => item.amount > 0);
}

export function loadExtraFeesMap(
  workspaceId?: string
): Record<string, ReceiptExtraFeeItem[]> {
  const key = strictWorkspaceKey(workspaceId);
  if (!key) return {};
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(`${RECEIPT_EXTRA_FEES_KEY_PREFIX}${key}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ReceiptExtraFeeItem[]>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveExtraFeesMap(
  workspaceId: string | undefined,
  map: Record<string, ReceiptExtraFeeItem[]>
): void {
  const key = strictWorkspaceKey(workspaceId);
  if (!key) return;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`${RECEIPT_EXTRA_FEES_KEY_PREFIX}${key}`, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export interface ReceiptSentLogEntry {
  sentAt: string; // ISO string
  phone: string;
  method: 'web_share' | 'download_wa';
  receiptNumber: string;
}

export function buildReceiptSentKey(
  payment: Pick<PaymentRecord, 'id' | 'supabaseInvoiceId' | 'customerId' | 'billingMonth' | 'billingYear'>
): string {
  if (payment.supabaseInvoiceId) return `inv:${payment.supabaseInvoiceId}`;
  if (payment.id && !payment.id.startsWith('PAY-')) return `pay:${payment.id}`;
  return `cust:${payment.customerId}:${payment.billingYear}-${String(payment.billingMonth).padStart(2, '0')}`;
}

export function getReceiptSentMap(
  workspaceId?: string
): Record<string, ReceiptSentLogEntry> {
  const key = strictWorkspaceKey(workspaceId);
  if (!key) return {};
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(`${RECEIPT_WA_SENT_KEY_PREFIX}${key}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ReceiptSentLogEntry>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function markReceiptSent(
  workspaceId: string | undefined,
  sentKey: string,
  entry: ReceiptSentLogEntry
): Record<string, ReceiptSentLogEntry> {
  const key = strictWorkspaceKey(workspaceId);
  const current = getReceiptSentMap(key);
  const next = { ...current, [sentKey]: entry };
  if (!key) return next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${RECEIPT_WA_SENT_KEY_PREFIX}${key}`, JSON.stringify(next));
    }
  } catch {
    // Ignore storage errors
  }
  return next;
}

const TERBILANG_UNITS = [
  '',
  'Satu',
  'Dua',
  'Tiga',
  'Empat',
  'Lima',
  'Enam',
  'Tujuh',
  'Delapan',
  'Sembilan',
  'Sepuluh',
  'Sebelas',
];

function terbilangCore(n: number): string {
  const num = Math.floor(Math.abs(n));
  if (num < 12) return TERBILANG_UNITS[num];
  if (num < 20) return `${terbilangCore(num - 10)} Belas`;
  if (num < 100) {
    const tens = Math.floor(num / 10);
    const rem = num % 10;
    return `${terbilangCore(tens)} Puluh${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 200) {
    const rem = num - 100;
    return `Seratus${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 1000) {
    const hundreds = Math.floor(num / 100);
    const rem = num % 100;
    return `${terbilangCore(hundreds)} Ratus${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 2000) {
    const rem = num - 1000;
    return `Seribu${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 1_000_000) {
    const thousands = Math.floor(num / 1000);
    const rem = num % 1000;
    return `${terbilangCore(thousands)} Ribu${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 1_000_000_000) {
    const millions = Math.floor(num / 1_000_000);
    const rem = num % 1_000_000;
    return `${terbilangCore(millions)} Juta${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  if (num < 1_000_000_000_000) {
    const billions = Math.floor(num / 1_000_000_000);
    const rem = num % 1_000_000_000;
    return `${terbilangCore(billions)} Miliar${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
  }
  const trillions = Math.floor(num / 1_000_000_000_000);
  const rem = num % 1_000_000_000_000;
  return `${terbilangCore(trillions)} Triliun${rem > 0 ? ` ${terbilangCore(rem)}` : ''}`;
}

export function numberToTerbilangIndo(amount: number): string {
  const num = Number(amount);
  const clean = Number.isFinite(num) ? Math.round(num) : 0;
  if (clean === 0) return 'Nol Rupiah';
  const prefix = clean < 0 ? 'Minus ' : '';
  return `${prefix}${terbilangCore(clean).replace(/\s+/g, ' ').trim()} Rupiah`;
}

export function buildReceiptNumber(
  prefix: string,
  payment: Pick<PaymentRecord, 'id' | 'billingMonth' | 'billingYear' | 'receiptNumber'>,
  customer: Pick<Customer, 'id'>
): string {
  if (payment.receiptNumber && payment.receiptNumber.trim()) {
    return payment.receiptNumber.trim();
  }
  const cleanPrefix = normalizeReceiptPrefix(prefix);
  const ym = `${payment.billingYear}${String(payment.billingMonth).padStart(2, '0')}`;
  const cleanCust = (customer.id || '001').replace(/[^a-zA-Z0-9]/g, '').toUpperCase() || '001';
  return `${cleanPrefix}-${ym}-${cleanCust}`;
}

export interface ReceiptLineItem {
  description: string;
  period: string;
  amount: number;
  kind: 'package' | 'extra';
}

export interface ReceiptLineSummary {
  items: ReceiptLineItem[];
  subtotal: number;
  total: number;
  terbilang: string;
}

export function buildReceiptLineItems(params: {
  customer: Customer;
  payment: PaymentRecord;
  packages?: WifiPackage[];
  selectedMonth: number;
  selectedYear: number;
  extraFeesOverride?: ReceiptExtraFeeItem[];
}): ReceiptLineSummary {
  const { customer, payment, packages = [], selectedMonth, selectedYear, extraFeesOverride } =
    params;
  const usage = getUsagePeriod(selectedMonth, selectedYear);
  const usageLabel = getMonthYearLabel(usage.month, usage.year);

  const pkgName = (customer.packageName || 'Paket WiFi').trim();
  const matchedPkg = packages.find(
    (p) => p.name.trim().toLowerCase() === pkgName.toLowerCase()
  );
  const speedPart =
    matchedPkg?.speed && !pkgName.toLowerCase().includes(matchedPkg.speed.toLowerCase())
      ? ` (${matchedPkg.speed})`
      : '';
  const packageAmount = parseRupiahInput(payment.amount ?? customer.monthlyFee);

  // Main row always displayed: WiFi service/package only (no static activation fee row)
  const items: ReceiptLineItem[] = [
    {
      description: `Layanan WiFi ${pkgName}${speedPart}`,
      period: usageLabel,
      amount: packageAmount,
      kind: 'package',
    },
  ];

  // Append only active extra fees (1–3 slots with amount > 0); omit completely if all empty/0
  const rawExtras = extraFeesOverride ?? payment.extraFees ?? [];
  const visibleExtras = normalizeExtraFees(rawExtras);
  for (const extra of visibleExtras) {
    items.push({
      description: extra.label || 'Biaya Tambahan',
      period: extra.period || usageLabel,
      amount: extra.amount,
      kind: 'extra',
    });
  }

  const subtotal = items.reduce((sum, item) => sum + parseRupiahInput(item.amount), 0);
  const total = subtotal;
  return {
    items,
    subtotal,
    total,
    terbilang: numberToTerbilangIndo(total),
  };
}

export function buildOfficialReceiptCaption(params: {
  settings: ReceiptSettings;
  customer: Customer;
  receiptNumber: string;
  usageLabel: string;
  total: number;
  terbilang?: string;
  methodLabel: string;
}): string {
  const { settings, customer, receiptNumber, usageLabel, total, terbilang, methodLabel } = params;
  const safeTotal = parseRupiahInput(total);
  const resolvedTerbilang = terbilang || numberToTerbilangIndo(safeTotal);
  const lines = [
    `KUITANSI PEMBAYARAN RESMI — ${settings.businessName}`,
    `No: ${receiptNumber}`,
    `Pelanggan: ${customer.name} (${customer.id})`,
    `Periode: ${usageLabel}`,
    `Total: ${formatRupiah(safeTotal)}`,
    ...(settings.showTerbilang ? [`Terbilang: ${resolvedTerbilang}`] : []),
    `Metode: ${methodLabel}`,
    `Status: LUNAS`,
  ];
  if (settings.footerNote) {
    lines.push('', settings.footerNote);
  }
  return lines.join('\n');
}

export function buildNormalizedWaLink(phone: string, caption: string): string {
  const cleanPhone = normalizePhoneForWA(phone);
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(caption)}`;
}

async function loadImageSafely(src?: string, timeoutMs = 5000): Promise<HTMLImageElement | null> {
  const clean = String(src || '').trim();
  if (!clean) return null;

  return await new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(result);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);

    if (!clean.startsWith('data:') && !clean.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }

    img.onload = () => {
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => finish(img))
          .catch(() => finish(img.complete && img.naturalWidth > 0 ? img : null));
      } else {
        finish(img.complete && img.naturalWidth > 0 ? img : null);
      }
    };
    img.onerror = () => finish(null);
    img.src = clean;

    if (img.complete && img.naturalWidth > 0) {
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => finish(img))
          .catch(() => finish(img));
      } else {
        finish(img);
      }
    }
  });
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      // Handle single very long word
      if (ctx.measureText(word).width > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        line = chunk;
      } else {
        line = word;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawImageContain(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const scale = Math.min(boxW / iw, boxH / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = boxX + (boxW - dw) / 2;
  const dy = boxY + (boxH - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = sanitizeAccentColor(hex).slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export interface RenderOfficialReceiptResult {
  dataUrl: string;
  blob: Blob;
  fileName: string;
  receiptNumber: string;
  summary: ReceiptLineSummary;
  printedAtWIB: string;
}

export async function renderOfficialReceiptJpg(params: {
  settings: ReceiptSettings;
  customer: Customer;
  payment: PaymentRecord;
  packages?: WifiPackage[];
  selectedMonth: number;
  selectedYear: number;
  paymentMethodLabels?: PaymentMethodLabels;
  extraFeesOverride?: ReceiptExtraFeeItem[];
  fallbackLogoUrl?: string;
}): Promise<RenderOfficialReceiptResult> {
  const {
    settings,
    customer,
    payment,
    packages = [],
    selectedMonth,
    selectedYear,
    paymentMethodLabels,
    extraFeesOverride,
    fallbackLogoUrl,
  } = params;

  const accent = sanitizeAccentColor(settings.accentColor);
  const receiptNumber = buildReceiptNumber(settings.receiptPrefix, payment, customer);
  const summary = buildReceiptLineItems({
    customer,
    payment,
    packages,
    selectedMonth,
    selectedYear,
    extraFeesOverride,
  });
  const methodLabel = getPaymentMethodLabel(payment.method, paymentMethodLabels);
  const printedAtWIB = formatDateTimeWIB(new Date().toISOString());
  const paidDateLabel = formatTanggalLengkap(payment.paidDate);

  // Wait for logo & signature/stamp images safely before drawing
  const [logoImg, signatureImg] = await Promise.all([
    loadImageSafely(settings.logoUrl || fallbackLogoUrl),
    loadImageSafely(settings.signatureUrl),
  ]);

  const W = 1080;
  const PAD = 56;
  const CONTENT_W = W - PAD * 2;
  const FONT = '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif';
  const MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

  // Measure pass using a scratch canvas
  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = W;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d')!;

  const kopTextX = PAD + 112 + 24;
  const kopTextW = W - PAD - kopTextX;
  mctx.font = `400 18px ${FONT}`;
  const addressLines = settings.address ? wrapCanvasText(mctx, settings.address, kopTextW) : [];
  const contactParts = [
    settings.whatsapp ? `WA: ${settings.whatsapp}` : '',
    settings.email ? `Email: ${settings.email}` : '',
  ].filter(Boolean);
  const contactText = contactParts.join('  ·  ');

  const kopTextHeight =
    36 + // business name
    (settings.tagline ? 28 : 0) +
    addressLines.length * 24 +
    (contactText ? 26 : 0);
  const kopHeight = Math.max(112, kopTextHeight);

  // Customer block height
  mctx.font = `500 20px ${FONT}`;
  const custAddrLines = wrapCanvasText(mctx, customer.address || '-', CONTENT_W - 230);
  const custBoxH = 54 + 34 + 34 + Math.max(1, custAddrLines.length) * 28 + 34 + 22;

  // Table row heights
  mctx.font = `600 20px ${FONT}`;
  const colDescW = CONTENT_W * 0.5;
  const colPeriodW = CONTENT_W * 0.27;
  const rowMetrics = summary.items.map((item) => {
    const descLines = wrapCanvasText(mctx, item.description, colDescW - 28);
    mctx.font = `400 18px ${FONT}`;
    const periodLines = wrapCanvasText(mctx, item.period || '-', colPeriodW - 20);
    mctx.font = `600 20px ${FONT}`;
    const lineCount = Math.max(1, descLines.length, periodLines.length);
    return { item, descLines, periodLines, height: Math.max(58, lineCount * 28 + 26) };
  });
  const tableRowsH = rowMetrics.reduce((s, r) => s + r.height, 0);

  // Terbilang lines
  mctx.font = `italic 600 19px ${FONT}`;
  const terbilangLines = settings.showTerbilang
    ? wrapCanvasText(mctx, `"${summary.terbilang}"`, CONTENT_W - 190)
    : [];
  const terbilangBoxH = settings.showTerbilang ? Math.max(58, terbilangLines.length * 26 + 30) : 0;

  // Footer note lines
  mctx.font = `400 16px ${FONT}`;
  const footerLines = settings.footerNote
    ? wrapCanvasText(mctx, settings.footerNote, CONTENT_W - 40)
    : [];
  const footerH = footerLines.length > 0 ? footerLines.length * 23 + 30 : 24;

  // Total dynamic height
  const totalH =
    14 + // top accent strip
    PAD +
    kopHeight +
    28 + // divider gap
    126 + // title + receipt meta band
    28 +
    custBoxH +
    28 +
    46 + // table header
    tableRowsH +
    118 + // subtotal + grand total block
    (settings.showTerbilang ? 20 + terbilangBoxH : 0) +
    28 +
    176 + // stamp + signature block
    24 +
    footerH +
    36; // bottom margin

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d')!;

  // White card background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, totalH);

  // Top accent bar
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, W, 14);

  // Outer subtle border
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, W - 2, totalH - 2);

  let y = 14 + PAD;

  // --- KOP SURAT (Logo kiri + identitas kanan) ---
  drawRoundedRect(ctx, PAD, y, 112, 112, 18);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.stroke();

  if (logoImg) {
    drawImageContain(ctx, logoImg, PAD + 10, y + 10, 92, 92);
  } else {
    const initials = settings.businessName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('');
    if (initials) {
      ctx.fillStyle = accent;
      ctx.font = `800 38px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initials, PAD + 56, y + 58);
    }
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  let ky = y + 2;
  ctx.fillStyle = accent;
  ctx.font = `800 32px ${FONT}`;
  ctx.fillText(settings.businessName, kopTextX, ky);
  ky += 38;

  if (settings.tagline) {
    ctx.fillStyle = '#475569';
    ctx.font = `600 18px ${FONT}`;
    ctx.fillText(settings.tagline, kopTextX, ky);
    ky += 26;
  }

  if (addressLines.length > 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = `400 17px ${FONT}`;
    for (const ln of addressLines) {
      ctx.fillText(ln, kopTextX, ky);
      ky += 23;
    }
  }

  if (contactText) {
    ctx.fillStyle = '#334155';
    ctx.font = `500 17px ${FONT}`;
    ctx.fillText(contactText, kopTextX, ky + 2);
  }

  y += kopHeight + 22;

  // Double accent divider
  ctx.fillStyle = accent;
  ctx.fillRect(PAD, y, CONTENT_W, 4);
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(PAD, y + 7, CONTENT_W, 1.5);
  y += 28;

  // --- HEADER TITLE + METADATA ---
  drawRoundedRect(ctx, PAD, y, CONTENT_W, 108, 16);
  ctx.fillStyle = hexToRgba(accent, 0.06);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(accent, 0.22);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = accent;
  ctx.font = `800 26px ${FONT}`;
  ctx.fillText('KUITANSI PEMBAYARAN RESMI', PAD + 26, y + 20);

  ctx.fillStyle = '#334155';
  ctx.font = `600 17px ${MONO}`;
  ctx.fillText(`No: ${receiptNumber}`, PAD + 26, y + 58);

  // Right side: LUNAS badge + date/time WIB + method
  const badgeW = 122;
  const badgeH = 34;
  drawRoundedRect(ctx, W - PAD - 24 - badgeW, y + 18, badgeW, badgeH, 999);
  ctx.fillStyle = '#059669';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 16px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('✓  LUNAS', W - PAD - 24 - badgeW / 2, y + 18 + badgeH / 2 + 0.5);

  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#475569';
  ctx.font = `500 15px ${FONT}`;
  ctx.fillText(`Waktu Cetak: ${printedAtWIB}`, W - PAD - 24, y + 60);
  ctx.fillStyle = '#0f172a';
  ctx.font = `600 15px ${FONT}`;
  ctx.fillText(`Tgl Bayar: ${paidDateLabel}  ·  ${methodLabel}`, W - PAD - 24, y + 81);

  y += 108 + 26;

  // --- DATA PELANGGAN ---
  drawRoundedRect(ctx, PAD, y, CONTENT_W, custBoxH, 16);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = accent;
  ctx.font = `800 15px ${FONT}`;
  ctx.fillText('DATA PELANGGAN', PAD + 24, y + 18);

  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(PAD + 24, y + 42, CONTENT_W - 48, 1);

  let cy = y + 54;
  const labelX = PAD + 24;
  const valX = PAD + 210;

  const drawInfoRow = (label: string, valueLines: string[], mono = false) => {
    ctx.fillStyle = '#64748b';
    ctx.font = `500 18px ${FONT}`;
    ctx.fillText(label, labelX, cy);
    ctx.fillStyle = '#0f172a';
    ctx.font = mono ? `700 19px ${MONO}` : `600 19px ${FONT}`;
    for (const ln of valueLines) {
      ctx.fillText(ln, valX, cy);
      cy += 28;
    }
    if (valueLines.length === 0) cy += 28;
    cy += 6;
  };

  drawInfoRow('No. Registrasi / ID', [customer.id || '-'], true);
  drawInfoRow('Nama Pelanggan', [customer.name || '-']);
  drawInfoRow('Alamat', custAddrLines.length ? custAddrLines : ['-']);
  drawInfoRow('No. Telepon / WA', [customer.whatsapp || '-'], true);

  y += custBoxH + 26;

  // --- TABEL RINCIAN PEMBAYARAN ---
  const tableHeaderH = 46;
  drawRoundedRect(ctx, PAD, y, CONTENT_W, tableHeaderH, 10);
  ctx.fillStyle = accent;
  ctx.fill();

  const colPeriodX = PAD + colDescW;
  const colAmountRightX = W - PAD - 24;

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 15px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('DESKRIPSI', PAD + 20, y + tableHeaderH / 2);
  ctx.fillText('PERIODE', colPeriodX + 10, y + tableHeaderH / 2);
  ctx.textAlign = 'right';
  ctx.fillText('JUMLAH', colAmountRightX, y + tableHeaderH / 2);

  y += tableHeaderH;

  rowMetrics.forEach((rm, idx) => {
    ctx.fillStyle = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
    ctx.fillRect(PAD, y, CONTENT_W, rm.height);

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, y + rm.height);
    ctx.lineTo(W - PAD, y + rm.height);
    ctx.stroke();

    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillStyle = rm.item.kind === 'extra' ? '#0f172a' : '#0f172a';
    ctx.font = `600 19px ${FONT}`;
    let dy = y + 16;
    for (const ln of rm.descLines) {
      ctx.fillText(ln, PAD + 20, dy);
      dy += 27;
    }

    ctx.fillStyle = '#475569';
    ctx.font = `400 17px ${FONT}`;
    let py = y + 17;
    for (const ln of rm.periodLines) {
      ctx.fillText(ln, colPeriodX + 10, py);
      py += 26;
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 19px ${MONO}`;
    ctx.fillText(formatRupiah(rm.item.amount), colAmountRightX, y + 16);

    y += rm.height;
  });

  // Left/right border around rows
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(PAD, y - tableRowsH, CONTENT_W, tableRowsH);

  // Subtotal & Grand Total
  y += 14;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#475569';
  ctx.font = `600 18px ${FONT}`;
  ctx.fillText('Subtotal', PAD + colDescW + 10, y + 20);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 19px ${MONO}`;
  ctx.fillText(formatRupiah(summary.subtotal), colAmountRightX, y + 20);

  y += 46;
  drawRoundedRect(ctx, PAD, y, CONTENT_W, 60, 12);
  ctx.fillStyle = hexToRgba(accent, 0.1);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(accent, 0.35);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = accent;
  ctx.font = `800 20px ${FONT}`;
  ctx.fillText('TOTAL PEMBAYARAN', PAD + 24, y + 30);
  ctx.textAlign = 'right';
  ctx.fillStyle = accent;
  ctx.font = `800 26px ${MONO}`;
  ctx.fillText(formatRupiah(summary.total), colAmountRightX, y + 30);

  y += 60;

  // --- TERBILANG ---
  if (settings.showTerbilang) {
    y += 18;
    drawRoundedRect(ctx, PAD, y, CONTENT_W, terbilangBoxH, 12);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#475569';
    ctx.font = `700 15px ${FONT}`;
    ctx.fillText('TERBILANG :', PAD + 20, y + 18);

    ctx.fillStyle = '#0f172a';
    ctx.font = `italic 600 18px ${FONT}`;
    let ty = y + 16;
    for (const ln of terbilangLines) {
      ctx.fillText(ln, PAD + 148, ty);
      ty += 25;
    }
    y += terbilangBoxH;
  }

  // --- BOTTOM: STAMP LUNAS/PAID + SIGNATURE/STAMP ADMIN ---
  y += 28;
  const bottomBlockH = 168;

  if (settings.showPaidStamp) {
    ctx.save();
    ctx.translate(PAD + 145, y + 84);
    ctx.rotate(-0.14);
    drawRoundedRect(ctx, -112, -46, 224, 92, 12);
    ctx.strokeStyle = 'rgba(5, 150, 105, 0.78)';
    ctx.lineWidth = 5;
    ctx.stroke();
    drawRoundedRect(ctx, -104, -38, 208, 76, 8);
    ctx.strokeStyle = 'rgba(5, 150, 105, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(5, 150, 105, 0.88)';
    ctx.font = `900 32px ${FONT}`;
    ctx.fillText('LUNAS', 0, -9);
    ctx.font = `700 15px ${FONT}`;
    ctx.fillText('PAID · VERIFIED', 0, 20);
    ctx.restore();
  }

  // Signature block on right
  const sigW = 280;
  const sigX = W - PAD - sigW;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#475569';
  ctx.font = `500 16px ${FONT}`;
  ctx.fillText('Hormat kami,', sigX + sigW / 2, y + 4);
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 16px ${FONT}`;
  ctx.fillText(settings.businessName, sigX + sigW / 2, y + 26);

  if (signatureImg) {
    drawImageContain(ctx, signatureImg, sigX + 30, y + 46, sigW - 60, 82);
  }

  // Signer underline & name
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(sigX + 24, y + 132);
  ctx.lineTo(sigX + sigW - 24, y + 132);
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = `700 17px ${FONT}`;
  ctx.fillText(settings.signerName || payment.confirmedByName || 'Admin', sigX + sigW / 2, y + 140);

  y += bottomBlockH + 22;

  // --- FOOTER ---
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAD, y);
  ctx.lineTo(W - PAD, y);
  ctx.stroke();

  y += 14;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  if (footerLines.length > 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = `400 15px ${FONT}`;
    for (const ln of footerLines) {
      ctx.fillText(ln, W / 2, y);
      y += 22;
    }
  }

  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Gagal mengekspor gambar kuitansi JPG.'));
      },
      'image/jpeg',
      0.92
    );
  });

  const safeReceiptName = receiptNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `${safeReceiptName}.jpg`;

  return {
    dataUrl,
    blob,
    fileName,
    receiptNumber,
    summary,
    printedAtWIB,
  };
}

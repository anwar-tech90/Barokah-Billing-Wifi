import { APP_LOGO_URL, APP_NAME } from '../config/branding';
import type {
  BillStatus,
  Customer,
  MikrotikCustomerStatus,
  MikrotikPppoeSecret,
  MikrotikRouter,
  OltDevice,
  OltOntRecord,
  PaymentMethod,
  PaymentMethodLabels,
  PaymentRecord,
} from '../types/billing';

export const BULAN_INDO = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export const BULAN_PENDEK = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

export const HARI_INDO = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
] as const;

export const HARI_PENDEK = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'] as const;

export const METODE_PEMBAYARAN: PaymentMethod[] = [
  'Transfer BRI',
  'Transfer Dana',
  'Tunai',
];

export const DEFAULT_PAYMENT_METHOD_LABELS: PaymentMethodLabels = {
  bri: 'Transfer BRI',
  dana: 'Transfer Dana',
  tunai: 'Tunai',
};

export function getPaymentMethodLabel(
  method: PaymentMethod | string,
  labels?: Partial<PaymentMethodLabels>
): string {
  const merged = { ...DEFAULT_PAYMENT_METHOD_LABELS, ...(labels || {}) };
  if (method === 'Transfer BRI') return merged.bri.trim() || 'Transfer BRI';
  if (method === 'Transfer Dana') return merged.dana.trim() || 'Transfer Dana';
  if (method === 'Tunai') return merged.tunai.trim() || 'Tunai';
  return method || '-';
}

export const DEFAULT_AUTO_SYNC_SECONDS = 300;

export const AUTO_SYNC_OPTIONS: { value: number; label: string; shortLabel: string }[] = [
  { value: 0, label: 'Manual (Klik Sync)', shortLabel: 'Sync: Manual' },
  { value: 60, label: 'Otomatis tiap 1 menit', shortLabel: 'Auto: 1 menit' },
  { value: 300, label: 'Otomatis tiap 5 menit', shortLabel: 'Auto: 5 menit' },
  { value: 600, label: 'Otomatis tiap 10 menit', shortLabel: 'Auto: 10 menit' },
];

const ALLOWED_AUTO_SYNC_SET = new Set<number>(AUTO_SYNC_OPTIONS.map((opt) => opt.value));

/**
 * Menormalkan preferensi interval auto-sync (MikroTik & OLT).
 * Nilai lama yang terlalu cepat (5/10/30 detik) atau tidak valid otomatis fallback ke 5 menit (300 detik).
 */
export function normalizeAutoSyncSeconds(value: unknown): number {
  if (value === undefined || value === null || value === '') {
    return DEFAULT_AUTO_SYNC_SECONDS;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_AUTO_SYNC_SECONDS;
  const rounded = Math.round(num);
  return ALLOWED_AUTO_SYNC_SET.has(rounded) ? rounded : DEFAULT_AUTO_SYNC_SECONDS;
}

export function formatAutoSyncShortLabel(seconds: unknown): string {
  const safe = normalizeAutoSyncSeconds(seconds);
  const found = AUTO_SYNC_OPTIONS.find((opt) => opt.value === safe);
  return found ? found.shortLabel : 'Auto: 5 menit';
}

export const ADMIN_WA = '085230807992';

export const DEFAULT_LOGO_URL = APP_LOGO_URL;

export function formatRupiah(nominal: number | string): string {
  const num = Number(nominal) || 0;
  return 'Rp ' + num.toLocaleString('id-ID');
}

/**
 * Sistem pakai dulu baru bayar:
 * Pembayaran di bulan X adalah untuk pemakaian bulan X-1.
 */
export function getUsagePeriod(
  billingMonth: number,
  billingYear: number
): { month: number; year: number } {
  if (billingMonth === 1) {
    return { month: 12, year: billingYear - 1 };
  }
  return { month: billingMonth - 1, year: billingYear };
}

export function getMonthYearLabel(month: number, year: number): string {
  const monthName = BULAN_INDO[month - 1] ?? '';
  return `${monthName} ${year}`;
}

/**
 * Format YYYY-MM-DD menjadi "Kamis 26 November 2026"
 */
export function formatTanggalLengkap(dateStr: string): string {
  if (!dateStr) return '-';
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const [y, m, d] = parts;
  const dateObj = new Date(y, m - 1, d);
  const hari = HARI_INDO[dateObj.getDay()];
  const tgl = String(d).padStart(2, '0');
  const bulan = BULAN_INDO[m - 1];
  return `${hari} ${tgl} ${bulan} ${y}`;
}

export function formatTanggalRingkas(date: Date = new Date()): string {
  const hari = HARI_PENDEK[date.getDay()];
  const tgl = String(date.getDate()).padStart(2, '0');
  const bln = BULAN_PENDEK[date.getMonth()];
  return `${hari}, ${tgl} ${bln} ${date.getFullYear()}`;
}

const ROUTEROS_MONTH_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  mei: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  agu: 7,
  sep: 8,
  oct: 9,
  okt: 9,
  nov: 10,
  dec: 11,
  des: 11,
};

export function parseFlexibleDate(raw?: string | null): Date | null {
  const s = String(raw || '').trim();
  const lower = s.toLowerCase();
  if (
    !s ||
    s === '-' ||
    s === '--' ||
    s === '0' ||
    lower === 'never' ||
    lower === 'unknown' ||
    lower === 'none' ||
    s.startsWith('0000-00-00') ||
    s.startsWith('1970-01-01') ||
    lower.startsWith('jan/01/1970') ||
    lower.startsWith('jan/1/1970')
  ) {
    return null;
  }

  // RouterOS v7 format: YYYY-MM-DD HH:mm:ss (or YYYY/MM/DD HH:mm[:ss]) — treat as local router clock
  const isoLocalMatch = s.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?$/
  );
  if (isoLocalMatch) {
    const year = Number(isoLocalMatch[1]);
    const month = Number(isoLocalMatch[2]);
    const day = Number(isoLocalMatch[3]);
    const hour = Number(isoLocalMatch[4]);
    const minute = Number(isoLocalMatch[5]);
    const second = Number(isoLocalMatch[6] || '0');
    if (year <= 1970 || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const d = new Date(year, month - 1, day, hour, minute, second);
    if (
      Number.isNaN(d.getTime()) ||
      d.getFullYear() !== year ||
      d.getMonth() !== month - 1 ||
      d.getDate() !== day
    ) {
      return null;
    }
    return d;
  }

  // RouterOS v6/legacy format: mmm/dd/YYYY HH:mm:ss (e.g. dec/15/2026 10:38:29)
  const rosLegacyMatch = lower.match(
    /^([a-z]{3})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (rosLegacyMatch) {
    const monthIdx = ROUTEROS_MONTH_MAP[rosLegacyMatch[1]];
    const day = Number(rosLegacyMatch[2]);
    const year = Number(rosLegacyMatch[3]);
    const hour = Number(rosLegacyMatch[4] || '0');
    const minute = Number(rosLegacyMatch[5] || '0');
    const second = Number(rosLegacyMatch[6] || '0');
    if (monthIdx === undefined || year <= 1970 || day < 1 || day > 31) {
      return null;
    }
    const d = new Date(year, monthIdx, day, hour, minute, second);
    if (
      Number.isNaN(d.getTime()) ||
      d.getFullYear() !== year ||
      d.getMonth() !== monthIdx ||
      d.getDate() !== day
    ) {
      return null;
    }
    return d;
  }

  const d = new Date(s);
  if (Number.isNaN(d.getTime()) || d.getFullYear() <= 1970) return null;
  return d;
}

export function normalizeTimestampToIso(raw?: string | null): string | undefined {
  const d = parseFlexibleDate(raw);
  return d ? d.toISOString() : undefined;
}

export function formatDateTimeIndo(isoStr?: string): string {
  if (!isoStr) return '-';
  const d = parseFlexibleDate(isoStr);
  if (!d) return isoStr;
  const hari = HARI_PENDEK[d.getDay()];
  const tgl = String(d.getDate()).padStart(2, '0');
  const bln = BULAN_PENDEK[d.getMonth()];
  const thn = d.getFullYear();
  const jam = String(d.getHours()).padStart(2, '0');
  const mnt = String(d.getMinutes()).padStart(2, '0');
  const dtk = String(d.getSeconds()).padStart(2, '0');
  return `${hari}, ${tgl} ${bln} ${thn} · ${jam}:${mnt}:${dtk}`;
}

export function formatDateTimeWIB(isoStr?: string): string {
  if (!isoStr) return '-';
  const d = parseFlexibleDate(isoStr);
  if (!d) return isoStr;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const hourRaw = get('hour');
    const hour = hourRaw === '24' ? '00' : hourRaw;
    return `${get('day')}/${get('month')}/${get('year')} ${hour}:${get('minute')}:${get('second')} WIB`;
  } catch {
    const tgl = String(d.getDate()).padStart(2, '0');
    const bln = String(d.getMonth() + 1).padStart(2, '0');
    const thn = d.getFullYear();
    const jam = String(d.getHours()).padStart(2, '0');
    const mnt = String(d.getMinutes()).padStart(2, '0');
    const dtk = String(d.getSeconds()).padStart(2, '0');
    return `${tgl}/${bln}/${thn} ${jam}:${mnt}:${dtk} WIB`;
  }
}

export function formatTimeOnlyIndo(isoStr?: string): string {
  if (!isoStr) return '-';
  const d = parseFlexibleDate(isoStr);
  if (!d) return '-';
  const jam = String(d.getHours()).padStart(2, '0');
  const mnt = String(d.getMinutes()).padStart(2, '0');
  const dtk = String(d.getSeconds()).padStart(2, '0');
  return `${jam}:${mnt}:${dtk}`;
}

export function getTodayISO(): string {
  return getNowWibParts().dateKey;
}

/**
 * Default tanggal tagihan pertama untuk pelanggan baru:
 * tanggal 1 bulan berikutnya dari bulan berjalan (YYYY-MM-01) pada zona waktu Asia/Jakarta (WIB).
 */
export function getDefaultFirstBillingDate(referenceDate: Date = new Date()): string {
  const { year, month } = getNowWibParts(referenceDate.getTime());
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;
}

export function extractBillingPeriodFromDate(
  dateStr?: string | null
): { month: number; year: number } | null {
  const clean = String(dateStr || '').trim();
  if (!clean) return null;
  const m = clean.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12 || year < 2000) {
    return null;
  }
  return { month, year };
}

/**
 * Cek apakah pelanggan sudah memasuki periode tagihan pada (billingMonth, billingYear).
 * Jika firstBillingDate berada di bulan depan atau lebih lambat, kembalikan false.
 */
export function isCustomerBillableForPeriod(
  customer: Pick<Customer, 'firstBillingDate'>,
  billingMonth: number,
  billingYear: number
): boolean {
  const parsed = extractBillingPeriodFromDate(customer.firstBillingDate);
  if (!parsed) return true;
  const targetOrd = billingYear * 12 + billingMonth;
  const startOrd = parsed.year * 12 + parsed.month;
  return targetOrd >= startOrd;
}

export function formatFirstBillingPeriodLabel(dateStr?: string | null): string {
  const parsed = extractBillingPeriodFromDate(dateStr);
  if (!parsed) return 'Periode berjalan';
  return getMonthYearLabel(parsed.month, parsed.year);
}

export function normalizePhoneForWA(phone: string): string {
  if (!phone) return '';
  let cleaned = String(phone).replace(/[^0-9]/g, '');
  if (cleaned.startsWith('0')) {
    cleaned = '62' + cleaned.slice(1);
  } else if (cleaned.startsWith('8')) {
    cleaned = '62' + cleaned;
  }
  return cleaned;
}

export const BILLING_TIMEZONE = 'Asia/Jakarta';

/**
 * Mengambil tanggal & waktu saat ini yang dikunci ke zona waktu Asia/Jakarta (WIB, UTC+07:00),
 * tidak terpengaruh zona waktu lokal browser maupun server.
 */
export function getNowWibParts(nowMs: number = Date.now()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateKey: string;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: BILLING_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(new Date(nowMs));
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');
  const year = pick('year');
  const month = pick('month');
  const day = pick('day');
  const rawHour = pick('hour');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = pick('minute');
  const second = pick('second');
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateKey: `${year}-${pad(month)}-${pad(day)}`,
  };
}

/**
 * Aturan Tagihan (terkunci ke WIB / Asia/Jakarta):
 * - Periode pembayaran tanggal 1-5 setiap bulan (atau sesuai dueDay).
 * - Lunas: sudah dibayar.
 * - Belum Bayar: belum bayar & masih <= tgl 5 (WIB) pada periode berjalan (atau periode mendatang).
 * - Tunggakan/Terlambat: belum bayar setelah tgl 5 (WIB).
 */
export function getBillStatus(
  payment: PaymentRecord | null | undefined,
  billingMonth: number,
  billingYear: number,
  dueDay = 5
): BillStatus {
  if (payment) {
    return 'Lunas';
  }

  const { year: todayYear, month: todayMonth, day: todayDate } = getNowWibParts();

  if (todayYear > billingYear) {
    return 'Tunggakan/Terlambat';
  }
  if (todayYear === billingYear && todayMonth > billingMonth) {
    return 'Tunggakan/Terlambat';
  }
  if (todayYear === billingYear && todayMonth === billingMonth && todayDate > dueDay) {
    return 'Tunggakan/Terlambat';
  }

  return 'Belum Bayar';
}

/**
 * Memeriksa apakah waktu saat ini sudah melewati batas jatuh tempo + toleransi
 * pada akhir hari (23:59:59) zona waktu Asia/Jakarta (WIB, UTC+07:00).
 * Contoh: dueDay=5, toleranceDays=2 => batas 7 Mei 23:59:59 WIB (7 Mei 16:59:59 UTC).
 */
export function isPastAutoIsolirDate(
  billingMonth: number,
  billingYear: number,
  dueDay = 5,
  toleranceDays = 0,
  nowMs: number = Date.now()
): boolean {
  const safeDueDay = Math.min(28, Math.max(1, Number(dueDay) || 5));
  const safeTolerance = Math.min(30, Math.max(0, Number(toleranceDays) || 0));
  // Indonesia Barat (Asia/Jakarta) selalu UTC+07:00 tanpa DST:
  // 23:59:59 WIB === 16:59:59 UTC pada tanggal yang sama (Date.UTC otomatis handle overflow bulan).
  const isolirCutoffUtcMs = Date.UTC(
    billingYear,
    billingMonth - 1,
    safeDueDay + safeTolerance,
    16,
    59,
    59,
    999
  );
  return nowMs > isolirCutoffUtcMs;
}

export function buildReceiptMessage(
  customer: Customer,
  payment: PaymentRecord,
  billingMonth: number,
  billingYear: number,
  brandName = APP_NAME,
  receiptFooter = 'Layanan Anda tetap aktif. Sampai jumpa bulan depan!'
): string {
  const usage = getUsagePeriod(billingMonth, billingYear);
  const usageLabel = getMonthYearLabel(usage.month, usage.year);
  const tglTerima = formatTanggalLengkap(payment.paidDate);
  const nominal = formatRupiah(payment.amount);

  return [
    `KUITANSI PEMBAYARAN — ${brandName}`,
    `Terima kasih ${customer.name}!`,
    `Pembayaran WiFi bulan ${usageLabel} telah kami terima di hari ${tglTerima}.`,
    `Nominal: ${nominal}`,
    `Metode: ${payment.method}`,
    `Status: LUNAS ✓`,
    receiptFooter,
  ].join('\n');
}

export function buildReceiptWALink(
  customer: Customer,
  payment: PaymentRecord,
  billingMonth: number,
  billingYear: number,
  brandName = APP_NAME,
  receiptFooter = 'Layanan Anda tetap aktif. Sampai jumpa bulan depan!'
): string {
  const message = buildReceiptMessage(
    customer,
    payment,
    billingMonth,
    billingYear,
    brandName,
    receiptFooter
  );
  const phone = normalizePhoneForWA(customer.whatsapp);
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

export function buildReminderMessage(
  customer: Customer,
  _status: BillStatus,
  billingMonth: number,
  billingYear: number,
  brandName = APP_NAME,
  dueDay = 5
): string {
  const usage = getUsagePeriod(billingMonth, billingYear);
  const usageLabel = getMonthYearLabel(usage.month, usage.year);
  const nominal = formatRupiah(customer.monthlyFee);

  return [
    `Halo ${customer.name},`,
    '',
    `Ini pengingat dari *${brandName}* untuk pembayaran tagihan WiFi bulan *${usageLabel}*.`,
    '',
    `Nominal: *${nominal}*`,
    `Batas Pembayaran: Tanggal ${dueDay}`,
    '',
    `Mohon segera diselesaikan agar layanan tetap aktif. Terima kasih!`,
  ].join('\n');
}

export function buildReminderWALink(
  customer: Customer,
  status: BillStatus,
  billingMonth: number,
  billingYear: number,
  brandName = APP_NAME,
  dueDay = 5
): string {
  const message = buildReminderMessage(
    customer,
    status,
    billingMonth,
    billingYear,
    brandName,
    dueDay
  );
  const phone = normalizePhoneForWA(customer.whatsapp);
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

export function compareRemoteAddress(a?: string, b?: string): number {
  const cleanA = (a || '').trim().split('/')[0];
  const cleanB = (b || '').trim().split('/')[0];

  if (!cleanA && !cleanB) return 0;
  if (!cleanA) return 1;
  if (!cleanB) return -1;

  const ipv4Regex = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const matchA = cleanA.match(ipv4Regex);
  const matchB = cleanB.match(ipv4Regex);

  if (matchA && matchB) {
    for (let i = 1; i <= 4; i++) {
      const diff = Number(matchA[i]) - Number(matchB[i]);
      if (diff !== 0) return diff;
    }
    return 0;
  }

  if (matchA && !matchB) return -1;
  if (!matchA && matchB) return 1;

  return cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: 'base' });
}

export function compareCustomerCode(
  a?: Pick<Customer, 'id' | 'name'> | string | null,
  b?: Pick<Customer, 'id' | 'name'> | string | null
): number {
  const codeA = typeof a === 'string' ? a.trim() : String(a?.id || '').trim();
  const codeB = typeof b === 'string' ? b.trim() : String(b?.id || '').trim();
  const nameA = typeof a === 'object' && a ? String(a.name || '').trim() : '';
  const nameB = typeof b === 'object' && b ? String(b.name || '').trim() : '';

  const parseCode = (code: string): { prefix: string; num: number; hasNum: boolean } => {
    if (!code) return { prefix: '', num: Number.POSITIVE_INFINITY, hasNum: false };
    const m = code.match(/^([A-Za-z]+)[-_.\s]*(\d+)/);
    if (m) {
      return {
        prefix: m[1].toUpperCase(),
        num: parseInt(m[2], 10),
        hasNum: true,
      };
    }
    const pureNum = code.match(/^(\d+)$/);
    if (pureNum) {
      return { prefix: '', num: parseInt(pureNum[1], 10), hasNum: true };
    }
    const tailNum = code.match(/^(.*?)(\d+)$/);
    if (tailNum) {
      return {
        prefix: tailNum[1].replace(/[-_.\s]+$/, '').toUpperCase(),
        num: parseInt(tailNum[2], 10),
        hasNum: true,
      };
    }
    return { prefix: code.toUpperCase(), num: Number.POSITIVE_INFINITY, hasNum: false };
  };

  if (!codeA && !codeB) {
    const nameCmp = nameA.localeCompare(nameB, 'id', { sensitivity: 'base' });
    return nameCmp !== 0 ? nameCmp : 0;
  }
  if (!codeA) return 1;
  if (!codeB) return -1;

  const pA = parseCode(codeA);
  const pB = parseCode(codeB);

  if (pA.hasNum && pB.hasNum) {
    if (pA.prefix !== pB.prefix) {
      return pA.prefix.localeCompare(pB.prefix, 'id', { sensitivity: 'base' });
    }
    if (pA.num !== pB.num) {
      return pA.num - pB.num;
    }
  } else if (pA.hasNum !== pB.hasNum) {
    return pA.hasNum ? -1 : 1;
  }

  const codeCmp = codeA.localeCompare(codeB, 'id', { numeric: true, sensitivity: 'base' });
  if (codeCmp !== 0) return codeCmp;
  return nameA.localeCompare(nameB, 'id', { sensitivity: 'base' });
}

export function parseRoutesField(routesRaw?: string): {
  address: string;
  monthlyFee: number | null;
} {
  const raw = (routesRaw || '').trim();
  if (!raw) return { address: '', monthlyFee: null };

  let monthlyFee: number | null = null;
  let cleanedAddress = raw;

  const rpMatch = raw.match(/rp\.?\s*([0-9][0-9.,]*)\s*(rb|ribu|k)?/i);
  if (rpMatch) {
    const digits = Number(rpMatch[1].replace(/[.,]/g, ''));
    if (!Number.isNaN(digits) && digits > 0) {
      const mult = rpMatch[2] ? 1000 : 1;
      monthlyFee = digits * mult;
      cleanedAddress = raw.replace(rpMatch[0], ' ');
    }
  } else {
    const rbMatch = raw.match(/(?<![\d.])(\d+(?:[.,]\d+)?)\s*(rb|ribu|k)\b/i);
    if (rbMatch) {
      const val = Number(rbMatch[1].replace(',', '.'));
      if (!Number.isNaN(val) && val > 0) {
        monthlyFee = Math.round(val * 1000);
        cleanedAddress = raw.replace(rbMatch[0], ' ');
      }
    } else {
      const numMatch = raw.match(
        /(?<![\d.])(\d{1,3}(?:\.\d{3})+|\d{5,8})(?![\d./])/
      );
      if (numMatch) {
        const digits = Number(numMatch[1].replace(/\./g, ''));
        if (!Number.isNaN(digits) && digits >= 10000) {
          monthlyFee = digits;
          cleanedAddress = raw.replace(numMatch[0], ' ');
        }
      }
    }
  }

  cleanedAddress = cleanedAddress
    .replace(/^[\s\-|/,;:]+|[\s\-|/,;:]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return { address: cleanedAddress, monthlyFee };
}

export function formatTrafficBytes(bytes?: number): string {
  const val = Number(bytes) || 0;
  if (val <= 0) return '0,00 GB';
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  const tb = gb * 1024;

  const fmt = (n: number) => n.toFixed(2).replace('.', ',');
  if (val >= tb) return `${fmt(val / tb)} TB`;
  if (val >= gb) return `${fmt(val / gb)} GB`;
  if (val >= mb) return `${fmt(val / mb)} MB`;
  if (val >= kb) return `${fmt(val / kb)} KB`;
  return `${val} B`;
}

export function formatTrafficShort(bytes?: number): string {
  const val = Number(bytes) || 0;
  if (val <= 0) return '0 MB';
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  const tb = gb * 1024;

  const fmt = (n: number) => {
    const str = n >= 100 ? n.toFixed(0) : n.toFixed(1);
    return str.replace(/\.0$/, '').replace('.', ',');
  };
  if (val >= tb) return `${fmt(val / tb)} TB`;
  if (val >= gb) return `${fmt(val / gb)} GB`;
  if (val >= mb) return `${fmt(val / mb)} MB`;
  if (val >= kb) return `${fmt(val / kb)} KB`;
  return `${val} B`;
}

export function formatMbps(mbps?: number): string {
  const val = Number(mbps) || 0;
  if (val <= 0) return '0 Mbps';
  if (val < 1) return `${(val * 1000).toFixed(0)} Kbps`;
  return `${val.toFixed(1).replace('.', ',')} Mbps`;
}

export function formatMikrotikUptime(uptime?: string): string {
  if (!uptime) return '-';
  return uptime
    .replace(/([wdhms])(?=\d)/gi, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePhoneFromContact(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+62')) {
    return '0' + digits.slice(3).replace(/\D/g, '');
  }
  if (digits.startsWith('62') && digits.length >= 10) {
    return '0' + digits.slice(2).replace(/\D/g, '');
  }
  return digits.replace(/\D/g, '');
}

export function sanitizeExternalHttpUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function detectBrowserDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web App';
  const ua = navigator.userAgent || '';
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)')?.matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true);
  const os = /android/i.test(ua)
    ? 'Android'
    : /iphone|ipad/i.test(ua)
    ? 'iOS'
    : /windows/i.test(ua)
    ? 'Windows'
    : /macintosh/i.test(ua)
    ? 'macOS'
    : 'Browser';
  return isStandalone ? `${os} · Aplikasi PWA` : `${os} · Web`;
}

export function formatClientSpeedRate(mbps?: number): string {
  const val = Number(mbps) || 0;
  if (val <= 0) return '0,0 kb/s';
  if (val < 1) {
    const kbps = val * 1000;
    return `${kbps.toFixed(1).replace('.', ',')} kb/s`;
  }
  return `${val.toFixed(1).replace('.', ',')} Mbps`;
}

export function formatShortDateIndo(isoStr?: string): string {
  const d = parseFlexibleDate(isoStr);
  if (!d) return '';
  const tgl = String(d.getDate()).padStart(2, '0');
  const bln = BULAN_PENDEK[d.getMonth()];
  return `${tgl} ${bln}`;
}

export function formatOfflineDuration(sinceIso?: string | null, nowMs: number = Date.now()): string {
  const d = parseFlexibleDate(sinceIso);
  if (!d) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - d.getTime()) / 1000));
  if (diffSec < 60) {
    return `${diffSec} dtk`;
  }
  const totalMin = Math.floor(diffSec / 60);
  if (totalMin < 60) {
    const remSec = diffSec % 60;
    return totalMin < 10 && remSec > 0 ? `${totalMin} mnt ${remSec} dtk` : `${totalMin} mnt`;
  }
  const totalHours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (totalHours < 24) {
    return remMin > 0 ? `${totalHours} jam ${remMin} mnt` : `${totalHours} jam`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days} hari ${remHours} jam` : `${days} hari`;
}

export type OfflineReasonCategory = 'power' | 'los' | 'disabled' | 'pppoe' | 'offline';

export function isSpecificOfflineReason(reason?: string | null): boolean {
  const r = String(reason || '').trim().toLowerCase();
  return Boolean(r && r !== '-' && r !== '--' && r !== 'offline' && r !== 'offline / tidak terjangkau');
}

export function resolveOfflineReasonLabel(params: {
  reason?: string | null;
  rawReason?: string | null;
  ontStatus?: 'Aktif' | 'Tidak Aktif';
  mikrotikDisabled?: boolean;
  rxPowerDbm?: number | null;
}): {
  label: string;
  shortLabel: string;
  category: OfflineReasonCategory;
} {
  const combined = `${params.reason || ''} ${params.rawReason || ''}`.trim().toLowerCase();

  if (
    combined.includes('dying') ||
    combined.includes('gasp') ||
    combined.includes('power off') ||
    combined.includes('power_off') ||
    combined.includes('power-off') ||
    combined.includes('poweroff') ||
    combined.includes('power down') ||
    combined.includes('power_down') ||
    combined.includes('mati listrik') ||
    combined.includes('daya mati') ||
    combined.includes('daya listrik')
  ) {
    return {
      label: 'Daya Listrik Mati / Power Off',
      shortLabel: 'Power Off / Mati Listrik',
      category: 'power',
    };
  }

  if (
    combined.includes('los') ||
    combined.includes('loss of signal') ||
    combined.includes('signal loss') ||
    combined.includes('lofi') ||
    combined.includes('redaman putus') ||
    combined.includes('sinyal hilang') ||
    combined.includes('fiber drop') ||
    combined.includes('fiber putus') ||
    combined === 'sf' ||
    /\bsf\b/.test(combined)
  ) {
    return {
      label: 'Sinyal Fiber Drop / LOS',
      shortLabel: 'Fiber Drop / LOS',
      category: 'los',
    };
  }

  if (params.mikrotikDisabled || combined.includes('disabled') || combined.includes('dinonaktifkan')) {
    return {
      label: 'Dinonaktifkan di MikroTik',
      shortLabel: 'Dinonaktifkan',
      category: 'disabled',
    };
  }

  // If OLT did not send a text code for an offline ONT but reported an actual extreme/dead RX power
  if (
    params.ontStatus === 'Tidak Aktif' &&
    typeof params.rxPowerDbm === 'number' &&
    !Number.isNaN(params.rxPowerDbm) &&
    params.rxPowerDbm < -28
  ) {
    return {
      label: 'Sinyal Fiber Drop / LOS',
      shortLabel: 'Fiber Drop / LOS',
      category: 'los',
    };
  }

  if (params.ontStatus === 'Aktif' || combined.includes('pppoe terputus')) {
    return {
      label: 'PPPoE Terputus (ONT Nyala)',
      shortLabel: 'PPPoE Putus',
      category: 'pppoe',
    };
  }

  return {
    label: 'Offline / Tidak Terjangkau',
    shortLabel: 'Offline / Tidak Terjangkau',
    category: 'offline',
  };
}

export function applyCustomerOfflineTransition(
  customer: Customer,
  nextStatus: MikrotikCustomerStatus,
  nowIso: string,
  options?: {
    reasonHint?: string;
    keepExistingReason?: boolean;
    routerLoggedOutAt?: string;
  }
): Customer {
  const prevStatus = customer.mikrotikStatus ?? 'Aktif';
  const mikrotikLoggedOutIso = normalizeTimestampToIso(options?.routerLoggedOutAt);

  if (nextStatus === 'Aktif') {
    const archivedOfflineAt =
      customer.offlineSinceAt || mikrotikLoggedOutIso || customer.lastOfflineAt;
    return {
      ...customer,
      mikrotikStatus: 'Aktif',
      lastOnlineAt: nowIso,
      ...(archivedOfflineAt ? { lastOfflineAt: archivedOfflineAt } : {}),
      offlineSinceAt: undefined,
      offlineReason: undefined,
      lastStatusAt: prevStatus !== 'Aktif' ? nowIso : customer.lastStatusAt || nowIso,
    };
  }

  if (nextStatus === 'Isolir') {
    const archivedOfflineAt =
      customer.offlineSinceAt || mikrotikLoggedOutIso || customer.lastOfflineAt;
    return {
      ...customer,
      mikrotikStatus: 'Isolir',
      ...(archivedOfflineAt ? { lastOfflineAt: archivedOfflineAt } : {}),
      offlineSinceAt: undefined,
      offlineReason: undefined,
      lastStatusAt: prevStatus !== 'Isolir' ? nowIso : customer.lastStatusAt || nowIso,
    };
  }

  // nextStatus === 'Non Aktif' (Offline)
  const transitionedToOffline = prevStatus !== 'Non Aktif';
  const existingOfflineSince = normalizeTimestampToIso(customer.offlineSinceAt);
  const fallbackStatusAt = transitionedToOffline
    ? undefined
    : normalizeTimestampToIso(customer.lastStatusAt);
  // Prioritize real MikroTik /ppp/secret last-logged-out when valid;
  // otherwise keep persisted offline_since without overwriting with browser refresh time.
  const preservedOfflineSinceAt =
    mikrotikLoggedOutIso || existingOfflineSince || fallbackStatusAt || nowIso;

  const hint = (options?.reasonHint || '').trim();
  const prevReason = (customer.offlineReason || '').trim();
  let nextReason = prevReason;
  if (isSpecificOfflineReason(hint)) {
    nextReason = hint;
  } else if (options?.keepExistingReason && isSpecificOfflineReason(prevReason)) {
    nextReason = prevReason;
  } else if (hint) {
    nextReason = hint;
  } else if (!nextReason) {
    nextReason = 'Offline';
  }

  return {
    ...customer,
    mikrotikStatus: 'Non Aktif',
    offlineSinceAt: preservedOfflineSinceAt,
    offlineReason: nextReason,
    lastStatusAt: mikrotikLoggedOutIso
      ? mikrotikLoggedOutIso
      : transitionedToOffline
      ? customer.lastStatusAt && existingOfflineSince
        ? customer.lastStatusAt
        : preservedOfflineSinceAt
      : customer.lastStatusAt || preservedOfflineSinceAt,
  };
}

export function isIsolirProfileName(
  profileName?: string | null,
  routerIsolirProfile?: string | null
): boolean {
  const norm = String(profileName || '').trim().toLowerCase();
  const iso = String(routerIsolirProfile || 'isolir').trim().toLowerCase();
  if (!norm) return false;
  return norm === iso || norm === 'isolir' || norm.includes('isolir');
}

function stripIpCidr(raw?: string | null): string {
  return String(raw || '').trim().split('/')[0].trim();
}

export function findMatchingSecretForCustomer(
  customer: Pick<Customer, 'pppoeUsername' | 'lastIpAddress' | 'remoteAddress' | 'name' | 'id'>,
  secrets: MikrotikPppoeSecret[]
): MikrotikPppoeSecret | undefined {
  if (!secrets || secrets.length === 0) return undefined;

  const pppoe = (customer.pppoeUsername || '').trim().toLowerCase();
  if (pppoe) {
    // Strict exact match (case-insensitive & trimmed) on pppoeUsername ONLY.
    // Never fall back to IP/name/index when pppoeUsername is configured.
    return secrets.find((s) => s.name.trim().toLowerCase() === pppoe);
  }

  // When pppoeUsername is empty:
  // 1. Exact match by customer name (case-insensitive & trimmed)
  const custName = (customer.name || '').trim().toLowerCase();
  if (custName) {
    const byName = secrets.find((s) => s.name.trim().toLowerCase() === custName);
    if (byName) return byName;
  }

  // 2. Exact match by permanent customer ID (e.g. BRK-050)
  const custId = (customer.id || '').trim().toLowerCase();
  if (custId) {
    const byId = secrets.find((s) => s.name.trim().toLowerCase() === custId);
    if (byId) return byId;
  }

  // 3. Exact match ONLY by permanently-bound static remoteAddress (never ephemeral lastIpAddress)
  //    and only if unique across secrets to prevent dynamic IP collisions.
  const permanentIp = stripIpCidr(customer.remoteAddress);
  if (permanentIp) {
    const ipMatches = secrets.filter((s) => {
      const sRemote = stripIpCidr(s.remoteAddress);
      return Boolean(sRemote && sRemote === permanentIp);
    });
    if (ipMatches.length === 1) return ipMatches[0];
  }

  return undefined;
}

export function getSecretCustomerStatus(secret: MikrotikPppoeSecret): MikrotikCustomerStatus {
  if (secret.isIsolir) return 'Isolir';
  if (secret.online) return 'Aktif';
  return 'Non Aktif';
}

export function getPppoeSecretCounts(
  router?: Pick<
    MikrotikRouter,
    'syncedSecrets' | 'totalSecrets' | 'activeCount' | 'onlineCount' | 'nonActiveCount' | 'isolirCount'
  > | null
): { total: number; aktif: number; nonAktif: number; isolir: number } {
  if (!router) return { total: 0, aktif: 0, nonAktif: 0, isolir: 0 };
  const secrets = router.syncedSecrets ?? [];
  if (secrets.length > 0) {
    let aktif = 0;
    let nonAktif = 0;
    let isolir = 0;
    for (const s of secrets) {
      const st = getSecretCustomerStatus(s);
      if (st === 'Isolir') isolir++;
      else if (st === 'Aktif') aktif++;
      else nonAktif++;
    }
    return {
      total: secrets.length,
      aktif,
      nonAktif,
      isolir,
    };
  }
  const total = router.totalSecrets ?? 0;
  const isolir = router.isolirCount ?? 0;
  const aktif = router.activeCount ?? router.onlineCount ?? 0;
  const nonAktif = router.nonActiveCount ?? Math.max(0, total - aktif - isolir);
  return { total, aktif, nonAktif, isolir };
}

export function reconcileCustomersWithRouters(
  customers: Customer[],
  routers: MikrotikRouter[],
  oltDevices: OltDevice[] = [],
  defaultIsolirProfile = 'isolir',
  nowIso: string = new Date().toISOString()
): { nextCustomers: Customer[]; changed: boolean } {
  const routersWithSecrets = routers.filter(
    (r) => Array.isArray(r.syncedSecrets) && r.syncedSecrets.length > 0
  );
  if (routersWithSecrets.length === 0 || customers.length === 0) {
    return { nextCustomers: customers, changed: false };
  }

  const ontByPppoe = new Map<string, OltOntRecord>();
  const ontByName = new Map<string, OltOntRecord>();
  for (const olt of oltDevices) {
    for (const ont of olt.ontList || []) {
      if (ont.pppoeUsername) {
        const pk = ont.pppoeUsername.trim().toLowerCase();
        if (!ontByPppoe.has(pk)) ontByPppoe.set(pk, ont);
      }
      if (ont.customerName) {
        const nk = ont.customerName.trim().toLowerCase();
        if (!ontByName.has(nk)) ontByName.set(nk, ont);
      }
    }
  }

  let changed = false;
  const nextCustomers = customers.map((c) => {
    const preferredRouterExists = Boolean(
      c.routerId && routers.some((r) => r.id === c.routerId)
    );
    const preferredRouter = c.routerId
      ? routersWithSecrets.find((r) => r.id === c.routerId)
      : undefined;

    let matchedRouter: MikrotikRouter | undefined;
    let matched: MikrotikPppoeSecret | undefined;

    if (preferredRouter?.syncedSecrets) {
      const found = findMatchingSecretForCustomer(c, preferredRouter.syncedSecrets);
      if (found) {
        matchedRouter = preferredRouter;
        matched = found;
      }
    }

    if (!matched && !preferredRouterExists) {
      for (const r of routersWithSecrets) {
        const found = findMatchingSecretForCustomer(c, r.syncedSecrets || []);
        if (found) {
          matchedRouter = r;
          matched = found;
          break;
        }
      }
    }

    if (!matched || !matchedRouter) {
      return c;
    }

    const routerIsolirName =
      matchedRouter.isolirProfile || defaultIsolirProfile || 'isolir';
    const matchedProfile = (matched.profile || '').trim();
    const isIsolir =
      Boolean(matched.isIsolir) || isIsolirProfileName(matchedProfile, routerIsolirName);
    const nextStatus: MikrotikCustomerStatus = isIsolir
      ? 'Isolir'
      : matched.online
      ? 'Aktif'
      : 'Non Aktif';

    const pppoeKey = (c.pppoeUsername || matched.name || '').trim().toLowerCase();
    const nameCandidateOnt = ontByName.get(c.name.trim().toLowerCase());
    const nameOntPppoe = (nameCandidateOnt?.pppoeUsername || '').trim().toLowerCase();
    const matchedOnt =
      (pppoeKey ? ontByPppoe.get(pppoeKey) : undefined) ||
      (pppoeKey ? ontByName.get(pppoeKey) : undefined) ||
      (nameCandidateOnt && (!pppoeKey || !nameOntPppoe || nameOntPppoe === pppoeKey)
        ? nameCandidateOnt
        : undefined);
    const ontReasonHint =
      matchedOnt?.status === 'Tidak Aktif'
        ? matchedOnt.inactiveReason && matchedOnt.inactiveReason !== '-'
          ? matchedOnt.inactiveReason
          : matchedOnt.rawInactiveReason
        : matchedOnt?.status === 'Aktif'
        ? 'PPPoE Terputus (ONT Nyala)'
        : undefined;
    const reasonHint = matched.disabled ? 'Dinonaktifkan di MikroTik' : ontReasonHint;

    const transitioned = applyCustomerOfflineTransition(c, nextStatus, nowIso, {
      reasonHint,
      keepExistingReason: true,
      routerLoggedOutAt: matched.lastLoggedOut,
    });

    const safePrevProfile =
      nextStatus === 'Isolir'
        ? c.previousPppoeProfile &&
          !isIsolirProfileName(c.previousPppoeProfile, routerIsolirName)
          ? c.previousPppoeProfile
          : !isIsolirProfileName(c.pppoeProfile, routerIsolirName)
          ? c.pppoeProfile
          : undefined
        : nextStatus === 'Aktif'
        ? undefined
        : c.previousPppoeProfile;
    const safePppoeProfile =
      nextStatus === 'Isolir'
        ? matchedProfile || routerIsolirName
        : matchedProfile && !isIsolirProfileName(matchedProfile, routerIsolirName)
        ? matchedProfile
        : c.pppoeProfile;

    const nextIp = matched.address || matched.remoteAddress || c.lastIpAddress;
    const nextUptime =
      nextStatus === 'Aktif' && matched.online ? matched.uptime || '' : '';
    const nextDlBytes = matched.downloadBytes ?? c.usageDownloadBytes;
    const nextUlBytes = matched.uploadBytes ?? c.usageUploadBytes;
    const nextTotBytes = matched.totalBytes ?? c.usageTotalBytes;
    const nextDlMbps = matched.online ? (matched.downloadMbps ?? c.usageDownloadMbps) : 0;
    const nextUlMbps = matched.online ? (matched.uploadMbps ?? c.usageUploadMbps) : 0;

    if (
      transitioned.mikrotikStatus !== c.mikrotikStatus ||
      transitioned.offlineSinceAt !== c.offlineSinceAt ||
      transitioned.offlineReason !== c.offlineReason ||
      safePppoeProfile !== c.pppoeProfile ||
      safePrevProfile !== c.previousPppoeProfile ||
      nextIp !== c.lastIpAddress ||
      nextUptime !== c.lastUptime ||
      nextDlBytes !== c.usageDownloadBytes ||
      nextUlBytes !== c.usageUploadBytes ||
      nextTotBytes !== c.usageTotalBytes ||
      nextDlMbps !== c.usageDownloadMbps ||
      nextUlMbps !== c.usageUploadMbps
    ) {
      changed = true;
      return {
        ...transitioned,
        id: c.id,
        supabaseId: c.supabaseId,
        name: c.name,
        address: c.address,
        whatsapp: c.whatsapp,
        packageName: c.packageName,
        monthlyFee: c.monthlyFee,
        firstBillingDate: c.firstBillingDate,
        installationDate: c.installationDate,
        installationFee: c.installationFee,
        activationStatus: c.activationStatus,
        pppoeProfile: safePppoeProfile,
        previousPppoeProfile: safePrevProfile,
        lastIpAddress: nextIp,
        lastUptime: nextUptime,
        usageDownloadBytes: nextDlBytes,
        usageUploadBytes: nextUlBytes,
        usageTotalBytes: nextTotBytes,
        usageDownloadMbps: nextDlMbps,
        usageUploadMbps: nextUlMbps,
        usageUpdatedAt: nowIso,
      };
    }

    return c;
  });

  return { nextCustomers: changed ? nextCustomers : customers, changed };
}





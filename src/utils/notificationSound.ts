import type { ActivityLogEntry } from '../types/billing';

export type NotificationSoundTone = 'chime' | 'ping' | 'alert';

export interface NotificationSoundPrefs {
  enabled: boolean;
  tone: NotificationSoundTone;
}

export const NOTIFICATION_SOUND_OPTIONS: Array<{
  id: NotificationSoundTone;
  label: string;
  description: string;
}> = [
  { id: 'chime', label: 'Chime', description: 'Nada lembut harmonis' },
  { id: 'ping', label: 'Ping', description: 'Nada jernih singkat' },
  { id: 'alert', label: 'Alert', description: 'Nada peringatan ganda' },
];

export const DEFAULT_NOTIFICATION_SOUND_PREFS: NotificationSoundPrefs = {
  enabled: true,
  tone: 'chime',
};

function getSoundPrefsKey(userId?: string): string {
  return `barokah_notif_sound_${userId || 'default'}`;
}

function getReadIdsKey(userId?: string): string {
  return `barokah_notif_read_${userId || 'default'}`;
}

export function loadNotificationSoundPrefs(userId?: string): NotificationSoundPrefs {
  if (typeof window === 'undefined') return DEFAULT_NOTIFICATION_SOUND_PREFS;
  try {
    const raw = window.localStorage.getItem(getSoundPrefsKey(userId));
    if (!raw) return DEFAULT_NOTIFICATION_SOUND_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationSoundPrefs>;
    const tone: NotificationSoundTone =
      parsed.tone === 'chime' || parsed.tone === 'ping' || parsed.tone === 'alert'
        ? parsed.tone
        : 'chime';
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      tone,
    };
  } catch {
    return DEFAULT_NOTIFICATION_SOUND_PREFS;
  }
}

export function saveNotificationSoundPrefs(
  userId: string | undefined,
  prefs: NotificationSoundPrefs
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getSoundPrefsKey(userId), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadNotificationReadIds(userId?: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(getReadIdsKey(userId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === 'string').slice(-400));
    }
    return new Set();
  } catch {
    return new Set();
  }
}

export function saveNotificationReadIds(
  userId: string | undefined,
  ids: Set<string>
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getReadIdsKey(userId),
      JSON.stringify(Array.from(ids).slice(-400))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function isNotificationActivity(entry: ActivityLogEntry): boolean {
  const action = (entry.action || '').toLowerCase();
  const detail = (entry.detail || '').toLowerCase();
  if (entry.category === 'auth') return false;

  if (
    action.includes('pembayaran lunas') ||
    (entry.category === 'payment' && (action.includes('lunas') || detail.includes('lunas')))
  ) {
    return true;
  }

  if (
    action.includes('status pelanggan') ||
    action.includes('isolir pelanggan') ||
    action.includes('buka isolir') ||
    action.includes('auto-isolir') ||
    action.includes('los') ||
    action.includes('pelanggan aktif') ||
    action.includes('pelanggan offline') ||
    action.includes('pelanggan non aktif') ||
    (entry.category === 'mikrotik' &&
      (action.includes('isolir') ||
        action.includes('status') ||
        action.includes('aktif') ||
        action.includes('offline') ||
        action.includes('los') ||
        detail.includes('→')))
  ) {
    return true;
  }

  return false;
}

export function hasOfficialCustomerCode(text?: string): boolean {
  return /\bBRK-\d+\b/i.test(String(text || ''));
}

export function parseTimestampUtcMs(ts?: string): number {
  const raw = String(ts || '').trim();
  if (!raw) return 0;
  // Normalize naive "YYYY-MM-DD HH:mm:ss" timestamps as UTC so comparisons never shift by timezone
  const normalized =
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)
      ? `${raw.replace(' ', 'T')}Z`
      : raw;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function extractCustomerKey(text: string): string {
  const raw = String(text || '');
  if (!raw.trim()) return '';
  const head = raw.split('·')[0] || '';
  return head
    .replace(/\([^)]*\)/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 64);
}

function normalizeStatusToken(raw?: string): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s.includes('buka isolir')) return 'buka_isolir';
  if (s.includes('isolir')) return 'isolir';
  if (s.includes('non aktif') || s.includes('nonaktif') || s.includes('offline')) return 'non_aktif';
  if (s.includes('los')) return 'los';
  if (s.includes('aktif') || s.includes('online')) return 'aktif';
  return s;
}

export function buildNotificationSemanticKey(input: {
  title?: string;
  subtitle?: string;
  customerId?: string;
  customerName?: string;
  pppoeUsername?: string;
  prevStatus?: string;
  newStatus?: string;
}): string {
  const combined = `${input.title || ''} ${input.subtitle || ''}`;
  const titleLower = (input.title || '').toLowerCase();
  const combinedLower = combined.toLowerCase();

  // Always normalize by customer name (stripped of parenthetical codes like BRK-053 or PPPoE username)
  // so "server (BRK-053)" and "server (server)" share the exact same identity key.
  const custKey = (
    extractCustomerKey(input.customerName || '') ||
    extractCustomerKey(input.subtitle || '') ||
    extractCustomerKey(input.title || '') ||
    extractCustomerKey(input.pppoeUsername || '') ||
    extractCustomerKey(input.customerId || '') ||
    'unknown'
  )
    .trim()
    .toLowerCase();

  if (
    titleLower.includes('pembayaran lunas') ||
    (combinedLower.includes('pembayaran') && combinedLower.includes('lunas'))
  ) {
    const amtMatch = combinedLower.match(/rp\s*([\d.,]+)/);
    const periodMatch = combinedLower.match(/\(([^()]*20\d{2}[^()]*)\)/);
    return `${custKey}::pembayaran_lunas::${amtMatch?.[1] || ''}::${periodMatch?.[1] || ''}`;
  }

  let fromSt = normalizeStatusToken(input.prevStatus);
  let toSt = normalizeStatusToken(input.newStatus);

  if (!fromSt && !toSt) {
    const arrowMatch = combinedLower.match(
      /(aktif|non\s*aktif|nonaktif|offline|isolir|los)\s*(?:→|->)\s*(aktif|non\s*aktif|nonaktif|offline|isolir|los)/
    );
    if (arrowMatch) {
      fromSt = normalizeStatusToken(arrowMatch[1]);
      toSt = normalizeStatusToken(arrowMatch[2]);
    } else if (titleLower.includes('buka isolir')) {
      fromSt = 'isolir';
      toSt = 'aktif';
    } else if (titleLower.includes('auto-isolir')) {
      return `auto_isolir::${combinedLower.slice(0, 60)}`;
    } else if (titleLower.includes('isolir')) {
      toSt = 'isolir';
    } else if (titleLower.includes('offline') || titleLower.includes('non aktif') || titleLower.includes('los')) {
      toSt = normalizeStatusToken(titleLower);
    } else if (titleLower.includes('aktif')) {
      toSt = 'aktif';
    } else {
      toSt = titleLower.replace(/\s+/g, '_').slice(0, 32);
    }
  }

  return `${custKey}::${fromSt || 'any'}->${toSt || 'any'}`;
}

export function deduplicateNotificationItems<
  T extends { id: string; timestamp: string; semanticKey: string; preferKeep?: boolean }
>(items: T[], windowMs = 15000, maxItems = 50): T[] {
  const ordered = [...items].sort((a, b) => {
    const tDiff = parseTimestampUtcMs(b.timestamp) - parseTimestampUtcMs(a.timestamp);
    if (tDiff !== 0) return tDiff;
    return (b.preferKeep ? 1 : 0) - (a.preferKeep ? 1 : 0);
  });

  const seenIds = new Set<string>();
  const kept: T[] = [];

  for (const item of ordered) {
    if (seenIds.has(item.id)) continue;
    const itemMs = parseTimestampUtcMs(item.timestamp);
    const dupIdx = kept.findIndex((existing) => {
      if (existing.semanticKey !== item.semanticKey) return false;
      const exMs = parseTimestampUtcMs(existing.timestamp);
      if (itemMs === 0 || exMs === 0) return true;
      return Math.abs(exMs - itemMs) <= windowMs;
    });
    if (dupIdx >= 0) {
      if (item.preferKeep && !kept[dupIdx].preferKeep) {
        seenIds.add(item.id);
        kept[dupIdx] = item;
      }
      continue;
    }
    seenIds.add(item.id);
    kept.push(item);
  }
  return maxItems > 0 ? kept.slice(0, maxItems) : kept;
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

function scheduleTone(
  ctx: AudioContext,
  opts: {
    type: OscillatorType;
    freqStart: number;
    freqEnd?: number;
    startOffset: number;
    duration: number;
    peakGain: number;
  }
): void {
  const now = ctx.currentTime + opts.startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.freqStart, now);
  if (opts.freqEnd && opts.freqEnd !== opts.freqStart) {
    osc.frequency.exponentialRampToValueAtTime(opts.freqEnd, now + opts.duration);
  }

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(opts.peakGain, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + opts.duration + 0.02);
}

const recentPlayedSoundKeys = new Map<string, number>();
let lastGlobalSoundAtMs = 0;

export async function playNotificationSound(
  tone: NotificationSoundTone = 'chime',
  dedupKey?: string
): Promise<boolean> {
  try {
    const nowMs = Date.now();
    if (dedupKey) {
      const prevAt = recentPlayedSoundKeys.get(dedupKey) ?? 0;
      if (nowMs - prevAt < 15_000) {
        return false;
      }
      if (nowMs - lastGlobalSoundAtMs < 600) {
        return false;
      }
      recentPlayedSoundKeys.set(dedupKey, nowMs);
      // Prune stale keys periodically
      if (recentPlayedSoundKeys.size > 120) {
        for (const [k, ts] of recentPlayedSoundKeys.entries()) {
          if (nowMs - ts > 30_000) recentPlayedSoundKeys.delete(k);
        }
      }
      lastGlobalSoundAtMs = nowMs;
    }

    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    if (tone === 'ping') {
      scheduleTone(ctx, {
        type: 'sine',
        freqStart: 1046.5, // C6
        freqEnd: 987.77, // B5
        startOffset: 0,
        duration: 0.24,
        peakGain: 0.22,
      });
    } else if (tone === 'alert') {
      scheduleTone(ctx, {
        type: 'triangle',
        freqStart: 880, // A5
        startOffset: 0,
        duration: 0.14,
        peakGain: 0.22,
      });
      scheduleTone(ctx, {
        type: 'triangle',
        freqStart: 1174.66, // D6
        startOffset: 0.17,
        duration: 0.18,
        peakGain: 0.24,
      });
    } else {
      // 'chime' — warm harmonic dual chime
      scheduleTone(ctx, {
        type: 'sine',
        freqStart: 659.25, // E5
        startOffset: 0,
        duration: 0.34,
        peakGain: 0.18,
      });
      scheduleTone(ctx, {
        type: 'sine',
        freqStart: 987.77, // B5
        startOffset: 0.1,
        duration: 0.42,
        peakGain: 0.18,
      });
    }
    return true;
  } catch {
    return false;
  }
}

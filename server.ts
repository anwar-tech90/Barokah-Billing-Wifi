import express from 'express';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  deleteWorkspaceUserFromStore,
  fetchAllKasirDepositsPaginated,
  fetchAllRouterConfigsForRecoveryPaginated,
  fetchAllWorkspacesPaginated,
  fetchAllWorkspaceUsersPaginated,
  getAppSettingFromStore,
  getRouterConfigMetaMapFromStore,
  getSupabaseStoreStatus,
  getWorkspaceMetaFromStore,
  type KasirDepositRow,
  type RouterConfigMetaRow,
  type RouterConfigRow,
  updateWorkspaceWithVersion,
  upsertAppSettingInStore,
  upsertKasirDepositInStore,
  upsertRouterConfigInStore,
  upsertWorkspaceInStore,
  upsertWorkspaceUserInStore,
  type WorkspaceRow,
  type WorkspaceUserRow,
} from './server/supabaseStore.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'app-store.json');
if (!STORE_PATH.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Invalid store path');
}

const SUPABASE_CONFIG_PATH = path.resolve(__dirname, 'src', 'config', 'supabaseConfig.json');
function loadSupabasePublicConfig(): { url: string; anonKey: string } {
  let fileUrl = '';
  let fileKey = '';
  try {
    if (fs.existsSync(SUPABASE_CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SUPABASE_CONFIG_PATH, 'utf8')) as {
        url?: string;
        anonKey?: string;
      };
      fileUrl = String(parsed.url || '').trim();
      fileKey = String(parsed.anonKey || '').trim();
    }
  } catch {
    // Ignore malformed config file
  }
  const envUrl = String(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const envKey = String(
    process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || ''
  ).trim();
  const url = (envUrl && envUrl !== 'MY_SUPABASE_URL' ? envUrl : fileUrl).replace(/\/+$/, '');
  const anonKey = envKey && envKey !== 'MY_SUPABASE_ANON_KEY' ? envKey : fileKey;
  return { url, anonKey };
}

const SUPABASE_PUBLIC = loadSupabasePublicConfig();
const SUPABASE_USER_CACHE = new Map<string, { user: StoredUser; expiresAt: number }>();

function resolveSessionSecret(): string {
  const envSecret = (process.env.SESSION_SECRET || '').trim();
  if (envSecret.length >= 16) return envSecret;
  const secretPath = path.resolve(DATA_DIR, '.session-secret');
  try {
    if (fs.existsSync(secretPath)) {
      const saved = fs.readFileSync(secretPath, 'utf8').trim();
      if (saved.length >= 32) return saved;
    }
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretPath, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = resolveSessionSecret();

const DEFAULT_LOGO_URL = '/abrizam-billing-logo.png?v=2';
const LEGACY_DEFAULT_BRAND_NAMES = new Set([
  'barokah.net',
  'barokahnet',
  'barokah net',
  'pt. link data sumber barokah',
  'pt link data sumber barokah',
]);

function isLegacyDefaultLogoUrl(raw: unknown): boolean {
  const clean = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!clean) return false;
  return (
    clean.includes('logo_barokah') ||
    clean === '/logo-abrizam.svg' ||
    clean === '/assets/aistudio/abrizam_billing_377a0d7d.png'
  );
}

function normalizeDefaultBrandName(raw: unknown, fallback = 'Abrizam Billing'): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  if (!clean || LEGACY_DEFAULT_BRAND_NAMES.has(clean.toLowerCase())) return fallback;
  return clean;
}

const PLATFORM_APP_NAME = 'Abrizam Billing';
const PLATFORM_ADMIN_WA = '085230807992';

const DEFAULT_PROFILE = {
  businessName: '',
  waBrandName: '',
  adminWa: '',
  logoUrl: '',
  dueStartDay: 1,
  dueDay: 5,
  toleranceDays: 0,
  autoIsolirEnabled: false,
  isolirProfile: 'isolir',
  bankInfo: '',
  bankName: '',
  bankAccountNumber: '',
  bankAccountHolder: '',
  paymentMethodLabels: {
    bri: 'Transfer Bank',
    dana: 'E-Wallet',
    tunai: 'Tunai',
  },
  qrisUrl: '',
  receiptFooter: '',
  autoSyncSeconds: 300,
};

function normalizeBase64ImageDataUrl(trimmed: string): string | null {
  const match = trimmed.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const mime = match[1].toLowerCase() === 'jpg' ? 'jpeg' : match[1].toLowerCase();
  const cleanB64 = match[2].replace(/\s+/g, '');
  if (!cleanB64) return null;
  return `data:image/${mime};base64,${cleanB64}`;
}

function getBase64DataUrlByteSize(normalizedDataUrl: string): number {
  const commaIdx = normalizedDataUrl.indexOf(',');
  if (commaIdx === -1) return 0;
  const b64 = normalizedDataUrl.slice(commaIdx + 1);
  if (!b64) return 0;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function isSafeRelativeImagePath(trimmed: string): boolean {
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return false;
  if (trimmed.length > 512) return false;
  if (trimmed.includes('\\') || trimmed.includes('..') || /\s/.test(trimmed)) return false;
  return true;
}

function sanitizeImageDataUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (isLegacyDefaultLogoUrl(trimmed)) return fallback;
  if (trimmed === DEFAULT_LOGO_URL && fallback === '') return '';
  if (trimmed === DEFAULT_LOGO_URL) return DEFAULT_LOGO_URL;
  if (trimmed.length <= 2048 && /^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return trimmed;
      }
    } catch {
      return fallback;
    }
  }
  if (isSafeRelativeImagePath(trimmed)) {
    return trimmed;
  }
  if (trimmed.length <= 800_000) {
    const normalized = normalizeBase64ImageDataUrl(trimmed);
    if (normalized) return normalized;
  }
  return fallback;
}

function sanitizeLogoUrl(raw: unknown): string {
  return sanitizeImageDataUrl(raw, '');
}

function sanitizeQrisUrl(raw: unknown): string {
  return sanitizeImageDataUrl(raw, '');
}

interface ServerExtraBank {
  id?: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  note?: string;
}

function sanitizeExtraBanks(raw: unknown): ServerExtraBank[] {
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
  const out: ServerExtraBank[] = [];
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
    if (!bankName || !accountNumber) continue;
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

async function fetchReceiptSettingsPublicFromSupabase(
  workspaceId?: string
): Promise<{ qrisUrl: string; extraBanks: ServerExtraBank[] }> {
  const cleanId = String(workspaceId || '').trim();
  if (!cleanId || !SUPABASE_PUBLIC.url || !SUPABASE_PUBLIC.anonKey) {
    return { qrisUrl: '', extraBanks: [] };
  }
  const querySelect = async (selectCols: string) => {
    const endpoint = `${SUPABASE_PUBLIC.url}/rest/v1/receipt_settings?user_id=eq.${encodeURIComponent(
      cleanId
    )}&select=${encodeURIComponent(selectCols)}&limit=1`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    return fetch(endpoint, {
      method: 'GET',
      headers: {
        apikey: SUPABASE_PUBLIC.anonKey,
        Authorization: `Bearer ${SUPABASE_PUBLIC.anonKey}`,
      },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
  };
  try {
    let res = await querySelect('qris_url,extra_banks');
    if (!res.ok) {
      // Fallback to qris_url only so QRIS stays working if extra_banks column is not created yet
      res = await querySelect('qris_url');
    }
    if (!res.ok) return { qrisUrl: '', extraBanks: [] };
    const rows = (await res.json()) as Array<{ qris_url?: unknown; extra_banks?: unknown }>;
    if (!Array.isArray(rows) || rows.length === 0) return { qrisUrl: '', extraBanks: [] };
    return {
      qrisUrl: sanitizeQrisUrl(rows[0]?.qris_url),
      extraBanks: sanitizeExtraBanks(rows[0]?.extra_banks),
    };
  } catch {
    return { qrisUrl: '', extraBanks: [] };
  }
}

type AppRole = 'super_admin' | 'admin' | 'teknisi' | 'kasir';

const SUPER_ADMIN_EMAIL = 'oraireng90@gmail.com';
const VALID_SELECTABLE_ROLES = new Set<AppRole>(['admin', 'teknisi', 'kasir']);

type SubscriptionPlanType = 'free' | 'monthly' | 'yearly';
type SubscriptionStatus = 'pending' | 'active' | 'expired';

interface ServerSubscriptionSettings {
  monthlyPrice: number;
  yearlyPrice: number;
  allowFreeRegistration: boolean;
  freeTrialPermanent: boolean;
  freeTrialDays: number;
  paymentWaNumber: string;
  updatedAt?: string;
  updatedBy?: string;
}

const DEFAULT_SUBSCRIPTION_SETTINGS: ServerSubscriptionSettings = {
  monthlyPrice: 50000,
  yearlyPrice: 500000,
  allowFreeRegistration: true,
  freeTrialPermanent: false,
  freeTrialDays: 30,
  paymentWaNumber: PLATFORM_ADMIN_WA,
};

function sanitizeSubscriptionSettings(
  input: unknown,
  fallback: ServerSubscriptionSettings = DEFAULT_SUBSCRIPTION_SETTINGS
): ServerSubscriptionSettings {
  const obj = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const toNonNegInt = (val: unknown, fb: number, max = 100_000_000): number => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return fb;
    return Math.min(max, Math.round(n));
  };
  const monthlyPrice = toNonNegInt(
    obj.monthlyPrice ?? obj.monthly_price,
    fallback.monthlyPrice
  );
  const yearlyPrice = toNonNegInt(
    obj.yearlyPrice ?? obj.yearly_price,
    fallback.yearlyPrice
  );
  const allowRaw = obj.allowFreeRegistration ?? obj.allow_free_registration;
  const allowFreeRegistration =
    typeof allowRaw === 'boolean' ? allowRaw : fallback.allowFreeRegistration;
  const permRaw = obj.freeTrialPermanent ?? obj.free_trial_permanent;
  const freeTrialPermanent =
    typeof permRaw === 'boolean' ? permRaw : fallback.freeTrialPermanent;
  const rawDays = obj.freeTrialDays ?? obj.free_trial_days;
  const freeTrialDays = freeTrialPermanent
    ? 0
    : Math.max(1, Math.min(3650, toNonNegInt(rawDays, fallback.freeTrialDays || 30, 3650)));
  const rawWa = String(obj.paymentWaNumber ?? obj.payment_wa_number ?? '').trim();
  const paymentWaNumber = rawWa ? rawWa.slice(0, 30) : fallback.paymentWaNumber || PLATFORM_ADMIN_WA;
  const updatedAt =
    typeof obj.updatedAt === 'string'
      ? obj.updatedAt
      : typeof obj.updated_at === 'string'
        ? obj.updated_at
        : fallback.updatedAt;
  const updatedBy =
    typeof obj.updatedBy === 'string'
      ? obj.updatedBy
      : typeof obj.updated_by === 'string'
        ? obj.updated_by
        : fallback.updatedBy;
  return {
    monthlyPrice,
    yearlyPrice,
    allowFreeRegistration,
    freeTrialPermanent,
    freeTrialDays,
    paymentWaNumber,
    ...(updatedAt ? { updatedAt } : {}),
    ...(updatedBy ? { updatedBy } : {}),
  };
}

async function fetchSubscriptionSettingsPublicFromSupabase(
  fallback: ServerSubscriptionSettings
): Promise<{ settings: ServerSubscriptionSettings; source: 'supabase' | 'server' }> {
  if (!SUPABASE_PUBLIC.url || !SUPABASE_PUBLIC.anonKey) {
    return { settings: fallback, source: 'server' };
  }
  const headers = {
    apikey: SUPABASE_PUBLIC.anonKey,
    Authorization: `Bearer ${SUPABASE_PUBLIC.anonKey}`,
  };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `${SUPABASE_PUBLIC.url}/rest/v1/app_settings?key=eq.subscription_plans&select=value,updated_at&limit=1`,
      { method: 'GET', headers, signal: controller.signal }
    ).finally(() => clearTimeout(timer));
    if (res.ok) {
      const rows = (await res.json()) as Array<{ value?: unknown; updated_at?: string }>;
      if (Array.isArray(rows) && rows.length > 0 && rows[0]?.value && typeof rows[0].value === 'object') {
        const merged = sanitizeSubscriptionSettings(
          { ...(rows[0].value as Record<string, unknown>), updated_at: rows[0].updated_at },
          fallback
        );
        return { settings: merged, source: 'supabase' };
      }
    }
  } catch {
    // Fall back to subscription_plans table or server store
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `${SUPABASE_PUBLIC.url}/rest/v1/subscription_plans?select=code,price,duration_days,is_active,is_free,is_permanent,payment_wa_number,updated_at`,
      { method: 'GET', headers, signal: controller.signal }
    ).finally(() => clearTimeout(timer));
    if (res.ok) {
      const rows = (await res.json()) as Array<{
        code?: string;
        price?: number;
        duration_days?: number | null;
        is_active?: boolean;
        is_free?: boolean;
        is_permanent?: boolean;
        payment_wa_number?: string | null;
        updated_at?: string | null;
      }>;
      if (Array.isArray(rows) && rows.length > 0) {
        const monthly = rows.find((r) => String(r.code || '').toLowerCase() === 'monthly');
        const yearly = rows.find((r) => String(r.code || '').toLowerCase() === 'yearly');
        const free = rows.find((r) => String(r.code || '').toLowerCase() === 'free');
        const merged = sanitizeSubscriptionSettings(
          {
            monthlyPrice: monthly?.price ?? fallback.monthlyPrice,
            yearlyPrice: yearly?.price ?? fallback.yearlyPrice,
            allowFreeRegistration: free ? Boolean(free.is_active) : fallback.allowFreeRegistration,
            freeTrialPermanent: free ? Boolean(free.is_permanent) : fallback.freeTrialPermanent,
            freeTrialDays:
              free && !free.is_permanent && free.duration_days != null
                ? Number(free.duration_days)
                : fallback.freeTrialDays,
            paymentWaNumber:
              monthly?.payment_wa_number ||
              yearly?.payment_wa_number ||
              free?.payment_wa_number ||
              fallback.paymentWaNumber,
            updatedAt:
              free?.updated_at || monthly?.updated_at || yearly?.updated_at || fallback.updatedAt,
          },
          fallback
        );
        return { settings: merged, source: 'supabase' };
      }
    }
  } catch {
    // Graceful fallback to server store
  }

  return { settings: fallback, source: 'server' };
}

function getEffectiveSubscriptionSettings(): ServerSubscriptionSettings {
  if (!appStore.subscriptionSettings) {
    appStore.subscriptionSettings = { ...DEFAULT_SUBSCRIPTION_SETTINGS };
  }
  return sanitizeSubscriptionSettings(appStore.subscriptionSettings, DEFAULT_SUBSCRIPTION_SETTINGS);
}

interface StoredUser {
  id: string;
  email?: string;
  username: string;
  displayName: string;
  whatsapp?: string;
  passwordHash: string;
  role: AppRole | 'user';
  roles?: AppRole[];
  status: 'pending' | 'approved' | 'rejected' | 'disabled';
  workspaceId: string;
  parentAdminId?: string;
  parentAdminEmail?: string;
  tokenVersion: number;
  accessVersion?: number;
  createdAt: string;
  approvedAt?: string;
  firstLoginAt?: string;
  lastLoginAt?: string;
  subscriptionPlan?: SubscriptionPlanType;
  subscriptionStatus?: SubscriptionStatus;
  subscriptionExpiresAt?: string | null;
  subscriptionPermanent?: boolean;
  subscriptionPrice?: number;
  staffTags?: Array<'kasir' | 'penagih' | 'teknisi'>;
  assignedArea?: string;
  collectionFee?: number;
  collectionFeeType?: 'fixed' | 'percent';
}

interface LoginAuditRecord {
  id: string;
  userId: string;
  email: string;
  username: string;
  displayName: string;
  roles: AppRole[];
  action: string;
  detail: string;
  deviceLabel: string;
  timestamp: string;
}

interface PendingWorkspaceMutation {
  id: string;
  type:
    | 'upsert_customer'
    | 'delete_customer'
    | 'record_payment'
    | 'cancel_payment'
    | 'meta_change'
    | 'submit_deposit';
  actorUserId: string;
  actorEmail: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

interface ActivityRecord {
  id: string;
  username: string;
  action: string;
  detail: string;
  category: 'auth' | 'customer' | 'payment' | 'mikrotik' | 'hotspot' | 'olt' | 'topology' | 'remote-ont' | 'settings';
  deviceLabel: string;
  timestamp: string;
}

interface HotspotStoredVoucher {
  id: string;
  routerId?: string;
  routerName?: string;
  username: string;
  password: string;
  profile: string;
  durationLabel: string;
  limitUptime?: string;
  price: number;
  status: 'Aktif' | 'Online' | 'Terpakai' | 'Nonaktif';
  prefix?: string;
  comment?: string;
  notes?: string;
  disabled?: boolean;
  expiresAt?: string;
  expireAction?: 'isolir' | 'disable' | 'remove';
  isolirProfile?: string;
  expiredHandledAt?: string;
  expiredResult?: string;
  previousProfile?: string;
  customerPhone?: string;
  portalToken?: string;
  isIsolated?: boolean;
  uptime?: string;
  bytesIn?: number;
  bytesOut?: number;
  macAddress?: string;
  ipAddress?: string;
  activeId?: string;
  soldAt?: string;
  createdAt: string;
  createdByName?: string;
  syncedToMikrotik: boolean;
  source: 'mikrotik' | 'generated';
}

interface HotspotStoredSale {
  id: string;
  voucherUsernames: string[];
  batchLabel: string;
  profile: string;
  durationLabel: string;
  price: number;
  count: number;
  totalAmount: number;
  paymentMethod: string;
  soldByName: string;
  soldAt: string;
  routerId?: string;
  routerName?: string;
  syncedToMikrotik: boolean;
  syncedToSupabase?: boolean;
}

interface WorkspaceData {
  id: string;
  ownerUserId: string;
  createdAt: string;
  updatedAt: string;
  /** Optimistic locking counter untuk mencegah dua perangkat saling menimpa secara diam-diam. */
  version?: number;
  customers: unknown[];
  payments: unknown[];
  transactions?: unknown[];
  kasirDeposits?: unknown[];
  expenses: unknown[];
  packages: unknown[];
  tickets: unknown[];
  profile: Record<string, unknown>;
  routers: unknown[];
  oltDevices?: unknown[];
  notifications: unknown[];
  remoteDevices: unknown[];
  topology?: unknown;
  activities: ActivityRecord[];
  hotspotVouchers?: HotspotStoredVoucher[];
  hotspotSales?: HotspotStoredSale[];
  pendingMutations?: PendingWorkspaceMutation[];
}

interface RouterClaim {
  workspaceId: string;
  ownerUserId: string;
  ownerUsername: string;
  claimedAt: string;
}

interface TrafficPoint {
  timestamp: string;
  downloadMbps: number;
  uploadMbps: number;
}

interface DeletedUserTombstone {
  id: string;
  email: string;
  deletedAt: string;
  deletedBy?: string;
}

interface CustomerSessionRecord {
  tokenHash: string;
  customerId: string;
  workspaceId: string;
  pppoeUsername: string;
  createdAt: string;
  expiresAt: number;
}

interface AutoIsolirSchedulerState {
  lastStartedWibDateKey?: string;
  lastCompletedWibDateKey?: string;
  lastTrigger?: 'cron' | 'catchup' | 'manual';
  lastStartedAt?: string;
  lastCompletedAt?: string;
  succeededKeys?: string[];
}

interface AppStore {
  users: StoredUser[];
  deletedUsers: DeletedUserTombstone[];
  workspaces: Record<string, WorkspaceData>;
  routerWorkspaceMap: Record<string, RouterClaim>;
  trafficHistory: Record<string, TrafficPoint[]>;
  loginAudits: LoginAuditRecord[];
  customerSessions?: CustomerSessionRecord[];
  subscriptionSettings?: ServerSubscriptionSettings;
  autoIsolirState?: AutoIsolirSchedulerState;
  adminUuidByEmail?: Record<string, string>;
}

function createEmptyWorkspace(id: string, ownerUserId: string): WorkspaceData {
  const nowIso = new Date().toISOString();
  return {
    id,
    ownerUserId,
    createdAt: nowIso,
    updatedAt: nowIso,
    version: 1,
    customers: [],
    payments: [],
    transactions: [],
    kasirDeposits: [],
    expenses: [],
    packages: [],
    tickets: [],
    profile: { ...DEFAULT_PROFILE },
    routers: [],
    oltDevices: [],
    notifications: [],
    remoteDevices: [],
    activities: [],
    hotspotVouchers: [],
    hotspotSales: [],
    pendingMutations: [],
  };
}

type StoreLoadStatus = 'loaded' | 'missing' | 'corrupted';

let storeLoadStatus: StoreLoadStatus = 'loaded';
let storeLoadReason = '';
/** Saat true, dual-write/sync kosong ke Supabase diblokir agar data cloud tidak tertimpa. */
let supabaseOverwriteBlocked = false;

function normalizeWorkspaceVersion(val: unknown): number {
  const num = Number(val);
  return Number.isInteger(num) && num >= 1 ? num : 1;
}

function touchWorkspaceVersion(ws: WorkspaceData, timestamp?: string): string {
  const nowIso = timestamp || new Date().toISOString();
  ws.version = normalizeWorkspaceVersion(ws.version) + 1;
  ws.updatedAt = nowIso;
  return nowIso;
}

function createEmptyAppStore(): AppStore {
  return {
    users: [],
    deletedUsers: [],
    workspaces: {},
    routerWorkspaceMap: {},
    trafficHistory: {},
    loginAudits: [],
    customerSessions: [],
  };
}

function loadStore(): AppStore {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(STORE_PATH)) {
      storeLoadStatus = 'missing';
      storeLoadReason = 'File data/app-store.json belum ditemukan.';
      return createEmptyAppStore();
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    if (!raw.trim()) {
      storeLoadStatus = 'corrupted';
      storeLoadReason = 'File data/app-store.json kosong.';
      return createEmptyAppStore();
    }
    const parsed = JSON.parse(raw) as Partial<AppStore>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      storeLoadStatus = 'corrupted';
      storeLoadReason = 'Struktur root data/app-store.json tidak valid.';
      return createEmptyAppStore();
    }
    storeLoadStatus = 'loaded';
    storeLoadReason = '';
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      deletedUsers: Array.isArray(parsed.deletedUsers) ? parsed.deletedUsers : [],
      workspaces: parsed.workspaces && typeof parsed.workspaces === 'object' ? parsed.workspaces : {},
      routerWorkspaceMap:
        parsed.routerWorkspaceMap && typeof parsed.routerWorkspaceMap === 'object'
          ? parsed.routerWorkspaceMap
          : {},
      trafficHistory:
        parsed.trafficHistory && typeof parsed.trafficHistory === 'object'
          ? parsed.trafficHistory
          : {},
      loginAudits: Array.isArray(parsed.loginAudits) ? parsed.loginAudits : [],
      customerSessions: Array.isArray(parsed.customerSessions) ? parsed.customerSessions : [],
      subscriptionSettings: sanitizeSubscriptionSettings(
        parsed.subscriptionSettings,
        DEFAULT_SUBSCRIPTION_SETTINGS
      ),
      autoIsolirState:
        parsed.autoIsolirState && typeof parsed.autoIsolirState === 'object'
          ? {
              lastStartedWibDateKey:
                typeof parsed.autoIsolirState.lastStartedWibDateKey === 'string'
                  ? parsed.autoIsolirState.lastStartedWibDateKey
                  : '',
              lastCompletedWibDateKey:
                typeof parsed.autoIsolirState.lastCompletedWibDateKey === 'string'
                  ? parsed.autoIsolirState.lastCompletedWibDateKey
                  : '',
              lastTrigger:
                parsed.autoIsolirState.lastTrigger === 'cron' ||
                parsed.autoIsolirState.lastTrigger === 'catchup' ||
                parsed.autoIsolirState.lastTrigger === 'manual'
                  ? parsed.autoIsolirState.lastTrigger
                  : undefined,
              lastStartedAt:
                typeof parsed.autoIsolirState.lastStartedAt === 'string'
                  ? parsed.autoIsolirState.lastStartedAt
                  : undefined,
              lastCompletedAt:
                typeof parsed.autoIsolirState.lastCompletedAt === 'string'
                  ? parsed.autoIsolirState.lastCompletedAt
                  : undefined,
              succeededKeys: Array.isArray(parsed.autoIsolirState.succeededKeys)
                ? parsed.autoIsolirState.succeededKeys
                    .filter((k): k is string => typeof k === 'string' && k.length > 0)
                    .slice(-5000)
                : [],
            }
          : undefined,
      adminUuidByEmail: (() => {
        const out: Record<string, string> = {};
        if (parsed.adminUuidByEmail && typeof parsed.adminUuidByEmail === 'object') {
          for (const [k, v] of Object.entries(parsed.adminUuidByEmail)) {
            const emailKey = String(k || '').trim().toLowerCase();
            const uuidVal = String(v || '').trim();
            if (emailKey && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuidVal)) {
              out[emailKey] = uuidVal;
            }
          }
        }
        return out;
      })(),
    };
  } catch (err) {
    storeLoadStatus = 'corrupted';
    storeLoadReason = err instanceof Error ? err.message : 'Gagal membaca/mem-parse data/app-store.json.';
    return createEmptyAppStore();
  }
}

function saveStore(store: AppStore) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = path.resolve(DATA_DIR, `app-store.${process.pid}.${Date.now()}.tmp`);
  if (!tmpPath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid temp path');
  }
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

/* ---------- FASE B+: NON-BLOCKING, THROTTLED & QUOTA-SAFE DUAL-WRITE KE SUPABASE ---------- */

const DUAL_WRITE_DEBOUNCE_MS = 2_500;
const DEVICE_SYNC_MIN_INTERVAL_MS = 5 * 60_000;
const MANUAL_SYNC_COOLDOWN_MS = 25_000;
const MANUAL_SYNC_ERROR_COOLDOWN_MS = 3_000;
const MANUAL_SYNC_COOLDOWN_SEC = Math.round(MANUAL_SYNC_COOLDOWN_MS / 1000);
const MANUAL_SYNC_ERROR_COOLDOWN_SEC = Math.round(MANUAL_SYNC_ERROR_COOLDOWN_MS / 1000);
const MAX_SAFE_ACTIVITY_LOGS = 20;

const SECRET_CONFIG_KEYS = new Set([
  'password',
  'pass',
  'secret',
  'token',
  'apikey',
  'api_key',
  'privatekey',
  'private_key',
  'authkey',
  'auth_key',
  'credential',
  'credentials',
  'community',
  'passwordhash',
  'password_hash',
]);

const REALTIME_TELEMETRY_KEYS = new Set([
  'uptime',
  'cpu',
  'cpuload',
  'cpu_load',
  'freememory',
  'totalmemory',
  'memory',
  'memoryusage',
  'temperature',
  'temp',
  'suhu',
  'voltage',
  'rx',
  'tx',
  'rxbytes',
  'txbytes',
  'rxrate',
  'txrate',
  'rxpower',
  'txpower',
  'opticalpower',
  'lastseen',
  'last_seen',
  'activecount',
  'onlinecount',
  'offlinecount',
  'hotspotactivecount',
  'pppoeactivecount',
  'syncedsecrets',
  'syncedactive',
  'pollinglog',
  'pollinglogs',
  'logs',
  'lastpollat',
  'last_poll_at',
  'ontlist',
  'onulist',
  'interfaces',
  'traffic',
  'signal',
  'lastsyncstatus',
  'lastsyncat',
  'last_sync_at',
  'status',
  'latency',
  'latencymas',
  'pingms',
]);

interface PendingWorkspaceWrite {
  snapshot: WorkspaceData;
  includeRouters: boolean;
  includeDeposits: boolean;
  timer: NodeJS.Timeout | null;
}

export interface DeviceSyncSummary {
  synced: number;
  skipped: number;
  conflict: number;
  errors: number;
}

export interface DeviceSyncStatusRecord {
  lastSyncAt: string | null;
  lastStatus: 'idle' | 'synced' | 'skipped' | 'conflict' | 'partial' | 'unconfigured' | 'error';
  lastSummary: DeviceSyncSummary;
  lastError?: string;
}

const workspaceDualWriteQueue = new Map<string, Promise<void>>();
const workspaceDebouncePending = new Map<string, PendingWorkspaceWrite>();
const lastDeviceSyncAtByWs = new Map<string, number>();
const lastRouterConfigHashByKey = new Map<string, string>();
const manualSyncInFlightByWs = new Set<string>();
const manualSyncCooldownUntilByWs = new Map<string, number>();
const deviceSyncStatusByWs = new Map<string, DeviceSyncStatusRecord>();

function getManualSyncCooldownRemainingSec(wsId: string): number {
  const untilMs = manualSyncCooldownUntilByWs.get(wsId) || 0;
  if (!Number.isFinite(untilMs) || untilMs <= 0) return 0;
  const remainingMs = untilMs - Date.now();
  // Guard corrupt/epoch values or extreme clock skew: reset instead of locking.
  if (remainingMs <= 0 || remainingMs > MANUAL_SYNC_COOLDOWN_MS * 2) {
    manualSyncCooldownUntilByWs.delete(wsId);
    return 0;
  }
  return Math.max(0, Math.min(MANUAL_SYNC_COOLDOWN_SEC, Math.ceil(remainingMs / 1000)));
}

function isLargeBase64LikeString(val: string): boolean {
  if (!val) return false;
  if (/^data:[^;]+;base64,/i.test(val)) return true;
  if (val.length > 2048 && /^[A-Za-z0-9+/=\r\n]+$/.test(val.slice(0, 512))) return true;
  return false;
}

function stripBase64AndHugeBlobs(value: unknown, depth = 0): unknown {
  if (depth > 6) return null;
  if (typeof value === 'string') {
    if (isLargeBase64LikeString(value)) return '[base64-omitted]';
    if (value.length > 16_000) return value.slice(0, 2000);
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripBase64AndHugeBlobs(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (typeof v === 'string' && isLargeBase64LikeString(v)) {
        out[k] = '[base64-omitted]';
      } else {
        out[k] = stripBase64AndHugeBlobs(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function stripRealtimeTelemetry(raw: Record<string, unknown>, includeSecretsRemoval = false): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    const lower = k.toLowerCase();
    if (REALTIME_TELEMETRY_KEYS.has(lower)) continue;
    if (includeSecretsRemoval && SECRET_CONFIG_KEYS.has(lower)) continue;
    if (typeof v === 'string' && isLargeBase64LikeString(v)) continue;
    out[k] = stripBase64AndHugeBlobs(v, 1);
  }
  return out;
}

function canonicalizeForHash(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeForHash(item, depth + 1));
  }
  if (typeof value === 'object') {
    const src = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    const keys = Object.keys(src).sort();
    for (const k of keys) {
      const lower = k.toLowerCase();
      if (SECRET_CONFIG_KEYS.has(lower) || REALTIME_TELEMETRY_KEYS.has(lower)) continue;
      if (lower === 'updatedat' || lower === 'updated_at' || lower === 'createdat' || lower === 'created_at') {
        continue;
      }
      const val = src[k];
      if (typeof val === 'string' && isLargeBase64LikeString(val)) continue;
      sorted[k] = canonicalizeForHash(val, depth + 1);
    }
    return sorted;
  }
  return null;
}

function computeStaticConfigHash(input: Record<string, unknown>): string {
  const canonical = JSON.stringify(canonicalizeForHash(input));
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

function isPollingOrNoiseActivity(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object') return true;
  const a = entry as Record<string, unknown>;
  const text = `${String(a.action || '')} ${String(a.category || '')} ${String(a.detail || a.message || '')}`.toLowerCase();
  return (
    text.includes('polling') ||
    text.includes('heartbeat') ||
    text.includes('rx/tx') ||
    text.includes('auto-poll') ||
    text.includes('ping check')
  );
}

function sanitizeActivitiesForSupabase(activities: unknown): unknown[] {
  if (!Array.isArray(activities)) return [];
  const compact: unknown[] = [];
  for (const item of activities) {
    if (compact.length >= MAX_SAFE_ACTIVITY_LOGS) break;
    if (isPollingOrNoiseActivity(item)) continue;
    const obj = item as Record<string, unknown>;
    compact.push({
      id: obj.id ? String(obj.id) : undefined,
      action: obj.action ? String(obj.action).slice(0, 120) : undefined,
      category: obj.category ? String(obj.category).slice(0, 60) : undefined,
      actor: obj.actor ? String(obj.actor).slice(0, 80) : undefined,
      detail: obj.detail ? String(obj.detail).slice(0, 240) : undefined,
      createdAt: obj.createdAt || obj.timestamp || undefined,
    });
  }
  return compact;
}

function sanitizeOltDevicesForWorkspaceRow(oltDevices: unknown): unknown[] {
  if (!Array.isArray(oltDevices)) return [];
  return oltDevices
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => stripRealtimeTelemetry(item, true));
}

const COMPACT_IMAGE_ASSET_KEYS = new Set([
  'logourl',
  'logo_url',
  'qrisurl',
  'qris_url',
  'avatarurl',
  'avatar_url',
  'photourl',
  'photo_url',
]);
const MAX_COMPACT_IMAGE_BYTES = 150 * 1024;
const MAX_COMPACT_IMAGE_DATA_URL_LEN = 210_000;

function normalizeCompactProfileImageDataUrl(val: string): string {
  if (!val || val.length > MAX_COMPACT_IMAGE_DATA_URL_LEN) return '';
  const normalized = normalizeBase64ImageDataUrl(val.trim());
  if (!normalized) return '';
  return getBase64DataUrlByteSize(normalized) <= MAX_COMPACT_IMAGE_BYTES ? normalized : '';
}

function sanitizeCompactProfileAsset(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '[base64-omitted]') return '';
  if (trimmed.length <= 2048 && /^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return trimmed;
    } catch {
      return '';
    }
  }
  if (isSafeRelativeImagePath(trimmed)) return trimmed;
  return normalizeCompactProfileImageDataUrl(trimmed);
}

function sanitizeProfileForSupabase(rawProfile: unknown): Record<string, unknown> {
  if (!rawProfile || typeof rawProfile !== 'object' || Array.isArray(rawProfile)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawProfile as Record<string, unknown>)) {
    if (COMPACT_IMAGE_ASSET_KEYS.has(k.toLowerCase())) {
      const safeAsset = sanitizeCompactProfileAsset(v);
      out[k] = safeAsset;
      continue;
    }
    if (typeof v === 'string' && isLargeBase64LikeString(v)) {
      out[k] = '[base64-omitted]';
    } else {
      out[k] = stripBase64AndHugeBlobs(v, 1);
    }
  }
  return out;
}

function toSupabaseWorkspaceRow(
  ws: WorkspaceData,
  version?: number
): Omit<WorkspaceRow, 'version'> & { version?: number } {
  const safeTopo =
    ws.topology && typeof ws.topology === 'object' && !Array.isArray(ws.topology)
      ? (stripBase64AndHugeBlobs(ws.topology) as Record<string, unknown>)
      : {};
  const safeProfile = sanitizeProfileForSupabase(ws.profile);
  return {
    id: ws.id,
    owner_user_id: ws.ownerUserId || ws.id,
    profile: safeProfile,
    packages: Array.isArray(ws.packages)
      ? (stripBase64AndHugeBlobs(ws.packages) as unknown[])
      : [],
    customers: Array.isArray(ws.customers)
      ? (stripBase64AndHugeBlobs(ws.customers) as unknown[])
      : [],
    payments: Array.isArray(ws.payments)
      ? (stripBase64AndHugeBlobs(ws.payments) as unknown[])
      : [],
    transactions: Array.isArray(ws.transactions)
      ? (stripBase64AndHugeBlobs(ws.transactions) as unknown[])
      : [],
    expenses: Array.isArray(ws.expenses)
      ? (stripBase64AndHugeBlobs(ws.expenses) as unknown[])
      : [],
    tickets: Array.isArray(ws.tickets)
      ? (stripBase64AndHugeBlobs(ws.tickets) as unknown[])
      : [],
    olt_devices: sanitizeOltDevicesForWorkspaceRow(ws.oltDevices),
    remote_devices: Array.isArray(ws.remoteDevices)
      ? (stripBase64AndHugeBlobs(ws.remoteDevices) as unknown[])
      : [],
    topology: safeTopo,
    activities: sanitizeActivitiesForSupabase(ws.activities),
    hotspot_vouchers: Array.isArray(ws.hotspotVouchers)
      ? (stripBase64AndHugeBlobs(ws.hotspotVouchers) as unknown[])
      : [],
    hotspot_profiles: [],
    ...(typeof version === 'number' ? { version } : {}),
    created_at: ws.createdAt || new Date().toISOString(),
    updated_at: ws.updatedAt || new Date().toISOString(),
  };
}

function toSupabaseWorkspaceUserRow(u: StoredUser): WorkspaceUserRow {
  // passwordHash (scrypt) hanya disimpan di metadata server-only; pastikan RLS aktif
  // pada tabel workspace_users dan jangan pernah dikirim ke browser atau log.
  const localPasswordHash =
    typeof u.passwordHash === 'string' &&
    u.passwordHash.trim().length > 0 &&
    u.passwordHash.trim().length <= 512 &&
    /^[a-f0-9]{16,64}:[a-f0-9]{64,256}$/i.test(u.passwordHash.trim())
      ? u.passwordHash.trim()
      : '';
  return {
    id: u.id,
    workspace_id: u.workspaceId || `WS-${u.id}`,
    username: u.username,
    email: u.email || null,
    display_name: u.displayName || u.username,
    role: u.role,
    roles: Array.isArray(u.roles) ? u.roles : [u.role],
    staff_tags: Array.isArray(u.staffTags) ? u.staffTags : [],
    status: u.status,
    parent_admin_id: u.parentAdminId || null,
    parent_admin_email: u.parentAdminEmail || null,
    whatsapp: u.whatsapp || null,
    assigned_area: u.assignedArea || null,
    collection_fee: typeof u.collectionFee === 'number' ? u.collectionFee : 0,
    collection_fee_type: u.collectionFeeType === 'percent' ? 'percent' : 'fixed',
    token_version: typeof u.tokenVersion === 'number' ? u.tokenVersion : 1,
    access_version: typeof u.accessVersion === 'number' ? u.accessVersion : 1,
    metadata: {
      subscriptionPlan: u.subscriptionPlan,
      subscriptionStatus: u.subscriptionStatus,
      subscriptionExpiresAt: u.subscriptionExpiresAt ?? null,
      subscriptionPermanent: u.subscriptionPermanent,
      subscriptionPrice: u.subscriptionPrice,
      approvedAt: u.approvedAt ?? null,
      firstLoginAt: u.firstLoginAt ?? null,
      lastLoginAt: u.lastLoginAt ?? null,
      ...(localPasswordHash ? { passwordHash: localPasswordHash } : {}),
    },
    created_at: u.createdAt || new Date().toISOString(),
  };
}

function toSupabaseRouterConfigRows(
  wsId: string,
  routers: unknown[],
  oltDevices: unknown[] = []
): RouterConfigRow[] {
  const rows: RouterConfigRow[] = [];

  if (Array.isArray(routers)) {
    for (const raw of routers) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const id = String(r.id || '').trim();
      const host = String(r.host || r.address || '').trim();
      if (!id || !host) continue;
      const password = typeof r.password === 'string' ? r.password : '';
      const staticMeta = {
        ...stripRealtimeTelemetry(r, true),
        deviceType: 'mikrotik',
      };
      const coreForHash = {
        deviceType: 'mikrotik',
        id,
        workspace_id: wsId,
        name: String(r.name || host).trim(),
        host,
        port: Number(r.port) > 0 ? Number(r.port) : 8728,
        username: String(r.username || '').trim(),
        use_tls: Boolean(r.useTls ?? r.use_tls ?? false),
        isolir_profile: String(r.isolirProfile || r.isolir_profile || 'isolir').trim() || 'isolir',
        is_active: r.isActive !== false && r.is_active !== false,
        metadata: staticMeta,
      };
      rows.push({
        id,
        workspace_id: wsId,
        name: coreForHash.name,
        host,
        port: coreForHash.port,
        username: coreForHash.username,
        password,
        use_tls: coreForHash.use_tls,
        isolir_profile: coreForHash.isolir_profile,
        is_active: coreForHash.is_active,
        config_hash: computeStaticConfigHash(coreForHash),
        metadata: staticMeta,
        last_sync_at: null,
        updated_at:
          typeof r.updatedAt === 'string' && r.updatedAt.trim()
            ? r.updatedAt.trim()
            : undefined,
      });
    }
  }

  if (Array.isArray(oltDevices)) {
    for (const raw of oltDevices) {
      if (!raw || typeof raw !== 'object') continue;
      const o = raw as Record<string, unknown>;
      const rawId = String(o.id || '').trim();
      const host = String(o.host || o.ip || o.address || '').trim();
      if (!rawId || !host) continue;
      const id = rawId.startsWith('olt:') ? rawId : `olt:${rawId}`;
      const password = typeof o.password === 'string' ? o.password : '';
      const staticMeta = {
        ...stripRealtimeTelemetry(o, true),
        deviceType: 'olt',
      };
      const coreForHash = {
        deviceType: 'olt',
        id,
        workspace_id: wsId,
        name: String(o.name || o.brand || host).trim(),
        host,
        port: Number(o.port) > 0 ? Number(o.port) : 23,
        username: String(o.username || '').trim(),
        use_tls: Boolean(o.useTls ?? o.use_tls ?? false),
        isolir_profile: String(o.mode || o.protocol || 'olt').trim() || 'olt',
        is_active: o.isActive !== false && o.is_active !== false,
        metadata: staticMeta,
      };
      rows.push({
        id,
        workspace_id: wsId,
        name: coreForHash.name,
        host,
        port: coreForHash.port,
        username: coreForHash.username,
        password,
        use_tls: coreForHash.use_tls,
        isolir_profile: coreForHash.isolir_profile,
        is_active: coreForHash.is_active,
        config_hash: computeStaticConfigHash(coreForHash),
        metadata: staticMeta,
        last_sync_at: null,
        updated_at:
          typeof o.updatedAt === 'string' && o.updatedAt.trim()
            ? o.updatedAt.trim()
            : undefined,
      });
    }
  }

  return rows;
}

function toSupabaseKasirDepositRow(
  wsId: string,
  raw: unknown
): KasirDepositRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const id = String(d.id || '').trim();
  const kasirUserId = String(d.kasirUserId || d.kasir_user_id || '').trim();
  if (!id || !kasirUserId) return null;
  const rawAmount = Number(d.amount ?? 0);
  const amount = Number.isFinite(rawAmount) && rawAmount >= 0 ? rawAmount : 0;
  const rawNote = String(d.note || '').trim();
  const safeNote = isLargeBase64LikeString(rawNote)
    ? '[base64-omitted]'
    : rawNote.slice(0, 500);
  return {
    id,
    workspace_id: wsId,
    kasir_user_id: kasirUserId,
    kasir_name: String(d.kasirName || d.kasir_name || '').trim().slice(0, 120),
    amount,
    payment_ids: Array.isArray(d.paymentIds) ? d.paymentIds.map((x) => String(x)).slice(0, 500) : [],
    transaction_ids: Array.isArray(d.transactionIds)
      ? d.transactionIds.map((x) => String(x)).slice(0, 500)
      : [],
    note: safeNote,
    status: String(d.status || 'pending').trim(),
    approved_by:
      d.reviewedByUserId || d.approved_by
        ? String(d.reviewedByUserId || d.approved_by)
        : null,
    approved_at:
      d.reviewedAt || d.approved_at ? String(d.reviewedAt || d.approved_at) : null,
    created_at:
      typeof d.submittedAt === 'string' && d.submittedAt.trim()
        ? d.submittedAt.trim()
        : typeof d.createdAt === 'string' && d.createdAt.trim()
        ? d.createdAt.trim()
        : new Date().toISOString(),
  };
}

function enqueueWorkspaceDualWrite(wsId: string, task: () => Promise<void>) {
  const prev = workspaceDualWriteQueue.get(wsId) || Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(task)
    .catch((err) => {
      console.warn(
        `[DualWrite] Gagal sinkron workspace ${wsId}:`,
        err instanceof Error ? err.message : 'unknown error'
      );
    })
    .finally(() => {
      if (workspaceDualWriteQueue.get(wsId) === next) {
        workspaceDualWriteQueue.delete(wsId);
      }
    });
  workspaceDualWriteQueue.set(wsId, next);
}

/**
 * Sinkronisasi konfigurasi statis MikroTik & OLT milik satu workspace ke tabel router_configs.
 * - Menggunakan config_hash SHA-256 pendek di memori server (tanpa write bila tidak berubah).
 * - Saat cache hash kosong (mis. setelah server restart), melakukan query metadata super ringan
 *   (id, config_hash, updated_at) agar tidak menimpa baris Supabase yang lebih baru.
 */
async function syncWorkspaceDevicesToSupabase(
  wsId: string,
  routers: unknown[],
  oltDevices: unknown[],
  opts?: { forceBypassInterval?: boolean; dryRun?: boolean; forceOverwrite?: boolean }
): Promise<{
  status: DeviceSyncStatusRecord['lastStatus'];
  summary: DeviceSyncSummary;
  lastSyncAt: string;
  error?: string;
}> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const emptySummary: DeviceSyncSummary = { synced: 0, skipped: 0, conflict: 0, errors: 0 };

  if (!getSupabaseStoreStatus().configured) {
    return {
      status: 'unconfigured',
      summary: emptySummary,
      lastSyncAt: nowIso,
      error: 'SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server.',
    };
  }

  const lastAutoMs = lastDeviceSyncAtByWs.get(wsId) || 0;
  if (!opts?.forceBypassInterval && lastAutoMs > 0 && nowMs - lastAutoMs < DEVICE_SYNC_MIN_INTERVAL_MS) {
    return {
      status: 'skipped',
      summary: { synced: 0, skipped: (routers?.length || 0) + (oltDevices?.length || 0), conflict: 0, errors: 0 },
      lastSyncAt: deviceSyncStatusByWs.get(wsId)?.lastSyncAt || nowIso,
    };
  }

  const rows = toSupabaseRouterConfigRows(wsId, routers, oltDevices);
  const summary: DeviceSyncSummary = { synced: 0, skipped: 0, conflict: 0, errors: 0 };
  let firstError: string | undefined;

  if (rows.length === 0) {
    if (!opts?.dryRun) {
      lastDeviceSyncAtByWs.set(wsId, nowMs);
      deviceSyncStatusByWs.set(wsId, {
        lastSyncAt: nowIso,
        lastStatus: 'skipped',
        lastSummary: summary,
      });
    }
    return { status: 'skipped', summary, lastSyncAt: nowIso };
  }

  // Deteksi cold-start (belum ada satu pun hash di memori untuk workspace ini).
  const hasAnyCachedHash = rows.some((r) => lastRouterConfigHashByKey.has(`${wsId}::${r.id}`));
  let remoteMetaMap: Map<string, RouterConfigMetaRow> | null = null;
  if (!hasAnyCachedHash || opts?.forceBypassInterval) {
    const metaRes = await getRouterConfigMetaMapFromStore(wsId);
    if (metaRes.ok) {
      remoteMetaMap = metaRes.data;
    } else if (metaRes.status !== 'unconfigured') {
      firstError = metaRes.error;
    }
  }

  for (const rRow of rows) {
    const cacheKey = `${wsId}::${rRow.id}`;
    const localHash = rRow.config_hash || '';
    const cachedHash = lastRouterConfigHashByKey.get(cacheKey);
    const remoteMeta = remoteMetaMap?.get(rRow.id);

    // 1. Dedup lewat cache hash memori
    if (!opts?.forceOverwrite && localHash && cachedHash === localHash) {
      summary.skipped += 1;
      continue;
    }

    // 2. Dedup & guard cold-start lewat metadata ringan dari Supabase
    if (!opts?.forceOverwrite && remoteMeta) {
      if (localHash && remoteMeta.config_hash && remoteMeta.config_hash === localHash) {
        lastRouterConfigHashByKey.set(cacheKey, localHash);
        summary.skipped += 1;
        continue;
      }
      const remoteMs = remoteMeta.updated_at ? Date.parse(remoteMeta.updated_at) : 0;
      const localMs = rRow.updated_at ? Date.parse(rRow.updated_at) : 0;
      if (Number.isFinite(remoteMs) && remoteMs > 0 && (!localMs || remoteMs > localMs)) {
        summary.conflict += 1;
        continue;
      }
    }

    if (opts?.dryRun) {
      summary.synced += 1;
      continue;
    }

    const res = await upsertRouterConfigInStore(rRow);
    if (res.ok) {
      if (localHash) {
        lastRouterConfigHashByKey.set(cacheKey, localHash);
      }
      summary.synced += 1;
    } else if (res.status === 'conflict') {
      summary.conflict += 1;
    } else {
      summary.errors += 1;
      if (!firstError) firstError = res.error;
      console.warn(`[DualWrite] Perangkat ${rRow.id} (ws ${wsId}) gagal:`, res.error);
    }
  }

  let status: DeviceSyncStatusRecord['lastStatus'] = 'synced';
  if (summary.errors > 0 && summary.synced === 0) status = 'error';
  else if (summary.errors > 0 || summary.conflict > 0) status = summary.synced > 0 ? 'partial' : 'conflict';
  else if (summary.synced === 0) status = 'skipped';

  if (!opts?.dryRun) {
    lastDeviceSyncAtByWs.set(wsId, nowMs);
    deviceSyncStatusByWs.set(wsId, {
      lastSyncAt: nowIso,
      lastStatus: status,
      lastSummary: summary,
      ...(firstError ? { lastError: firstError } : {}),
    });
  }

  return {
    status,
    summary,
    lastSyncAt: nowIso,
    ...(firstError ? { error: firstError } : {}),
  };
}

function flushPendingWorkspaceDualWrite(wsId: string) {
  const pending = workspaceDebouncePending.get(wsId);
  if (!pending) return;
  if (pending.timer) {
    clearTimeout(pending.timer);
    pending.timer = null;
  }
  workspaceDebouncePending.delete(wsId);

  const { snapshot, includeRouters, includeDeposits } = pending;
  enqueueWorkspaceDualWrite(wsId, async () => {
    const localEmpty = isWorkspaceEffectivelyEmpty(snapshot);
    if (supabaseOverwriteBlocked && localEmpty) {
      console.warn(
        `[DualWrite] Workspace ${wsId} dilewati: penyimpanan lokal belum pulih penuh dan snapshot kosong.`
      );
      return;
    }

    const existing = await getWorkspaceMetaFromStore(wsId);
    if (!existing.ok) {
      if (existing.status !== 'unconfigured') {
        console.warn(`[DualWrite] Cek meta workspace ${wsId} gagal:`, existing.error);
      }
      return;
    }
    const rowData = toSupabaseWorkspaceRow(snapshot);
    if (existing.data) {
      // Cegah menimpa workspace Supabase yang sudah ada dengan snapshot lokal kosong.
      if (localEmpty) {
        console.warn(
          `[DualWrite] Workspace ${wsId} dilewati: menolak menimpa data Supabase dengan snapshot kosong.`
        );
        return;
      }
      // Cold-start safety: jangan timpa baris Supabase yang updated_at-nya lebih baru
      const remoteMs = existing.data.updated_at ? Date.parse(existing.data.updated_at) : 0;
      const localMs = snapshot.updatedAt ? Date.parse(snapshot.updatedAt) : 0;
      if (Number.isFinite(remoteMs) && remoteMs > 0 && localMs > 0 && remoteMs > localMs + 1000) {
        console.warn(`[DualWrite] Workspace ${wsId} dilewati: versi Supabase lebih baru.`);
      } else {
        const { id: _id, version: _ver, created_at: _c, ...patch } = rowData;
        const upd = await updateWorkspaceWithVersion(wsId, existing.data.version, patch);
        if (!upd.ok && upd.status !== 'unconfigured') {
          console.warn(`[DualWrite] Update workspace ${wsId} dilewati (${upd.status}):`, upd.error);
        }
      }
    } else {
      if (supabaseOverwriteBlocked) {
        console.warn(
          `[DualWrite] Insert workspace ${wsId} dilewati: mode proteksi pemulihan aktif.`
        );
        return;
      }
      const ins = await upsertWorkspaceInStore({ ...rowData, version: 1 });
      if (!ins.ok && ins.status !== 'unconfigured') {
        console.warn(`[DualWrite] Insert workspace ${wsId} gagal:`, ins.error);
      }
    }

    if (includeRouters) {
      await syncWorkspaceDevicesToSupabase(
        wsId,
        snapshot.routers || [],
        snapshot.oltDevices || [],
        { forceBypassInterval: false }
      );
    }

    if (includeDeposits && Array.isArray(snapshot.kasirDeposits)) {
      for (const rawDep of snapshot.kasirDeposits) {
        const depRow = toSupabaseKasirDepositRow(wsId, rawDep);
        if (!depRow) continue;
        const res = await upsertKasirDepositInStore(depRow);
        if (!res.ok && res.status !== 'unconfigured') {
          console.warn(`[DualWrite] Deposit ${depRow.id} gagal:`, res.error);
        }
      }
    }
  });
}

function dualWriteWorkspaceSnapshot(
  wsId: string,
  ws: WorkspaceData,
  opts?: { includeRouters?: boolean; includeDeposits?: boolean }
) {
  if (!wsId || !ws || !getSupabaseStoreStatus().configured) return;
  const snapshot: WorkspaceData = {
    ...ws,
    id: wsId,
    profile: ws.profile ? { ...ws.profile } : {},
    routers: Array.isArray(ws.routers) ? [...ws.routers] : [],
    oltDevices: Array.isArray(ws.oltDevices) ? [...ws.oltDevices] : [],
    kasirDeposits: Array.isArray(ws.kasirDeposits) ? [...ws.kasirDeposits] : [],
  };

  const existingPending = workspaceDebouncePending.get(wsId);
  if (existingPending?.timer) {
    clearTimeout(existingPending.timer);
  }
  const merged: PendingWorkspaceWrite = {
    snapshot,
    includeRouters: Boolean(existingPending?.includeRouters || opts?.includeRouters),
    includeDeposits: Boolean(existingPending?.includeDeposits || opts?.includeDeposits),
    timer: setTimeout(() => {
      flushPendingWorkspaceDualWrite(wsId);
    }, DUAL_WRITE_DEBOUNCE_MS),
  };
  workspaceDebouncePending.set(wsId, merged);
}

function dualWriteUser(user: StoredUser) {
  if (!user?.id || !getSupabaseStoreStatus().configured) return;
  const row = toSupabaseWorkspaceUserRow(user);
  void (async () => {
    try {
      const res = await upsertWorkspaceUserInStore(row);
      if (!res.ok && res.status !== 'unconfigured') {
        console.warn(`[DualWrite] User ${row.id} gagal:`, res.error);
      }
    } catch (err) {
      console.warn(
        `[DualWrite] User ${row.id} error:`,
        err instanceof Error ? err.message : 'unknown error'
      );
    }
  })();
}

function dualWriteDeleteUser(userId: string, workspaceId: string) {
  if (!userId || !workspaceId || !getSupabaseStoreStatus().configured) return;
  void (async () => {
    try {
      const res = await deleteWorkspaceUserFromStore(userId, workspaceId);
      if (!res.ok && res.status !== 'unconfigured') {
        console.warn(`[DualWrite] Hapus user ${userId} gagal:`, res.error);
      }
    } catch (err) {
      console.warn(
        `[DualWrite] Hapus user ${userId} error:`,
        err instanceof Error ? err.message : 'unknown error'
      );
    }
  })();
}

function dualWriteSubscriptionSettings(settings: ServerSubscriptionSettings) {
  if (!settings || !getSupabaseStoreStatus().configured) return;
  void (async () => {
    try {
      const res = await upsertAppSettingInStore(
        'subscription_plans',
        settings as unknown as Record<string, unknown>
      );
      if (!res.ok && res.status !== 'unconfigured') {
        console.warn('[DualWrite] app_settings subscription_plans gagal:', res.error);
      }
    } catch (err) {
      console.warn(
        '[DualWrite] app_settings subscription_plans error:',
        err instanceof Error ? err.message : 'unknown error'
      );
    }
  })();
}

function dualWriteKasirDeposit(wsId: string, rawDeposit: unknown) {
  if (!wsId || !getSupabaseStoreStatus().configured) return;
  const row = toSupabaseKasirDepositRow(wsId, rawDeposit);
  if (!row) return;
  void (async () => {
    try {
      const res = await upsertKasirDepositInStore(row);
      if (!res.ok && res.status !== 'unconfigured') {
        console.warn(`[DualWrite] Deposit ${row.id} gagal:`, res.error);
      }
    } catch (err) {
      console.warn(
        `[DualWrite] Deposit ${row.id} error:`,
        err instanceof Error ? err.message : 'unknown error'
      );
    }
  })();
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

function signSessionToken(user: StoredUser): string {
  const payload = {
    sub: user.id,
    ver: user.tokenVersion,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

function verifySessionToken(
  token: string,
  store: AppStore
): StoredUser | null {
  if (!token || !token.includes('.')) return null;
  const [payloadB64, sigB64] = token.split('.');
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  try {
    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sub?: string;
      ver?: number;
      exp?: number;
    };
    if (!payload.sub || typeof payload.exp !== 'number' || payload.exp < Date.now()) {
      return null;
    }
    const user = store.users.find((u) => u.id === payload.sub);
    if (!user) return null;
    if (user.status !== 'approved') return null;
    if (user.tokenVersion !== payload.ver) return null;
    return user;
  } catch {
    return null;
  }
}

function normalizePhoneDigits(raw: unknown): string {
  let cleaned = String(raw || '').replace(/[^0-9]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('0062')) cleaned = '62' + cleaned.slice(4);
  else if (cleaned.startsWith('620')) cleaned = '62' + cleaned.slice(3);
  else if (cleaned.startsWith('0')) cleaned = '62' + cleaned.slice(1);
  else if (cleaned.startsWith('8')) cleaned = '62' + cleaned;
  return cleaned;
}

function extractCustomerPhones(c: Record<string, unknown>): string[] {
  const rawFields = [c.whatsapp, c.phone, c.noHp, c.no_hp, c.hp, c.telp, c.telepon];
  const out = new Set<string>();
  for (const field of rawFields) {
    if (field == null) continue;
    const parts = String(field).split(/[/,;|\n]+/);
    for (const part of parts) {
      const normalized = normalizePhoneDigits(part);
      if (normalized.length >= 8) {
        out.add(normalized);
      }
    }
  }
  return Array.from(out);
}

function normalizeIdentityExact(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

function normalizeIdentityLoose(raw: unknown): string {
  return String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeBusinessRelaxed(raw: unknown): string {
  return String(raw || '').trim().toLowerCase().replace(/[.\s_-]+/g, '');
}

function resolveWorkspaceRouterSecretNames(ws?: WorkspaceData): Set<string> {
  const names = new Set<string>();
  const routers = Array.isArray(ws?.routers) ? (ws.routers as Array<Record<string, unknown>>) : [];
  for (const r of routers) {
    const secrets = Array.isArray(r?.syncedSecrets)
      ? (r.syncedSecrets as Array<Record<string, unknown>>)
      : [];
    for (const s of secrets) {
      const n = normalizeIdentityExact(s?.name);
      if (n) names.add(n);
    }
  }
  return names;
}

function scoreCustomerIdentityMatch(
  c: Record<string, unknown>,
  cleanInput: string,
  routerSecretNames?: Set<string>
): number {
  const inputExact = normalizeIdentityExact(cleanInput);
  const inputLoose = normalizeIdentityLoose(cleanInput);
  if (!inputExact) return 0;

  // Tier 1: Primary PPPoE columns
  const primaryFields = [
    c.pppoeUsername,
    c.pppoe_username,
    c.pppoe,
    c.userPppoe,
    c.user_pppoe,
    c.pppoeUser,
    c.pppoeId,
  ];
  for (const f of primaryFields) {
    const val = normalizeIdentityExact(f);
    if (val && val === inputExact) return 4;
  }

  // Tier 2: Alternative username / account fields
  const altFields = [c.username, c.user, c.accountName, c.login];
  for (const f of altFields) {
    const val = normalizeIdentityExact(f);
    if (val && val === inputExact) return 3;
  }

  // Tier 3: Name / ID / Code fallback (boosted if matching a known MikroTik secret)
  const nameExact = normalizeIdentityExact(c.name);
  const nameLoose = normalizeIdentityLoose(c.name);
  const idExact = normalizeIdentityExact(c.id);
  const codeExact = normalizeIdentityExact(c.code);
  const custCodeExact = normalizeIdentityExact(c.customerCode);

  if (
    (nameExact && (nameExact === inputExact || nameLoose === inputLoose)) ||
    (idExact && idExact === inputExact) ||
    (codeExact && codeExact === inputExact) ||
    (custCodeExact && custCodeExact === inputExact)
  ) {
    if (routerSecretNames?.has(inputExact)) return 3;
    return 2;
  }

  return 0;
}

function resolvePrimaryCustomerPppoe(c: Record<string, unknown>): string {
  const candidates = [
    c.pppoeUsername,
    c.pppoe_username,
    c.pppoe,
    c.userPppoe,
    c.user_pppoe,
    c.pppoeUser,
    c.username,
    c.user,
    c.name,
  ];
  for (const val of candidates) {
    const clean = String(val || '').trim();
    if (clean) return clean;
  }
  return '';
}

const CUSTOMER_COOKIE_NAME = 'barokah_customer_sid';
const CUSTOMER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function hashCustomerToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function parseCookies(req: express.Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function setCustomerSessionCookie(res: express.Response, rawToken: string) {
  const maxAgeSec = Math.floor(CUSTOMER_SESSION_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${CUSTOMER_COOKIE_NAME}=${encodeURIComponent(
      rawToken
    )}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearCustomerSessionCookie(res: express.Response) {
  res.setHeader(
    'Set-Cookie',
    `${CUSTOMER_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function isSameOriginMutationAllowed(req: express.Request): boolean {
  const customHeader = req.headers['x-requested-with'];
  if (typeof customHeader === 'string' && customHeader.trim().length > 0) {
    return true;
  }
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return Boolean(originHost && hostHeader && originHost === hostHeader);
  } catch {
    return false;
  }
}

function issueCustomerSession(
  customerId: string,
  workspaceId: string,
  pppoeUsername: string,
  store: AppStore
): string {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashCustomerToken(rawToken);
  const now = Date.now();
  if (!Array.isArray(store.customerSessions)) {
    store.customerSessions = [];
  }
  // Prune expired sessions and keep max 2000
  store.customerSessions = store.customerSessions
    .filter((s) => s.expiresAt > now)
    .slice(-1999);
  store.customerSessions.push({
    tokenHash,
    customerId,
    workspaceId,
    pppoeUsername,
    createdAt: new Date(now).toISOString(),
    expiresAt: now + CUSTOMER_SESSION_TTL_MS,
  });
  saveStore(store);
  return rawToken;
}

interface VerifiedCustomerSession {
  customer: Record<string, unknown>;
  workspace: WorkspaceData;
  token?: string;
  viaCookie?: boolean;
}

function verifyCustomerToken(token: string, store: AppStore): VerifiedCustomerSession | null {
  if (!token) return null;

  // 1. Persistent opaque session lookup in appStore.customerSessions (survives server restarts)
  if (Array.isArray(store.customerSessions) && store.customerSessions.length > 0) {
    const tokenHash = hashCustomerToken(token);
    const now = Date.now();
    const rec = store.customerSessions.find((s) => s.tokenHash === tokenHash && s.expiresAt > now);
    if (rec) {
      const ws = store.workspaces[rec.workspaceId];
      if (ws && Array.isArray(ws.customers) && rec.customerId) {
        const found = (ws.customers as Array<Record<string, unknown>>).find(
          (c) => String(c.id || '') === rec.customerId
        );
        if (found) {
          if (rec.expiresAt - now < CUSTOMER_SESSION_TTL_MS / 2) {
            rec.expiresAt = now + CUSTOMER_SESSION_TTL_MS;
            saveStore(store);
          }
          return { customer: found, workspace: ws, token };
        }
      }
    }
  }

  // 2. Fallback legacy HMAC verification
  if (!token.includes('.')) return null;
  const [payloadB64, sigB64] = token.split('.');
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  try {
    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      kind?: string;
      sub?: string;
      ws?: string;
      pppoe?: string;
      exp?: number;
    };
    if (
      payload.kind !== 'customer' ||
      !payload.sub ||
      !payload.ws ||
      typeof payload.exp !== 'number' ||
      payload.exp < Date.now()
    ) {
      return null;
    }
    const ws = store.workspaces[payload.ws];
    if (!ws || !Array.isArray(ws.customers)) return null;
    const found = (ws.customers as Array<Record<string, unknown>>).find(
      (c) => String(c.id || '') === payload.sub
    );
    if (!found) return null;
    return { customer: found, workspace: ws, token };
  } catch {
    return null;
  }
}

function verifyCustomerSessionRequest(
  req: express.Request,
  store: AppStore
): VerifiedCustomerSession | null {
  const bearer = getBearerToken(req);
  if (bearer) {
    const byBearer = verifyCustomerToken(bearer, store);
    if (byBearer) return { ...byBearer, viaCookie: false };
  }
  const cookies = parseCookies(req);
  const cookieToken = cookies[CUSTOMER_COOKIE_NAME];
  if (cookieToken) {
    const byCookie = verifyCustomerToken(cookieToken, store);
    if (byCookie) return { ...byCookie, viaCookie: true };
  }
  return null;
}

function sanitizeRoles(
  rawRoles: unknown,
  fallbackRole?: StoredUser['role'],
  email?: string,
  defaultRole: AppRole = 'admin'
): AppRole[] {
  const collected: AppRole[] = [];
  if (Array.isArray(rawRoles)) {
    for (const r of rawRoles) {
      if (typeof r === 'string' && VALID_SELECTABLE_ROLES.has(r as AppRole) && !collected.includes(r as AppRole)) {
        collected.push(r as AppRole);
      }
    }
  }
  if (
    fallbackRole &&
    (fallbackRole === 'admin' || fallbackRole === 'teknisi' || fallbackRole === 'kasir') &&
    !collected.includes(fallbackRole)
  ) {
    collected.push(fallbackRole);
  }
  if (email && email.trim().toLowerCase() === SUPER_ADMIN_EMAIL) {
    for (const r of ['super_admin', 'admin', 'teknisi', 'kasir'] as AppRole[]) {
      if (!collected.includes(r)) collected.push(r);
    }
  }
  if (collected.length === 0) {
    collected.push(defaultRole);
  }
  return collected;
}

function getEffectiveRoles(user: StoredUser): AppRole[] {
  if (user.email && user.email.trim().toLowerCase() === SUPER_ADMIN_EMAIL) {
    return ['super_admin', 'admin', 'teknisi', 'kasir'];
  }
  const base = Array.isArray(user.roles) && user.roles.length > 0 ? user.roles : [];
  const valid = new Set<AppRole>(['super_admin', 'admin', 'teknisi', 'kasir']);
  const out = base.filter((r) => valid.has(r));
  if (out.length === 0) {
    if (user.role === 'super_admin') return ['super_admin', 'admin', 'teknisi', 'kasir'];
    if (user.role === 'admin' || user.role === 'teknisi' || user.role === 'kasir') return [user.role];
    return ['teknisi'];
  }
  return out;
}

function getPrimaryRoleFromList(roles: AppRole[]): AppRole {
  if (roles.includes('super_admin')) return 'super_admin';
  if (roles.includes('admin')) return 'admin';
  if (roles.includes('teknisi')) return 'teknisi';
  return 'kasir';
}

function userHasRole(user: StoredUser, role: AppRole): boolean {
  const roles = getEffectiveRoles(user);
  if (roles.includes('super_admin')) return true;
  if (role !== 'super_admin' && roles.includes('admin') && (role === 'teknisi' || role === 'kasir')) {
    return true;
  }
  return roles.includes(role);
}

function isSuperAdminStored(user: StoredUser): boolean {
  return (
    (user.email && user.email.trim().toLowerCase() === SUPER_ADMIN_EMAIL) ||
    getEffectiveRoles(user).includes('super_admin')
  );
}

const UUID_V4_ANY_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuidString(value?: string | null): value is string {
  return typeof value === 'string' && UUID_V4_ANY_REGEX.test(value.trim());
}

function isPlaceholderUserId(value?: string | null): boolean {
  return /^USR-(OWNER|ADMIN)-/i.test(String(value || '').trim());
}

function isWorkspaceEffectivelyEmpty(ws?: WorkspaceData | null): boolean {
  if (!ws) return true;
  const customersLen = Array.isArray(ws.customers) ? ws.customers.length : 0;
  const paymentsLen = Array.isArray(ws.payments) ? ws.payments.length : 0;
  const txLen = Array.isArray(ws.transactions) ? ws.transactions.length : 0;
  const routersLen = Array.isArray(ws.routers) ? ws.routers.length : 0;
  const packagesLen = Array.isArray(ws.packages) ? ws.packages.length : 0;
  return (
    customersLen === 0 &&
    paymentsLen === 0 &&
    txLen === 0 &&
    routersLen === 0 &&
    packagesLen === 0
  );
}

function isEligibleParentAdmin(u: StoredUser): boolean {
  return u.status === 'approved' && (userHasRole(u, 'admin') || isSuperAdminStored(u));
}

function resolveParentAdminForSubordinate(user: StoredUser): StoredUser | undefined {
  const roles = getEffectiveRoles(user);
  const isOwnerOrAdmin =
    isSuperAdminStored(user) || (roles.includes('admin') && !user.parentAdminId && !user.parentAdminEmail);
  if (isOwnerOrAdmin) return undefined;

  const byId = user.parentAdminId
    ? appStore.users.find((u) => u.id === user.parentAdminId && isEligibleParentAdmin(u))
    : undefined;
  const emailCandidates = new Set<string>();
  if (user.parentAdminEmail?.trim()) {
    emailCandidates.add(user.parentAdminEmail.trim().toLowerCase());
  }
  if (byId?.email?.trim()) {
    emailCandidates.add(byId.email.trim().toLowerCase());
  }

  // Always prefer an approved Admin/Super Admin entry that already has a valid Supabase UUID
  if (byId && isUuidString(byId.id)) {
    return byId;
  }

  for (const candidateEmail of emailCandidates) {
    const uuidMatchByEmail = appStore.users.find(
      (u) =>
        isEligibleParentAdmin(u) &&
        isUuidString(u.id) &&
        u.email &&
        u.email.trim().toLowerCase() === candidateEmail
    );
    if (uuidMatchByEmail) {
      return uuidMatchByEmail;
    }
  }

  // If subordinate pointed to a placeholder USR-OWNER-* ID, prefer the real UUID Super Admin if present
  if (isPlaceholderUserId(user.parentAdminId) || (byId && isSuperAdminStored(byId))) {
    const uuidSuperAdmin = appStore.users.find(
      (u) => isEligibleParentAdmin(u) && isSuperAdminStored(u) && isUuidString(u.id)
    );
    if (uuidSuperAdmin) {
      return uuidSuperAdmin;
    }
  }

  if (byId) return byId;

  for (const candidateEmail of emailCandidates) {
    const fallbackMatch = appStore.users.find(
      (u) =>
        isEligibleParentAdmin(u) &&
        u.email &&
        u.email.trim().toLowerCase() === candidateEmail
    );
    if (fallbackMatch) return fallbackMatch;
  }

  return undefined;
}

function getRememberedAdminSupabaseUuid(email?: string | null): string | undefined {
  const emailLower = String(email || '').trim().toLowerCase();
  if (!emailLower) return undefined;
  const cached = appStore.adminUuidByEmail?.[emailLower];
  if (isUuidString(cached)) return cached.trim();
  const match = appStore.users.find(
    (u) =>
      isEligibleParentAdmin(u) &&
      isUuidString(u.id) &&
      u.email &&
      u.email.trim().toLowerCase() === emailLower
  );
  if (match && isUuidString(match.id)) return match.id;
  return undefined;
}

function rememberAdminSupabaseUuid(email?: string | null, uuid?: string | null): boolean {
  const emailLower = String(email || '').trim().toLowerCase();
  const cleanUuid = String(uuid || '').trim();
  if (!emailLower || !isUuidString(cleanUuid)) return false;
  if (!appStore.adminUuidByEmail || typeof appStore.adminUuidByEmail !== 'object') {
    appStore.adminUuidByEmail = {};
  }
  let changed = false;
  if (appStore.adminUuidByEmail[emailLower] !== cleanUuid) {
    appStore.adminUuidByEmail[emailLower] = cleanUuid;
    changed = true;
  }
  const newWsId = `WS-${cleanUuid}`;
  // Migrate any subordinate still stuck on a placeholder ID for this Admin email
  for (const u of appStore.users) {
    const isSub = !isSuperAdminStored(u) && !getEffectiveRoles(u).includes('admin');
    if (
      isSub &&
      u.parentAdminEmail &&
      u.parentAdminEmail.trim().toLowerCase() === emailLower &&
      !isUuidString(u.parentAdminId)
    ) {
      u.parentAdminId = cleanUuid;
      u.workspaceId = newWsId;
      changed = true;
    }
  }
  return changed;
}

function reconcileSubordinateWorkspaceBinding(user: StoredUser): boolean {
  const parent = resolveParentAdminForSubordinate(user);
  const rememberedByEmail = getRememberedAdminSupabaseUuid(
    user.parentAdminEmail || parent?.email
  );
  if (!parent && !rememberedByEmail) return false;

  const preferredUuid = isUuidString(parent?.id)
    ? parent.id
    : isUuidString(user.parentAdminId)
      ? user.parentAdminId
      : isUuidString(rememberedByEmail)
        ? rememberedByEmail
        : undefined;

  let changed = false;
  if (preferredUuid) {
    const uuidWsId = `WS-${preferredUuid}`;
    if (user.parentAdminId !== preferredUuid) {
      user.parentAdminId = preferredUuid;
      changed = true;
    }
    if (parent?.email && user.parentAdminEmail !== parent.email) {
      user.parentAdminEmail = parent.email;
      changed = true;
    }
    if (user.workspaceId !== uuidWsId) {
      user.workspaceId = uuidWsId;
      changed = true;
    }
    return changed;
  }

  if (!parent) return changed;
  const expectedWsId = parent.workspaceId || `WS-${parent.id}`;
  if (user.parentAdminId !== parent.id) {
    user.parentAdminId = parent.id;
    changed = true;
  }
  if (parent.email && user.parentAdminEmail !== parent.email) {
    user.parentAdminEmail = parent.email;
    changed = true;
  }
  if (user.workspaceId !== expectedWsId) {
    user.workspaceId = expectedWsId;
    changed = true;
  }
  return changed;
}

function tryHydrateWorkspaceFromAdminSibling(
  targetWsId: string,
  ownerUser: StoredUser | undefined,
  fallbackParentEmail?: string
): boolean {
  const target = appStore.workspaces[targetWsId];
  const ownerEmailLower = (ownerUser?.email || fallbackParentEmail || '').trim().toLowerCase();
  if (!isWorkspaceEffectivelyEmpty(target) || (!ownerUser && !ownerEmailLower)) return false;

  const isOwnerSuper = ownerUser
    ? isSuperAdminStored(ownerUser)
    : ownerEmailLower === SUPER_ADMIN_EMAIL;
  const candidate = Object.entries(appStore.workspaces).find(([key, ws]) => {
    if (key === targetWsId || isWorkspaceEffectivelyEmpty(ws)) return false;
    if (ownerUser && ws.ownerUserId === ownerUser.id) return true;
    const wsOwner = appStore.users.find((u) => u.id === ws.ownerUserId);
    if (
      wsOwner &&
      ownerEmailLower &&
      wsOwner.email &&
      wsOwner.email.trim().toLowerCase() === ownerEmailLower
    ) {
      return true;
    }
    if (
      isOwnerSuper &&
      (isPlaceholderUserId(ws.ownerUserId) || /^WS-USR-OWNER-/i.test(key))
    ) {
      return true;
    }
    return false;
  });

  if (!candidate) return false;
  const [, source] = candidate;
  const nextOwnerId = ownerUser?.id || source.ownerUserId;
  const next: WorkspaceData = {
    ...(target || createEmptyWorkspace(targetWsId, nextOwnerId)),
    id: targetWsId,
    ownerUserId: nextOwnerId,
    updatedAt: source.updatedAt || new Date().toISOString(),
    customers: Array.isArray(source.customers) ? source.customers : [],
    payments: Array.isArray(source.payments) ? source.payments : [],
    transactions: Array.isArray(source.transactions) ? source.transactions : [],
    kasirDeposits: Array.isArray(source.kasirDeposits) ? source.kasirDeposits : [],
    expenses: Array.isArray(source.expenses) ? source.expenses : [],
    packages: Array.isArray(source.packages) ? source.packages : [],
    tickets: Array.isArray(source.tickets) ? source.tickets : [],
    profile: source.profile ? { ...DEFAULT_PROFILE, ...source.profile } : { ...DEFAULT_PROFILE },
    routers: Array.isArray(source.routers) ? source.routers : [],
    oltDevices: Array.isArray(source.oltDevices) ? source.oltDevices : [],
    notifications: Array.isArray(source.notifications) ? source.notifications : [],
    remoteDevices: Array.isArray(source.remoteDevices) ? source.remoteDevices : [],
    topology: source.topology,
    activities: Array.isArray(source.activities)
      ? source.activities.filter((a) => a.category !== 'auth')
      : [],
    hotspotVouchers: Array.isArray(source.hotspotVouchers) ? source.hotspotVouchers : [],
    hotspotSales: Array.isArray(source.hotspotSales) ? source.hotspotSales : [],
  };
  appStore.workspaces[targetWsId] = next;
  return true;
}

function resolveEffectiveWorkspaceId(user: StoredUser): string {
  const roles = getEffectiveRoles(user);
  if (roles.includes('super_admin') || roles.includes('admin')) {
    return user.workspaceId || `WS-${user.id}`;
  }
  const parent = resolveParentAdminForSubordinate(user);
  const rememberedUuid = getRememberedAdminSupabaseUuid(
    user.parentAdminEmail || parent?.email
  );
  if (parent && isUuidString(parent.id)) {
    return parent.workspaceId || `WS-${parent.id}`;
  }
  if (isUuidString(user.parentAdminId)) {
    return `WS-${user.parentAdminId}`;
  }
  if (isUuidString(rememberedUuid)) {
    return `WS-${rememberedUuid}`;
  }
  if (parent) {
    return parent.workspaceId || `WS-${parent.id}`;
  }
  if (user.parentAdminId) {
    return `WS-${user.parentAdminId}`;
  }
  return user.workspaceId || `WS-${user.id}`;
}

function toPublicUser(user: StoredUser) {
  const roles = getEffectiveRoles(user);
  const primaryRole = getPrimaryRoleFromList(roles);
  const parent = resolveParentAdminForSubordinate(user);
  const effWsId = resolveEffectiveWorkspaceId(user);
  const ws = appStore.workspaces[effWsId];
  const businessName =
    ws?.profile && typeof ws.profile.businessName === 'string'
      ? String(ws.profile.businessName)
      : undefined;

  let computedSubStatus = user.subscriptionStatus;
  if (
    computedSubStatus === 'active' &&
    !user.subscriptionPermanent &&
    user.subscriptionExpiresAt
  ) {
    const expMs = new Date(user.subscriptionExpiresAt).getTime();
    if (Number.isFinite(expMs) && expMs < Date.now()) {
      computedSubStatus = 'expired';
    }
  }

  const rememberedParentUuid =
    !roles.includes('super_admin') && !roles.includes('admin')
      ? getRememberedAdminSupabaseUuid(user.parentAdminEmail || parent?.email)
      : undefined;
  const resolvedParentId =
    parent && isUuidString(parent.id)
      ? parent.id
      : isUuidString(user.parentAdminId)
        ? user.parentAdminId
        : isUuidString(rememberedParentUuid)
          ? rememberedParentUuid
          : parent?.id || user.parentAdminId;
  const resolvedWorkspaceOwner =
    !roles.includes('super_admin') && !roles.includes('admin') && resolvedParentId
      ? resolvedParentId
      : user.id;

  return {
    id: user.id,
    email: user.email || '',
    username: user.username,
    displayName: user.displayName,
    whatsapp: user.whatsapp,
    role: primaryRole,
    roles,
    status: user.status,
    workspaceId: resolvedWorkspaceOwner,
    parentAdminId: resolvedParentId,
    parentAdminEmail: parent?.email || user.parentAdminEmail,
    parentAdminName: parent?.displayName,
    businessName,
    accessVersion: user.accessVersion ?? 1,
    createdAt: user.createdAt,
    approvedAt: user.approvedAt,
    firstLoginAt: user.firstLoginAt,
    lastLoginAt: user.lastLoginAt,
    subscriptionPlan: user.subscriptionPlan,
    subscriptionStatus: computedSubStatus,
    subscriptionExpiresAt: user.subscriptionExpiresAt ?? null,
    subscriptionPermanent: user.subscriptionPermanent,
    subscriptionPrice: user.subscriptionPrice,
    staffTags: user.staffTags,
    assignedArea: user.assignedArea,
    collectionFee: user.collectionFee,
    collectionFeeType: user.collectionFeeType,
  };
}

function appendLoginAudit(
  user: StoredUser,
  action: string,
  detail: string,
  deviceLabel: string
) {
  if (!Array.isArray(appStore.loginAudits)) {
    appStore.loginAudits = [];
  }
  const entry: LoginAuditRecord = {
    id: `AUD-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    userId: user.id,
    email: user.email || '',
    username: user.username,
    displayName: user.displayName,
    roles: getEffectiveRoles(user),
    action: action.slice(0, 120),
    detail: detail.slice(0, 350),
    deviceLabel: deviceLabel.slice(0, 120),
    timestamp: new Date().toISOString(),
  };
  appStore.loginAudits = [entry, ...appStore.loginAudits].slice(0, 350);
  return entry;
}

const appStore = loadStore();
if (!Array.isArray(appStore.loginAudits)) {
  appStore.loginAudits = [];
}
if (!appStore.adminUuidByEmail || typeof appStore.adminUuidByEmail !== 'object') {
  appStore.adminUuidByEmail = {};
}
// Seed adminUuidByEmail from any existing Admin/Super Admin user with a real Supabase UUID
for (const u of appStore.users) {
  if (isEligibleParentAdmin(u) && isUuidString(u.id) && u.email) {
    rememberAdminSupabaseUuid(u.email, u.id);
  }
}

// Ensure primary owner (Super Admin) email entry exists in RBAC directory without any hardcoded password
const hasSuperAdmin = appStore.users.some(
  (u) => u.email && u.email.toLowerCase() === SUPER_ADMIN_EMAIL
);
if (!hasSuperAdmin) {
  const rememberedOwnerUuid = getRememberedAdminSupabaseUuid(SUPER_ADMIN_EMAIL);
  const ownerId = rememberedOwnerUuid || `USR-OWNER-${Date.now()}`;
  const ownerWsId = `WS-${ownerId}`;
  const nowIso = new Date().toISOString();
  appStore.users.push({
    id: ownerId,
    email: SUPER_ADMIN_EMAIL,
    username: 'oraireng90',
    displayName: 'Pemilik Utama (Super Admin)',
    passwordHash: '',
    role: 'super_admin',
    roles: ['super_admin', 'admin', 'teknisi', 'kasir'],
    status: 'approved',
    workspaceId: ownerWsId,
    tokenVersion: 1,
    accessVersion: 1,
    createdAt: nowIso,
    approvedAt: nowIso,
  });
  appStore.workspaces[ownerWsId] = createEmptyWorkspace(ownerWsId, ownerId);
  saveStore(appStore);
}

// Migrate legacy placeholder Admin WA number, branding fields, and per-user cloud collections
let storeMigrated = false;
for (const u of appStore.users) {
  if (reconcileSubordinateWorkspaceBinding(u)) {
    storeMigrated = true;
  }
}
for (const ws of Object.values(appStore.workspaces)) {
  if (!ws || typeof ws !== 'object') continue;
  if (!Array.isArray(ws.remoteDevices)) {
    ws.remoteDevices = [];
    storeMigrated = true;
  }
  if (!Array.isArray(ws.activities)) {
    ws.activities = [];
    storeMigrated = true;
  }
  if (!Array.isArray(ws.pendingMutations)) {
    ws.pendingMutations = [];
    storeMigrated = true;
  }
  if (ws.profile && typeof ws.profile === 'object') {
    if (ws.profile.dueStartDay === undefined) {
      ws.profile.dueStartDay = 1;
      storeMigrated = true;
    }
    if (typeof ws.profile.businessName === 'string' && LEGACY_DEFAULT_BRAND_NAMES.has(ws.profile.businessName.trim().toLowerCase())) {
      ws.profile.businessName = '';
      storeMigrated = true;
    } else if (ws.profile.businessName === undefined) {
      ws.profile.businessName = '';
      storeMigrated = true;
    }
    if (typeof ws.profile.waBrandName === 'string' && LEGACY_DEFAULT_BRAND_NAMES.has(ws.profile.waBrandName.trim().toLowerCase())) {
      ws.profile.waBrandName = '';
      storeMigrated = true;
    } else if (ws.profile.waBrandName === undefined) {
      ws.profile.waBrandName = '';
      storeMigrated = true;
    }
    if (ws.profile.logoUrl === undefined || isLegacyDefaultLogoUrl(ws.profile.logoUrl)) {
      ws.profile.logoUrl = '';
      storeMigrated = true;
    }
    if (ws.profile.bankName === undefined) {
      ws.profile.bankName = '';
      storeMigrated = true;
    }
    if (ws.profile.bankAccountNumber === undefined) {
      ws.profile.bankAccountNumber = '';
      storeMigrated = true;
    }
    if (ws.profile.bankAccountHolder === undefined) {
      ws.profile.bankAccountHolder = '';
      storeMigrated = true;
    }
    if (ws.profile.qrisUrl === undefined) {
      ws.profile.qrisUrl = '';
      storeMigrated = true;
    }
    const isEmptyWs = isWorkspaceEffectivelyEmpty(ws);
    const cleanBName = typeof ws.profile.businessName === 'string' ? ws.profile.businessName.trim().toLowerCase() : '';
    const cleanLogo = typeof ws.profile.logoUrl === 'string' ? ws.profile.logoUrl.trim().toLowerCase().split('?')[0] : '';
    if (isEmptyWs && (cleanBName === 'abrizam billing' || cleanBName === 'abrizam.net')) {
      ws.profile.businessName = '';
      storeMigrated = true;
    }
    if (isEmptyWs && cleanLogo === '/abrizam-billing-logo.png') {
      ws.profile.logoUrl = '';
      storeMigrated = true;
    }
    if (isEmptyWs && typeof ws.profile.adminWa === 'string' && ws.profile.adminWa.trim() === PLATFORM_ADMIN_WA) {
      ws.profile.adminWa = '';
      storeMigrated = true;
    }
    if (
      isEmptyWs &&
      typeof ws.profile.bankName === 'string' &&
      ws.profile.bankName.trim().toUpperCase() === 'BRI' &&
      !String(ws.profile.bankAccountNumber || '').trim()
    ) {
      ws.profile.bankName = '';
      storeMigrated = true;
    }
  }
}
if (storeMigrated) {
  saveStore(appStore);
}

// Bootstrap initial local Admin only when ADMIN_PASSCODE is explicitly configured in environment
const envAdminPass = (process.env.ADMIN_PASSCODE || '').trim();
const envAdminUser = (process.env.ADMIN_USERNAME || 'abrizam').trim();
if (!appStore.users.some((u) => u.role === 'admin' && u.passwordHash)) {
  if (envAdminPass && envAdminPass !== 'MY_ADMIN_PASSCODE') {
    const adminId = `USR-ADMIN-${Date.now()}`;
    const wsId = `WS-${adminId}`;
    const nowIso = new Date().toISOString();
    const initialUsername =
      envAdminUser === 'MY_ADMIN_USERNAME' || !envAdminUser ? 'abrizam' : envAdminUser;
    appStore.users.push({
      id: adminId,
      username: initialUsername,
      displayName: 'Admin',
      role: 'admin',
      roles: ['admin'],
      status: 'approved',
      passwordHash: hashPassword(envAdminPass),
      workspaceId: wsId,
      tokenVersion: 1,
      accessVersion: 1,
      createdAt: nowIso,
      approvedAt: nowIso,
    });
    appStore.workspaces[wsId] = createEmptyWorkspace(wsId, adminId);
    saveStore(appStore);
  } else {
    console.warn(
      '[Auth] ADMIN_PASSCODE belum diset; tidak ada akun admin dengan password cadangan yang dibuat. Atur ADMIN_PASSCODE di environment server sebelum menjalankan /api/auth/setup-admin.'
    );
  }
}

function appendUserActivity(
  user: StoredUser,
  entry: Omit<ActivityRecord, 'id' | 'username' | 'timestamp'>
) {
  if (!appStore.workspaces[user.workspaceId]) {
    appStore.workspaces[user.workspaceId] = createEmptyWorkspace(user.workspaceId, user.id);
  }
  const ws = appStore.workspaces[user.workspaceId];
  if (!Array.isArray(ws.activities)) {
    ws.activities = [];
  }
  const record: ActivityRecord = {
    id: `ACT-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    username: user.username,
    action: String(entry.action || '').slice(0, 140),
    detail: String(entry.detail || '').slice(0, 500),
    category: entry.category,
    deviceLabel: String(entry.deviceLabel || 'Web Browser').slice(0, 120),
    timestamp: new Date().toISOString(),
  };
  ws.activities = [record, ...ws.activities].slice(0, 250);
  touchWorkspaceVersion(ws, record.timestamp);
  return record;
}

function detectDeviceLabel(req: express.Request, clientLabel?: string): string {
  const cleanClient = String(clientLabel || '').trim();
  if (cleanClient) return cleanClient.slice(0, 120);
  const ua = String(req.headers['user-agent'] || '');
  if (/android/i.test(ua)) return 'Android / Mobile Browser';
  if (/iphone|ipad/i.test(ua)) return 'iOS / Safari';
  if (/windows|macintosh|linux/i.test(ua)) return 'Desktop / Browser';
  return 'Perangkat Lain';
}

/* ================= MIKROTIK CLIENT & TELEMETRY ================= */

interface RouterCredentials {
  address?: string;
  host?: string;
  port?: number;
  username: string;
  password: string;
  mode?: 'auto' | 'api' | 'api-ssl' | 'rest-http' | 'rest-https' | 'winbox';
  isolirProfile?: string;
}

interface RouterOsSentence {
  type: string;
  attrs: Record<string, string>;
}

interface TrafficSnapshot {
  timestamp: number;
  ifaces: Record<string, { rx: number; tx: number }>;
  pppoe: Record<string, { down: number; up: number }>;
}

const previousTrafficSnapshots = new Map<string, TrafficSnapshot>();

function parseHostAndPort(creds: RouterCredentials): { host: string; port: number } {
  const raw = (creds.address || creds.host || '').trim();
  if (!raw) {
    return { host: '', port: Number(creds.port) || 8728 };
  }

  const noProto = raw.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const lastColon = noProto.lastIndexOf(':');
  if (lastColon > 0 && !noProto.includes(']')) {
    const maybePort = Number(noProto.slice(lastColon + 1));
    if (!Number.isNaN(maybePort) && maybePort > 0 && maybePort <= 65535) {
      return {
        host: noProto.slice(0, lastColon).trim(),
        port: maybePort,
      };
    }
  }

  return {
    host: noProto,
    port: Number(creds.port) || 8728,
  };
}

function getRouterKey(host: string, port: number, workspaceId?: string): string {
  const wsPrefix = workspaceId ? `${workspaceId.trim()}::` : '';
  return `${wsPrefix}${host.trim().toLowerCase()}:${port}`;
}

function encodeWord(word: string): Buffer {
  const payload = Buffer.from(word, 'utf8');
  const len = payload.length;
  let header: Buffer;

  if (len < 0x80) {
    header = Buffer.from([len]);
  } else if (len < 0x4000) {
    const v = len | 0x8000;
    header = Buffer.from([(v >> 8) & 0xff, v & 0xff]);
  } else if (len < 0x200000) {
    const v = len | 0xc00000;
    header = Buffer.from([(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);
  } else if (len < 0x10000000) {
    const v = len | 0xe0000000;
    header = Buffer.from([
      (v >>> 24) & 0xff,
      (v >>> 16) & 0xff,
      (v >>> 8) & 0xff,
      v & 0xff,
    ]);
  } else {
    header = Buffer.from([
      0xf0,
      (len >>> 24) & 0xff,
      (len >>> 16) & 0xff,
      (len >>> 8) & 0xff,
      len & 0xff,
    ]);
  }

  return Buffer.concat([header, payload]);
}

function encodeSentence(words: string[]): Buffer {
  return Buffer.concat([...words.map(encodeWord), Buffer.from([0x00])]);
}

function decodeLength(buf: Buffer, offset: number): { length: number; bytesRead: number } | null {
  if (offset >= buf.length) return null;
  const b0 = buf[offset];

  if ((b0 & 0x80) === 0) {
    return { length: b0, bytesRead: 1 };
  }
  if ((b0 & 0xc0) === 0x80) {
    if (offset + 1 >= buf.length) return null;
    return { length: ((b0 & 0x3f) << 8) + buf[offset + 1], bytesRead: 2 };
  }
  if ((b0 & 0xe0) === 0xc0) {
    if (offset + 2 >= buf.length) return null;
    return {
      length: ((b0 & 0x1f) << 16) + (buf[offset + 1] << 8) + buf[offset + 2],
      bytesRead: 3,
    };
  }
  if ((b0 & 0xf0) === 0xe0) {
    if (offset + 3 >= buf.length) return null;
    return {
      length:
        ((b0 & 0x0f) << 24) +
        (buf[offset + 1] << 16) +
        (buf[offset + 2] << 8) +
        buf[offset + 3],
      bytesRead: 4,
    };
  }
  if (offset + 4 >= buf.length) return null;
  return {
    length:
      (buf[offset + 1] << 24) +
      (buf[offset + 2] << 16) +
      (buf[offset + 3] << 8) +
      buf[offset + 4],
    bytesRead: 5,
  };
}

function checkTcpPort(host: string, port: number, timeoutMs = 2500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let done = false;
    const finish = (open: boolean) => {
      if (!done) {
        done = true;
        socket.destroy();
        resolve(open);
      }
    };
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish(true));
    socket.on('timeout', () => finish(false));
    socket.on('error', () => finish(false));
  });
}

interface MikrotikAttemptDiag {
  mode: string;
  host: string;
  port: number;
  protocol: string;
  httpStatus?: number | null;
  rawError: string;
  durationMs: number;
}

class MikrotikDiagnosticError extends Error {
  httpStatus: number | null;
  diagnostics?: Record<string, unknown>;
  winboxReachable?: boolean;
  probe?: Record<string, boolean>;

  constructor(
    message: string,
    opts?: {
      httpStatus?: number | null;
      diagnostics?: Record<string, unknown>;
      winboxReachable?: boolean;
      probe?: Record<string, boolean>;
    }
  ) {
    super(message);
    this.httpStatus = opts?.httpStatus ?? null;
    this.diagnostics = opts?.diagnostics;
    this.winboxReachable = opts?.winboxReachable;
    this.probe = opts?.probe;
  }
}

class RouterOsApiClient {
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer = Buffer.alloc(0);
  private pendingSentences: RouterOsSentence[] = [];
  private currentWords: string[] = [];
  private waiters: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];
  private cmdChain: Promise<unknown> = Promise.resolve();

  async connect(host: string, port: number, useTls: boolean, timeoutMs = 5500): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.close();
          reject(new Error(`Timeout koneksi TCP ke ${host}:${port} (${timeoutMs}ms)`));
        }
      }, timeoutMs);

      const onConnect = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (sock instanceof net.Socket) {
            sock.setKeepAlive(true, 10_000);
            sock.setNoDelay(true);
            sock.setTimeout(12_000);
          }
          resolve();
        }
      };

      const sock = useTls
        ? tls.connect({ host, port, rejectUnauthorized: false }, onConnect)
        : net.connect({ host, port }, onConnect);

      this.socket = sock;

      sock.on('data', (chunk: Buffer) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        this.parseBuffer();
      });

      sock.on('timeout', () => {
        const timeoutErr = new Error(`Koneksi socket ke ${host}:${port} idle timeout`);
        this.rejectAllWaiters(timeoutErr);
        this.close();
      });

      sock.on('error', (err) => {
        const errorObj = err instanceof Error ? err : new Error(String(err));
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(errorObj);
        }
        this.rejectAllWaiters(errorObj);
      });

      sock.on('close', () => {
        const closeErr = new Error(`Koneksi ke ${host}:${port} ditutup oleh router`);
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(closeErr);
        }
        this.rejectAllWaiters(closeErr);
      });
    });
  }

  private rejectAllWaiters(err: Error) {
    while (this.waiters.length > 0) {
      const w = this.waiters.shift();
      w?.reject(err);
    }
  }

  private parseBuffer() {
    let offset = 0;
    while (offset < this.buffer.length) {
      const lenInfo = decodeLength(this.buffer, offset);
      if (!lenInfo) break;
      const wordEnd = offset + lenInfo.bytesRead + lenInfo.length;
      if (wordEnd > this.buffer.length) break;

      const word = this.buffer
        .subarray(offset + lenInfo.bytesRead, wordEnd)
        .toString('utf8');
      offset = wordEnd;

      if (word === '') {
        if (this.currentWords.length > 0) {
          const [type, ...rest] = this.currentWords;
          const attrs: Record<string, string> = {};
          for (const attr of rest) {
            if (attr.startsWith('=')) {
              const eqIdx = attr.indexOf('=', 1);
              if (eqIdx > 0) {
                attrs[attr.slice(1, eqIdx)] = attr.slice(eqIdx + 1);
              }
            }
          }
          this.pendingSentences.push({ type, attrs });
          this.currentWords = [];
          const w = this.waiters.shift();
          if (w) w.resolve();
        }
      } else {
        this.currentWords.push(word);
      }
    }

    if (offset > 0) {
      this.buffer = this.buffer.subarray(offset);
    }
  }

  private async nextSentence(timeoutMs = 7500): Promise<RouterOsSentence> {
    if (this.pendingSentences.length > 0) {
      return this.pendingSentences.shift()!;
    }
    return await new Promise<RouterOsSentence>((resolve, reject) => {
      const waiterEntry = {
        resolve: () => {
          clearTimeout(timer);
          const s = this.pendingSentences.shift();
          if (s) resolve(s);
          else reject(new Error('Respons RouterOS kosong'));
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          reject(err);
        },
      };

      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(waiterEntry);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error('RouterOS tidak merespons tepat waktu (timeout membaca kalimat API)'));
      }, timeoutMs);

      this.waiters.push(waiterEntry);
    });
  }

  private async executeCommandInternal(words: string[], timeoutMs = 7500): Promise<RouterOsSentence[]> {
    if (!this.socket || this.socket.destroyed) {
      throw new Error('Koneksi ke MikroTik terputus');
    }
    this.socket.write(encodeSentence(words));
    const results: RouterOsSentence[] = [];
    while (true) {
      const sentence = await this.nextSentence(timeoutMs);
      if (sentence.type === '!done') {
        results.push(sentence);
        break;
      }
      if (sentence.type === '!trap' || sentence.type === '!fatal') {
        const msg = sentence.attrs.message || 'Perintah ditolak oleh MikroTik';
        throw new Error(msg);
      }
      results.push(sentence);
    }
    return results;
  }

  async command(words: string[], timeoutMs = 7500): Promise<RouterOsSentence[]> {
    const run = this.cmdChain.then(() => this.executeCommandInternal(words, timeoutMs));
    this.cmdChain = run.catch(() => undefined);
    return await run;
  }

  async login(username: string, password: string): Promise<void> {
    const cleanUser = String(username || '').trim();
    const cleanPass = String(password ?? '');
    const res = await this.command(['/login', `=name=${cleanUser}`, `=password=${cleanPass}`]);
    const done = res.find((r) => r.type === '!done');
    if (done?.attrs.ret) {
      const challenge = Buffer.from(done.attrs.ret, 'hex');
      const md5 = crypto
        .createHash('md5')
        .update(Buffer.concat([Buffer.from([0x00]), Buffer.from(cleanPass, 'utf8'), challenge]))
        .digest('hex');
      await this.command(['/login', `=name=${cleanUser}`, `=response=00${md5}`]);
    }
  }

  close() {
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
    }
    this.socket = null;
  }
}

async function fetchRestApi(
  host: string,
  port: number,
  useHttps: boolean,
  username: string,
  password: string,
  endpoint: string,
  method = 'GET',
  body?: unknown
) {
  const protocol = useHttps ? 'https' : 'http';
  const effectivePort = port || (useHttps ? 443 : 80);
  const pathUrl = `/rest${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const auth = Buffer.from(`${username}:${password ?? ''}`).toString('base64');
  const payload = body !== undefined ? JSON.stringify(body) : undefined;

  return await new Promise<unknown>((resolve, reject) => {
    const transport = useHttps ? https : http;
    const headers: Record<string, string | number> = {
      Authorization: `Basic ${auth}`,
      Accept: 'application/json',
      'User-Agent': 'AbrizamBilling/2.0',
    };
    if (payload !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload, 'utf8');
    }

    const req = transport.request(
      {
        host,
        port: effectivePort,
        path: pathUrl,
        method,
        headers,
        timeout: 5000,
        ...(useHttps ? { rejectUnauthorized: false } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const rawText = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            let parsedErr = rawText.trim();
            try {
              const j = JSON.parse(rawText) as { detail?: string; message?: string; error?: unknown };
              parsedErr = String(j.detail || j.message || j.error || rawText).trim();
            } catch {
              // keep rawText
            }
            reject(
              new MikrotikDiagnosticError(
                `HTTP ${status} (${protocol}://${host}:${effectivePort}${pathUrl}): ${parsedErr || res.statusMessage || 'Gagal REST API'}`,
                {
                  httpStatus: status,
                  diagnostics: {
                    timestamp: new Date().toISOString(),
                    host,
                    port: effectivePort,
                    mode: useHttps ? 'rest-https' : 'rest-http',
                    username,
                    httpStatus: status,
                    rawError: parsedErr || res.statusMessage || `HTTP ${status}`,
                    responsePreview: rawText.slice(0, 400),
                  },
                }
              )
            );
            return;
          }

          if (!rawText.trim()) {
            resolve(null);
            return;
          }
          try {
            resolve(JSON.parse(rawText));
          } catch {
            reject(
              new MikrotikDiagnosticError(
                `Respons dari ${protocol}://${host}:${effectivePort}${pathUrl} bukan JSON valid (HTTP ${status})`,
                {
                  httpStatus: status,
                  diagnostics: {
                    timestamp: new Date().toISOString(),
                    host,
                    port: effectivePort,
                    mode: useHttps ? 'rest-https' : 'rest-http',
                    username,
                    httpStatus: status,
                    rawError: 'Invalid JSON response from RouterOS REST endpoint',
                    responsePreview: rawText.slice(0, 400),
                  },
                }
              )
            );
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(
        new MikrotikDiagnosticError(
          `Timeout ${protocol.toUpperCase()} ke ${host}:${effectivePort}${pathUrl} (5000ms)`,
          {
            httpStatus: 504,
            diagnostics: {
              timestamp: new Date().toISOString(),
              host,
              port: effectivePort,
              mode: useHttps ? 'rest-https' : 'rest-http',
              username,
              httpStatus: 504,
              rawError: `Request timeout after 5000ms`,
            },
          }
        )
      );
    });

    req.on('error', (err) => {
      if (err instanceof MikrotikDiagnosticError) {
        reject(err);
        return;
      }
      reject(
        new MikrotikDiagnosticError(
          `Koneksi ${protocol.toUpperCase()} ke ${host}:${effectivePort} gagal: ${err.message}`,
          {
            httpStatus: null,
            diagnostics: {
              timestamp: new Date().toISOString(),
              host,
              port: effectivePort,
              mode: useHttps ? 'rest-https' : 'rest-http',
              username,
              httpStatus: null,
              rawError: err.message,
            },
          }
        )
      );
    });

    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

function compareRemoteIp(a?: string, b?: string): number {
  const cleanA = (a || '').trim().split('/')[0];
  const cleanB = (b || '').trim().split('/')[0];
  if (!cleanA && !cleanB) return 0;
  if (!cleanA) return 1;
  if (!cleanB) return -1;

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const mA = cleanA.match(ipv4);
  const mB = cleanB.match(ipv4);
  if (mA && mB) {
    for (let i = 1; i <= 4; i++) {
      const diff = Number(mA[i]) - Number(mB[i]);
      if (diff !== 0) return diff;
    }
    return 0;
  }
  return cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: 'base' });
}

function parseQueueBytes(bytesStr?: string): { up: number; down: number } {
  if (!bytesStr || !bytesStr.includes('/')) return { up: 0, down: 0 };
  const [upStr, downStr] = bytesStr.split('/');
  return {
    up: Number(upStr) || 0,
    down: Number(downStr) || 0,
  };
}

function normalizePppoeIfaceName(ifaceName: string): string {
  const trimmed = ifaceName.trim();
  if (trimmed.startsWith('<pppoe-') && trimmed.endsWith('>')) {
    return trimmed.slice(7, -1).toLowerCase();
  }
  return trimmed.toLowerCase();
}

function formatFreeStorageLabel(freeBytes: number): string {
  if (freeBytes <= 0) return 'sisa 0 MB';
  const gb = 1024 * 1024 * 1024;
  const mb = 1024 * 1024;
  if (freeBytes >= gb) {
    return `sisa ${Math.round(freeBytes / gb)} GB`;
  }
  return `sisa ${Math.round(freeBytes / mb)} MB`;
}

function recordTrafficPoint(routerKey: string, downloadMbps: number, uploadMbps: number): TrafficPoint[] {
  const existing = appStore.trafficHistory[routerKey] || [];
  const now = Date.now();
  const last = existing[existing.length - 1];
  const lastMs = last ? new Date(last.timestamp).getTime() : 0;

  if (!last || now - lastMs >= 15_000) {
    const point: TrafficPoint = {
      timestamp: new Date(now).toISOString(),
      downloadMbps: Number(downloadMbps.toFixed(2)),
      uploadMbps: Number(uploadMbps.toFixed(2)),
    };
    const next = [...existing, point].slice(-2500);
    appStore.trafficHistory[routerKey] = next;
    saveStore(appStore);
    return next;
  }
  return existing;
}

function buildTelemetryAndTraffic(
  routerKey: string,
  rawInterfaces: Array<{
    name: string;
    type: string;
    running: boolean;
    disabled: boolean;
    rxBytes: number;
    txBytes: number;
    comment?: string;
    rxBpsDirect?: number;
    txBpsDirect?: number;
  }>,
  secretItems: Array<{
    id: string;
    name: string;
    profile: string;
    disabled: boolean;
    isIsolir: boolean;
    online: boolean;
    address: string;
    remoteAddress: string;
    routes: string;
    uptime: string;
    lastLoggedOut?: string;
    callerId: string;
    downloadBytes: number;
    uploadBytes: number;
    totalBytes: number;
  }>,
  detectedIspIfaceName?: string
) {
  const now = Date.now();
  const prev = previousTrafficSnapshots.get(routerKey);
  const deltaSec = prev ? (now - prev.timestamp) / 1000 : 0;
  const validDelta = deltaSec >= 0.5 && deltaSec <= 300;

  const nextIfaceSnap: Record<string, { rx: number; tx: number }> = {};
  const interfaces = rawInterfaces
    .filter((i) => !i.name.startsWith('<pppoe-'))
    .map((iface) => {
      nextIfaceSnap[iface.name] = { rx: iface.rxBytes, tx: iface.txBytes };
      let rxMbps = 0;
      let txMbps = 0;
      if (typeof iface.rxBpsDirect === 'number' || typeof iface.txBpsDirect === 'number') {
        rxMbps = Number((((iface.rxBpsDirect || 0)) / 1_000_000).toFixed(2));
        txMbps = Number((((iface.txBpsDirect || 0)) / 1_000_000).toFixed(2));
      } else if (validDelta && prev?.ifaces[iface.name]) {
        const dRx = iface.rxBytes - prev.ifaces[iface.name].rx;
        const dTx = iface.txBytes - prev.ifaces[iface.name].tx;
        if (dRx >= 0) rxMbps = Number(((dRx * 8) / deltaSec / 1_000_000).toFixed(2));
        if (dTx >= 0) txMbps = Number(((dTx * 8) / deltaSec / 1_000_000).toFixed(2));
      }
      return {
        name: iface.name,
        type: iface.type,
        running: iface.running,
        disabled: iface.disabled,
        rxBytes: iface.rxBytes,
        txBytes: iface.txBytes,
        rxMbps,
        txMbps,
        comment: iface.comment,
      };
    });

  const nextPppoeSnap: Record<string, { down: number; up: number }> = {};
  let sumPppoeDownMbps = 0;
  let sumPppoeUpMbps = 0;

  const secretsWithRate = secretItems.map((sec) => {
    nextPppoeSnap[sec.name] = { down: sec.downloadBytes, up: sec.uploadBytes };
    let downloadMbps = 0;
    let uploadMbps = 0;
    if (validDelta && prev?.pppoe[sec.name]) {
      const dDown = sec.downloadBytes - prev.pppoe[sec.name].down;
      const dUp = sec.uploadBytes - prev.pppoe[sec.name].up;
      if (dDown >= 0) downloadMbps = Number(((dDown * 8) / deltaSec / 1_000_000).toFixed(2));
      if (dUp >= 0) uploadMbps = Number(((dUp * 8) / deltaSec / 1_000_000).toFixed(2));
    }
    sumPppoeDownMbps += downloadMbps;
    sumPppoeUpMbps += uploadMbps;
    return {
      ...sec,
      downloadMbps,
      uploadMbps,
    };
  });

  previousTrafficSnapshots.set(routerKey, {
    timestamp: now,
    ifaces: nextIfaceSnap,
    pppoe: nextPppoeSnap,
  });

  const ispIface =
    (detectedIspIfaceName && interfaces.find((i) => i.name === detectedIspIfaceName)) ||
    interfaces.find((i) => i.running && !i.disabled && /wan|isp|indihome|biznet|ether1|sfp/i.test(`${i.name} ${i.comment || ''}`)) ||
    interfaces.find((i) => i.running && !i.disabled && i.type === 'pppoe-out');

  const ispDownloadMbps =
    ispIface && (ispIface.rxMbps > 0 || ispIface.txMbps > 0)
      ? ispIface.rxMbps
      : Number(sumPppoeDownMbps.toFixed(2));
  const ispUploadMbps =
    ispIface && (ispIface.rxMbps > 0 || ispIface.txMbps > 0)
      ? ispIface.txMbps
      : Number(sumPppoeUpMbps.toFixed(2));

  const trafficHistory = recordTrafficPoint(routerKey, ispDownloadMbps, ispUploadMbps);

  return {
    interfaces,
    secrets: secretsWithRate,
    ispInterfaceName: ispIface?.name || '',
    ispDownloadMbps,
    ispUploadMbps,
    trafficHistory,
  };
}

function isIsolirProfileName(profileName: string | undefined, isolirProfile: string): boolean {
  const norm = String(profileName || '').trim().toLowerCase();
  const iso = String(isolirProfile || 'isolir').trim().toLowerCase();
  if (!norm) return false;
  return norm === iso || norm === 'isolir' || norm.includes('isolir');
}

async function syncViaRest(
  host: string,
  port: number,
  useHttps: boolean,
  creds: RouterCredentials,
  workspaceId?: string
) {
  const [secrets, active, resource, health, interfaces, queues, dhcpClients] = await Promise.all([
    fetchRestApi(host, port, useHttps, creds.username, creds.password, '/ppp/secret'),
    fetchRestApi(host, port, useHttps, creds.username, creds.password, '/ppp/active'),
    fetchRestApi(host, port, useHttps, creds.username, creds.password, '/system/resource').catch(() => null),
    fetchRestApi(host, port, useHttps, creds.username, creds.password, '/system/health').catch(() => []),
    fetchRestApi(host, port, useHttps, creds.username, creds.password, '/interface').catch(() => []),
    fetchRestApi(host, port, useHttps, creds.username, creds.password, '/queue/simple').catch(() => []),
    fetchRestApi(host, port, useHttps, creds.username, creds.password, '/ip/dhcp-client').catch(() => []),
  ]);

  const activeMap = new Map<string, Record<string, string>>();
  if (Array.isArray(active)) {
    for (const a of active) {
      const aName = String(a?.name || '').trim().toLowerCase();
      if (aName) activeMap.set(aName, a);
    }
  }

  const ifaceMap = new Map<string, { tx: number; rx: number }>();
  const rawInterfaces: Array<{
    name: string;
    type: string;
    running: boolean;
    disabled: boolean;
    rxBytes: number;
    txBytes: number;
    comment?: string;
  }> = [];

  if (Array.isArray(interfaces)) {
    for (const iface of interfaces) {
      const iName = String(iface?.name || '');
      const rxBytes = Number(iface['rx-byte']) || 0;
      const txBytes = Number(iface['tx-byte']) || 0;
      if (iface?.type === 'pppoe-in' || iName.startsWith('<pppoe-')) {
        ifaceMap.set(normalizePppoeIfaceName(iName), { tx: txBytes, rx: rxBytes });
      } else if (iName) {
        rawInterfaces.push({
          name: iName,
          type: String(iface.type || 'ether'),
          running: iface.running === 'true' || iface.running === true,
          disabled: iface.disabled === 'true' || iface.disabled === true,
          rxBytes,
          txBytes,
          comment: iface.comment ? String(iface.comment) : undefined,
        });
      }
    }
  }

  const queueByName = new Map<string, { up: number; down: number }>();
  const queueByIp = new Map<string, { up: number; down: number }>();
  if (Array.isArray(queues)) {
    for (const q of queues) {
      const parsed = parseQueueBytes(String(q?.bytes || ''));
      if (q?.name) queueByName.set(normalizePppoeIfaceName(String(q.name)), parsed);
      if (q?.target) {
        const ip = String(q.target).split(',')[0].split('/')[0].trim();
        if (ip) queueByIp.set(ip, parsed);
      }
    }
  }

  const resObj = Array.isArray(resource) ? resource[0] : resource;
  const cpuLoad = resObj && resObj['cpu-load'] !== undefined ? Number(resObj['cpu-load']) : undefined;
  const routerUptime = resObj?.uptime ? String(resObj.uptime) : undefined;
  const boardName = resObj?.['board-name'] ? String(resObj['board-name']) : undefined;
  const routerVersion = resObj?.version ? String(resObj.version) : undefined;

  const totalMem = Number(resObj?.['total-memory'] || 0);
  const freeMem = Number(resObj?.['free-memory'] || 0);
  const ramPercent = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : undefined;

  const totalHdd = Number(resObj?.['total-hdd-space'] || 0);
  const freeHdd = Number(resObj?.['free-hdd-space'] || 0);
  const storagePercent = totalHdd > 0 ? Math.round(((totalHdd - freeHdd) / totalHdd) * 100) : undefined;
  const freeStorageText = totalHdd > 0 ? formatFreeStorageLabel(freeHdd) : undefined;

  let temperatureC: number | null = null;
  if (Array.isArray(health)) {
    const tempItem = health.find(
      (h) => String(h?.name || '').toLowerCase().includes('temp') || h?.temperature !== undefined
    );
    if (tempItem) {
      const val = Number(tempItem.value ?? tempItem.temperature);
      if (!Number.isNaN(val)) temperatureC = val;
    }
  }

  let detectedIspIfaceName: string | undefined;
  if (Array.isArray(dhcpClients)) {
    const bound = dhcpClients.find(
      (d) => d.disabled !== 'true' && d.disabled !== true && d.interface
    );
    if (bound?.interface) detectedIspIfaceName = String(bound.interface);
  }

  const secretList = Array.isArray(secrets) ? secrets : [];
  const seenSecretNames = new Set<string>();
  const items = secretList
    .map((s) => {
      const name = String(s.name || '').trim();
      if (name) seenSecretNames.add(name.toLowerCase());
      const act = activeMap.get(name.toLowerCase());
      const disabled = s.disabled === 'true' || s.disabled === true;
      const profile = String(s.profile || '').trim();
      const isIsolir = isIsolirProfileName(profile, creds.isolirProfile || 'isolir');
      const remoteAddress = String(s['remote-address'] || '').trim();
      const activeAddress = act?.address ? String(act.address).trim() : '';
      const effectiveIp = remoteAddress || activeAddress;

      const ifaceStats = ifaceMap.get(name.toLowerCase());
      const qStats =
        queueByName.get(name.toLowerCase()) ||
        (effectiveIp ? queueByIp.get(effectiveIp.split('/')[0]) : undefined);

      const downloadBytes =
        (ifaceStats ? ifaceStats.tx : 0) ||
        Number(act?.['bytes-out'] || 0) ||
        (qStats ? qStats.down : 0) ||
        0;
      const uploadBytes =
        (ifaceStats ? ifaceStats.rx : 0) ||
        Number(act?.['bytes-in'] || 0) ||
        (qStats ? qStats.up : 0) ||
        0;

      return {
        id: String(s['.id'] || name),
        name,
        profile,
        disabled,
        isIsolir,
        online: Boolean(act),
        address: activeAddress || remoteAddress,
        remoteAddress: effectiveIp,
        routes: String(s.routes || '').trim(),
        uptime: act?.uptime ? String(act.uptime) : '',
        lastLoggedOut: String(s['last-logged-out'] || '').trim() || undefined,
        callerId: String(s['caller-id'] || act?.['caller-id'] || '').trim(),
        downloadBytes,
        uploadBytes,
        totalBytes: downloadBytes + uploadBytes,
      };
    });

  // Include active /ppp/active sessions not present in /ppp/secret (e.g., dynamic/RADIUS sessions)
  for (const [actKey, act] of activeMap.entries()) {
    if (seenSecretNames.has(actKey)) continue;
    const name = String(act?.name || actKey).trim();
    const profile = String(act?.profile || '').trim();
    const isIsolir = isIsolirProfileName(profile, creds.isolirProfile || 'isolir');
    const activeAddress = act?.address ? String(act.address).trim() : '';
    const ifaceStats = ifaceMap.get(actKey);
    const qStats =
      queueByName.get(actKey) ||
      (activeAddress ? queueByIp.get(activeAddress.split('/')[0]) : undefined);
    const downloadBytes =
      (ifaceStats ? ifaceStats.tx : 0) ||
      Number(act?.['bytes-out'] || 0) ||
      (qStats ? qStats.down : 0) ||
      0;
    const uploadBytes =
      (ifaceStats ? ifaceStats.rx : 0) ||
      Number(act?.['bytes-in'] || 0) ||
      (qStats ? qStats.up : 0) ||
      0;
    items.push({
      id: String(act?.['.id'] || `active-${name}`),
      name,
      profile,
      disabled: false,
      isIsolir,
      online: true,
      address: activeAddress,
      remoteAddress: activeAddress,
      routes: '',
      uptime: act?.uptime ? String(act.uptime) : '',
      lastLoggedOut: undefined,
      callerId: String(act?.['caller-id'] || '').trim(),
      downloadBytes,
      uploadBytes,
      totalBytes: downloadBytes + uploadBytes,
    });
  }

  items.sort((a, b) => {
    const ipDiff = compareRemoteIp(a.remoteAddress || a.address, b.remoteAddress || b.address);
    return ipDiff !== 0 ? ipDiff : a.name.localeCompare(b.name);
  });

  const routerKey = getRouterKey(host, port, workspaceId);
  const telemetry = buildTelemetryAndTraffic(routerKey, rawInterfaces, items, detectedIspIfaceName);

  const activeCount = items.filter((i) => !i.isIsolir && i.online).length;
  const isolirCount = items.filter((i) => i.isIsolir).length;
  const nonActiveCount = items.filter((i) => !i.isIsolir && !i.online).length;

  return {
    routerIdentity: host,
    routerVersion,
    cpuLoad,
    ramPercent,
    storagePercent,
    freeStorageText,
    temperatureC,
    routerUptime,
    boardName,
    secrets: telemetry.secrets,
    interfaces: telemetry.interfaces,
    ispInterfaceName: telemetry.ispInterfaceName,
    ispDownloadMbps: telemetry.ispDownloadMbps,
    ispUploadMbps: telemetry.ispUploadMbps,
    trafficHistory: telemetry.trafficHistory,
    totalSecrets: items.length,
    onlineCount: items.filter((i) => i.online).length,
    activeCount,
    nonActiveCount,
    isolirCount,
    detectedProtocol: useHttps ? 'rest-https' : 'rest-http',
    detectedPort: port,
  };
}

async function syncViaBinaryApi(
  host: string,
  port: number,
  useTls: boolean,
  creds: RouterCredentials,
  workspaceId?: string
) {
  const client = new RouterOsApiClient();
  try {
    await client.connect(host, port, useTls, 5500);
    await client.login(creds.username, creds.password);

    const identityRes = await client.command(['/system/identity/print'], 6000);
    const resourceRes = await client.command(['/system/resource/print'], 6000).catch(() => []);
    const healthRes = await client.command(['/system/health/print'], 5000).catch(() => []);
    const secretRes = await client
      .command(
        [
          '/ppp/secret/print',
          '=.proplist=.id,name,profile,disabled,remote-address,routes,caller-id,last-logged-out',
        ],
        9000
      )
      .catch(() =>
        client.command(
          ['/ppp/secret/print', '=.proplist=.id,name,profile,disabled,remote-address,routes,caller-id'],
          9000
        )
      );
    const activeRes = await client.command(
      ['/ppp/active/print', '=.proplist=name,address,uptime,caller-id,bytes-in,bytes-out'],
      9000
    );
    const ifaceRes = await client
      .command(['/interface/print', '=.proplist=name,type,running,disabled,rx-byte,tx-byte,comment'], 7000)
      .catch(() => []);
    const queueRes = await client
      .command(['/queue/simple/print', '=.proplist=name,target,bytes'], 6000)
      .catch(() => []);
    const dhcpClientRes = await client.command(['/ip/dhcp-client/print'], 5000).catch(() => []);

    const identity = identityRes.find((r) => r.type === '!re')?.attrs.name || host;
    const resAttrs = resourceRes.find((r) => r.type === '!re')?.attrs;
    const cpuLoad =
      resAttrs && resAttrs['cpu-load'] !== undefined ? Number(resAttrs['cpu-load']) : undefined;
    const routerUptime = resAttrs?.uptime || undefined;
    const boardName = resAttrs?.['board-name'] || undefined;
    const routerVersion = resAttrs?.version || undefined;

    const totalMem = Number(resAttrs?.['total-memory'] || 0);
    const freeMem = Number(resAttrs?.['free-memory'] || 0);
    const ramPercent = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : undefined;

    const totalHdd = Number(resAttrs?.['total-hdd-space'] || 0);
    const freeHdd = Number(resAttrs?.['free-hdd-space'] || 0);
    const storagePercent = totalHdd > 0 ? Math.round(((totalHdd - freeHdd) / totalHdd) * 100) : undefined;
    const freeStorageText = totalHdd > 0 ? formatFreeStorageLabel(freeHdd) : undefined;

    let temperatureC: number | null = null;
    for (const row of healthRes) {
      if (row.type !== '!re') continue;
      if (row.attrs.temperature !== undefined) {
        const t = Number(row.attrs.temperature);
        if (!Number.isNaN(t)) {
          temperatureC = t;
          break;
        }
      }
      if (
        row.attrs.name &&
        row.attrs.name.toLowerCase().includes('temp') &&
        row.attrs.value !== undefined
      ) {
        const t = Number(row.attrs.value);
        if (!Number.isNaN(t)) {
          temperatureC = t;
          break;
        }
      }
    }

    let detectedIspIfaceName: string | undefined;
    for (const row of dhcpClientRes) {
      if (row.type !== '!re') continue;
      if (row.attrs.disabled !== 'true' && row.attrs.disabled !== 'yes' && row.attrs.interface) {
        detectedIspIfaceName = row.attrs.interface;
        break;
      }
    }

    const activeMap = new Map<string, Record<string, string>>();
    for (const row of activeRes) {
      const aName = (row.attrs.name || '').trim().toLowerCase();
      if (row.type === '!re' && aName) {
        activeMap.set(aName, row.attrs);
      }
    }

    const ifaceMap = new Map<string, { tx: number; rx: number }>();
    const rawInterfaces: Array<{
      name: string;
      type: string;
      running: boolean;
      disabled: boolean;
      rxBytes: number;
      txBytes: number;
      comment?: string;
      rxBpsDirect?: number;
      txBpsDirect?: number;
    }> = [];

    for (const row of ifaceRes) {
      if (row.type !== '!re') continue;
      const iName = row.attrs.name || '';
      const rxBytes = Number(row.attrs['rx-byte']) || 0;
      const txBytes = Number(row.attrs['tx-byte']) || 0;
      if (row.attrs.type === 'pppoe-in' || iName.startsWith('<pppoe-')) {
        ifaceMap.set(normalizePppoeIfaceName(iName), { tx: txBytes, rx: rxBytes });
      } else if (iName) {
        rawInterfaces.push({
          name: iName,
          type: row.attrs.type || 'ether',
          running: row.attrs.running === 'true' || row.attrs.running === 'yes',
          disabled: row.attrs.disabled === 'true' || row.attrs.disabled === 'yes',
          rxBytes,
          txBytes,
          comment: row.attrs.comment,
        });
      }
    }

    // Try real-time /interface/monitor-traffic =once= on detected WAN interface for instant bps
    const candidateWan =
      (detectedIspIfaceName && rawInterfaces.find((i) => i.name === detectedIspIfaceName)) ||
      rawInterfaces.find(
        (i) => i.running && !i.disabled && /wan|isp|indihome|biznet|ether1|sfp/i.test(`${i.name} ${i.comment || ''}`)
      ) ||
      rawInterfaces.find((i) => i.running && !i.disabled && i.type === 'pppoe-out');

    if (candidateWan) {
      const monRes = await client
        .command(['/interface/monitor-traffic', `=interface=${candidateWan.name}`, '=once='], 1800)
        .catch(() => []);
      const monAttrs = monRes.find((r) => r.type === '!re')?.attrs;
      if (monAttrs) {
        candidateWan.rxBpsDirect = Number(monAttrs['rx-bits-per-second']) || 0;
        candidateWan.txBpsDirect = Number(monAttrs['tx-bits-per-second']) || 0;
      }
    }

    const queueByName = new Map<string, { up: number; down: number }>();
    const queueByIp = new Map<string, { up: number; down: number }>();
    for (const row of queueRes) {
      if (row.type !== '!re') continue;
      const parsed = parseQueueBytes(row.attrs.bytes);
      if (row.attrs.name) queueByName.set(normalizePppoeIfaceName(row.attrs.name), parsed);
      if (row.attrs.target) {
        const ip = row.attrs.target.split(',')[0].split('/')[0].trim();
        if (ip) queueByIp.set(ip, parsed);
      }
    }

    const seenSecretNames = new Set<string>();
    const items = secretRes
      .filter((r) => r.type === '!re')
      .map((r) => {
        const s = r.attrs;
        const name = (s.name || '').trim();
        if (name) seenSecretNames.add(name.toLowerCase());
        const act = activeMap.get(name.toLowerCase());
        const disabled = s.disabled === 'true' || s.disabled === 'yes';
        const profile = (s.profile || '').trim();
        const isIsolir = isIsolirProfileName(profile, creds.isolirProfile || 'isolir');
        const remoteAddress = String(s['remote-address'] || '').trim();
        const activeAddress = String(act?.address || '').trim();
        const effectiveIp = remoteAddress || activeAddress;

        const ifaceStats = ifaceMap.get(name.toLowerCase());
        const qStats =
          queueByName.get(name.toLowerCase()) ||
          (effectiveIp ? queueByIp.get(effectiveIp.split('/')[0]) : undefined);

        const downloadBytes =
          (ifaceStats ? ifaceStats.tx : 0) ||
          Number(act?.['bytes-out'] || 0) ||
          (qStats ? qStats.down : 0) ||
          0;
        const uploadBytes =
          (ifaceStats ? ifaceStats.rx : 0) ||
          Number(act?.['bytes-in'] || 0) ||
          (qStats ? qStats.up : 0) ||
          0;

        return {
          id: s['.id'] || name,
          name,
          profile,
          disabled,
          isIsolir,
          online: Boolean(act),
          address: activeAddress || remoteAddress,
          remoteAddress: effectiveIp,
          routes: String(s.routes || '').trim(),
          uptime: act?.uptime || '',
          lastLoggedOut: String(s['last-logged-out'] || '').trim() || undefined,
          callerId: String(s['caller-id'] || act?.['caller-id'] || '').trim(),
          downloadBytes,
          uploadBytes,
          totalBytes: downloadBytes + uploadBytes,
        };
      });

    for (const [actKey, act] of activeMap.entries()) {
      if (seenSecretNames.has(actKey)) continue;
      const name = String(act.name || actKey).trim();
      const profile = String(act.profile || '').trim();
      const isIsolir = isIsolirProfileName(profile, creds.isolirProfile || 'isolir');
      const activeAddress = String(act.address || '').trim();
      const ifaceStats = ifaceMap.get(actKey);
      const qStats =
        queueByName.get(actKey) ||
        (activeAddress ? queueByIp.get(activeAddress.split('/')[0]) : undefined);
      const downloadBytes =
        (ifaceStats ? ifaceStats.tx : 0) ||
        Number(act['bytes-out'] || 0) ||
        (qStats ? qStats.down : 0) ||
        0;
      const uploadBytes =
        (ifaceStats ? ifaceStats.rx : 0) ||
        Number(act['bytes-in'] || 0) ||
        (qStats ? qStats.up : 0) ||
        0;
      items.push({
        id: String(act['.id'] || `active-${name}`),
        name,
        profile,
        disabled: false,
        isIsolir,
        online: true,
        address: activeAddress,
        remoteAddress: activeAddress,
        routes: '',
        uptime: act.uptime || '',
        lastLoggedOut: undefined,
        callerId: String(act['caller-id'] || '').trim(),
        downloadBytes,
        uploadBytes,
        totalBytes: downloadBytes + uploadBytes,
      });
    }

    items.sort((a, b) => {
      const ipDiff = compareRemoteIp(a.remoteAddress || a.address, b.remoteAddress || b.address);
      return ipDiff !== 0 ? ipDiff : a.name.localeCompare(b.name);
    });

    const routerKey = getRouterKey(host, port, workspaceId);
    const telemetry = buildTelemetryAndTraffic(routerKey, rawInterfaces, items, detectedIspIfaceName);

    const activeCount = items.filter((i) => !i.isIsolir && i.online).length;
    const isolirCount = items.filter((i) => i.isIsolir).length;
    const nonActiveCount = items.filter((i) => !i.isIsolir && !i.online).length;

    return {
      routerIdentity: identity,
      routerVersion,
      cpuLoad,
      ramPercent,
      storagePercent,
      freeStorageText,
      temperatureC,
      routerUptime,
      boardName,
      secrets: telemetry.secrets,
      interfaces: telemetry.interfaces,
      ispInterfaceName: telemetry.ispInterfaceName,
      ispDownloadMbps: telemetry.ispDownloadMbps,
      ispUploadMbps: telemetry.ispUploadMbps,
      trafficHistory: telemetry.trafficHistory,
      totalSecrets: items.length,
      onlineCount: items.filter((i) => i.online).length,
      activeCount,
      nonActiveCount,
      isolirCount,
      detectedProtocol: useTls ? 'api-ssl' : 'api',
      detectedPort: port,
    };
  } finally {
    client.close();
  }
}

async function smartSyncMikrotik(creds: RouterCredentials, workspaceId?: string) {
  const { host, port } = parseHostAndPort(creds);
  if (!host) {
    throw new MikrotikDiagnosticError('Alamat / IP MikroTik wajib diisi.', {
      httpStatus: 400,
    });
  }

  const mode = creds.mode || 'auto';
  const attempts: MikrotikAttemptDiag[] = [];
  const deadlineMs = Date.now() + 18_000;
  const hasTimeLeft = (minMs = 2000) => Date.now() < deadlineMs - minMs;

  const isAuthError = (msg: string) => {
    const lower = msg.toLowerCase();
    return (
      lower.includes('invalid user') ||
      lower.includes('cannot log in') ||
      lower.includes('http 401') ||
      lower.includes('http 403')
    );
  };

  const isTcpUnreachableError = (msg: string) => {
    const lower = msg.toLowerCase();
    return (
      lower.includes('timeout koneksi tcp') ||
      lower.includes('econnrefused') ||
      lower.includes('etimedout') ||
      lower.includes('ehostunreach') ||
      lower.includes('enetunreach') ||
      lower.includes('enotfound')
    );
  };

  const runAttempt = async (
    attemptMode: 'api' | 'api-ssl' | 'rest-http' | 'rest-https',
    targetPort: number
  ) => {
    const startMs = Date.now();
    try {
      if (attemptMode === 'rest-http' || attemptMode === 'rest-https') {
        return await syncViaRest(host, targetPort, attemptMode === 'rest-https', creds, workspaceId);
      }
      return await syncViaBinaryApi(host, targetPort, attemptMode === 'api-ssl', creds, workspaceId);
    } catch (err) {
      const rawError = err instanceof Error ? err.message : String(err);
      const httpStatus =
        err instanceof MikrotikDiagnosticError ? err.httpStatus : null;
      attempts.push({
        mode: attemptMode,
        host,
        port: targetPort,
        protocol: attemptMode.toUpperCase(),
        httpStatus,
        rawError,
        durationMs: Date.now() - startMs,
      });
      throw err;
    }
  };

  const buildFailureError = (
    primaryMsg: string,
    httpStatus: number | null = 502,
    extra?: { winboxReachable?: boolean; probe?: Record<string, boolean> }
  ) => {
    const lastAttempt = attempts[attempts.length - 1];
    return new MikrotikDiagnosticError(primaryMsg, {
      httpStatus: lastAttempt?.httpStatus ?? httpStatus,
      winboxReachable: extra?.winboxReachable,
      probe: extra?.probe,
      diagnostics: {
        timestamp: new Date().toISOString(),
        host,
        port,
        mode,
        username: creds.username,
        httpStatus: lastAttempt?.httpStatus ?? httpStatus,
        rawError: lastAttempt?.rawError || primaryMsg,
        attempts,
      },
    });
  };

  if (mode === 'rest-http' || mode === 'rest-https' || mode === 'api' || mode === 'api-ssl') {
    try {
      return await runAttempt(mode, port);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal terhubung ke MikroTik';
      throw buildFailureError(msg, err instanceof MikrotikDiagnosticError ? err.httpStatus : 502);
    }
  }

  const isLikelyWinboxPort = port === 8291 || port === 8470 || mode === 'winbox';
  const isStandardPort = [8728, 8729, 80, 443, 8291, 8470].includes(port);

  if (!isLikelyWinboxPort) {
    const primaryAttemptMode: 'api' | 'api-ssl' | 'rest-http' | 'rest-https' =
      port === 443
        ? 'rest-https'
        : port === 80
        ? 'rest-http'
        : port === 8729
        ? 'api-ssl'
        : 'api';

    try {
      return await runAttempt(primaryAttemptMode, port);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (isAuthError(msg)) {
        throw buildFailureError(msg, 401);
      }

      // If this is a custom port (e.g. VPN remote port forward like 8787),
      // never scan 8728/8729/80/443 on the VPN gateway host — only check alternate protocols on THIS port if TCP connected.
      if (!isStandardPort) {
        if (!isTcpUnreachableError(msg)) {
          if (hasTimeLeft(3000)) {
            try {
              return await runAttempt('rest-https', port);
            } catch (restErr) {
              const restMsg = restErr instanceof Error ? restErr.message : '';
              if (isAuthError(restMsg)) throw buildFailureError(restMsg, 401);
            }
          }
          if (hasTimeLeft(3000)) {
            try {
              return await runAttempt('rest-http', port);
            } catch (restErr) {
              const restMsg = restErr instanceof Error ? restErr.message : '';
              if (isAuthError(restMsg)) throw buildFailureError(restMsg, 401);
            }
          }
        }
        const primaryError = attempts[0]?.rawError || `Port ${port} di ${host} tidak merespons.`;
        throw buildFailureError(
          `Gagal terhubung ke ${host}:${port} (${primaryError}). Pastikan port tunnel VPN / layanan API MikroTik aktif dan IP/port benar.`,
          502
        );
      }
    }
  }

  if (!hasTimeLeft(2500)) {
    const primaryError = attempts[0]?.rawError || `Timeout menghubungi ${host}:${port}`;
    throw buildFailureError(
      `Gagal terhubung ke ${host}:${port} (${primaryError}).`,
      504
    );
  }

  const [enteredOpen, apiOpen, apiSslOpen, httpsOpen, httpOpen] = await Promise.all([
    checkTcpPort(host, port, 2000),
    port === 8728 ? Promise.resolve(false) : checkTcpPort(host, 8728, 2000),
    port === 8729 ? Promise.resolve(false) : checkTcpPort(host, 8729, 2000),
    port === 443 ? Promise.resolve(false) : checkTcpPort(host, 443, 2000),
    port === 80 ? Promise.resolve(false) : checkTcpPort(host, 80, 2000),
  ]);

  if (apiOpen && hasTimeLeft(2500)) {
    try {
      return await runAttempt('api', 8728);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (isAuthError(msg)) {
        throw buildFailureError(msg, 401);
      }
    }
  }
  if (apiSslOpen && hasTimeLeft(2500)) {
    try {
      return await runAttempt('api-ssl', 8729);
    } catch {
      // fall through
    }
  }
  if (httpsOpen && hasTimeLeft(2500)) {
    try {
      return await runAttempt('rest-https', 443);
    } catch {
      // fall through
    }
  }
  if (httpOpen && hasTimeLeft(2500)) {
    try {
      return await runAttempt('rest-http', 80);
    } catch {
      // fall through
    }
  }

  if (enteredOpen && isLikelyWinboxPort) {
    throw buildFailureError(
      `Port Winbox ${host}:${port} AKTIF dan dapat dijangkau, namun layanan API (port 8728/8729) masih non-aktif (X) di MikroTik. Aktifkan service "api" di Winbox: IP → Services → api → Enable.`,
      502,
      {
        winboxReachable: true,
        probe: { winbox: true, api: false, apiSsl: false, www: false, wwwSsl: false },
      }
    );
  }

  const primaryError =
    attempts[0]?.rawError ||
    `Tidak dapat menjangkau ${host}:${port} maupun port API 8728/8729.`;

  throw buildFailureError(
    `Gagal terhubung ke ${host}:${port} (${primaryError}). Periksa IP publik/tunnel, mode koneksi, port API/REST, username/password, dan firewall MikroTik.`,
    502
  );
}

function stripCidr(ip?: string): string {
  return String(ip || '').trim().split('/')[0].trim();
}

async function setMikrotikCustomerStatus(
  creds: RouterCredentials,
  target:
    | string
    | {
        pppoeUsername?: string;
        customerName?: string;
        customerIp?: string;
      },
  targetStatus: 'Aktif' | 'Non Aktif' | 'Isolir',
  normalProfile?: string
) {
  const { host, port } = parseHostAndPort(creds);
  if (!host) {
    throw new Error('Alamat / IP router MikroTik belum dikonfigurasi.');
  }
  const isolirProfile = (creds.isolirProfile || 'isolir').trim() || 'isolir';
  const targetObj =
    typeof target === 'string' ? { pppoeUsername: target } : target || {};
  const wantedUsername = String(targetObj.pppoeUsername || '').trim();
  const wantedName = String(targetObj.customerName || '').trim();
  const wantedIp = stripCidr(targetObj.customerIp);
  const cleanNormalProfile = String(normalProfile || '').trim();
  const usableNormalProfile =
    cleanNormalProfile && !isIsolirProfileName(cleanNormalProfile, isolirProfile)
      ? cleanNormalProfile
      : '';

  const isAuthErr = (msg: string) => {
    const lower = msg.toLowerCase();
    return (
      lower.includes('invalid user') ||
      lower.includes('cannot log in') ||
      lower.includes('http 401') ||
      lower.includes('http 403')
    );
  };

  const isPermissionErr = (msg: string) => {
    const lower = msg.toLowerCase();
    return (
      lower.includes('not enough permissions') ||
      lower.includes('permission denied') ||
      lower.includes('insufficient permission') ||
      lower.includes('http 403')
    );
  };

  const isTimeoutErr = (msg: string) => {
    const lower = msg.toLowerCase();
    return lower.includes('timeout') || lower.includes('timed out') || lower.includes('etimedout');
  };

  const isNotFoundErr = (msg: string) => {
    const lower = msg.toLowerCase();
    return lower.includes('no such item') || lower.includes('http 404');
  };

  const isProfileMismatchErr = (msg: string) => {
    const lower = msg.toLowerCase();
    return (
      lower.includes('does not match any value of profile') ||
      lower.includes('invalid value of profile') ||
      (lower.includes('profile') && lower.includes('tidak ditemukan'))
    );
  };

  const makeStatusError = (
    message: string,
    errorCode: 'PROFILE_NOT_FOUND' | 'SECRET_NOT_FOUND' | 'PERMISSION_DENIED' | 'TIMEOUT',
    availableProfiles?: string[]
  ) => {
    const err = new Error(message) as Error & {
      errorCode?: string;
      availableProfiles?: string[];
    };
    err.errorCode = errorCode;
    if (availableProfiles && availableProfiles.length > 0) {
      err.availableProfiles = availableProfiles;
    }
    return err;
  };

  const resolveExactProfileName = (
    wanted: string,
    availableProfiles: string[],
    isIsolirTarget: boolean
  ): { ok: boolean; exact?: string; message?: string } => {
    const cleanWanted = wanted.trim();
    if (!cleanWanted) {
      return {
        ok: false,
        message: isIsolirTarget
          ? 'Nama profile isolir belum diisi — cek pengaturan router MikroTik.'
          : 'Nama profile PPPoE tujuan kosong. Pastikan previous_profile atau profil paket pelanggan sudah diatur.',
      };
    }
    if (availableProfiles.length === 0) {
      return {
        ok: false,
        message: isIsolirTarget
          ? `Daftar /ppp/profile di MikroTik kosong — tidak dapat memvalidasi profile isolir "${cleanWanted}".`
          : `Daftar /ppp/profile di MikroTik kosong — tidak dapat memvalidasi profile tujuan "${cleanWanted}".`,
      };
    }
    const exactMatch = availableProfiles.find(
      (p) => p.trim().toLowerCase() === cleanWanted.toLowerCase()
    );
    if (exactMatch) {
      return { ok: true, exact: exactMatch };
    }
    const suggestions = isIsolirTarget
      ? availableProfiles.filter((p) => p.toLowerCase().includes('isolir')).slice(0, 5)
      : availableProfiles.filter((p) => !isIsolirProfileName(p, isolirProfile)).slice(0, 8);
    const listHint =
      suggestions.length > 0
        ? ` Profile tersedia: ${suggestions.join(', ')}.`
        : availableProfiles.length > 0
        ? ` Profile tersedia: ${availableProfiles.slice(0, 8).join(', ')}.`
        : '';
    return {
      ok: false,
      message: isIsolirTarget
        ? `Profile isolir "${cleanWanted}" tidak ditemukan di MikroTik — cek nama profile di pengaturan.${listHint}`
        : `Profile PPPoE tujuan "${cleanWanted}" tidak ditemukan di /ppp/profile MikroTik — pastikan bukan label paket UI.${listHint}`,
    };
  };

  const runRestAttempt = async (useHttps: boolean, targetPort: number) => {
    if (targetStatus === 'Aktif' && !wantedUsername) {
      throw makeStatusError(
        'Username PPPoE pelanggan kosong. Buka Isolir wajib mencari secret berdasarkan name (username PPPoE), bukan nama pelanggan atau ID billing.',
        'SECRET_NOT_FOUND'
      );
    }

    let secret: Record<string, unknown> | null = null;
    if (wantedUsername) {
      const secrets = await fetchRestApi(
        host,
        targetPort,
        useHttps,
        creds.username,
        creds.password,
        `/ppp/secret?name=${encodeURIComponent(wantedUsername)}`
      );
      if (Array.isArray(secrets)) {
        const uLow = wantedUsername.toLowerCase();
        secret =
          (secrets as Array<Record<string, unknown>>).find(
            (s) => s?.['.id'] && String(s.name || '').trim().toLowerCase() === uLow
          ) || null;
      }
    }

    if (!secret) {
      const allSecretsRes = await fetchRestApi(
        host,
        targetPort,
        useHttps,
        creds.username,
        creds.password,
        '/ppp/secret'
      );
      const allSecrets = Array.isArray(allSecretsRes)
        ? (allSecretsRes as Array<Record<string, unknown>>)
        : [];
      const uLow = wantedUsername.toLowerCase();
      const nLow = wantedName.toLowerCase();
      if (uLow || targetStatus === 'Aktif') {
        // Strict: match ONLY PPPoE secret name (never customer name or billing ID)
        secret =
          allSecrets.find((s) => String(s.name || '').trim().toLowerCase() === uLow) || null;
      } else {
        if (nLow) {
          secret =
            allSecrets.find((s) => String(s.name || '').trim().toLowerCase() === nLow) ||
            allSecrets.find((s) => String(s.comment || '').trim().toLowerCase() === nLow) ||
            null;
        }
        if (!secret && wantedIp) {
          secret =
            allSecrets.find((s) => stripCidr(String(s['remote-address'] || '')) === wantedIp) ||
            null;
          if (!secret) {
            const preActiveRes = await fetchRestApi(
              host,
              targetPort,
              useHttps,
              creds.username,
              creds.password,
              '/ppp/active'
            ).catch(() => []);
            const preActive = Array.isArray(preActiveRes)
              ? (preActiveRes as Array<Record<string, unknown>>)
              : [];
            const activeByIp = preActive.find(
              (a) => stripCidr(String(a.address || '')) === wantedIp
            );
            const activeName = String(activeByIp?.name || '').trim().toLowerCase();
            if (activeName) {
              secret =
                allSecrets.find((s) => String(s.name || '').trim().toLowerCase() === activeName) ||
                null;
            }
          }
        }
      }
    }

    if (!secret?.['.id']) {
      throw makeStatusError(
        wantedUsername
          ? `Secret PPPoE dengan name "${wantedUsername}" tidak ditemukan di MikroTik.`
          : `Pelanggan "${wantedName || wantedIp}" tidak memiliki akun PPPoE aktif di MikroTik.`,
        'SECRET_NOT_FOUND'
      );
    }

    const resolvedPppoeName = String(secret.name || wantedUsername || '').trim();
    const currentSecretProfile = String(secret.profile || '').trim();
    const previousProfile =
      currentSecretProfile && !isIsolirProfileName(currentSecretProfile, isolirProfile)
        ? currentSecretProfile
        : undefined;

    let availableProfiles: string[] = [];
    if (targetStatus === 'Isolir' || targetStatus === 'Aktif') {
      let profRes: unknown;
      try {
        profRes = await fetchRestApi(
          host,
          targetPort,
          useHttps,
          creds.username,
          creds.password,
          '/ppp/profile'
        );
      } catch (profErr) {
        const pMsg = profErr instanceof Error ? profErr.message : String(profErr);
        console.error('[MikroTik REST /ppp/profile]', { host, targetPort, pMsg });
        throw new Error(`Gagal membaca daftar /ppp/profile dari MikroTik: ${pMsg}`);
      }
      if (Array.isArray(profRes)) {
        availableProfiles = (profRes as Array<Record<string, unknown>>)
          .map((p) => String(p.name || '').trim())
          .filter(Boolean);
      }
    }

    const patchBody: Record<string, string> = {};
    let appliedProfile = currentSecretProfile;
    if (targetStatus === 'Non Aktif') {
      patchBody.disabled = 'true';
    } else if (targetStatus === 'Isolir') {
      const profCheck = resolveExactProfileName(isolirProfile, availableProfiles, true);
      if (!profCheck.ok || !profCheck.exact) {
        throw makeStatusError(
          profCheck.message ||
            `Profile isolir "${isolirProfile}" tidak ditemukan di MikroTik — cek nama profile di pengaturan.`,
          'PROFILE_NOT_FOUND',
          availableProfiles
        );
      }
      patchBody.disabled = 'false';
      patchBody.profile = profCheck.exact;
      appliedProfile = profCheck.exact;
    } else {
      patchBody.disabled = 'false';
      const candidateRestore = usableNormalProfile || previousProfile || '';
      const profCheck = resolveExactProfileName(candidateRestore, availableProfiles, false);
      if (!profCheck.ok || !profCheck.exact) {
        throw makeStatusError(
          profCheck.message ||
            `Profile PPPoE tujuan "${candidateRestore}" tidak ditemukan di MikroTik.`,
          'PROFILE_NOT_FOUND',
          availableProfiles
        );
      }
      patchBody.profile = profCheck.exact;
      appliedProfile = profCheck.exact;
    }

    try {
      await fetchRestApi(
        host,
        targetPort,
        useHttps,
        creds.username,
        creds.password,
        `/ppp/secret/${encodeURIComponent(String(secret['.id']))}`,
        'PATCH',
        patchBody
      );
    } catch (patchErr) {
      const patchMsg = patchErr instanceof Error ? patchErr.message : String(patchErr);
      console.error('[MikroTik REST PATCH /ppp/secret]', {
        host,
        targetPort,
        secretId: secret['.id'],
        resolvedPppoeName,
        patchBody,
        patchMsg,
      });
      if (isProfileMismatchErr(patchMsg)) {
        throw makeStatusError(
          `Profile ${targetStatus === 'Isolir' ? 'isolir ' : 'PPPoE tujuan '}"${appliedProfile || isolirProfile}" tidak ditemukan di MikroTik (${patchMsg}).`,
          'PROFILE_NOT_FOUND',
          availableProfiles
        );
      }
      if (isPermissionErr(patchMsg)) {
        throw makeStatusError(
          `Izin API MikroTik tidak mencukupi untuk mengubah /ppp/secret: ${patchMsg}`,
          'PERMISSION_DENIED'
        );
      }
      if (isTimeoutErr(patchMsg)) {
        throw makeStatusError(
          `Timeout saat mengubah /ppp/secret "${resolvedPppoeName}" di MikroTik: ${patchMsg}`,
          'TIMEOUT'
        );
      }
      throw new Error(`Gagal mengubah /ppp/secret "${resolvedPppoeName}": ${patchMsg}`);
    }

    // Fetch live /ppp/active AFTER /ppp/secret update so any active or freshly reconnected session is caught & kicked
    const allActiveRes = await fetchRestApi(
      host,
      targetPort,
      useHttps,
      creds.username,
      creds.password,
      '/ppp/active'
    );
    const allActive = Array.isArray(allActiveRes)
      ? (allActiveRes as Array<Record<string, unknown>>)
      : [];

    let kickedSessions = 0;
    let lastKickErr = '';
    const resolvedLow = resolvedPppoeName.toLowerCase();
    const wantedNameLow = wantedName.toLowerCase();
    const matchingActive = allActive.filter((a) => {
      const aName = String(a.name || '').trim().toLowerCase();
      const aAddr = stripCidr(String(a.address || ''));
      if (resolvedLow && aName === resolvedLow) return true;
      if (!wantedUsername) {
        if (wantedIp && aAddr === wantedIp) return true;
        if (wantedNameLow && aName === wantedNameLow) return true;
      }
      return false;
    });

    for (const act of matchingActive) {
      const actId = String(act['.id'] || '');
      if (!actId) continue;
      try {
        await fetchRestApi(
          host,
          targetPort,
          useHttps,
          creds.username,
          creds.password,
          `/ppp/active/${encodeURIComponent(actId)}`,
          'DELETE'
        );
        kickedSessions += 1;
      } catch (delErr) {
        try {
          await fetchRestApi(
            host,
            targetPort,
            useHttps,
            creds.username,
            creds.password,
            '/ppp/active/remove',
            'POST',
            { '.id': actId }
          );
          kickedSessions += 1;
        } catch (remErr) {
          const errText =
            remErr instanceof Error
              ? remErr.message
              : delErr instanceof Error
              ? delErr.message
              : 'Gagal memutus sesi aktif';
          if (!isNotFoundErr(errText)) {
            lastKickErr = errText;
          }
        }
      }
    }

    if (matchingActive.length > 0 && kickedSessions === 0 && lastKickErr) {
      throw new Error(
        `Profil PPPoE "${resolvedPppoeName}" diubah ke ${appliedProfile}, namun gagal memutus sesi aktif di MikroTik: ${lastKickErr}`
      );
    }

    return {
      updated: true,
      resolvedPppoeName,
      previousProfile,
      appliedProfile,
      kickedSessions,
    };
  };

  const runBinaryAttempt = async (useTls: boolean, targetPort: number) => {
    if (targetStatus === 'Aktif' && !wantedUsername) {
      throw makeStatusError(
        'Username PPPoE pelanggan kosong. Buka Isolir wajib mencari secret berdasarkan name (username PPPoE), bukan nama pelanggan atau ID billing.',
        'SECRET_NOT_FOUND'
      );
    }

    const client = new RouterOsApiClient();
    try {
      await client.connect(host, targetPort, useTls);
      await client.login(creds.username, creds.password);

      let secret: { type: string; attrs: Record<string, string> } | undefined;
      if (wantedUsername) {
        const uLow = wantedUsername.toLowerCase();
        const secretRes = await client.command(['/ppp/secret/print', `?name=${wantedUsername}`]);
        secret = secretRes.find(
          (r) => r.type === '!re' && (r.attrs.name || '').trim().toLowerCase() === uLow
        );
      }

      if (!secret) {
        const allSecretsRes = await client.command(['/ppp/secret/print']);
        const allSecrets = allSecretsRes.filter((r) => r.type === '!re');
        const uLow = wantedUsername.toLowerCase();
        const nLow = wantedName.toLowerCase();
        if (uLow || targetStatus === 'Aktif') {
          secret = allSecrets.find((r) => (r.attrs.name || '').trim().toLowerCase() === uLow);
        } else {
          if (nLow) {
            secret =
              allSecrets.find((r) => (r.attrs.name || '').trim().toLowerCase() === nLow) ||
              allSecrets.find((r) => (r.attrs.comment || '').trim().toLowerCase() === nLow);
          }
          if (!secret && wantedIp) {
            secret = allSecrets.find(
              (r) => stripCidr(r.attrs['remote-address']) === wantedIp
            );
            if (!secret) {
              const preActiveRes = await client.command(['/ppp/active/print']).catch(() => []);
              const preActive = preActiveRes.filter((r) => r.type === '!re');
              const activeByIp = preActive.find(
                (a) => stripCidr(a.attrs.address) === wantedIp
              );
              const activeName = (activeByIp?.attrs.name || '').trim().toLowerCase();
              if (activeName) {
                secret = allSecrets.find(
                  (r) => (r.attrs.name || '').trim().toLowerCase() === activeName
                );
              }
            }
          }
        }
      }

      if (!secret?.attrs['.id']) {
        throw makeStatusError(
          wantedUsername
            ? `Secret PPPoE dengan name "${wantedUsername}" tidak ditemukan di MikroTik.`
            : `Pelanggan "${wantedName || wantedIp}" tidak memiliki akun PPPoE aktif di MikroTik.`,
          'SECRET_NOT_FOUND'
        );
      }

      const resolvedPppoeName = (secret.attrs.name || wantedUsername || '').trim();
      const currentSecretProfile = (secret.attrs.profile || '').trim();
      const previousProfile =
        currentSecretProfile && !isIsolirProfileName(currentSecretProfile, isolirProfile)
          ? currentSecretProfile
          : undefined;

      let availableProfiles: string[] = [];
      if (targetStatus === 'Isolir' || targetStatus === 'Aktif') {
        let profRes: Array<{ type: string; attrs: Record<string, string> }>;
        try {
          profRes = await client.command(['/ppp/profile/print']);
        } catch (profErr) {
          const pMsg = profErr instanceof Error ? profErr.message : String(profErr);
          console.error('[MikroTik Binary /ppp/profile/print]', { host, targetPort, pMsg });
          throw new Error(`Gagal membaca daftar /ppp/profile dari MikroTik: ${pMsg}`);
        }
        availableProfiles = profRes
          .filter((r) => r.type === '!re')
          .map((r) => String(r.attrs.name || '').trim())
          .filter(Boolean);
      }

      const args = ['/ppp/secret/set', `=.id=${secret.attrs['.id']}`];
      let appliedProfile = currentSecretProfile;
      if (targetStatus === 'Non Aktif') {
        args.push('=disabled=yes');
      } else if (targetStatus === 'Isolir') {
        const profCheck = resolveExactProfileName(isolirProfile, availableProfiles, true);
        if (!profCheck.ok || !profCheck.exact) {
          throw makeStatusError(
            profCheck.message ||
              `Profile isolir "${isolirProfile}" tidak ditemukan di MikroTik — cek nama profile di pengaturan.`,
            'PROFILE_NOT_FOUND',
            availableProfiles
          );
        }
        args.push('=disabled=no', `=profile=${profCheck.exact}`);
        appliedProfile = profCheck.exact;
      } else {
        const candidateRestore = usableNormalProfile || previousProfile || '';
        const profCheck = resolveExactProfileName(candidateRestore, availableProfiles, false);
        if (!profCheck.ok || !profCheck.exact) {
          throw makeStatusError(
            profCheck.message ||
              `Profile PPPoE tujuan "${candidateRestore}" tidak ditemukan di MikroTik.`,
            'PROFILE_NOT_FOUND',
            availableProfiles
          );
        }
        args.push('=disabled=no', `=profile=${profCheck.exact}`);
        appliedProfile = profCheck.exact;
      }

      try {
        await client.command(args);
      } catch (cmdErr) {
        const cmdMsg = cmdErr instanceof Error ? cmdErr.message : String(cmdErr);
        console.error('[MikroTik Binary /ppp/secret/set]', {
          host,
          targetPort,
          secretId: secret.attrs['.id'],
          resolvedPppoeName,
          args,
          cmdMsg,
        });
        if (isProfileMismatchErr(cmdMsg)) {
          throw makeStatusError(
            `Profile ${targetStatus === 'Isolir' ? 'isolir ' : 'PPPoE tujuan '}"${appliedProfile || isolirProfile}" tidak ditemukan di MikroTik (${cmdMsg}).`,
            'PROFILE_NOT_FOUND',
            availableProfiles
          );
        }
        if (isPermissionErr(cmdMsg)) {
          throw makeStatusError(
            `Izin API MikroTik tidak mencukupi untuk mengubah /ppp/secret: ${cmdMsg}`,
            'PERMISSION_DENIED'
          );
        }
        if (isTimeoutErr(cmdMsg)) {
          throw makeStatusError(
            `Timeout saat mengubah /ppp/secret "${resolvedPppoeName}" di MikroTik: ${cmdMsg}`,
            'TIMEOUT'
          );
        }
        throw new Error(`Gagal mengubah /ppp/secret "${resolvedPppoeName}": ${cmdMsg}`);
      }

      // Fetch live /ppp/active AFTER /ppp/secret/set so active session is kicked cleanly
      const activeAllRes = await client.command(['/ppp/active/print']);
      const activeAll = activeAllRes.filter((r) => r.type === '!re');

      let kickedSessions = 0;
      let lastKickErr = '';
      const resolvedLow = resolvedPppoeName.toLowerCase();
      const wantedNameLow = wantedName.toLowerCase();
      const matchingActive = activeAll.filter((act) => {
        const aName = (act.attrs.name || '').trim().toLowerCase();
        const aAddr = stripCidr(act.attrs.address);
        if (resolvedLow && aName === resolvedLow) return true;
        if (!wantedUsername) {
          if (wantedIp && aAddr === wantedIp) return true;
          if (wantedNameLow && aName === wantedNameLow) return true;
        }
        return false;
      });
      for (const act of matchingActive) {
        if (act.attrs['.id']) {
          try {
            await client.command(['/ppp/active/remove', `=.id=${act.attrs['.id']}`]);
            kickedSessions += 1;
          } catch (remErr) {
            const errText = remErr instanceof Error ? remErr.message : 'Gagal memutus sesi aktif';
            if (!isNotFoundErr(errText)) {
              lastKickErr = errText;
            }
          }
        }
      }

      if (matchingActive.length > 0 && kickedSessions === 0 && lastKickErr) {
        throw new Error(
          `Profil PPPoE "${resolvedPppoeName}" diubah ke ${appliedProfile}, namun gagal memutus sesi aktif di MikroTik: ${lastKickErr}`
        );
      }

      return {
        updated: true,
        resolvedPppoeName,
        previousProfile,
        appliedProfile,
        kickedSessions,
      };
    } finally {
      client.close();
    }
  };

  const mode = creds.mode || 'auto';
  if (mode === 'rest-http' || mode === 'rest-https') {
    return await runRestAttempt(mode === 'rest-https', port);
  }
  if (mode === 'api' || mode === 'api-ssl') {
    return await runBinaryAttempt(mode === 'api-ssl' || port === 8729, port);
  }

  // Auto / fallback protocol handling matching smartSyncMikrotik
  if (port === 443) {
    return await runRestAttempt(true, 443);
  }
  if (port === 80) {
    return await runRestAttempt(false, 80);
  }

  const apiPort = port === 8470 || port === 8291 ? 8728 : port;
  const isStandardPort = [8728, 8729, 80, 443, 8291, 8470].includes(port);
  try {
    return await runBinaryAttempt(port === 8729, apiPort);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const errCode = (err as { errorCode?: string })?.errorCode;
    if (
      isAuthErr(msg) ||
      isPermissionErr(msg) ||
      errCode === 'PROFILE_NOT_FOUND' ||
      errCode === 'SECRET_NOT_FOUND' ||
      errCode === 'PERMISSION_DENIED' ||
      isProfileMismatchErr(msg) ||
      msg.includes('tidak ditemukan') ||
      msg.includes('gagal memutus') ||
      msg.includes('Gagal membaca daftar /ppp/profile') ||
      msg.includes('Gagal mengubah /ppp/secret')
    ) {
      throw err;
    }
    if (!isStandardPort) {
      try {
        return await runRestAttempt(true, port);
      } catch (restHttpsErr) {
        const restMsg = restHttpsErr instanceof Error ? restHttpsErr.message : '';
        if (isAuthErr(restMsg) || restMsg.includes('tidak ditemukan')) throw restHttpsErr;
      }
      try {
        return await runRestAttempt(false, port);
      } catch (restHttpErr) {
        const restMsg = restHttpErr instanceof Error ? restHttpErr.message : '';
        if (isAuthErr(restMsg) || restMsg.includes('tidak ditemukan')) throw restHttpErr;
      }
    }
    throw err;
  }
}

async function runMikrotikPing(creds: RouterCredentials, targetAddress: string) {
  const { host, port } = parseHostAndPort(creds);
  const apiPort = port === 8470 || port === 8291 ? 8728 : port;

  if (creds.mode === 'rest-http' || creds.mode === 'rest-https' || port === 80 || port === 443) {
    const useHttps = creds.mode === 'rest-https' || port === 443;
    const rows = (await fetchRestApi(
      host,
      port,
      useHttps,
      creds.username,
      creds.password,
      '/ping',
      'POST',
      { address: targetAddress, count: 4 }
    )) as Array<Record<string, unknown>>;
    return (Array.isArray(rows) ? rows : []).map((r, idx) => ({
      seq: Number(r.seq ?? idx),
      host: String(r.host ?? targetAddress),
      size: r.size !== undefined ? Number(r.size) : undefined,
      ttl: r.ttl !== undefined ? Number(r.ttl) : undefined,
      time: r.time ? String(r.time) : undefined,
      status: r.status ? String(r.status) : undefined,
    }));
  }

  const client = new RouterOsApiClient();
  try {
    await client.connect(host, apiPort, creds.mode === 'api-ssl' || apiPort === 8729);
    await client.login(creds.username, creds.password);
    const res = await client.command(
      ['/ping', `=address=${targetAddress}`, '=count=4'],
      10000
    );
    return res
      .filter((r) => r.type === '!re')
      .map((r, idx) => ({
        seq: Number(r.attrs.seq ?? idx),
        host: r.attrs.host || targetAddress,
        size: r.attrs.size !== undefined ? Number(r.attrs.size) : undefined,
        ttl: r.attrs.ttl !== undefined ? Number(r.attrs.ttl) : undefined,
        time: r.attrs.time,
        status: r.attrs.status,
      }));
  } finally {
    client.close();
  }
}

async function fetchMikrotikLogs(creds: RouterCredentials) {
  const { host, port } = parseHostAndPort(creds);
  const apiPort = port === 8470 || port === 8291 ? 8728 : port;

  if (creds.mode === 'rest-http' || creds.mode === 'rest-https' || port === 80 || port === 443) {
    const useHttps = creds.mode === 'rest-https' || port === 443;
    const rows = (await fetchRestApi(
      host,
      port,
      useHttps,
      creds.username,
      creds.password,
      '/log'
    )) as Array<Record<string, unknown>>;
    const list = Array.isArray(rows) ? rows : [];
    return list
      .slice(-100)
      .reverse()
      .map((r, idx) => ({
        id: String(r['.id'] || idx),
        time: String(r.time || ''),
        topics: String(r.topics || ''),
        message: String(r.message || ''),
      }));
  }

  const client = new RouterOsApiClient();
  try {
    await client.connect(host, apiPort, creds.mode === 'api-ssl' || apiPort === 8729);
    await client.login(creds.username, creds.password);
    const res = await client.command(['/log/print']);
    return res
      .filter((r) => r.type === '!re')
      .slice(-100)
      .reverse()
      .map((r, idx) => ({
        id: r.attrs['.id'] || String(idx),
        time: r.attrs.time || '',
        topics: r.attrs.topics || '',
        message: r.attrs.message || '',
      }));
  } finally {
    client.close();
  }
}

function isRestMode(creds: RouterCredentials, port: number): { isRest: boolean; useHttps: boolean } {
  if (creds.mode === 'rest-http') return { isRest: true, useHttps: false };
  if (creds.mode === 'rest-https') return { isRest: true, useHttps: true };
  if (creds.mode === 'api' || creds.mode === 'api-ssl') return { isRest: false, useHttps: creds.mode === 'api-ssl' };
  if (port === 443) return { isRest: true, useHttps: true };
  if (port === 80) return { isRest: true, useHttps: false };
  return { isRest: false, useHttps: port === 8729 };
}

async function fetchMikrotikProfiles(creds: RouterCredentials) {
  const { host, port } = parseHostAndPort(creds);
  const { isRest, useHttps } = isRestMode(creds, port);
  if (isRest) {
    const rows = (await fetchRestApi(
      host,
      port,
      useHttps,
      creds.username,
      creds.password,
      '/ppp/profile'
    )) as Array<Record<string, unknown>>;
    return (Array.isArray(rows) ? rows : []).map((r, idx) => ({
      id: String(r['.id'] || idx),
      name: String(r.name || ''),
      rateLimit: r['rate-limit'] ? String(r['rate-limit']) : '',
      localAddress: r['local-address'] ? String(r['local-address']) : '',
      remoteAddress: r['remote-address'] ? String(r['remote-address']) : '',
    })).filter((p) => p.name);
  }

  const apiPort = port === 8470 || port === 8291 ? 8728 : port;
  const client = new RouterOsApiClient();
  try {
    await client.connect(host, apiPort, useHttps || apiPort === 8729);
    await client.login(creds.username, creds.password);
    const res = await client.command(['/ppp/profile/print']);
    return res
      .filter((r) => r.type === '!re')
      .map((r, idx) => ({
        id: r.attrs['.id'] || String(idx),
        name: r.attrs.name || '',
        rateLimit: r.attrs['rate-limit'] || '',
        localAddress: r.attrs['local-address'] || '',
        remoteAddress: r.attrs['remote-address'] || '',
      }))
      .filter((p) => p.name);
  } finally {
    client.close();
  }
}

interface UpsertSecretInput {
  name: string;
  previousName?: string;
  password?: string;
  profile?: string;
  localAddress?: string;
  remoteAddress?: string;
  disabled?: boolean;
}

async function upsertMikrotikPppoeSecret(creds: RouterCredentials, input: UpsertSecretInput) {
  const { host, port } = parseHostAndPort(creds);
  const { isRest, useHttps } = isRestMode(creds, port);
  const cleanName = String(input.name || '').trim();
  if (!cleanName) {
    throw new Error('Username PPPoE wajib diisi untuk sinkronisasi ke MikroTik.');
  }
  const lookupName = String(input.previousName || cleanName).trim();

  if (isRest) {
    let existing: Record<string, unknown> | null = null;
    const foundByLookup = await fetchRestApi(
      host,
      port,
      useHttps,
      creds.username,
      creds.password,
      `/ppp/secret?name=${encodeURIComponent(lookupName)}`
    ).catch(() => []);
    if (Array.isArray(foundByLookup) && foundByLookup[0]?.['.id']) {
      existing = foundByLookup[0];
    } else if (lookupName !== cleanName) {
      const foundByNew = await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        `/ppp/secret?name=${encodeURIComponent(cleanName)}`
      ).catch(() => []);
      if (Array.isArray(foundByNew) && foundByNew[0]?.['.id']) {
        existing = foundByNew[0];
      }
    }

    const body: Record<string, string> = {
      name: cleanName,
      service: 'pppoe',
    };
    if (input.password && input.password.trim()) {
      body.password = input.password.trim();
    } else if (!existing) {
      body.password = '123456';
    }
    if (input.profile !== undefined && input.profile.trim()) {
      body.profile = input.profile.trim();
    }
    if (input.localAddress !== undefined) {
      body['local-address'] = input.localAddress.trim();
    }
    if (input.remoteAddress !== undefined) {
      body['remote-address'] = input.remoteAddress.trim();
    }
    if (input.disabled !== undefined) {
      body.disabled = input.disabled ? 'true' : 'false';
    }

    if (existing?.['.id']) {
      await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        `/ppp/secret/${existing['.id']}`,
        'PATCH',
        body
      );
      return { action: 'updated' as const, name: cleanName };
    }

    await fetchRestApi(
      host,
      port,
      useHttps,
      creds.username,
      creds.password,
      '/ppp/secret',
      'PUT',
      body
    );
    return { action: 'created' as const, name: cleanName };
  }

  const apiPort = port === 8470 || port === 8291 ? 8728 : port;
  const client = new RouterOsApiClient();
  try {
    await client.connect(host, apiPort, useHttps || apiPort === 8729);
    await client.login(creds.username, creds.password);

    let secretRes = await client.command(['/ppp/secret/print', `?name=${lookupName}`]);
    let secret = secretRes.find((r) => r.type === '!re');
    if (!secret && lookupName !== cleanName) {
      secretRes = await client.command(['/ppp/secret/print', `?name=${cleanName}`]);
      secret = secretRes.find((r) => r.type === '!re');
    }

    if (secret?.attrs['.id']) {
      const args = ['/ppp/secret/set', `=.id=${secret.attrs['.id']}`, `=name=${cleanName}`];
      if (input.password && input.password.trim()) {
        args.push(`=password=${input.password.trim()}`);
      }
      if (input.profile !== undefined && input.profile.trim()) {
        args.push(`=profile=${input.profile.trim()}`);
      }
      if (input.localAddress !== undefined) {
        args.push(`=local-address=${input.localAddress.trim()}`);
      }
      if (input.remoteAddress !== undefined) {
        args.push(`=remote-address=${input.remoteAddress.trim()}`);
      }
      if (input.disabled !== undefined) {
        args.push(`=disabled=${input.disabled ? 'yes' : 'no'}`);
      }
      await client.command(args);

      if (input.disabled) {
        const activeRes = await client.command(['/ppp/active/print', `?name=${cleanName}`]);
        for (const act of activeRes) {
          if (act.type === '!re' && act.attrs['.id']) {
            await client.command(['/ppp/active/remove', `=.id=${act.attrs['.id']}`]);
          }
        }
      }
      return { action: 'updated' as const, name: cleanName };
    }

    const args = [
      '/ppp/secret/add',
      `=name=${cleanName}`,
      `=password=${input.password && input.password.trim() ? input.password.trim() : '123456'}`,
      '=service=pppoe',
    ];
    if (input.profile && input.profile.trim()) {
      args.push(`=profile=${input.profile.trim()}`);
    }
    if (input.localAddress && input.localAddress.trim()) {
      args.push(`=local-address=${input.localAddress.trim()}`);
    }
    if (input.remoteAddress && input.remoteAddress.trim()) {
      args.push(`=remote-address=${input.remoteAddress.trim()}`);
    }
    if (input.disabled !== undefined) {
      args.push(`=disabled=${input.disabled ? 'yes' : 'no'}`);
    }
    await client.command(args);
    return { action: 'created' as const, name: cleanName };
  } finally {
    client.close();
  }
}

async function fetchMikrotikSingleCustomerUsage(
  creds: RouterCredentials,
  pppoeUsername: string,
  workspaceId?: string
) {
  const { host, port } = parseHostAndPort(creds);
  const { isRest, useHttps } = isRestMode(creds, port);
  const targetName = pppoeUsername.trim();
  if (!targetName) return null;

  let online = false;
  let uptime = '';
  let address = '';
  let downloadBytes = 0;
  let uploadBytes = 0;

  if (isRest) {
    const [activeRows, ifaceRows] = await Promise.all([
      fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        `/ppp/active?name=${encodeURIComponent(targetName)}`
      ).catch(() => []),
      fetchRestApi(host, port, useHttps, creds.username, creds.password, '/interface?type=pppoe-in').catch(() => []),
    ]);
    const act = Array.isArray(activeRows) ? activeRows[0] : null;
    if (act) {
      online = true;
      uptime = String(act.uptime || '');
      address = String(act.address || '');
      downloadBytes = Number(act['bytes-out'] || 0);
      uploadBytes = Number(act['bytes-in'] || 0);
    }
    if (Array.isArray(ifaceRows)) {
      const matchedIface = ifaceRows.find(
        (i) => normalizePppoeIfaceName(String(i?.name || '')) === targetName.toLowerCase()
      );
      if (matchedIface) {
        downloadBytes = Number(matchedIface['tx-byte'] || 0) || downloadBytes;
        uploadBytes = Number(matchedIface['rx-byte'] || 0) || uploadBytes;
      }
    }
  } else {
    const apiPort = port === 8470 || port === 8291 ? 8728 : port;
    const client = new RouterOsApiClient();
    try {
      await client.connect(host, apiPort, useHttps || apiPort === 8729);
      await client.login(creds.username, creds.password);
      const [activeRes, ifaceRes] = await Promise.all([
        client.command(['/ppp/active/print', `?name=${targetName}`]).catch(() => []),
        client
          .command([
            '/interface/print',
            '?type=pppoe-in',
            '=.proplist=name,rx-byte,tx-byte',
          ])
          .catch(() => []),
      ]);
      const act = activeRes.find((r) => r.type === '!re')?.attrs;
      if (act) {
        online = true;
        uptime = act.uptime || '';
        address = act.address || '';
        downloadBytes = Number(act['bytes-out'] || 0);
        uploadBytes = Number(act['bytes-in'] || 0);
      }
      for (const row of ifaceRes) {
        if (row.type !== '!re') continue;
        if (normalizePppoeIfaceName(row.attrs.name || '') === targetName.toLowerCase()) {
          downloadBytes = Number(row.attrs['tx-byte'] || 0) || downloadBytes;
          uploadBytes = Number(row.attrs['rx-byte'] || 0) || uploadBytes;
          break;
        }
      }
    } finally {
      client.close();
    }
  }

  let downloadMbps = 0;
  let uploadMbps = 0;
  const routerKey = `${getRouterKey(host, port, workspaceId)}::cust::${targetName.toLowerCase()}`;
  const now = Date.now();
  const prevSingle = previousTrafficSnapshots.get(routerKey);
  if (prevSingle) {
    const deltaSec = (now - prevSingle.timestamp) / 1000;
    const prevRec = prevSingle.pppoe[targetName.toLowerCase()];
    if (deltaSec >= 0.5 && deltaSec <= 120 && prevRec) {
      const dDown = downloadBytes - prevRec.down;
      const dUp = uploadBytes - prevRec.up;
      if (dDown >= 0) downloadMbps = Number(((dDown * 8) / deltaSec / 1_000_000).toFixed(2));
      if (dUp >= 0) uploadMbps = Number(((dUp * 8) / deltaSec / 1_000_000).toFixed(2));
    }
  }
  previousTrafficSnapshots.set(routerKey, {
    timestamp: now,
    ifaces: {},
    pppoe: { [targetName.toLowerCase()]: { down: downloadBytes, up: uploadBytes } },
  });

  return {
    updatedAt: new Date().toISOString(),
    online,
    uptime,
    address,
    downloadBytes,
    uploadBytes,
    totalBytes: downloadBytes + uploadBytes,
    downloadMbps,
    uploadMbps,
    routerAvailable: true,
  };
}

/* ================= EXPRESS APP & AUTH MIDDLEWARE ================= */

function getBearerToken(req: express.Request): string {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return '';
}

function invalidateSupabaseUserCache(userId?: string, email?: string) {
  const targetId = String(userId || '').trim();
  const targetEmail = String(email || '').trim().toLowerCase();
  for (const [key, entry] of SUPABASE_USER_CACHE.entries()) {
    if (
      (targetId && entry.user.id === targetId) ||
      (targetEmail && entry.user.email?.toLowerCase() === targetEmail)
    ) {
      SUPABASE_USER_CACHE.delete(key);
    }
  }
}

function findApprovedParentAdmin(emailOrId?: string): StoredUser | undefined {
  const needle = String(emailOrId || '').trim().toLowerCase();
  if (!needle) return undefined;
  const matches = appStore.users.filter(
    (u) =>
      u.status === 'approved' &&
      (userHasRole(u, 'admin') || isSuperAdminStored(u)) &&
      (u.id.toLowerCase() === needle || (u.email && u.email.toLowerCase() === needle))
  );
  if (matches.length === 0) return undefined;
  const uuidMatch = matches.find((u) => isUuidString(u.id));
  if (uuidMatch) return uuidMatch;

  const first = matches[0];
  if (first.email) {
    const emailLower = first.email.trim().toLowerCase();
    const uuidByEmail = appStore.users.find(
      (u) =>
        isEligibleParentAdmin(u) &&
        isUuidString(u.id) &&
        u.email &&
        u.email.trim().toLowerCase() === emailLower
    );
    if (uuidByEmail) return uuidByEmail;
  }

  if (isPlaceholderUserId(first.id) && isSuperAdminStored(first)) {
    const uuidSuperAdmin = appStore.users.find(
      (u) => isEligibleParentAdmin(u) && isSuperAdminStored(u) && isUuidString(u.id)
    );
    if (uuidSuperAdmin) return uuidSuperAdmin;
  }

  return first;
}

function isUserPermanentlyDeleted(userId?: string, email?: string): boolean {
  const cleanId = String(userId || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail === SUPER_ADMIN_EMAIL) return false;
  return (appStore.deletedUsers || []).some(
    (d) =>
      (cleanId && d.id === cleanId) ||
      (cleanEmail && d.email && d.email.toLowerCase() === cleanEmail)
  );
}

function recordPermanentUserDeletion(target: StoredUser, actorLabel?: string) {
  const cleanId = String(target.id || '').trim();
  const cleanEmail = String(target.email || '').trim().toLowerCase();
  if (!Array.isArray(appStore.deletedUsers)) {
    appStore.deletedUsers = [];
  }
  const already = appStore.deletedUsers.some(
    (d) => (cleanId && d.id === cleanId) || (cleanEmail && d.email === cleanEmail)
  );
  if (!already) {
    appStore.deletedUsers.push({
      id: cleanId,
      email: cleanEmail,
      deletedAt: new Date().toISOString(),
      deletedBy: actorLabel,
    });
  }
  if (target.workspaceId && appStore.workspaces[target.workspaceId]) {
    const ws = appStore.workspaces[target.workspaceId];
    if (ws.ownerUserId === target.id || !target.parentAdminId) {
      delete appStore.workspaces[target.workspaceId];
      for (const [key, claim] of Object.entries(appStore.routerWorkspaceMap)) {
        if (claim.ownerUserId === target.id || claim.workspaceId === target.workspaceId) {
          delete appStore.routerWorkspaceMap[key];
        }
      }
    }
  }
  invalidateSupabaseUserCache(target.id, target.email);
}

type SupabaseAdminCleanupResult = {
  ok: boolean;
  skipped?: boolean;
  mode?: 'delete' | 'ban';
  status?: number;
  message?: string;
};

type TopologyCleanupResult = {
  ok: boolean;
  skipped?: boolean;
  deletedRoutes?: number;
  deletedNodes?: number;
  message?: string;
};

function getServerSupabaseServiceRoleKey(): string {
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return key && key !== 'MY_SUPABASE_SERVICE_ROLE_KEY' ? key : '';
}

function extractCallerSupabaseJwt(req: express.Request): string {
  const rawSupaHeader = req.headers['x-supabase-access-token'];
  const bearerHeader = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const bodyAccessToken =
    typeof (req.body as { accessToken?: unknown } | undefined)?.accessToken === 'string'
      ? String((req.body as { accessToken?: string }).accessToken).trim()
      : '';
  return (
    (typeof rawSupaHeader === 'string' && rawSupaHeader.split('.').length === 3
      ? rawSupaHeader.trim()
      : '') ||
    (bodyAccessToken.split('.').length === 3 ? bodyAccessToken : '') ||
    (bearerHeader.split('.').length === 3 ? bearerHeader : '')
  );
}

function findSubordinatesOfAdmin(targetAdmin: StoredUser): StoredUser[] {
  const adminId = String(targetAdmin.id || '').trim();
  const adminEmailLower = String(targetAdmin.email || '').trim().toLowerCase();
  const adminWsId = String(targetAdmin.workspaceId || '').trim();
  const rememberedUuid = adminEmailLower
    ? getRememberedAdminSupabaseUuid(adminEmailLower)
    : undefined;

  return appStore.users.filter((u) => {
    if (u.id === adminId || isSuperAdminStored(u)) return false;
    const uRoles = getEffectiveRoles(u);
    const isIndependentAdmin =
      uRoles.includes('admin') && !u.parentAdminId && !u.parentAdminEmail;
    if (isIndependentAdmin) return false;

    const matchById = Boolean(u.parentAdminId && u.parentAdminId === adminId);
    const matchByRememberedUuid = Boolean(
      rememberedUuid && u.parentAdminId && u.parentAdminId === rememberedUuid
    );
    const matchByEmail = Boolean(
      adminEmailLower &&
        u.parentAdminEmail &&
        u.parentAdminEmail.trim().toLowerCase() === adminEmailLower
    );
    const matchByWorkspace = Boolean(
      !uRoles.includes('admin') &&
        adminWsId &&
        u.workspaceId &&
        u.workspaceId === adminWsId
    );
    return matchById || matchByRememberedUuid || matchByEmail || matchByWorkspace;
  });
}

async function revokeOrDeleteSupabaseAuthUser(
  userId: string,
  mode: 'delete' | 'ban'
): Promise<SupabaseAdminCleanupResult> {
  if (!isUuidString(userId)) {
    return {
      ok: false,
      skipped: true,
      mode,
      message: 'ID akun belum berupa UUID Supabase valid.',
    };
  }
  const serviceRoleKey = getServerSupabaseServiceRoleKey();
  if (!SUPABASE_PUBLIC.url || !serviceRoleKey) {
    return {
      ok: false,
      skipped: true,
      mode,
      message:
        'SUPABASE_SERVICE_ROLE_KEY belum diatur di server; akses dicabut lewat RBAC server (status/tokenVersion/deletedUsers).',
    };
  }

  try {
    const endpoint = `${SUPABASE_PUBLIC.url}/auth/v1/admin/users/${encodeURIComponent(userId)}`;
    const resp =
      mode === 'delete'
        ? await fetch(endpoint, {
            method: 'DELETE',
            headers: {
              apikey: serviceRoleKey,
              Authorization: `Bearer ${serviceRoleKey}`,
            },
          })
        : await fetch(endpoint, {
            method: 'PUT',
            headers: {
              apikey: serviceRoleKey,
              Authorization: `Bearer ${serviceRoleKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ban_duration: '876000h' }),
          });

    if (resp.ok || (mode === 'delete' && resp.status === 404)) {
      return {
        ok: true,
        mode,
        status: resp.status,
      };
    }
    const errText = await resp.text().catch(() => '');
    return {
      ok: false,
      mode,
      status: resp.status,
      message: errText || `Supabase Auth admin API mengembalikan HTTP ${resp.status}.`,
    };
  } catch (err) {
    return {
      ok: false,
      mode,
      message: err instanceof Error ? err.message : 'Gagal menghubungi Supabase Auth admin API.',
    };
  }
}

async function cleanupSupabaseTopologyForOwner(
  ownerId: string,
  callerSupaToken?: string
): Promise<TopologyCleanupResult> {
  if (!isUuidString(ownerId)) {
    return {
      ok: false,
      skipped: true,
      message: 'ID Admin belum berupa UUID Supabase valid.',
    };
  }
  const serviceRoleKey = getServerSupabaseServiceRoleKey();
  const authKey = serviceRoleKey || SUPABASE_PUBLIC.anonKey;
  const authBearer =
    serviceRoleKey ||
    (callerSupaToken && callerSupaToken.split('.').length === 3 ? callerSupaToken : '');
  if (!SUPABASE_PUBLIC.url || !authKey || !authBearer) {
    return {
      ok: false,
      skipped: true,
      message:
        'Kredensial server (SUPABASE_SERVICE_ROLE_KEY atau token Supabase penyetuju) tidak tersedia untuk membersihkan topology_nodes/topology_routes.',
    };
  }

  const headers: Record<string, string> = {
    apikey: authKey,
    Authorization: `Bearer ${authBearer}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  };

  try {
    // Step 1: Collect owned node IDs so FK references on topology_routes can be cleared before deleting nodes
    const nodesRes = await fetch(
      `${SUPABASE_PUBLIC.url}/rest/v1/topology_nodes?select=id&user_id=eq.${encodeURIComponent(ownerId)}`,
      { method: 'GET', headers }
    );
    if (!nodesRes.ok) {
      const errText = await nodesRes.text().catch(() => '');
      const lower = errText.toLowerCase();
      if (lower.includes('42703') || (lower.includes('user_id') && lower.includes('does not exist'))) {
        return {
          ok: false,
          skipped: true,
          message:
            'Kolom user_id belum ada di tabel topology_nodes; pembersihan dilewati demi mencegah penghapusan data tenant lain.',
        };
      }
      return {
        ok: false,
        message: errText || `Gagal membaca topology_nodes (HTTP ${nodesRes.status}).`,
      };
    }

    const ownedNodes = (await nodesRes.json().catch(() => [])) as Array<{ id?: string }>;
    const ownedNodeIds = ownedNodes
      .map((r) => String(r.id || '').trim())
      .filter((id) => isUuidString(id));

    let deletedRoutes = 0;

    // Step 2: Delete topology_routes owned by this Admin
    const delRoutesByOwnerRes = await fetch(
      `${SUPABASE_PUBLIC.url}/rest/v1/topology_routes?user_id=eq.${encodeURIComponent(ownerId)}`,
      { method: 'DELETE', headers }
    );
    if (delRoutesByOwnerRes.ok) {
      const rows = (await delRoutesByOwnerRes.json().catch(() => [])) as unknown[];
      deletedRoutes += Array.isArray(rows) ? rows.length : 0;
    }

    // Step 3: Delete any topology_routes referencing owned nodes (prevents NO ACTION FK constraint failure)
    if (ownedNodeIds.length > 0) {
      const chunkSize = 40;
      for (let i = 0; i < ownedNodeIds.length; i += chunkSize) {
        const chunk = ownedNodeIds.slice(i, i + chunkSize);
        const idList = `(${chunk.join(',')})`;
        for (const col of ['from_node_id', 'to_node_id']) {
          const resRef = await fetch(
            `${SUPABASE_PUBLIC.url}/rest/v1/topology_routes?${col}=in.${encodeURIComponent(idList)}&user_id=eq.${encodeURIComponent(ownerId)}`,
            { method: 'DELETE', headers }
          );
          if (resRef.ok) {
            const rows = (await resRef.json().catch(() => [])) as unknown[];
            deletedRoutes += Array.isArray(rows) ? rows.length : 0;
          }
        }
      }
    }

    // Step 4: Detach self-referencing parent_id inside owned topology_nodes
    await fetch(
      `${SUPABASE_PUBLIC.url}/rest/v1/topology_nodes?user_id=eq.${encodeURIComponent(ownerId)}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ parent_id: null }),
      }
    ).catch(() => {});

    // Step 5: Delete topology_nodes owned by this Admin
    const delNodesRes = await fetch(
      `${SUPABASE_PUBLIC.url}/rest/v1/topology_nodes?user_id=eq.${encodeURIComponent(ownerId)}`,
      { method: 'DELETE', headers }
    );
    if (!delNodesRes.ok) {
      const errText = await delNodesRes.text().catch(() => '');
      return {
        ok: false,
        deletedRoutes,
        message: errText || `Gagal menghapus topology_nodes (HTTP ${delNodesRes.status}).`,
      };
    }
    const deletedNodeRows = (await delNodesRes.json().catch(() => [])) as unknown[];
    const deletedNodes = Array.isArray(deletedNodeRows) ? deletedNodeRows.length : 0;

    return {
      ok: true,
      deletedRoutes,
      deletedNodes,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Gagal membersihkan data topologi Supabase.',
    };
  }
}

async function cleanupAdminSubordinatesAndTopology(
  targetAdmin: StoredUser,
  actorLabel: string,
  mode: 'delete' | 'disable',
  callerSupaToken?: string
): Promise<{
  affectedSubordinates: Array<{ id: string; email: string; role: string; authCleanup: SupabaseAdminCleanupResult }>;
  topologyCleanup?: TopologyCleanupResult;
  adminAuthCleanup?: SupabaseAdminCleanupResult;
}> {
  const subordinates = findSubordinatesOfAdmin(targetAdmin);
  const affectedSubordinates: Array<{
    id: string;
    email: string;
    role: string;
    authCleanup: SupabaseAdminCleanupResult;
  }> = [];

  const adminEmailLower = String(targetAdmin.email || '').trim().toLowerCase();
  const adminOwnerUuid = isUuidString(targetAdmin.id)
    ? targetAdmin.id
    : getRememberedAdminSupabaseUuid(adminEmailLower) || targetAdmin.id;

  let topologyCleanup: TopologyCleanupResult | undefined;
  if (mode === 'delete') {
    // Clean up topology_routes & topology_nodes BEFORE deleting the Admin user to avoid NO ACTION FK failures
    topologyCleanup = await cleanupSupabaseTopologyForOwner(adminOwnerUuid, callerSupaToken);

    for (const sub of subordinates) {
      recordPermanentUserDeletion(sub, actorLabel);
      const subIdx = appStore.users.findIndex((u) => u.id === sub.id);
      if (subIdx >= 0) {
        appStore.users.splice(subIdx, 1);
      }
      const authCleanup = await revokeOrDeleteSupabaseAuthUser(sub.id, 'delete');
      affectedSubordinates.push({
        id: sub.id,
        email: sub.email || sub.username,
        role: getEffectiveRoles(sub).join(', '),
        authCleanup,
      });
    }

    if (adminEmailLower && appStore.adminUuidByEmail) {
      delete appStore.adminUuidByEmail[adminEmailLower];
    }

    const adminAuthCleanup = await revokeOrDeleteSupabaseAuthUser(adminOwnerUuid, 'delete');
    return { affectedSubordinates, topologyCleanup, adminAuthCleanup };
  }

  // mode === 'disable': revoke access on all bound subordinates without deleting topology data
  for (const sub of subordinates) {
    sub.status = 'disabled';
    sub.tokenVersion += 1;
    sub.accessVersion = (sub.accessVersion ?? 1) + 1;
    invalidateSupabaseUserCache(sub.id, sub.email);
    const authCleanup = await revokeOrDeleteSupabaseAuthUser(sub.id, 'ban');
    affectedSubordinates.push({
      id: sub.id,
      email: sub.email || sub.username,
      role: getEffectiveRoles(sub).join(', '),
      authCleanup,
    });
  }

  targetAdmin.tokenVersion += 1;
  const adminAuthCleanup = await revokeOrDeleteSupabaseAuthUser(adminOwnerUuid, 'ban');
  return { affectedSubordinates, adminAuthCleanup };
}

function reconcileSupabaseUserRecord(data: {
  id: string;
  email?: string;
  created_at?: string;
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
}): StoredUser | null {
  const emailStr = String(data.email || '').trim();
  const emailLower = emailStr.toLowerCase();
  if (isUserPermanentlyDeleted(data.id, emailLower)) {
    return null;
  }
  const meta =
    data.user_metadata && typeof data.user_metadata === 'object' ? data.user_metadata : {};
  const appMeta =
    data.app_metadata && typeof data.app_metadata === 'object' ? data.app_metadata : {};
  const isOwnerEmail = emailLower === SUPER_ADMIN_EMAIL;

  const usernameFromMeta =
    typeof meta.username === 'string' && meta.username.trim()
      ? meta.username.trim()
      : emailStr
        ? emailStr.split('@')[0]
        : `user-${String(data.id).slice(0, 6)}`;
  const displayNameFromMeta =
    typeof meta.display_name === 'string' && meta.display_name.trim()
      ? meta.display_name.trim()
      : typeof meta.full_name === 'string' && meta.full_name.trim()
        ? meta.full_name.trim()
        : usernameFromMeta;

  // Never trust role, approved/status, or parent_admin_id from user-editable user_metadata.
  // Only server-managed app_metadata and server appStore are authoritative.
  const appParentIdRaw = String(appMeta.parent_admin_id ?? '').trim();
  const appParentEmailRaw = String(appMeta.parent_admin_email ?? '').trim();
  const metaParentEmailHint = String(meta.parent_admin_email ?? '').trim();

  let existing = appStore.users.find(
    (u) => u.id === data.id || (emailLower && u.email && u.email.toLowerCase() === emailLower)
  );

  let storeChanged = false;
  if (existing) {
    // Re-bind placeholder ID to the real Supabase UUID on first login while keeping workspace isolation!
    if (existing.id !== data.id) {
      const oldId = existing.id;
      const existingRoles = getEffectiveRoles(existing);
      const isExistingSubordinate = !isOwnerEmail && !existingRoles.includes('admin');
      if (isExistingSubordinate) {
        // Keep subordinate strictly bound to their parent Admin's workspaceId and parentAdminId!
        existing.id = data.id;
        reconcileSubordinateWorkspaceBinding(existing);
        storeChanged = true;
      } else {
        const oldWsId = existing.workspaceId;
        const newWsId = `WS-${data.id}`;
        const oldWs = oldWsId ? appStore.workspaces[oldWsId] : undefined;
        const existingNewWs = appStore.workspaces[newWsId];
        if (
          oldWs &&
          (!existingNewWs ||
            (isWorkspaceEffectivelyEmpty(existingNewWs) && !isWorkspaceEffectivelyEmpty(oldWs)))
        ) {
          oldWs.id = newWsId;
          oldWs.ownerUserId = data.id;
          appStore.workspaces[newWsId] = oldWs;
          delete appStore.workspaces[oldWsId];
        } else if (!existingNewWs && oldWs) {
          oldWs.id = newWsId;
          oldWs.ownerUserId = data.id;
          appStore.workspaces[newWsId] = oldWs;
          delete appStore.workspaces[oldWsId];
        }
        // Update children referencing oldId or the same parent admin email
        for (const child of appStore.users) {
          const matchesOldId = child.parentAdminId === oldId;
          const matchesEmail = Boolean(
            emailLower &&
              child.parentAdminEmail &&
              child.parentAdminEmail.trim().toLowerCase() === emailLower
          );
          if (matchesOldId || matchesEmail) {
            child.parentAdminId = data.id;
            child.parentAdminEmail = emailStr || child.parentAdminEmail;
            child.workspaceId = newWsId;
          }
        }
        existing.id = data.id;
        existing.workspaceId = newWsId;
        storeChanged = true;
      }
    }
    if (emailStr && existing.email !== emailStr) {
      existing.email = emailStr;
      storeChanged = true;
    }
    if (isOwnerEmail) {
      existing.role = 'super_admin';
      existing.roles = ['super_admin', 'admin', 'teknisi', 'kasir'];
      existing.status = 'approved';
      storeChanged = true;
    }
    if (isEligibleParentAdmin(existing) && isUuidString(existing.id) && existing.email) {
      if (rememberAdminSupabaseUuid(existing.email, existing.id)) {
        storeChanged = true;
      }
    }
    const isSubordinate =
      !isOwnerEmail && !getEffectiveRoles(existing).includes('admin');
    if (isSubordinate) {
      if (appParentEmailRaw && isUuidString(appParentIdRaw)) {
        if (rememberAdminSupabaseUuid(appParentEmailRaw, appParentIdRaw)) {
          storeChanged = true;
        }
      }
      if (isUuidString(appParentIdRaw) && !isUuidString(existing.parentAdminId)) {
        existing.parentAdminId = appParentIdRaw;
        existing.workspaceId = `WS-${appParentIdRaw}`;
        storeChanged = true;
      }
      if (appParentEmailRaw && !existing.parentAdminEmail) {
        existing.parentAdminEmail = appParentEmailRaw;
        storeChanged = true;
      }
      if (reconcileSubordinateWorkspaceBinding(existing)) {
        storeChanged = true;
      }
    }
    if (storeChanged) saveStore(appStore);
    return existing;
  }

  // First appearance on this server instance:
  // Ignore role, status/approved, and parent_admin_id from user_metadata.
  // Always create non-owner accounts as 'pending' with least-privilege role unless server app_metadata specifies otherwise.
  const trustedRawRoles = Array.isArray(appMeta.roles)
    ? appMeta.roles
    : typeof appMeta.role === 'string' && appMeta.role.trim()
      ? [appMeta.role.trim()]
      : undefined;
  const parsedRoles = isOwnerEmail
    ? sanitizeRoles(['super_admin', 'admin', 'teknisi', 'kasir'], undefined, emailStr, 'kasir')
    : trustedRawRoles
      ? sanitizeRoles(trustedRawRoles, undefined, emailStr, 'kasir')
      : (['kasir'] as AppRole[]);

  const parentLookupEmail = appParentEmailRaw || metaParentEmailHint;
  const parentUser = findApprovedParentAdmin(parentLookupEmail);
  const needsParent = !isOwnerEmail && !parsedRoles.includes('admin');
  const rememberedParentUuid = needsParent
    ? getRememberedAdminSupabaseUuid(parentLookupEmail || parentUser?.email)
    : undefined;
  const recoveredParentId = needsParent
    ? isUuidString(appParentIdRaw)
      ? appParentIdRaw
      : isUuidString(parentUser?.id)
        ? parentUser.id
        : isUuidString(rememberedParentUuid)
          ? rememberedParentUuid
          : parentUser?.id
    : undefined;
  if (needsParent && appParentEmailRaw && isUuidString(appParentIdRaw)) {
    rememberAdminSupabaseUuid(appParentEmailRaw, appParentIdRaw);
  }
  const recoveredStatus: StoredUser['status'] = isOwnerEmail ? 'approved' : 'pending';

  const nowIso = new Date().toISOString();
  const wsId =
    needsParent && recoveredParentId
      ? isUuidString(recoveredParentId) && !isUuidString(parentUser?.id)
        ? `WS-${recoveredParentId}`
        : parentUser?.workspaceId || `WS-${recoveredParentId}`
      : `WS-${data.id}`;

  const createdUser: StoredUser = {
    id: String(data.id),
    email: emailStr,
    username: usernameFromMeta,
    displayName: displayNameFromMeta,
    whatsapp:
      typeof meta.whatsapp === 'string' && meta.whatsapp.trim()
        ? meta.whatsapp.trim()
        : undefined,
    passwordHash: '',
    role: getPrimaryRoleFromList(parsedRoles),
    roles: parsedRoles,
    status: recoveredStatus,
    workspaceId: wsId,
    parentAdminId: recoveredParentId,
    parentAdminEmail: needsParent ? parentUser?.email || appParentEmailRaw || undefined : undefined,
    tokenVersion: 1,
    accessVersion: 1,
    createdAt: typeof data.created_at === 'string' ? data.created_at : nowIso,
    approvedAt: recoveredStatus === 'approved' ? nowIso : undefined,
  };

  appStore.users.push(createdUser);
  if (isEligibleParentAdmin(createdUser) && isUuidString(createdUser.id) && createdUser.email) {
    rememberAdminSupabaseUuid(createdUser.email, createdUser.id);
  }
  if (isOwnerEmail && !appStore.workspaces[wsId]) {
    appStore.workspaces[wsId] = createEmptyWorkspace(wsId, createdUser.id);
  }
  saveStore(appStore);
  return createdUser;
}

async function resolveAdminUuidFromSupabaseProfiles(
  emailLower: string,
  callerSupaToken: string
): Promise<string | undefined> {
  if (
    !emailLower ||
    !callerSupaToken ||
    callerSupaToken.split('.').length !== 3 ||
    !SUPABASE_PUBLIC.url ||
    !SUPABASE_PUBLIC.anonKey
  ) {
    return undefined;
  }
  const existing = getRememberedAdminSupabaseUuid(emailLower);
  if (isUuidString(existing)) return existing;
  try {
    const res = await fetch(
      `${SUPABASE_PUBLIC.url}/rest/v1/profiles?select=id,email&email=eq.${encodeURIComponent(emailLower)}&limit=1`,
      {
        headers: {
          apikey: SUPABASE_PUBLIC.anonKey,
          Authorization: `Bearer ${callerSupaToken}`,
        },
      }
    );
    if (!res.ok) return undefined;
    const rows = (await res.json().catch(() => [])) as Array<{ id?: string; email?: string }>;
    const foundId = String(rows?.[0]?.id || '').trim();
    if (isUuidString(foundId)) {
      rememberAdminSupabaseUuid(emailLower, foundId);
      saveStore(appStore);
      return foundId;
    }
  } catch {
    // Non-blocking fallback
  }
  return undefined;
}

type ProfileParentSyncResult = {
  ok: boolean;
  skipped?: boolean;
  method?: 'patch' | 'upsert';
  status?: number;
  message?: string;
};

async function resolveSubordinateParentBindingForApproval(
  actor: StoredUser,
  target: StoredUser,
  callerSupaToken: string
): Promise<{ parentId?: string; parentEmail?: string; workspaceId: string }> {
  if (isEligibleParentAdmin(actor) && isUuidString(actor.id) && actor.email) {
    rememberAdminSupabaseUuid(actor.email, actor.id);
  }

  const byEmail = findApprovedParentAdmin(target.parentAdminEmail);
  const byId = findApprovedParentAdmin(target.parentAdminId);
  const actorIsSuper = isSuperAdminStored(actor);

  let chosenParent: StoredUser | undefined;
  if (!actorIsSuper) {
    if (isUuidString(actor.id)) {
      chosenParent = actor;
    } else if (byEmail && isUuidString(byEmail.id)) {
      chosenParent = byEmail;
    } else if (byId && isUuidString(byId.id)) {
      chosenParent = byId;
    } else {
      chosenParent = byEmail || byId || actor;
    }
  } else {
    if (byEmail && isUuidString(byEmail.id)) {
      chosenParent = byEmail;
    } else if (byId && isUuidString(byId.id)) {
      chosenParent = byId;
    } else {
      chosenParent = byEmail || byId || actor;
    }
  }

  const parentEmail = String(
    chosenParent?.email || target.parentAdminEmail || actor.email || ''
  ).trim();
  const parentEmailLower = parentEmail.toLowerCase();

  const actorMatchesParent =
    !actorIsSuper ||
    !target.parentAdminEmail ||
    (actor.email && actor.email.trim().toLowerCase() === parentEmailLower);

  let resolvedUuid: string | undefined = isUuidString(chosenParent?.id)
    ? chosenParent.id
    : getRememberedAdminSupabaseUuid(parentEmailLower);

  if (!resolvedUuid && isUuidString(target.parentAdminId)) {
    resolvedUuid = target.parentAdminId;
  }
  if (!resolvedUuid && actorMatchesParent && isUuidString(actor.id)) {
    resolvedUuid = actor.id;
  }
  if (!resolvedUuid && parentEmailLower && callerSupaToken) {
    resolvedUuid = await resolveAdminUuidFromSupabaseProfiles(parentEmailLower, callerSupaToken);
  }

  if (resolvedUuid && parentEmailLower) {
    rememberAdminSupabaseUuid(parentEmailLower, resolvedUuid);
  }

  const finalParentId =
    resolvedUuid ||
    (isUuidString(target.parentAdminId)
      ? target.parentAdminId
      : chosenParent?.id || target.parentAdminId);
  const finalWorkspaceId = isUuidString(finalParentId)
    ? `WS-${finalParentId}`
    : chosenParent?.workspaceId || (finalParentId ? `WS-${finalParentId}` : target.workspaceId || `WS-${target.id}`);

  if (finalParentId) {
    target.parentAdminId = finalParentId;
  }
  if (parentEmail) {
    target.parentAdminEmail = parentEmail;
  }
  target.workspaceId = finalWorkspaceId;

  return {
    parentId: finalParentId,
    parentEmail: target.parentAdminEmail,
    workspaceId: finalWorkspaceId,
  };
}

async function syncSubordinateParentProfileToSupabase(
  target: StoredUser,
  parentUuid: string | undefined,
  callerSupaToken: string
): Promise<ProfileParentSyncResult> {
  if (!isUuidString(target.id)) {
    return {
      ok: false,
      skipped: true,
      message: 'ID akun bawahan belum berupa UUID Supabase valid.',
    };
  }
  if (!isUuidString(parentUuid)) {
    return {
      ok: false,
      skipped: true,
      message: 'UUID Admin Induk belum valid untuk disinkronkan ke public.profiles.',
    };
  }
  if (
    !callerSupaToken ||
    callerSupaToken.split('.').length !== 3 ||
    !SUPABASE_PUBLIC.url ||
    !SUPABASE_PUBLIC.anonKey
  ) {
    return {
      ok: false,
      skipped: true,
      message: 'Token Supabase penyetuju tidak tersedia untuk sinkronisasi public.profiles.',
    };
  }

  const headers: Record<string, string> = {
    apikey: SUPABASE_PUBLIC.anonKey,
    Authorization: `Bearer ${callerSupaToken}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  };

  try {
    const patchBody: Record<string, unknown> = {
      parent_admin_id: parentUuid,
    };
    if (target.email) patchBody.email = target.email;
    if (target.displayName) patchBody.display_name = target.displayName;

    const patchRes = await fetch(
      `${SUPABASE_PUBLIC.url}/rest/v1/profiles?id=eq.${encodeURIComponent(target.id)}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify(patchBody),
      }
    );

    if (patchRes.ok) {
      const updatedRows = (await patchRes.json().catch(() => [])) as Array<{ id?: string }>;
      if (Array.isArray(updatedRows) && updatedRows.length > 0) {
        return {
          ok: true,
          method: 'patch',
          status: patchRes.status,
          message: 'public.profiles.parent_admin_id berhasil diperbarui.',
        };
      }
    } else if (patchRes.status === 400) {
      const errText = await patchRes.text().catch(() => '');
      return {
        ok: false,
        method: 'patch',
        status: patchRes.status,
        message: errText || 'Skema tabel public.profiles menolak pembaruan parent_admin_id.',
      };
    }

    const upsertRes = await fetch(
      `${SUPABASE_PUBLIC.url}/rest/v1/profiles?on_conflict=id`,
      {
        method: 'POST',
        headers: {
          ...headers,
          Prefer: 'resolution=merge-duplicates,return=representation',
        },
        body: JSON.stringify({
          id: target.id,
          email: target.email || '',
          display_name: target.displayName || '',
          parent_admin_id: parentUuid,
        }),
      }
    );

    if (upsertRes.ok) {
      const upsertedRows = (await upsertRes.json().catch(() => [])) as Array<{ id?: string }>;
      if (Array.isArray(upsertedRows) && upsertedRows.length > 0) {
        return {
          ok: true,
          method: 'upsert',
          status: upsertRes.status,
          message: 'public.profiles berhasil di-upsert dengan parent_admin_id Admin Induk.',
        };
      }
    }

    const errText = await upsertRes.text().catch(() => '');
    return {
      ok: false,
      method: 'upsert',
      status: upsertRes.status,
      message:
        errText ||
        `Sinkronisasi public.profiles ditolak atau tidak berdampak (HTTP ${upsertRes.status}).`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Gagal menghubungi REST Supabase profiles.',
    };
  }
}

async function hydrateWorkspaceFromSupabaseRest(
  ownerUuid: string,
  targetWsId: string,
  callerSupaToken: string
): Promise<{
  hydrated: boolean;
  customerRowCount: number;
  error?: string;
}> {
  if (
    !isUuidString(ownerUuid) ||
    !callerSupaToken ||
    callerSupaToken.split('.').length !== 3 ||
    !SUPABASE_PUBLIC.url ||
    !SUPABASE_PUBLIC.anonKey
  ) {
    return { hydrated: false, customerRowCount: 0 };
  }
  const headers = {
    apikey: SUPABASE_PUBLIC.anonKey,
    Authorization: `Bearer ${callerSupaToken}`,
  };
  const ownerFilter = `user_id=eq.${encodeURIComponent(ownerUuid)}`;
  try {
    const [custRes, invRes, txRes, logRes] = await Promise.all([
      fetch(
        `${SUPABASE_PUBLIC.url}/rest/v1/customers?select=id,user_id,name,address,phone,package_name,monthly_fee,status,created_at&${ownerFilter}&order=created_at.asc`,
        { headers }
      ),
      fetch(
        `${SUPABASE_PUBLIC.url}/rest/v1/invoices?select=id,user_id,customer_id,period,amount,status,due_date,paid_at,created_at&${ownerFilter}&order=created_at.desc`,
        { headers }
      ),
      fetch(
        `${SUPABASE_PUBLIC.url}/rest/v1/transactions?select=id,user_id,customer_id,invoice_id,amount,payment_method,notes,created_at&${ownerFilter}&order=created_at.desc`,
        { headers }
      ),
      fetch(
        `${SUPABASE_PUBLIC.url}/rest/v1/activity_logs?select=id,user_id,action,details,created_at&${ownerFilter}&order=created_at.desc&limit=200`,
        { headers }
      ),
    ]);

    if (!custRes.ok) {
      const errText = await custRes.text().catch(() => '');
      return {
        hydrated: false,
        customerRowCount: 0,
        error: `HTTP ${custRes.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`,
      };
    }

    const custRows = (await custRes.json().catch(() => [])) as Array<Record<string, unknown>>;
    const invRows = invRes.ok
      ? ((await invRes.json().catch(() => [])) as Array<Record<string, unknown>>)
      : [];
    const txRows = txRes.ok
      ? ((await txRes.json().catch(() => [])) as Array<Record<string, unknown>>)
      : [];
    const logRows = logRes.ok
      ? ((await logRes.json().catch(() => [])) as Array<Record<string, unknown>>)
      : [];

    if (!Array.isArray(custRows) || custRows.length === 0) {
      if (txRows.length === 0 && invRows.length === 0 && logRows.length === 0) {
        return { hydrated: false, customerRowCount: 0 };
      }
    }

    const customers = (Array.isArray(custRows) ? custRows : []).map((row) => ({
      id: String(row.id || ''),
      supabaseId: String(row.id || ''),
      name: String(row.name || 'Pelanggan'),
      address: String(row.address || ''),
      whatsapp: String(row.phone || ''),
      packageName: String(row.package_name || ''),
      monthlyFee: Number(row.monthly_fee) || 0,
      mikrotikStatus:
        row.status === 'Isolir' || row.status === 'Non Aktif' ? row.status : 'Aktif',
    }));
    const custNameById = new Map(customers.map((c) => [c.supabaseId, c.name]));

    const txByInvoiceId = new Map<string, Record<string, unknown>>();
    for (const tx of Array.isArray(txRows) ? txRows : []) {
      const invId = String(tx.invoice_id || '');
      if (invId && !txByInvoiceId.has(invId)) txByInvoiceId.set(invId, tx);
    }

    const transactions = (Array.isArray(txRows) ? txRows : []).map((tx) => ({
      id: String(tx.id || ''),
      customerId: tx.customer_id ? String(tx.customer_id) : null,
      customerName: tx.customer_id ? custNameById.get(String(tx.customer_id)) : undefined,
      invoiceId: tx.invoice_id ? String(tx.invoice_id) : null,
      amount: Number(tx.amount) || 0,
      paymentMethod: String(tx.payment_method || 'Tunai'),
      notes: String(tx.notes || ''),
      createdAt: String(tx.created_at || new Date().toISOString()),
    }));

    const payments: Array<Record<string, unknown>> = [];
    for (const inv of Array.isArray(invRows) ? invRows : []) {
      if (inv.status !== 'Lunas' && !inv.paid_at) continue;
      const periodStr = String(inv.period || '');
      const m = periodStr.match(/^(\d{4})-(\d{1,2})$/);
      if (!m) continue;
      const matchedTx = txByInvoiceId.get(String(inv.id || ''));
      const paidDate = inv.paid_at
        ? String(inv.paid_at).slice(0, 10)
        : String(matchedTx?.created_at || inv.created_at || '').slice(0, 10);
      payments.push({
        id: String(matchedTx?.id || inv.id || ''),
        supabaseInvoiceId: String(inv.id || ''),
        supabaseTransactionId: matchedTx?.id ? String(matchedTx.id) : undefined,
        customerId: String(inv.customer_id || ''),
        billingYear: Number(m[1]),
        billingMonth: Number(m[2]),
        amount: Number(inv.amount) || Number(matchedTx?.amount) || 0,
        method: String(matchedTx?.payment_method || 'Tunai'),
        paidDate,
      });
    }

    const allowedActivityCategories = new Set<ActivityRecord['category']>([
      'auth',
      'customer',
      'hotspot',
      'mikrotik',
      'olt',
      'payment',
      'remote-ont',
      'settings',
      'topology',
    ]);
    const activities: ActivityRecord[] = (Array.isArray(logRows) ? logRows : [])
      .map((row): ActivityRecord => {
        const rawDetails = String(row.details || '');
        let detail = rawDetails;
        let category: ActivityRecord['category'] = 'settings';
        let deviceLabel = 'Cloud';
        if (rawDetails.startsWith('{')) {
          try {
            const parsed = JSON.parse(rawDetails) as {
              detail?: string;
              category?: string;
              deviceLabel?: string;
            };
            detail = String(parsed.detail || '');
            const candidate = String(parsed.category || 'settings') as ActivityRecord['category'];
            category = allowedActivityCategories.has(candidate) ? candidate : 'settings';
            deviceLabel = String(parsed.deviceLabel || 'Cloud');
          } catch {
            // keep raw text
          }
        }
        return {
          id: String(row.id || ''),
          username: 'Admin',
          action: String(row.action || 'Aktivitas'),
          detail,
          category,
          deviceLabel,
          timestamp: String(row.created_at || new Date().toISOString()),
        };
      })
      .filter((a) => a.category !== 'auth');

    const current =
      appStore.workspaces[targetWsId] || createEmptyWorkspace(targetWsId, ownerUuid);
    if (isWorkspaceEffectivelyEmpty(current)) {
      current.id = targetWsId;
      current.ownerUserId = ownerUuid;
      touchWorkspaceVersion(current);
      if (customers.length > 0) current.customers = customers;
      if (payments.length > 0) current.payments = payments;
      if (transactions.length > 0) current.transactions = transactions;
      if (activities.length > 0) current.activities = activities;
      appStore.workspaces[targetWsId] = current;
      saveStore(appStore);
      return { hydrated: true, customerRowCount: customers.length };
    }
    return { hydrated: false, customerRowCount: customers.length };
  } catch (err) {
    return {
      hydrated: false,
      customerRowCount: 0,
      error: err instanceof Error ? err.message : 'Gagal menghubungi REST Supabase.',
    };
  }
}

type SupabaseVerifyResult =
  | { status: 'ok'; user: StoredUser }
  | { status: 'deleted' }
  | { status: 'invalid' };

async function verifySupabaseBearerToken(token: string): Promise<SupabaseVerifyResult> {
  if (!token || !SUPABASE_PUBLIC.url || !SUPABASE_PUBLIC.anonKey) return { status: 'invalid' };
  if (token.split('.').length !== 3) return { status: 'invalid' };

  const cacheKey = crypto.createHash('sha256').update(token).digest('hex');
  const cached = SUPABASE_USER_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    if (isUserPermanentlyDeleted(cached.user.id, cached.user.email)) {
      SUPABASE_USER_CACHE.delete(cacheKey);
      return { status: 'deleted' };
    }
    // Re-read authoritative RBAC state from appStore so role/status changes take effect immediately
    const latest = appStore.users.find((u) => u.id === cached.user.id);
    if (!latest) {
      SUPABASE_USER_CACHE.delete(cacheKey);
    } else if ((latest.accessVersion ?? 1) !== (cached.user.accessVersion ?? 1)) {
      SUPABASE_USER_CACHE.delete(cacheKey);
    } else {
      return { status: 'ok', user: latest };
    }
  }
  if (cached) {
    SUPABASE_USER_CACHE.delete(cacheKey);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(`${SUPABASE_PUBLIC.url}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_PUBLIC.anonKey,
      },
      signal: controller.signal,
    });
    if (!resp.ok) return { status: 'invalid' };

    const data = (await resp.json()) as {
      id?: string;
      email?: string;
      created_at?: string;
      user_metadata?: Record<string, unknown>;
      app_metadata?: Record<string, unknown>;
    };
    if (!data?.id) return { status: 'invalid' };

    if (isUserPermanentlyDeleted(String(data.id), data.email)) {
      return { status: 'deleted' };
    }

    const reconciled = reconcileSupabaseUserRecord({
      id: String(data.id),
      email: data.email,
      created_at: data.created_at,
      user_metadata: data.user_metadata,
      app_metadata: data.app_metadata,
    });
    if (!reconciled) {
      return { status: 'deleted' };
    }

    if (SUPABASE_USER_CACHE.size > 500) {
      const oldestKey = SUPABASE_USER_CACHE.keys().next().value;
      if (oldestKey) SUPABASE_USER_CACHE.delete(oldestKey);
    }
    SUPABASE_USER_CACHE.set(cacheKey, {
      user: { ...reconciled },
      expiresAt: Date.now() + 30_000,
    });

    return { status: 'ok', user: reconciled };
  } catch {
    return { status: 'invalid' };
  } finally {
    clearTimeout(timer);
  }
}

async function verifySupabaseJwtIdentity(token: string): Promise<{
  id: string;
  email: string;
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
} | null> {
  if (!token || !SUPABASE_PUBLIC.url || !SUPABASE_PUBLIC.anonKey) return null;
  if (token.split('.').length !== 3) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(`${SUPABASE_PUBLIC.url}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_PUBLIC.anonKey,
      },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      id?: string;
      email?: string;
      user_metadata?: Record<string, unknown>;
      app_metadata?: Record<string, unknown>;
    };
    if (!data?.id || !data?.email) return null;
    return {
      id: String(data.id).trim(),
      email: String(data.email).trim(),
      user_metadata: data.user_metadata,
      app_metadata: data.app_metadata,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function isAdminSubscriptionExpired(user: StoredUser): boolean {
  if (isSuperAdminStored(user)) return false;
  if (!userHasRole(user, 'admin')) return false;
  if (user.subscriptionPermanent) return false;
  if (!user.subscriptionExpiresAt) return false;
  const expMs = new Date(user.subscriptionExpiresAt).getTime();
  return Number.isFinite(expMs) && expMs < Date.now();
}

async function requireSupabaseIdentity(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  try {
    const bodyToken =
      req.body && typeof (req.body as { accessToken?: unknown }).accessToken === 'string'
        ? String((req.body as { accessToken?: string }).accessToken).trim()
        : '';
    const headerToken = getBearerToken(req);
    const token = headerToken || bodyToken;
    let user = verifySessionToken(headerToken, appStore);
    if (!user && token) {
      const result = await verifySupabaseBearerToken(token);
      if (result.status === 'deleted') {
        res.status(403).json({
          ok: false,
          accountDeleted: true,
          error: 'Akun Anda telah dihapus secara permanen oleh Super Admin dan tidak dapat digunakan untuk login kembali.',
        });
        return;
      }
      if (result.status === 'ok') {
        user = result.user;
      }
    }
    if (!user || isUserPermanentlyDeleted(user.id, user.email)) {
      res.status(401).json({ ok: false, error: 'Sesi berakhir atau tidak sah. Silakan login kembali.' });
      return;
    }
    (req as express.Request & { authUser: StoredUser }).authUser = user;
    next();
  } catch {
    res.status(401).json({ ok: false, error: 'Sesi berakhir atau tidak sah. Silakan login kembali.' });
  }
}

async function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  try {
    const token = getBearerToken(req);
    let user = verifySessionToken(token, appStore);
    if (!user && token) {
      const result = await verifySupabaseBearerToken(token);
      if (result.status === 'deleted') {
        res.status(403).json({
          ok: false,
          accountDeleted: true,
          error: 'Akun Anda telah dihapus secara permanen oleh Super Admin dan tidak dapat digunakan untuk login kembali.',
        });
        return;
      }
      if (result.status === 'ok') {
        user = result.user;
      }
    }
    if (!user) {
      res.status(401).json({ ok: false, error: 'Sesi berakhir atau tidak sah. Silakan login kembali.' });
      return;
    }
    if (isUserPermanentlyDeleted(user.id, user.email)) {
      res.status(403).json({
        ok: false,
        accountDeleted: true,
        error: 'Akun Anda telah dihapus secara permanen oleh Super Admin.',
      });
      return;
    }
    if (user.status !== 'approved') {
      res.status(403).json({
        ok: false,
        error:
          user.status === 'disabled'
            ? 'Akun Anda dinonaktifkan oleh Super Admin / Admin.'
            : user.status === 'rejected'
              ? 'Pendaftaran akun Anda ditolak.'
              : 'Akun Anda masih menunggu persetujuan sebelum mengakses fitur ini.',
      });
      return;
    }
    if (isAdminSubscriptionExpired(user)) {
      const method = req.method.toUpperCase();
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        res.status(403).json({
          ok: false,
          subscriptionExpired: true,
          error:
            'Masa aktif langganan Admin Anda telah berakhir. Hubungi Super Admin untuk perpanjangan. Seluruh data pelanggan dan kuitansi Anda tetap aman dan tidak dihapus.',
        });
        return;
      }
    }
    (req as express.Request & { authUser: StoredUser }).authUser = user;
    next();
  } catch {
    res.status(401).json({ ok: false, error: 'Sesi berakhir atau tidak sah. Silakan login kembali.' });
  }
}

function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  void requireAuth(req, res, () => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    if (!userHasRole(authUser, 'admin') && !isSuperAdminStored(authUser)) {
      res.status(403).json({ ok: false, error: 'Akses khusus Admin diperlukan.' });
      return;
    }
    next();
  });
}

function requireSuperAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  void requireAuth(req, res, () => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    if (!isSuperAdminStored(authUser)) {
      res.status(403).json({ ok: false, error: 'Akses khusus Super Admin diperlukan.' });
      return;
    }
    next();
  });
}

function requireTeknisiOrAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  void requireAuth(req, res, () => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    if (
      !isSuperAdminStored(authUser) &&
      !userHasRole(authUser, 'admin') &&
      !userHasRole(authUser, 'teknisi')
    ) {
      res.status(403).json({
        ok: false,
        error: 'Fitur ini hanya dapat diakses oleh Admin atau Teknisi.',
      });
      return;
    }
    next();
  });
}

function requireHotspotAccess(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  void requireAuth(req, res, () => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    if (
      !isSuperAdminStored(authUser) &&
      !userHasRole(authUser, 'admin') &&
      !userHasRole(authUser, 'kasir')
    ) {
      res.status(403).json({
        ok: false,
        error: 'Menu Hotspot hanya dapat diakses oleh Admin atau Kasir.',
      });
      return;
    }
    next();
  });
}

function requireCustomerAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const session = verifyCustomerSessionRequest(req, appStore);
  if (!session) {
    res.status(401).json({ ok: false, error: 'Sesi pelanggan berakhir atau tidak sah. Silakan login kembali.' });
    return;
  }
  if (session.viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas domain tidak diizinkan.' });
      return;
    }
  }
  if (session.token) {
    setCustomerSessionCookie(res, session.token);
  }
  (req as express.Request & { customerSession: VerifiedCustomerSession }).customerSession = session;
  next();
}

async function recoverStoreFromSupabaseIfNeeded(): Promise<void> {
  if (storeLoadStatus === 'loaded') return;

  if (storeLoadStatus === 'corrupted' && fs.existsSync(STORE_PATH)) {
    try {
      const backupPath = path.resolve(
        DATA_DIR,
        `app-store.corrupted.${Date.now()}.json`
      );
      if (backupPath.startsWith(DATA_DIR + path.sep) && !fs.existsSync(backupPath)) {
        fs.copyFileSync(STORE_PATH, backupPath);
        console.warn(`[Recovery] Backup file rusak disimpan ke ${path.basename(backupPath)}.`);
      }
    } catch {
      console.warn('[Recovery] Gagal membuat backup file app-store.json yang rusak.');
    }
  }

  console.warn(
    `[Recovery] app-store.json berstatus "${storeLoadStatus}" (${storeLoadReason || 'tidak tersedia'}). Mencoba pemulihan dari Supabase...`
  );

  if (!getSupabaseStoreStatus().configured) {
    if (storeLoadStatus === 'corrupted') {
      supabaseOverwriteBlocked = true;
    }
    console.warn(
      '[Recovery] Supabase service role belum dikonfigurasi. Melewati pemulihan otomatis.'
    );
    return;
  }

  const [wsRes, usersRes, devicesRes, depositsRes, subSettingRes] = await Promise.all([
    fetchAllWorkspacesPaginated(100, 10_000),
    fetchAllWorkspaceUsersPaginated(500, 50_000),
    fetchAllRouterConfigsForRecoveryPaginated(200, 20_000),
    fetchAllKasirDepositsPaginated(500, 50_000),
    getAppSettingFromStore('subscription_plans'),
  ]);

  if (!wsRes.ok || !usersRes.ok || !devicesRes.ok || !depositsRes.ok) {
    supabaseOverwriteBlocked = true;
    const failedParts = [
      !wsRes.ok ? `workspaces(${wsRes.error})` : '',
      !usersRes.ok ? `workspace_users(${usersRes.error})` : '',
      !devicesRes.ok ? `router_configs(${devicesRes.error})` : '',
      !depositsRes.ok ? `kasir_deposits(${depositsRes.error})` : '',
    ]
      .filter(Boolean)
      .join(', ');
    console.warn(
      `[Recovery] Pemulihan dari Supabase gagal sebagian/penuh [${failedParts}]. Mode proteksi aktif agar Supabase tidak tertimpa data kosong.`
    );
    return;
  }

  const wsRows = wsRes.data.rows;
  const userRows = usersRes.data.rows;
  const deviceRows = devicesRes.data.rows;
  const depositRows = depositsRes.data.rows;
  const anyTruncated =
    wsRes.data.truncated ||
    usersRes.data.truncated ||
    devicesRes.data.truncated ||
    depositsRes.data.truncated;

  let recoveredSubSettings: ServerSubscriptionSettings | null = null;
  if (subSettingRes.ok && subSettingRes.data?.value && typeof subSettingRes.data.value === 'object') {
    recoveredSubSettings = sanitizeSubscriptionSettings(
      { ...subSettingRes.data.value, updated_at: subSettingRes.data.updated_at },
      DEFAULT_SUBSCRIPTION_SETTINGS
    );
  } else {
    const publicSub = await fetchSubscriptionSettingsPublicFromSupabase(DEFAULT_SUBSCRIPTION_SETTINGS);
    if (publicSub.source === 'supabase') {
      recoveredSubSettings = publicSub.settings;
    }
  }

  if (
    wsRows.length === 0 &&
    userRows.length === 0 &&
    deviceRows.length === 0 &&
    depositRows.length === 0 &&
    !recoveredSubSettings
  ) {
    // Database Supabase memang kosong atau belum pernah di-sync.
    if (storeLoadStatus === 'corrupted') {
      supabaseOverwriteBlocked = true;
      console.warn(
        '[Recovery] Supabase tidak memiliki baris untuk dipulihkan dari file rusak. Mode proteksi tetap aktif.'
      );
    } else {
      console.log('[Recovery] Tidak ada data di Supabase untuk dipulihkan (instalasi baru).');
    }
    return;
  }

  const recoveredWorkspaces: Record<string, WorkspaceData> = {};
  for (const row of wsRows) {
    if (!row?.id) continue;
    const wsId = String(row.id).trim();
    const nowIso = new Date().toISOString();
    const base = createEmptyWorkspace(wsId, String(row.owner_user_id || wsId).trim());
    const rawProfile =
      row.profile && typeof row.profile === 'object' && !Array.isArray(row.profile)
        ? (row.profile as Record<string, unknown>)
        : {};
    const restoredProfile: Record<string, unknown> = {
      ...DEFAULT_PROFILE,
      ...rawProfile,
      logoUrl: sanitizeCompactProfileAsset(rawProfile.logoUrl ?? rawProfile.logo_url),
      qrisUrl: sanitizeCompactProfileAsset(rawProfile.qrisUrl ?? rawProfile.qris_url),
    };
    if (rawProfile.avatarUrl !== undefined || rawProfile.avatar_url !== undefined) {
      restoredProfile.avatarUrl = sanitizeCompactProfileAsset(
        rawProfile.avatarUrl ?? rawProfile.avatar_url
      );
    }
    if (rawProfile.photoUrl !== undefined || rawProfile.photo_url !== undefined) {
      restoredProfile.photoUrl = sanitizeCompactProfileAsset(
        rawProfile.photoUrl ?? rawProfile.photo_url
      );
    }
    recoveredWorkspaces[wsId] = {
      ...base,
      createdAt: row.created_at || nowIso,
      updatedAt: row.updated_at || nowIso,
      version: normalizeWorkspaceVersion(row.version),
      profile: restoredProfile,
      packages: Array.isArray(row.packages) ? row.packages : [],
      customers: Array.isArray(row.customers) ? row.customers : [],
      payments: Array.isArray(row.payments) ? row.payments : [],
      transactions: Array.isArray(row.transactions) ? row.transactions : [],
      expenses: Array.isArray(row.expenses) ? row.expenses : [],
      tickets: Array.isArray(row.tickets) ? row.tickets : [],
      oltDevices: Array.isArray(row.olt_devices) ? row.olt_devices : [],
      remoteDevices: Array.isArray(row.remote_devices) ? row.remote_devices : [],
      topology:
        row.topology && typeof row.topology === 'object' && !Array.isArray(row.topology)
          ? row.topology
          : { nodes: [], edges: [], orientation: 'horizontal' },
      activities: Array.isArray(row.activities) ? (row.activities as ActivityRecord[]) : [],
      hotspotVouchers: Array.isArray(row.hotspot_vouchers)
        ? (row.hotspot_vouchers as HotspotStoredVoucher[])
        : [],
    };
  }

  for (const dev of deviceRows) {
    if (!dev?.id || !dev?.workspace_id) continue;
    const wsId = String(dev.workspace_id).trim();
    if (!recoveredWorkspaces[wsId]) {
      recoveredWorkspaces[wsId] = createEmptyWorkspace(wsId, wsId);
    }
    const meta = dev.metadata && typeof dev.metadata === 'object' ? dev.metadata : {};
    const deviceType = String((meta as Record<string, unknown>).deviceType || '').toLowerCase();
    const isOlt = deviceType === 'olt' || String(dev.id).startsWith('olt:');
    if (isOlt) {
      const cleanId = String(dev.id).replace(/^olt:/, '');
      const existingOlts = Array.isArray(recoveredWorkspaces[wsId].oltDevices)
        ? (recoveredWorkspaces[wsId].oltDevices as Array<Record<string, unknown>>)
        : [];
      const idx = existingOlts.findIndex((item) => String(item?.id || '') === cleanId);
      const restoredOlt: Record<string, unknown> = {
        ...meta,
        id: cleanId,
        name: dev.name || dev.host,
        host: dev.host,
        port: dev.port || 23,
        username: dev.username || '',
        password: typeof dev.password === 'string' ? dev.password : '',
        useTls: Boolean(dev.use_tls),
        isActive: dev.is_active !== false,
      };
      if (idx >= 0) {
        existingOlts[idx] = { ...existingOlts[idx], ...restoredOlt };
      } else {
        existingOlts.push(restoredOlt);
      }
      recoveredWorkspaces[wsId].oltDevices = existingOlts;
    } else {
      const existingRouters = Array.isArray(recoveredWorkspaces[wsId].routers)
        ? (recoveredWorkspaces[wsId].routers as Array<Record<string, unknown>>)
        : [];
      existingRouters.push({
        ...meta,
        id: dev.id,
        name: dev.name || dev.host,
        host: dev.host,
        port: dev.port || 8728,
        username: dev.username || '',
        password: typeof dev.password === 'string' ? dev.password : '',
        useTls: Boolean(dev.use_tls),
        isolirProfile: dev.isolir_profile || 'isolir',
        isActive: dev.is_active !== false,
        lastSyncAt: dev.last_sync_at || undefined,
      });
      recoveredWorkspaces[wsId].routers = existingRouters;
    }
  }

  for (const dep of depositRows) {
    if (!dep?.id || !dep?.workspace_id) continue;
    const wsId = String(dep.workspace_id).trim();
    if (!recoveredWorkspaces[wsId]) continue;
    const list = Array.isArray(recoveredWorkspaces[wsId].kasirDeposits)
      ? (recoveredWorkspaces[wsId].kasirDeposits as unknown[])
      : [];
    list.push({
      id: dep.id,
      kasirUserId: dep.kasir_user_id,
      kasirName: dep.kasir_name || '',
      amount: Number(dep.amount) || 0,
      paymentIds: Array.isArray(dep.payment_ids) ? dep.payment_ids : [],
      transactionIds: Array.isArray(dep.transaction_ids) ? dep.transaction_ids : [],
      note: dep.note || '',
      status: dep.status || 'pending',
      reviewedByUserId: dep.approved_by || undefined,
      reviewedAt: dep.approved_at || undefined,
      submittedAt: dep.created_at || new Date().toISOString(),
    });
    recoveredWorkspaces[wsId].kasirDeposits = list;
  }

  let restoredPwCount = 0;
  const recoveredUsers: StoredUser[] = userRows.map((u) => {
    const meta = u.metadata && typeof u.metadata === 'object' ? (u.metadata as Record<string, unknown>) : {};
    const primaryRole = (u.role || 'kasir') as StoredUser['role'];
    const rolesList =
      Array.isArray(u.roles) && u.roles.length > 0
        ? (u.roles as AppRole[])
        : ([primaryRole] as AppRole[]);
    const rawMetaPwHash =
      typeof meta.passwordHash === 'string'
        ? meta.passwordHash.trim()
        : typeof meta.password_hash === 'string'
        ? meta.password_hash.trim()
        : '';
    const restoredPasswordHash =
      rawMetaPwHash.length > 0 &&
      rawMetaPwHash.length <= 512 &&
      /^[a-f0-9]{16,64}:[a-f0-9]{64,256}$/i.test(rawMetaPwHash)
        ? rawMetaPwHash
        : '';
    if (restoredPasswordHash) restoredPwCount += 1;
    return {
      id: u.id,
      workspaceId: u.workspace_id || `WS-${u.id}`,
      username: u.username || u.email || u.id,
      email: u.email || undefined,
      displayName: u.display_name || u.username || u.id,
      role: primaryRole,
      roles: rolesList,
      staffTags: Array.isArray(u.staff_tags)
        ? (u.staff_tags as NonNullable<StoredUser['staffTags']>)
        : [],
      status: (u.status || 'pending') as StoredUser['status'],
      parentAdminId: u.parent_admin_id || undefined,
      parentAdminEmail: u.parent_admin_email || undefined,
      whatsapp: u.whatsapp || undefined,
      assignedArea: u.assigned_area || undefined,
      collectionFee: typeof u.collection_fee === 'number' ? u.collection_fee : 0,
      collectionFeeType: u.collection_fee_type === 'percent' ? 'percent' : 'fixed',
      tokenVersion: typeof u.token_version === 'number' ? u.token_version : 1,
      accessVersion: typeof u.access_version === 'number' ? u.access_version : 1,
      passwordHash: restoredPasswordHash,
      createdAt: u.created_at || new Date().toISOString(),
      subscriptionPlan: meta.subscriptionPlan as SubscriptionPlanType | undefined,
      subscriptionStatus: meta.subscriptionStatus as SubscriptionStatus | undefined,
      subscriptionExpiresAt:
        typeof meta.subscriptionExpiresAt === 'string' || meta.subscriptionExpiresAt === null
          ? (meta.subscriptionExpiresAt as string | null)
          : undefined,
      subscriptionPermanent:
        typeof meta.subscriptionPermanent === 'boolean' ? meta.subscriptionPermanent : undefined,
      subscriptionPrice:
        typeof meta.subscriptionPrice === 'number' ? meta.subscriptionPrice : undefined,
      approvedAt: typeof meta.approvedAt === 'string' ? meta.approvedAt : undefined,
      firstLoginAt: typeof meta.firstLoginAt === 'string' ? meta.firstLoginAt : undefined,
      lastLoginAt: typeof meta.lastLoginAt === 'string' ? meta.lastLoginAt : undefined,
    };
  });

  appStore.workspaces = recoveredWorkspaces;
  appStore.users = recoveredUsers;
  if (recoveredSubSettings) {
    appStore.subscriptionSettings = recoveredSubSettings;
  }
  if (!appStore.adminUuidByEmail || typeof appStore.adminUuidByEmail !== 'object') {
    appStore.adminUuidByEmail = {};
  }
  for (const u of appStore.users) {
    if (isEligibleParentAdmin(u) && isUuidString(u.id) && u.email) {
      rememberAdminSupabaseUuid(u.email, u.id);
    }
  }

  saveStore(appStore);
  storeLoadStatus = 'loaded';
  storeLoadReason = '';
  supabaseOverwriteBlocked = anyTruncated;
  if (anyTruncated) {
    console.warn(
      '[Recovery] Peringatan: salah satu tabel Supabase mencapai batas aman paginasi. Mode proteksi overwrite tetap aktif.'
    );
  }
  console.log(
    `[Recovery] Pulih dari Supabase: ${wsRows.length} workspace (${wsRes.data.pagesFetched} hal), ${userRows.length} pengguna (${restoredPwCount} hash lokal), ${deviceRows.length} perangkat, ${depositRows.length} setoran, subscriptionSettings: ${recoveredSubSettings ? 'ya' : 'default'}.`
  );
}

async function startServer() {
  await recoverStoreFromSupabaseIfNeeded();
  const app = express();
  // Safe trust proxy config: default 1 hop (reverse proxy/Cloud Run) so req.ip cannot be spoofed via raw leftmost X-Forwarded-For.
  const rawTrustProxy = (process.env.TRUST_PROXY || '').trim();
  if (rawTrustProxy) {
    if (rawTrustProxy === 'false' || rawTrustProxy === '0') {
      app.set('trust proxy', false);
    } else if (rawTrustProxy === 'true') {
      app.set('trust proxy', 1);
    } else if (/^\d+$/.test(rawTrustProxy)) {
      app.set('trust proxy', Number(rawTrustProxy));
    } else {
      app.set('trust proxy', rawTrustProxy);
    }
  } else {
    app.set('trust proxy', 1);
  }
  const getTrustedClientIp = (req: express.Request): string => {
    const trustedIp = typeof req.ip === 'string' && req.ip.trim() ? req.ip.trim() : '';
    const socketIp =
      typeof req.socket?.remoteAddress === 'string' && req.socket.remoteAddress.trim()
        ? req.socket.remoteAddress.trim()
        : '';
    return trustedIp || socketIp || 'local';
  };
  const safeEqualSecret = (a: string, b: string): boolean => {
    const ha = crypto.createHash('sha256').update(a).digest();
    const hb = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(ha, hb);
  };
  app.use(express.json({ limit: '5mb' }));

  /* ---------- PUBLIC BRANDING & PROVIDERS ROUTES ---------- */

  app.get('/api/branding', (_req, res) => {
    // Public app-shell branding uses platform defaults only (never exposes a tenant's workspace profile).
    res.json({
      ok: true,
      businessName: PLATFORM_APP_NAME,
      adminWa: PLATFORM_ADMIN_WA,
      logoUrl: DEFAULT_LOGO_URL,
    });
  });

  app.get('/api/customer/providers', (_req, res) => {
    const seenWs = new Set<string>();
    const allProviders: Array<{
      workspaceId: string;
      businessName: string;
      logoUrl: string;
      adminWa: string;
      customerCount: number;
    }> = [];

    for (const u of appStore.users) {
      if (u.status !== 'approved') continue;
      if (!userHasRole(u, 'admin') && !isSuperAdminStored(u)) continue;
      const wsId = resolveEffectiveWorkspaceId(u);
      if (!wsId || seenWs.has(wsId)) continue;
      const ws = appStore.workspaces[wsId];
      if (!ws) continue;
      const customerCount = Array.isArray(ws.customers) ? ws.customers.length : 0;
      const p = ws.profile || {};
      const rawBName =
        typeof p.businessName === 'string' && p.businessName.trim()
          ? p.businessName.trim()
          : typeof p.waBrandName === 'string' && p.waBrandName.trim()
            ? p.waBrandName.trim()
            : (u.displayName || '').trim();
      const bName = LEGACY_DEFAULT_BRAND_NAMES.has(rawBName.toLowerCase()) ? '' : rawBName;
      seenWs.add(wsId);
      allProviders.push({
        workspaceId: wsId,
        businessName: bName || u.displayName || 'Provider WiFi',
        logoUrl: sanitizeLogoUrl(p.logoUrl),
        adminWa: typeof p.adminWa === 'string' ? p.adminWa.trim() : '',
        customerCount,
      });
    }

    const withCustomers = allProviders.filter((item) => item.customerCount > 0);
    const selected = (withCustomers.length > 0 ? withCustomers : allProviders)
      .sort((a, b) => b.customerCount - a.customerCount)
      .map(({ workspaceId, businessName, logoUrl, adminWa }) => ({
        workspaceId,
        businessName,
        logoUrl,
        adminWa,
      }));

    res.json({ ok: true, providers: selected });
  });

  /* ---------- AUTH ROUTES ---------- */

  const hasAnyAdminAccount = () =>
    appStore.users.some(
      (u) => u.role === 'admin' || userHasRole(u, 'admin') || isSuperAdminStored(u)
    );

  const STAFF_LOGIN_WINDOW_MS = 5 * 60_000;
  const STAFF_LOGIN_IP_LIMIT = 60; // CGNAT-safe ceiling per shared NAT IP
  const STAFF_LOGIN_ACCT_FAIL_LIMIT = 8; // Tight cooldown per (trusted IP + username)
  const STAFF_LOGIN_GENERIC_ERROR = 'Username atau password tidak sesuai.';
  const staffLoginIpHits = new Map<string, { count: number; resetAt: number }>();
  const staffLoginAcctHits = new Map<string, { count: number; resetAt: number }>();
  const pruneRateBucket = (map: Map<string, { count: number; resetAt: number }>, nowMs: number) => {
    if (map.size < 1000) return;
    for (const [k, v] of map.entries()) {
      if (v.resetAt <= nowMs) map.delete(k);
    }
  };

  app.get('/api/auth/status', (req, res) => {
    const hasAdmin = hasAnyAdminAccount();
    const token = getBearerToken(req);
    const user = token ? verifySessionToken(token, appStore) : null;
    res.json({
      ok: true,
      needsAdminSetup: !hasAdmin,
      authenticated: Boolean(user),
      user: user ? toPublicUser(user) : null,
    });
  });

  app.post('/api/auth/setup-admin', (req, res) => {
    if (hasAnyAdminAccount()) {
      res.status(409).json({ ok: false, error: 'Akun Admin utama sudah dikonfigurasi.' });
      return;
    }

    const configuredPasscode = (process.env.ADMIN_PASSCODE || '').trim();
    if (!configuredPasscode || configuredPasscode === 'MY_ADMIN_PASSCODE') {
      res.status(403).json({
        ok: false,
        error:
          'Setup Admin awal dinonaktifkan karena ADMIN_PASSCODE belum dikonfigurasi di server.',
      });
      return;
    }

    const { username, password, displayName, setupPasscode, adminPasscode, passcode } =
      req.body as {
        username?: string;
        password?: string;
        displayName?: string;
        setupPasscode?: string;
        adminPasscode?: string;
        passcode?: string;
      };
    const providedPasscode = String(setupPasscode ?? adminPasscode ?? passcode ?? '').trim();
    if (!providedPasscode || !safeEqualSecret(providedPasscode, configuredPasscode)) {
      res.status(403).json({
        ok: false,
        error: 'Verifikasi ADMIN_PASSCODE tidak sesuai.',
      });
      return;
    }

    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || '');
    if (cleanUser.length < 3 || cleanUser.length > 40 || !/^[a-zA-Z0-9._@-]+$/.test(cleanUser)) {
      res.status(400).json({ ok: false, error: 'Username admin minimal 3 karakter (huruf/angka/._@-).' });
      return;
    }
    if (cleanPass.length < 6) {
      res.status(400).json({ ok: false, error: 'Password admin minimal 6 karakter.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const adminId = `USR-ADMIN-${Date.now()}`;
    const wsId = `WS-${adminId}`;
    const adminUser: StoredUser = {
      id: adminId,
      username: cleanUser,
      displayName: String(displayName || cleanUser).trim() || cleanUser,
      role: 'admin',
      roles: ['admin'],
      status: 'approved',
      passwordHash: hashPassword(cleanPass),
      workspaceId: wsId,
      tokenVersion: 1,
      createdAt: nowIso,
      approvedAt: nowIso,
      firstLoginAt: nowIso,
    };

    appStore.users.push(adminUser);
    appStore.workspaces[wsId] = createEmptyWorkspace(wsId, adminId);
    saveStore(appStore);
    dualWriteUser(adminUser);
    dualWriteWorkspaceSnapshot(wsId, appStore.workspaces[wsId]);

    const token = signSessionToken(adminUser);
    res.json({ ok: true, token, user: toPublicUser(adminUser) });
  });

  app.post('/api/auth/login', (req, res) => {
    const nowMs = Date.now();
    pruneRateBucket(staffLoginIpHits, nowMs);
    pruneRateBucket(staffLoginAcctHits, nowMs);

    const clientIp = getTrustedClientIp(req);
    const ipBucket = staffLoginIpHits.get(clientIp);
    if (!ipBucket || ipBucket.resetAt <= nowMs) {
      staffLoginIpHits.set(clientIp, {
        count: 1,
        resetAt: nowMs + STAFF_LOGIN_WINDOW_MS,
      });
    } else if (ipBucket.count >= STAFF_LOGIN_IP_LIMIT) {
      const retrySec = Math.max(1, Math.ceil((ipBucket.resetAt - nowMs) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        ok: false,
        error: 'Terlalu banyak percobaan login. Silakan tunggu beberapa menit lalu coba lagi.',
      });
      return;
    } else {
      ipBucket.count += 1;
    }

    const { username, password, deviceLabel } = req.body as {
      username?: string;
      password?: string;
      deviceLabel?: string;
    };
    const cleanUser = String(username || '').trim().toLowerCase();
    const cleanPass = String(password || '');

    if (!cleanUser || !cleanPass) {
      res.status(400).json({ ok: false, error: 'Username dan password wajib diisi.' });
      return;
    }

    const acctKey = `${clientIp}::${cleanUser}`;
    const acctBucket = staffLoginAcctHits.get(acctKey);
    if (acctBucket && acctBucket.resetAt > nowMs && acctBucket.count >= STAFF_LOGIN_ACCT_FAIL_LIMIT) {
      const retrySec = Math.max(1, Math.ceil((acctBucket.resetAt - nowMs) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        ok: false,
        error: 'Terlalu banyak percobaan login gagal. Silakan tunggu beberapa menit lalu coba lagi.',
      });
      return;
    }

    const found = appStore.users.find((u) => u.username.toLowerCase() === cleanUser);
    if (!found || !verifyPassword(cleanPass, found.passwordHash)) {
      const current = staffLoginAcctHits.get(acctKey);
      if (!current || current.resetAt <= nowMs) {
        staffLoginAcctHits.set(acctKey, {
          count: 1,
          resetAt: nowMs + STAFF_LOGIN_WINDOW_MS,
        });
      } else {
        current.count += 1;
      }
      res.status(401).json({ ok: false, error: STAFF_LOGIN_GENERIC_ERROR });
      return;
    }

    staffLoginAcctHits.delete(acctKey);

    if (found.status === 'pending') {
      res.status(403).json({
        ok: false,
        error: 'Akun Anda masih menunggu persetujuan Admin sebelum dapat masuk.',
      });
      return;
    }
    if (found.status === 'rejected') {
      res.status(403).json({
        ok: false,
        error: 'Pendaftaran akun Anda ditolak oleh Admin.',
      });
      return;
    }

    // Guarantee each username always owns its own isolated cloud workspace
    const expectedWsId = `WS-${found.id}`;
    if (!found.workspaceId || !appStore.workspaces[found.workspaceId]) {
      found.workspaceId = expectedWsId;
    }
    if (!found.firstLoginAt) {
      found.firstLoginAt = new Date().toISOString();
    }
    appendUserActivity(found, {
      action: 'Login ke Cloud Akun',
      detail: `Username @${found.username} masuk dan memuat cloud pribadi.`,
      category: 'auth',
      deviceLabel: detectDeviceLabel(req, deviceLabel),
    });
    saveStore(appStore);

    const token = signSessionToken(found);
    res.json({ ok: true, token, user: toPublicUser(found) });
  });

  app.post('/api/auth/register', (req, res) => {
    const { username, password, displayName, whatsapp } = req.body as {
      username?: string;
      password?: string;
      displayName?: string;
      whatsapp?: string;
    };

    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || '');
    const cleanName = String(displayName || '').trim();

    if (cleanUser.length < 3 || cleanUser.length > 40 || !/^[a-zA-Z0-9._@-]+$/.test(cleanUser)) {
      res.status(400).json({ ok: false, error: 'Username harus 3–40 karakter (huruf, angka, . _ @ -).' });
      return;
    }
    if (cleanPass.length < 6) {
      res.status(400).json({ ok: false, error: 'Password minimal 6 karakter.' });
      return;
    }
    if (!cleanName) {
      res.status(400).json({ ok: false, error: 'Nama lengkap wajib diisi.' });
      return;
    }

    if (appStore.users.some((u) => u.username.toLowerCase() === cleanUser.toLowerCase())) {
      res.status(409).json({ ok: false, error: 'Username sudah terdaftar. Gunakan username lain.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const userId = `USR-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const wsId = `WS-${userId}`;

    const newUser: StoredUser = {
      id: userId,
      username: cleanUser,
      displayName: cleanName,
      whatsapp: String(whatsapp || '').trim() || undefined,
      passwordHash: hashPassword(cleanPass),
      role: 'user',
      status: 'pending',
      workspaceId: wsId,
      tokenVersion: 1,
      createdAt: nowIso,
    };

    appStore.users.push(newUser);
    appStore.workspaces[wsId] = createEmptyWorkspace(wsId, userId);
    saveStore(appStore);
    dualWriteUser(newUser);
    dualWriteWorkspaceSnapshot(wsId, appStore.workspaces[wsId]);

    res.json({
      ok: true,
      message: 'Registrasi berhasil! Akun Anda menunggu persetujuan Admin.',
      user: toPublicUser(newUser),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    authUser.tokenVersion += 1;
    saveStore(appStore);
    res.json({ ok: true });
  });

  app.put('/api/auth/credentials', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const { currentPassword, newUsername, newDisplayName, newPassword } = req.body as {
      currentPassword?: string;
      newUsername?: string;
      newDisplayName?: string;
      newPassword?: string;
    };

    if (!verifyPassword(String(currentPassword || ''), authUser.passwordHash)) {
      res.status(401).json({ ok: false, error: 'Password saat ini tidak sesuai.' });
      return;
    }

    if (newUsername !== undefined) {
      const cleanUser = String(newUsername).trim();
      if (cleanUser.length < 3 || cleanUser.length > 40 || !/^[a-zA-Z0-9._@-]+$/.test(cleanUser)) {
        res.status(400).json({ ok: false, error: 'Username baru minimal 3 karakter (huruf/angka/._@-).' });
        return;
      }
      const duplicate = appStore.users.find(
        (u) => u.id !== authUser.id && u.username.toLowerCase() === cleanUser.toLowerCase()
      );
      if (duplicate) {
        res.status(409).json({ ok: false, error: 'Username baru sudah dipakai akun lain.' });
        return;
      }
      authUser.username = cleanUser;
    }

    if (newDisplayName !== undefined && String(newDisplayName).trim()) {
      authUser.displayName = String(newDisplayName).trim();
    }

    if (newPassword !== undefined && String(newPassword).length > 0) {
      if (String(newPassword).length < 6) {
        res.status(400).json({ ok: false, error: 'Password baru minimal 6 karakter.' });
        return;
      }
      authUser.passwordHash = hashPassword(String(newPassword));
    }

    authUser.tokenVersion += 1;
    appendUserActivity(authUser, {
      action: 'Pembaruan Kredensial Akun',
      detail: `Username/password untuk @${authUser.username} diperbarui.`,
      category: 'auth',
      deviceLabel: detectDeviceLabel(req),
    });
    saveStore(appStore);
    dualWriteUser(authUser);

    const token = signSessionToken(authUser);
    res.json({ ok: true, token, user: toPublicUser(authUser) });
  });

  /* ---------- MULTI-ROLE RBAC & SUPER ADMIN ROUTES ---------- */

  app.get('/api/rbac/approved-admins', requireSuperAdmin, (_req, res) => {
    const admins = appStore.users
      .filter(
        (u) =>
          u.status === 'approved' &&
          Boolean(u.email) &&
          (userHasRole(u, 'admin') || isSuperAdminStored(u))
      )
      .map((u) => {
        const ws = appStore.workspaces[resolveEffectiveWorkspaceId(u)];
        const bName =
          ws?.profile && typeof ws.profile.businessName === 'string' && ws.profile.businessName.trim()
            ? String(ws.profile.businessName).trim()
            : u.displayName || 'Usaha WiFi';
        return {
          id: u.id,
          email: u.email || '',
          displayName: u.displayName,
          businessName: bName,
        };
      });
    res.json({ ok: true, admins });
  });

  const parentAdminVerifyHits = new Map<string, { count: number; resetAt: number }>();
  const maskAdminEmail = (raw: string): string => {
    const [local, domain] = String(raw || '').split('@');
    if (!local || !domain) return '***';
    const vis = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
    const stars = '*'.repeat(Math.max(3, Math.min(6, Math.max(3, local.length - vis.length))));
    return `${vis}${stars}@${domain}`;
  };

  app.post('/api/rbac/verify-parent-admin', (req, res) => {
    const ip = getTrustedClientIp(req);
    const nowMs = Date.now();
    pruneRateBucket(parentAdminVerifyHits, nowMs);
    const bucket = parentAdminVerifyHits.get(ip);
    if (!bucket || bucket.resetAt <= nowMs) {
      parentAdminVerifyHits.set(ip, { count: 1, resetAt: nowMs + 60_000 });
    } else if (bucket.count >= 25) {
      res.status(429).json({
        ok: false,
        valid: false,
        error: 'Terlalu banyak percobaan pengecekan. Coba lagi dalam 1 menit.',
      });
      return;
    } else {
      bucket.count += 1;
    }

    const cleanEmail = String((req.body as { email?: string })?.email || '')
      .replace(/\s+/g, '')
      .trim()
      .toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({
        ok: false,
        valid: false,
        error: 'Email Admin Induk tidak ditemukan atau belum disetujui di cloud.',
      });
      return;
    }
    const found = findApprovedParentAdmin(cleanEmail);
    if (!found) {
      res.status(404).json({
        ok: false,
        valid: false,
        error: 'Email Admin Induk tidak ditemukan atau belum disetujui di cloud.',
      });
      return;
    }
    const ws = appStore.workspaces[resolveEffectiveWorkspaceId(found)];
    const businessName =
      ws?.profile && typeof ws.profile.businessName === 'string' && ws.profile.businessName.trim()
        ? String(ws.profile.businessName).trim()
        : found.displayName;
    const maskedEmail = maskAdminEmail(found.email || cleanEmail);
    res.json({
      ok: true,
      valid: true,
      admin: {
        id: found.id,
        email: maskedEmail,
        maskedEmail,
        displayName: found.displayName,
        businessName,
      },
    });
  });

  app.post('/api/rbac/register-pending', async (req, res) => {
    const bearerToken = getBearerToken(req);
    const verifiedIdentity = await verifySupabaseJwtIdentity(bearerToken);
    if (!verifiedIdentity) {
      res.status(401).json({
        ok: false,
        error: 'Autentikasi sesi Supabase diperlukan untuk menyelesaikan pendaftaran akun.',
      });
      return;
    }

    const {
      supabaseUserId,
      email,
      displayName,
      whatsapp,
      roles,
      parentAdminEmail,
      subscriptionPlan,
      deviceLabel,
    } = (req.body || {}) as {
      supabaseUserId?: string;
      email?: string;
      displayName?: string;
      whatsapp?: string;
      roles?: AppRole[];
      parentAdminEmail?: string;
      subscriptionPlan?: SubscriptionPlanType;
      deviceLabel?: string;
    };

    const payloadId = String(supabaseUserId || '').trim();
    const payloadEmail = String(email || '').trim().toLowerCase();
    if (payloadId && payloadId !== verifiedIdentity.id) {
      res.status(403).json({
        ok: false,
        error: 'ID pengguna tidak sesuai dengan sesi Supabase yang aktif.',
      });
      return;
    }
    if (payloadEmail && payloadEmail !== verifiedIdentity.email.toLowerCase()) {
      res.status(403).json({
        ok: false,
        error: 'Email pendaftaran tidak sesuai dengan sesi Supabase yang aktif.',
      });
      return;
    }

    const cleanId = verifiedIdentity.id;
    const cleanEmail = verifiedIdentity.email;
    const cleanEmailLower = cleanEmail.toLowerCase();
    const cleanName = String(displayName || '').trim();
    const cleanWa = String(whatsapp || '').trim();
    const cleanParentEmail = String(parentAdminEmail || '')
      .replace(/\s+/g, '')
      .trim()
      .toLowerCase();

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ ok: false, error: 'Alamat email tidak valid.' });
      return;
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cleanId)) {
      res.status(400).json({ ok: false, error: 'ID pengguna Supabase tidak valid.' });
      return;
    }
    if (isUserPermanentlyDeleted(cleanId, cleanEmailLower)) {
      res.status(403).json({
        ok: false,
        accountDeleted: true,
        error: 'Akun atau email ini telah dihapus secara permanen oleh Super Admin.',
      });
      return;
    }

    const existingPreCreated = appStore.users.find(
      (u) => u.id === cleanId || (u.email && u.email.toLowerCase() === cleanEmailLower)
    );
    const isPreCreatedStaff = Boolean(
      existingPreCreated &&
        !isSuperAdminStored(existingPreCreated) &&
        !getEffectiveRoles(existingPreCreated).includes('admin') &&
        (existingPreCreated.parentAdminId || existingPreCreated.parentAdminEmail)
    );

    const isOwner = cleanEmailLower === SUPER_ADMIN_EMAIL;
    // Public self-registration is strictly for Admin Induk accounts.
    // Staff accounts (Kasir, Penagih, Teknisi) are created directly by Admin from Kelola Petugas.
    const requestedRoles: AppRole[] = isOwner
      ? sanitizeRoles(['super_admin', 'admin', 'teknisi', 'kasir'], undefined, cleanEmail, 'kasir')
      : isPreCreatedStaff
        ? getEffectiveRoles(existingPreCreated!)
        : (['admin'] as AppRole[]);
    const hasAdminRole = isOwner || requestedRoles.includes('admin');

    let parentUser: StoredUser | undefined;
    if (!hasAdminRole) {
      if (isPreCreatedStaff) {
        parentUser = resolveParentAdminForSubordinate(existingPreCreated!);
      } else {
        res.status(403).json({
          ok: false,
          error:
            'Pendaftaran mandiri hanya untuk akun Admin. Akun Kasir, Penagih, dan Teknisi dibuat langsung oleh Admin dari menu Kelola Petugas.',
        });
        return;
      }
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    let resolvedPlan: SubscriptionPlanType | undefined;
    let resolvedSubStatus: SubscriptionStatus | undefined;
    let resolvedExpiresAt: string | null | undefined;
    let resolvedPermanent: boolean | undefined;
    let resolvedPrice: number | undefined;

    // Never auto-approve Admin accounts from client request body.
    // Requested plan is always recorded as 'pending' until approved/activated by Super Admin.
    if (hasAdminRole && !isOwner) {
      const { settings: activeSubSettings } = await fetchSubscriptionSettingsPublicFromSupabase(
        getEffectiveSubscriptionSettings()
      );
      const rawPlan = String(subscriptionPlan || '').trim().toLowerCase();
      if (rawPlan === 'free') {
        if (!activeSubSettings.allowFreeRegistration) {
          res.status(400).json({
            ok: false,
            error: 'Pendaftaran paket Gratis / Trial sedang dinonaktifkan oleh Super Admin.',
          });
          return;
        }
        resolvedPlan = 'free';
        resolvedSubStatus = 'pending';
        resolvedPermanent = activeSubSettings.freeTrialPermanent;
        resolvedExpiresAt = null;
        resolvedPrice = 0;
      } else if (rawPlan === 'yearly') {
        resolvedPlan = 'yearly';
        resolvedSubStatus = 'pending';
        resolvedPermanent = false;
        resolvedExpiresAt = null;
        resolvedPrice = activeSubSettings.yearlyPrice;
      } else if (rawPlan === 'monthly') {
        resolvedPlan = 'monthly';
        resolvedSubStatus = 'pending';
        resolvedPermanent = false;
        resolvedExpiresAt = null;
        resolvedPrice = activeSubSettings.monthlyPrice;
      }
    }

    const existing = appStore.users.find(
      (u) => u.id === cleanId || (u.email && u.email.toLowerCase() === cleanEmailLower)
    );

    if (existing) {
      // Never allow re-registration to approve, upgrade, or alter an existing user's status or plan
      if (isOwner) {
        existing.id = cleanId;
        existing.email = cleanEmail;
        existing.role = 'super_admin';
        existing.roles = ['super_admin', 'admin', 'teknisi', 'kasir'];
        existing.status = 'approved';
        saveStore(appStore);
      } else if (isPreCreatedStaff) {
        // Bind pre-created staff placeholder ID to real Supabase UUID while preserving Admin-assigned roles, parent & workspace
        existing.id = cleanId;
        existing.email = cleanEmail;
        if (cleanName && !existing.displayName) existing.displayName = cleanName;
        if (cleanWa && !existing.whatsapp) existing.whatsapp = cleanWa;
        reconcileSubordinateWorkspaceBinding(existing);
        saveStore(appStore);
      } else if (existing.status === 'pending') {
        existing.id = cleanId;
        existing.email = cleanEmail;
        existing.displayName = cleanName || existing.displayName;
        if (cleanWa) existing.whatsapp = cleanWa;
        existing.roles = ['admin'];
        existing.role = 'admin';
        existing.workspaceId = `WS-${cleanId}`;
        // Only record initial plan if none was recorded yet — never overwrite existing plan or approve status.
        if (hasAdminRole && resolvedPlan && !existing.subscriptionPlan) {
          existing.subscriptionPlan = resolvedPlan;
          existing.subscriptionStatus = 'pending';
          existing.subscriptionExpiresAt = null;
          existing.subscriptionPermanent = resolvedPermanent;
          existing.subscriptionPrice = resolvedPrice;
        }
        saveStore(appStore);
      }
      res.json({ ok: true, user: toPublicUser(existing) });
      return;
    }

    const wsId = parentUser ? parentUser.workspaceId : `WS-${cleanId}`;
    const newUser: StoredUser = {
      id: cleanId,
      email: cleanEmail,
      username: cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '') || 'user',
      displayName: cleanName || cleanEmail.split('@')[0],
      whatsapp: cleanWa || undefined,
      passwordHash: '',
      role: isOwner ? 'super_admin' : getPrimaryRoleFromList(requestedRoles),
      roles: requestedRoles,
      status: isOwner ? 'approved' : 'pending',
      workspaceId: wsId,
      parentAdminId: parentUser?.id,
      parentAdminEmail: parentUser?.email || (hasAdminRole ? undefined : cleanParentEmail),
      tokenVersion: 1,
      accessVersion: 1,
      createdAt: nowIso,
      approvedAt: isOwner ? nowIso : undefined,
      ...(hasAdminRole && resolvedPlan
        ? {
            subscriptionPlan: resolvedPlan,
            subscriptionStatus: resolvedSubStatus,
            subscriptionExpiresAt: resolvedExpiresAt,
            subscriptionPermanent: resolvedPermanent,
            subscriptionPrice: resolvedPrice,
          }
        : {}),
    };

    appStore.users.push(newUser);
    if (hasAdminRole && !appStore.workspaces[wsId]) {
      appStore.workspaces[wsId] = createEmptyWorkspace(wsId, cleanId);
    }
    const planDetail = resolvedPlan
      ? ` · Paket ${resolvedPlan} (menunggu persetujuan Super Admin)`
      : '';
    appendLoginAudit(
      newUser,
      'Registrasi Akun Baru',
      `Daftar peran [${newUser.roles?.join(', ')}]${newUser.parentAdminEmail ? ` · Induk ${newUser.parentAdminEmail}` : ''}${planDetail}`,
      detectDeviceLabel(req, deviceLabel)
    );
    saveStore(appStore);
    res.json({ ok: true, user: toPublicUser(newUser) });
  });

  app.post('/api/rbac/session-sync', requireSupabaseIdentity, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const { recordLoginEvent, deviceLabel, accessToken } = (req.body || {}) as {
      recordLoginEvent?: boolean;
      deviceLabel?: string;
      accessToken?: string;
    };

    const nowIso = new Date().toISOString();
    if (!authUser.firstLoginAt) {
      authUser.firstLoginAt = nowIso;
    }

    if (isEligibleParentAdmin(authUser) && isUuidString(authUser.id) && authUser.email) {
      rememberAdminSupabaseUuid(authUser.email, authUser.id);
    }

    // Re-resolve parentAdminId & workspaceId to valid UUID Parent Admin if available
    if (!isSuperAdminStored(authUser) && !getEffectiveRoles(authUser).includes('admin')) {
      reconcileSubordinateWorkspaceBinding(authUser);
      if (
        !isUuidString(authUser.parentAdminId) &&
        authUser.parentAdminEmail &&
        typeof accessToken === 'string' &&
        accessToken.split('.').length === 3
      ) {
        const discoveredUuid = await resolveAdminUuidFromSupabaseProfiles(
          authUser.parentAdminEmail.trim().toLowerCase(),
          accessToken.trim()
        );
        if (discoveredUuid) {
          authUser.parentAdminId = discoveredUuid;
          authUser.workspaceId = `WS-${discoveredUuid}`;
        }
      }
    }

    if (recordLoginEvent) {
      authUser.lastLoginAt = nowIso;
      appendLoginAudit(
        authUser,
        'Login ke Aplikasi',
        `${authUser.email || authUser.username} · Peran [${getEffectiveRoles(authUser).join(', ')}] · Status ${authUser.status}`,
        detectDeviceLabel(req, deviceLabel)
      );
    }
    saveStore(appStore);

    const publicUser = toPublicUser(authUser);
    res.json({
      ok: true,
      user: publicUser,
      effectiveWorkspaceOwnerId: publicUser.parentAdminId || publicUser.id,
      apiToken: signSessionToken(authUser),
    });
  });

  app.post('/api/rbac/sync-directory', requireSuperAdmin, (req, res) => {
    const { entries } = (req.body || {}) as { entries?: Array<Partial<StoredUser>> };
    if (!Array.isArray(entries)) {
      res.status(400).json({ ok: false, error: 'Daftar direktori tidak valid.' });
      return;
    }
    let restored = 0;
    for (const item of entries.slice(0, 120)) {
      const itemEmail = String(item.email || '').trim().toLowerCase();
      const itemId = String(item.id || '').trim();
      if (!itemEmail && !itemId) continue;
      if (isUserPermanentlyDeleted(itemId, itemEmail)) continue;
      const existing = appStore.users.find(
        (u) => (itemId && u.id === itemId) || (itemEmail && u.email?.toLowerCase() === itemEmail)
      );
      const roles = sanitizeRoles(item.roles, undefined, itemEmail);
      const nowIso = new Date().toISOString();
      const isOwner = itemEmail === SUPER_ADMIN_EMAIL;
      const safeStatus: StoredUser['status'] =
        isOwner
          ? 'approved'
          : item.status === 'approved' || item.status === 'rejected' || item.status === 'disabled'
            ? item.status
            : 'pending';
      const hasAdmin = isOwner || roles.includes('admin');
      const incomingVer = Number(item.accessVersion) || 1;

      if (!existing && itemEmail && itemId) {
        const wsId = hasAdmin ? `WS-${itemId}` : `WS-${item.parentAdminId || itemId}`;
        appStore.users.push({
          id: itemId,
          email: String(item.email || '').trim(),
          username: String(item.username || itemEmail.split('@')[0] || 'user'),
          displayName: String(item.displayName || itemEmail.split('@')[0] || 'User'),
          whatsapp: item.whatsapp ? String(item.whatsapp) : undefined,
          passwordHash: '',
          role: isOwner ? 'super_admin' : getPrimaryRoleFromList(roles),
          roles,
          status: safeStatus,
          workspaceId: wsId,
          parentAdminId: !hasAdmin && item.parentAdminId ? String(item.parentAdminId) : undefined,
          parentAdminEmail: !hasAdmin && item.parentAdminEmail ? String(item.parentAdminEmail) : undefined,
          tokenVersion: 1,
          accessVersion: incomingVer,
          createdAt: item.createdAt ? String(item.createdAt) : nowIso,
          approvedAt: item.approvedAt ? String(item.approvedAt) : undefined,
          subscriptionPlan:
            item.subscriptionPlan === 'free' ||
            item.subscriptionPlan === 'monthly' ||
            item.subscriptionPlan === 'yearly'
              ? item.subscriptionPlan
              : undefined,
          subscriptionStatus:
            item.subscriptionStatus === 'pending' ||
            item.subscriptionStatus === 'active' ||
            item.subscriptionStatus === 'expired'
              ? item.subscriptionStatus
              : undefined,
          subscriptionExpiresAt: item.subscriptionExpiresAt ?? null,
          subscriptionPermanent:
            typeof item.subscriptionPermanent === 'boolean'
              ? item.subscriptionPermanent
              : undefined,
          subscriptionPrice:
            typeof item.subscriptionPrice === 'number' && Number.isFinite(item.subscriptionPrice)
              ? item.subscriptionPrice
              : undefined,
        });
        if (hasAdmin && !appStore.workspaces[wsId]) {
          appStore.workspaces[wsId] = createEmptyWorkspace(wsId, itemId);
        }
        restored++;
      } else if (existing && !isSuperAdminStored(existing) && incomingVer > (existing.accessVersion ?? 1)) {
        existing.roles = roles;
        existing.role = getPrimaryRoleFromList(roles);
        existing.status = safeStatus;
        existing.accessVersion = incomingVer;
        if (typeof item.displayName === 'string' && item.displayName.trim()) {
          existing.displayName = item.displayName.trim().slice(0, 80);
        }
        if (item.whatsapp !== undefined) {
          existing.whatsapp = item.whatsapp ? String(item.whatsapp).trim().slice(0, 30) : undefined;
        }
        if (hasAdmin) {
          existing.parentAdminId = undefined;
          existing.parentAdminEmail = undefined;
          existing.workspaceId = existing.workspaceId || `WS-${existing.id}`;
          if (!appStore.workspaces[existing.workspaceId]) {
            appStore.workspaces[existing.workspaceId] = createEmptyWorkspace(
              existing.workspaceId,
              existing.id
            );
          }
        } else {
          const parent = findApprovedParentAdmin(
            (item.parentAdminId ? String(item.parentAdminId) : '') ||
              (item.parentAdminEmail ? String(item.parentAdminEmail) : '')
          );
          if (parent) {
            existing.parentAdminId = parent.id;
            existing.parentAdminEmail = parent.email;
            existing.workspaceId = parent.workspaceId;
          } else {
            existing.parentAdminId = item.parentAdminId ? String(item.parentAdminId) : undefined;
            existing.parentAdminEmail = item.parentAdminEmail ? String(item.parentAdminEmail) : undefined;
            existing.workspaceId = existing.parentAdminId
              ? `WS-${existing.parentAdminId}`
              : `WS-${existing.id}`;
          }
        }
        if (item.approvedAt) {
          existing.approvedAt = String(item.approvedAt);
        }
        if (
          item.subscriptionPlan === 'free' ||
          item.subscriptionPlan === 'monthly' ||
          item.subscriptionPlan === 'yearly'
        ) {
          existing.subscriptionPlan = item.subscriptionPlan;
        }
        if (
          item.subscriptionStatus === 'pending' ||
          item.subscriptionStatus === 'active' ||
          item.subscriptionStatus === 'expired'
        ) {
          existing.subscriptionStatus = item.subscriptionStatus;
        }
        if (item.subscriptionExpiresAt !== undefined) {
          existing.subscriptionExpiresAt = item.subscriptionExpiresAt;
        }
        if (typeof item.subscriptionPermanent === 'boolean') {
          existing.subscriptionPermanent = item.subscriptionPermanent;
        }
        if (typeof item.subscriptionPrice === 'number' && Number.isFinite(item.subscriptionPrice)) {
          existing.subscriptionPrice = item.subscriptionPrice;
        }
        invalidateSupabaseUserCache(existing.id, existing.email);
        restored++;
      }
    }
    if (restored > 0) saveStore(appStore);
    res.json({ ok: true, restored, totalUsers: appStore.users.length });
  });

  app.get('/api/rbac/users', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const isSuper = isSuperAdminStored(authUser);

    const visibleUsers = appStore.users.filter((u) => {
      if (isSuper) return Boolean(u.email || u.id);
      // Regular Admin sees ONLY Teknisi & Kasir connected to their Admin account
      if (u.id === authUser.id || isSuperAdminStored(u)) return false;
      const uRoles = getEffectiveRoles(u);
      if (uRoles.includes('admin') && !u.parentAdminId && !u.parentAdminEmail) return false;
      const matchesId = Boolean(u.parentAdminId && u.parentAdminId === authUser.id);
      const matchesEmail = Boolean(
        authUser.email &&
          u.parentAdminEmail &&
          u.parentAdminEmail.toLowerCase() === authUser.email.toLowerCase()
      );
      return matchesId || matchesEmail;
    });

    const list = [...visibleUsers]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((u) => {
        const ws = appStore.workspaces[resolveEffectiveWorkspaceId(u)];
        return {
          ...toPublicUser(u),
          cloudStats: ws
            ? {
                customersCount: Array.isArray(ws.customers) ? ws.customers.length : 0,
                paymentsCount: Array.isArray(ws.payments) ? ws.payments.length : 0,
                activitiesCount: Array.isArray(ws.activities) ? ws.activities.length : 0,
                updatedAt: ws.updatedAt,
              }
            : null,
        };
      });

    res.json({ ok: true, users: list });
  });

  function canManageTargetUser(actor: StoredUser, target: StoredUser): boolean {
    if (isSuperAdminStored(actor)) return true;
    if (!userHasRole(actor, 'admin')) return false;
    if (isSuperAdminStored(target) || target.id === actor.id) return false;
    const targetRoles = getEffectiveRoles(target);
    if (targetRoles.includes('admin') && !target.parentAdminId) return false;
    const matchesId = Boolean(target.parentAdminId && target.parentAdminId === actor.id);
    const matchesEmail = Boolean(
      actor.email &&
        target.parentAdminEmail &&
        target.parentAdminEmail.toLowerCase() === actor.email.toLowerCase()
    );
    return matchesId || matchesEmail;
  }

  function sanitizeStaffTagsInput(raw: unknown): Array<'kasir' | 'penagih' | 'teknisi'> {
    const valid = new Set<'kasir' | 'penagih' | 'teknisi'>(['kasir', 'penagih', 'teknisi']);
    const out: Array<'kasir' | 'penagih' | 'teknisi'> = [];
    if (Array.isArray(raw)) {
      for (const item of raw) {
        const tag = String(item || '').trim().toLowerCase() as 'kasir' | 'penagih' | 'teknisi';
        if (valid.has(tag) && !out.includes(tag)) {
          out.push(tag);
        }
      }
    }
    return out;
  }

  function mapStaffTagsToAppRoles(tags: Array<'kasir' | 'penagih' | 'teknisi'>): AppRole[] {
    const mapped: AppRole[] = [];
    for (const tag of tags) {
      if (tag === 'teknisi' && !mapped.includes('teknisi')) {
        mapped.push('teknisi');
      } else if ((tag === 'kasir' || tag === 'penagih') && !mapped.includes('kasir')) {
        mapped.push('kasir');
      }
    }
    return mapped.length > 0 ? mapped : ['kasir'];
  }

  app.post('/api/rbac/users/create-staff', requireAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const isSuper = isSuperAdminStored(authUser);

    const {
      displayName,
      email,
      password,
      whatsapp,
      staffTags,
      assignedArea,
      collectionFee,
      collectionFeeType,
      active,
      parentAdminEmail,
    } = (req.body || {}) as {
      displayName?: string;
      email?: string;
      password?: string;
      whatsapp?: string;
      staffTags?: Array<'kasir' | 'penagih' | 'teknisi'>;
      assignedArea?: string;
      collectionFee?: number;
      collectionFeeType?: 'fixed' | 'percent';
      active?: boolean;
      parentAdminEmail?: string;
    };

    const cleanName = String(displayName || '').trim().slice(0, 80);
    const cleanEmail = String(email || '').replace(/\s+/g, '').trim().toLowerCase();
    const cleanPassword = String(password || '');
    const cleanWa = String(whatsapp || '').trim().slice(0, 30);
    const cleanTags = sanitizeStaffTagsInput(staffTags);
    const cleanArea = String(assignedArea || '').trim().slice(0, 120);
    const cleanFeeType: 'fixed' | 'percent' = collectionFeeType === 'percent' ? 'percent' : 'fixed';
    const rawFee = Number(collectionFee);
    const cleanFee =
      Number.isFinite(rawFee) && rawFee >= 0
        ? cleanFeeType === 'percent'
          ? Math.min(100, Math.round(rawFee * 100) / 100)
          : Math.min(100_000_000, Math.round(rawFee))
        : 0;
    const nextStatus: StoredUser['status'] = active === false ? 'disabled' : 'approved';

    if (!cleanName) {
      res.status(400).json({ ok: false, error: 'Nama lengkap petugas wajib diisi.' });
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ ok: false, error: 'Alamat email petugas tidak valid.' });
      return;
    }
    if (cleanTags.length === 0) {
      res.status(400).json({ ok: false, error: 'Pilih minimal satu peran petugas (Kasir, Penagih, atau Teknisi).' });
      return;
    }
    if (cleanPassword && cleanPassword.length < 6) {
      res.status(400).json({ ok: false, error: 'Password sementara minimal 6 karakter.' });
      return;
    }
    if (isUserPermanentlyDeleted(cleanEmail, cleanEmail)) {
      res.status(403).json({
        ok: false,
        error: 'Email ini pernah dihapus permanen oleh Super Admin.',
      });
      return;
    }
    const existing = appStore.users.find(
      (u) => u.email && u.email.trim().toLowerCase() === cleanEmail
    );
    if (existing) {
      res.status(409).json({
        ok: false,
        error: 'Email tersebut sudah terdaftar di sistem.',
      });
      return;
    }

    // Determine parent Admin strictly from the authenticated creator (or approved parentAdminEmail for Super Admin only)
    let parentAdmin: StoredUser = authUser;
    if (isSuper && parentAdminEmail && parentAdminEmail.trim()) {
      const requestedParent = findApprovedParentAdmin(parentAdminEmail.trim().toLowerCase());
      if (!requestedParent) {
        res.status(400).json({
          ok: false,
          error: 'Email Admin Induk yang dipilih tidak ditemukan atau belum disetujui.',
        });
        return;
      }
      parentAdmin = requestedParent;
    }

    if (isEligibleParentAdmin(parentAdmin) && isUuidString(parentAdmin.id) && parentAdmin.email) {
      rememberAdminSupabaseUuid(parentAdmin.email, parentAdmin.id);
    }

    const parentOwnerId = isUuidString(parentAdmin.id)
      ? parentAdmin.id
      : getRememberedAdminSupabaseUuid(parentAdmin.email) || parentAdmin.id;
    const parentWsId = isUuidString(parentOwnerId)
      ? `WS-${parentOwnerId}`
      : resolveEffectiveWorkspaceId(parentAdmin);
    const mappedRoles = mapStaffTagsToAppRoles(cleanTags);
    const callerSupaToken = extractCallerSupabaseJwt(req);

    const serviceRoleKey = getServerSupabaseServiceRoleKey();
    let createdUserId = `USR-STAFF-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    let inviteStatus: 'created_supabase' | 'invited_supabase' | 'bound_local' = 'bound_local';
    let statusMessage = 'Akun petugas berhasil ditambahkan dan terikat ke workspace Anda.';

    if (SUPABASE_PUBLIC.url && serviceRoleKey) {
      try {
        if (cleanPassword) {
          const authResp = await fetch(`${SUPABASE_PUBLIC.url}/auth/v1/admin/users`, {
            method: 'POST',
            headers: {
              apikey: serviceRoleKey,
              Authorization: `Bearer ${serviceRoleKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              email: cleanEmail,
              password: cleanPassword,
              email_confirm: true,
              user_metadata: {
                display_name: cleanName,
                whatsapp: cleanWa || undefined,
              },
              app_metadata: {
                roles: mappedRoles,
                staff_tags: cleanTags,
                parent_admin_id: parentOwnerId,
                parent_admin_email: parentAdmin.email || '',
              },
              ...(nextStatus === 'disabled' ? { ban_duration: '876000h' } : {}),
            }),
          });
          const authJson = (await authResp.json().catch(() => ({}))) as {
            id?: string;
            msg?: string;
            error_description?: string;
            message?: string;
          };
          if (!authResp.ok || !authJson?.id) {
            const detail =
              authJson?.msg || authJson?.error_description || authJson?.message || `HTTP ${authResp.status}`;
            res.status(authResp.status === 422 ? 409 : 502).json({
              ok: false,
              error: `Gagal membuat akun petugas di Supabase Auth: ${detail}`,
            });
            return;
          }
          createdUserId = String(authJson.id);
          inviteStatus = 'created_supabase';
          statusMessage = `Petugas ${cleanName} berhasil dibuat dan langsung siap login dengan email & password yang ditentukan.`;
        } else {
          const inviteResp = await fetch(`${SUPABASE_PUBLIC.url}/auth/v1/invite`, {
            method: 'POST',
            headers: {
              apikey: serviceRoleKey,
              Authorization: `Bearer ${serviceRoleKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              email: cleanEmail,
              data: {
                display_name: cleanName,
                whatsapp: cleanWa || undefined,
              },
            }),
          });
          const inviteJson = (await inviteResp.json().catch(() => ({}))) as {
            id?: string;
            msg?: string;
            error_description?: string;
            message?: string;
          };
          if (!inviteResp.ok || !inviteJson?.id) {
            const detail =
              inviteJson?.msg ||
              inviteJson?.error_description ||
              inviteJson?.message ||
              `HTTP ${inviteResp.status}`;
            res.status(inviteResp.status === 422 ? 409 : 502).json({
              ok: false,
              error: `Gagal mengirim undangan petugas via Supabase Auth: ${detail}`,
            });
            return;
          }
          createdUserId = String(inviteJson.id);
          // Attach authoritative app_metadata after invite user is created
          await fetch(
            `${SUPABASE_PUBLIC.url}/auth/v1/admin/users/${encodeURIComponent(createdUserId)}`,
            {
              method: 'PUT',
              headers: {
                apikey: serviceRoleKey,
                Authorization: `Bearer ${serviceRoleKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                app_metadata: {
                  roles: mappedRoles,
                  staff_tags: cleanTags,
                  parent_admin_id: parentOwnerId,
                  parent_admin_email: parentAdmin.email || '',
                },
                ...(nextStatus === 'disabled' ? { ban_duration: '876000h' } : {}),
              }),
            }
          ).catch(() => undefined);
          inviteStatus = 'invited_supabase';
          statusMessage = `Undangan email berhasil dikirim ke ${cleanEmail}. Setelah mengatur password, petugas otomatis masuk ke workspace Anda.`;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal terhubung ke Supabase Auth Admin API.';
        res.status(502).json({ ok: false, error: msg });
        return;
      }
    } else {
      statusMessage =
        `Petugas ${cleanName} tersimpan & terikat ke workspace Anda. ` +
        'Atur SUPABASE_SERVICE_ROLE_KEY di server agar pembuatan login/undangan email Supabase berjalan otomatis.';
    }

    const nowIso = new Date().toISOString();
    const staffUser: StoredUser = {
      id: createdUserId,
      email: cleanEmail,
      username: cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '') || 'petugas',
      displayName: cleanName,
      whatsapp: cleanWa || undefined,
      passwordHash: '',
      role: getPrimaryRoleFromList(mappedRoles),
      roles: mappedRoles,
      staffTags: cleanTags,
      assignedArea: cleanArea || undefined,
      collectionFee: cleanFee > 0 ? cleanFee : undefined,
      collectionFeeType: cleanFeeType,
      status: nextStatus,
      workspaceId: parentWsId,
      parentAdminId: parentOwnerId,
      parentAdminEmail: parentAdmin.email || undefined,
      tokenVersion: 1,
      accessVersion: 1,
      createdAt: nowIso,
      approvedAt: nextStatus === 'approved' ? nowIso : undefined,
    };

    appStore.users.push(staffUser);
    if (!appStore.workspaces[parentWsId]) {
      appStore.workspaces[parentWsId] = createEmptyWorkspace(parentWsId, parentOwnerId);
    }

    if (isUuidString(createdUserId) && isUuidString(parentOwnerId)) {
      await syncSubordinateParentProfileToSupabase(staffUser, parentOwnerId, callerSupaToken).catch(
        () => undefined
      );
    }

    appendLoginAudit(
      authUser,
      'Tambah Petugas Baru',
      `${authUser.email || authUser.username} menambahkan petugas ${cleanEmail} [${cleanTags.join(', ')}]${cleanArea ? ` · Wilayah: ${cleanArea}` : ''}${cleanFee > 0 ? ` · Fee: ${cleanFeeType === 'percent' ? `${cleanFee}%` : `Rp ${cleanFee.toLocaleString('id-ID')}`}` : ''} · Induk ${parentAdmin.email || parentOwnerId}`,
      detectDeviceLabel(req)
    );
    saveStore(appStore);
    dualWriteUser(staffUser);

    res.status(201).json({
      ok: true,
      user: toPublicUser(staffUser),
      inviteStatus,
      message: statusMessage,
    });
  });

  app.post('/api/rbac/users/:id/approve', requireAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Akun pengguna tidak ditemukan.' });
      return;
    }
    if (!canManageTargetUser(authUser, target)) {
      res.status(403).json({ ok: false, error: 'Anda tidak berwenang menyetujui akun ini.' });
      return;
    }

    const rawSupaHeader = req.headers['x-supabase-access-token'];
    const bearerHeader = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const bodyAccessToken =
      typeof (req.body as { accessToken?: unknown } | undefined)?.accessToken === 'string'
        ? String((req.body as { accessToken?: string }).accessToken).trim()
        : '';
    const callerSupaToken =
      (typeof rawSupaHeader === 'string' && rawSupaHeader.split('.').length === 3
        ? rawSupaHeader.trim()
        : '') ||
      (bodyAccessToken.split('.').length === 3 ? bodyAccessToken : '') ||
      (bearerHeader.split('.').length === 3 ? bearerHeader : '');

    if (isEligibleParentAdmin(authUser) && isUuidString(authUser.id) && authUser.email) {
      rememberAdminSupabaseUuid(authUser.email, authUser.id);
    }

    target.status = 'approved';
    target.approvedAt = new Date().toISOString();
    target.accessVersion = (target.accessVersion ?? 1) + 1;
    const targetRoles = getEffectiveRoles(target);
    let profileSync: ProfileParentSyncResult | undefined;

    if (targetRoles.includes('admin') || isSuperAdminStored(target)) {
      if (isUuidString(target.id) && target.email) {
        rememberAdminSupabaseUuid(target.email, target.id);
      }
      target.workspaceId = target.workspaceId || `WS-${target.id}`;
      if (!appStore.workspaces[target.workspaceId]) {
        appStore.workspaces[target.workspaceId] = createEmptyWorkspace(target.workspaceId, target.id);
      }
    } else {
      const bound = await resolveSubordinateParentBindingForApproval(
        authUser,
        target,
        callerSupaToken
      );
      profileSync = await syncSubordinateParentProfileToSupabase(
        target,
        bound.parentId,
        callerSupaToken
      );
    }
    invalidateSupabaseUserCache(target.id, target.email);
    appendLoginAudit(
      authUser,
      'Setujui Akun Pengguna',
      `${authUser.email || authUser.username} menyetujui ${target.email || target.username} (${targetRoles.join(', ')})${
        !targetRoles.includes('admin') && !isSuperAdminStored(target) && target.parentAdminId
          ? ` · parent=${target.parentAdminId}`
          : ''
      }`,
      detectDeviceLabel(req)
    );
    saveStore(appStore);
    dualWriteUser(target);
    res.json({ ok: true, user: toPublicUser(target), profileSync });
  });

  app.post('/api/rbac/users/:id/reject', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Akun pengguna tidak ditemukan.' });
      return;
    }
    if (isSuperAdminStored(target)) {
      res.status(400).json({ ok: false, error: 'Tidak dapat menolak akun Super Admin utama.' });
      return;
    }
    if (!canManageTargetUser(authUser, target)) {
      res.status(403).json({ ok: false, error: 'Anda tidak berwenang menolak akun ini.' });
      return;
    }
    target.status = 'rejected';
    target.tokenVersion += 1;
    target.accessVersion = (target.accessVersion ?? 1) + 1;
    invalidateSupabaseUserCache(target.id, target.email);
    appendLoginAudit(
      authUser,
      'Tolak Akun Pengguna',
      `${authUser.email || authUser.username} menolak ${target.email || target.username}`,
      detectDeviceLabel(req)
    );
    saveStore(appStore);
    dualWriteUser(target);
    res.json({ ok: true, user: toPublicUser(target) });
  });

  app.put('/api/rbac/users/:id', requireAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const isSuper = isSuperAdminStored(authUser);
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Akun pengguna tidak ditemukan.' });
      return;
    }
    if (!canManageTargetUser(authUser, target)) {
      res.status(403).json({ ok: false, error: 'Anda tidak berwenang mengedit akun ini.' });
      return;
    }

    const {
      displayName,
      whatsapp,
      roles,
      staffTags,
      assignedArea,
      collectionFee,
      collectionFeeType,
      status,
      parentAdminEmail,
    } = req.body as {
      displayName?: string;
      whatsapp?: string;
      roles?: AppRole[];
      staffTags?: Array<'kasir' | 'penagih' | 'teknisi'>;
      assignedArea?: string;
      collectionFee?: number;
      collectionFeeType?: 'fixed' | 'percent';
      status?: StoredUser['status'];
      parentAdminEmail?: string;
    };

    if (typeof displayName === 'string' && displayName.trim()) {
      target.displayName = displayName.trim().slice(0, 80);
    }
    if (whatsapp !== undefined) {
      target.whatsapp = String(whatsapp).trim().slice(0, 30) || undefined;
    }
    if (assignedArea !== undefined) {
      target.assignedArea = String(assignedArea).trim().slice(0, 120) || undefined;
    }
    if (collectionFeeType === 'fixed' || collectionFeeType === 'percent') {
      target.collectionFeeType = collectionFeeType;
    }
    if (collectionFee !== undefined) {
      const feeNum = Number(collectionFee);
      const effType = target.collectionFeeType === 'percent' ? 'percent' : 'fixed';
      if (Number.isFinite(feeNum) && feeNum >= 0) {
        target.collectionFee =
          feeNum === 0
            ? undefined
            : effType === 'percent'
              ? Math.min(100, Math.round(feeNum * 100) / 100)
              : Math.min(100_000_000, Math.round(feeNum));
      }
    }

    if (Array.isArray(staffTags) && staffTags.length > 0 && !isSuperAdminStored(target)) {
      const cleanTags = sanitizeStaffTagsInput(staffTags);
      if (cleanTags.length > 0) {
        target.staffTags = cleanTags;
        if (!getEffectiveRoles(target).includes('admin')) {
          target.roles = mapStaffTagsToAppRoles(cleanTags);
          target.role = getPrimaryRoleFromList(target.roles);
        }
      }
    } else if (Array.isArray(roles) && roles.length > 0 && !isSuperAdminStored(target)) {
      const allowedPool = isSuper
        ? VALID_SELECTABLE_ROLES
        : new Set<AppRole>(['teknisi', 'kasir']);
      const nextRoles = Array.from(new Set(roles.filter((r) => allowedPool.has(r))));
      if (nextRoles.length === 0) {
        res.status(400).json({ ok: false, error: 'Pilih minimal satu peran yang valid.' });
        return;
      }
      target.roles = nextRoles;
      target.role = getPrimaryRoleFromList(target.roles);
    }

    if (!isSuperAdminStored(target)) {
      const targetHasAdmin = getEffectiveRoles(target).includes('admin');
      if (targetHasAdmin) {
        target.parentAdminId = undefined;
        target.parentAdminEmail = undefined;
        target.workspaceId = `WS-${target.id}`;
        if (!appStore.workspaces[target.workspaceId]) {
          appStore.workspaces[target.workspaceId] = createEmptyWorkspace(target.workspaceId, target.id);
        }
      } else if (isSuper && parentAdminEmail !== undefined) {
        const cleanParent = String(parentAdminEmail).trim().toLowerCase();
        if (!cleanParent) {
          target.parentAdminId = undefined;
          target.parentAdminEmail = undefined;
          target.workspaceId = `WS-${target.id}`;
        } else {
          const parent = findApprovedParentAdmin(cleanParent);
          if (!parent) {
            res.status(400).json({ ok: false, error: 'Email Admin Induk tidak ditemukan / belum disetujui.' });
            return;
          }
          target.parentAdminId = parent.id;
          target.parentAdminEmail = parent.email;
          target.workspaceId = parent.workspaceId;
        }
      }
    }

    let cascadeDisableSummary:
      | {
          affectedSubordinates: Array<{ id: string; email: string; role: string }>;
        }
      | undefined;

    if (
      status &&
      ['pending', 'approved', 'rejected', 'disabled'].includes(status) &&
      !isSuperAdminStored(target)
    ) {
      const prevStatus = target.status;
      target.status = status;
      if (status === 'approved' && !target.approvedAt) {
        target.approvedAt = new Date().toISOString();
      }
      if (
        (status === 'disabled' || status === 'rejected') &&
        prevStatus !== status &&
        getEffectiveRoles(target).includes('admin')
      ) {
        const callerSupaToken = extractCallerSupabaseJwt(req);
        const cascade = await cleanupAdminSubordinatesAndTopology(
          target,
          authUser.email || authUser.username,
          'disable',
          callerSupaToken
        );
        cascadeDisableSummary = {
          affectedSubordinates: cascade.affectedSubordinates.map((s) => ({
            id: s.id,
            email: s.email,
            role: s.role,
          })),
        };
      }
    }

    target.accessVersion = (target.accessVersion ?? 1) + 1;
    invalidateSupabaseUserCache(target.id, target.email);
    appendLoginAudit(
      authUser,
      'Edit Profil & Peran Akun',
      `${target.email || target.username} → peran [${getEffectiveRoles(target).join(', ')}], status ${target.status}${
        cascadeDisableSummary && cascadeDisableSummary.affectedSubordinates.length > 0
          ? ` · ${cascadeDisableSummary.affectedSubordinates.length} bawahan ikut dinonaktifkan`
          : ''
      }`,
      detectDeviceLabel(req)
    );
    saveStore(appStore);
    dualWriteUser(target);
    if (cascadeDisableSummary && cascadeDisableSummary.affectedSubordinates.length > 0) {
      for (const subInfo of cascadeDisableSummary.affectedSubordinates) {
        const subRec = appStore.users.find((u) => u.id === subInfo.id);
        if (subRec) dualWriteUser(subRec);
      }
    }
    res.json({
      ok: true,
      user: toPublicUser(target),
      ...(cascadeDisableSummary ? { cascadeDisableSummary } : {}),
    });
  });

  app.post('/api/rbac/users/:id/reset-access', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Akun pengguna tidak ditemukan.' });
      return;
    }
    if (!canManageTargetUser(authUser, target)) {
      res.status(403).json({ ok: false, error: 'Anda tidak berwenang mereset akses akun ini.' });
      return;
    }

    const { requireReapproval } = (req.body || {}) as { requireReapproval?: boolean };
    target.tokenVersion += 1;
    target.accessVersion = (target.accessVersion ?? 1) + 1;
    if (requireReapproval && !isSuperAdminStored(target)) {
      target.status = 'pending';
    }
    invalidateSupabaseUserCache(target.id, target.email);
    appendLoginAudit(
      authUser,
      'Reset Akses Pengguna',
      `Sesi & token akses untuk ${target.email || target.username} direset oleh ${authUser.email || authUser.username}`,
      detectDeviceLabel(req)
    );
    saveStore(appStore);
    dualWriteUser(target);
    res.json({ ok: true, user: toPublicUser(target) });
  });

  app.delete('/api/rbac/users/:id', requireAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Akun pengguna tidak ditemukan.' });
      return;
    }
    if (isSuperAdminStored(target) || target.id === authUser.id) {
      res.status(400).json({ ok: false, error: 'Tidak dapat menghapus akun Super Admin atau akun aktif Anda sendiri.' });
      return;
    }
    if (!canManageTargetUser(authUser, target)) {
      res.status(403).json({ ok: false, error: 'Anda tidak berwenang menghapus akun ini.' });
      return;
    }

    const callerSupaToken = extractCallerSupabaseJwt(req);
    const targetIsAdmin = getEffectiveRoles(target).includes('admin');
    const actorLabel = authUser.email || authUser.username;

    let cascadeResult:
      | Awaited<ReturnType<typeof cleanupAdminSubordinatesAndTopology>>
      | undefined;
    if (targetIsAdmin) {
      cascadeResult = await cleanupAdminSubordinatesAndTopology(
        target,
        actorLabel,
        'delete',
        callerSupaToken
      );
    } else {
      await revokeOrDeleteSupabaseAuthUser(target.id, 'delete');
    }

    recordPermanentUserDeletion(target, actorLabel);
    const freshIdx = appStore.users.findIndex((u) => u.id === target.id);
    if (freshIdx >= 0) {
      appStore.users.splice(freshIdx, 1);
    }
    appendLoginAudit(
      authUser,
      'Hapus Akun Pengguna',
      `Akun ${target.email || target.username} dihapus permanen oleh ${actorLabel}${
        cascadeResult
          ? ` · ${cascadeResult.affectedSubordinates.length} bawahan dicabut/dihapus`
          : ''
      }`,
      detectDeviceLabel(req)
    );
    saveStore(appStore);
    dualWriteDeleteUser(target.id, resolveEffectiveWorkspaceId(target));
    if (cascadeResult && cascadeResult.affectedSubordinates.length > 0) {
      for (const sub of cascadeResult.affectedSubordinates) {
        dualWriteDeleteUser(sub.id, resolveEffectiveWorkspaceId(target));
      }
    }
    res.json({
      ok: true,
      ...(cascadeResult
        ? {
            removedSubordinates: cascadeResult.affectedSubordinates,
            topologyCleanup: cascadeResult.topologyCleanup,
            adminAuthCleanup: cascadeResult.adminAuthCleanup,
          }
        : {}),
    });
  });

  app.get('/api/super-admin/login-activities', requireSuperAdmin, (_req, res) => {
    res.json({
      ok: true,
      activities: (appStore.loginAudits || []).slice(0, 300),
    });
  });

  // Fase B+ — Status & Sinkronisasi Manual perangkat MikroTik & OLT per workspace (Admin / Super Admin).
  app.get('/api/admin/sync-devices-supabase/status', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const storeStatus = getSupabaseStoreStatus();
    const rec = deviceSyncStatusByWs.get(effWsId);
    const cooldownRemainingSec = getManualSyncCooldownRemainingSec(effWsId);

    res.json({
      ok: true,
      configured: storeStatus.configured,
      workspaceId: effWsId,
      minIntervalMinutes: Math.round(DEVICE_SYNC_MIN_INTERVAL_MS / 60_000),
      cooldownSeconds: MANUAL_SYNC_COOLDOWN_SEC,
      cooldownRemainingSec,
      inFlight: manualSyncInFlightByWs.has(effWsId),
      lastSyncAt: rec?.lastSyncAt || null,
      lastStatus: rec?.lastStatus || (storeStatus.configured ? 'idle' : 'unconfigured'),
      lastSummary: rec?.lastSummary || { synced: 0, skipped: 0, conflict: 0, errors: 0 },
      lastError: rec?.lastError || null,
    });
  });

  app.post('/api/admin/sync-devices-supabase', requireAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const storeStatus = getSupabaseStoreStatus();

    if (!storeStatus.configured) {
      res.status(503).json({
        ok: false,
        status: 'unconfigured',
        error:
          'SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server. Data lokal tetap aman.',
        cooldownSeconds: MANUAL_SYNC_COOLDOWN_SEC,
        cooldownRemainingSec: 0,
      });
      return;
    }

    if (manualSyncInFlightByWs.has(effWsId)) {
      res.status(409).json({
        ok: false,
        status: 'in_flight',
        error: 'Sinkronisasi perangkat sedang berjalan. Tunggu hingga selesai.',
        cooldownSeconds: MANUAL_SYNC_COOLDOWN_SEC,
        cooldownRemainingSec: 0,
      });
      return;
    }

    const retryAfterSec = getManualSyncCooldownRemainingSec(effWsId);
    if (retryAfterSec > 0) {
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        ok: false,
        status: 'cooldown',
        cooldownRemainingSec: retryAfterSec,
        cooldownSeconds: MANUAL_SYNC_COOLDOWN_SEC,
        error: `Harap tunggu ${retryAfterSec} detik sebelum melakukan sinkronisasi manual lagi.`,
      });
      return;
    }

    manualSyncInFlightByWs.add(effWsId);

    try {
      const ws = appStore.workspaces[effWsId];
      if (!ws) {
        const nowIso = new Date().toISOString();
        const emptySummary = { synced: 0, skipped: 0, conflict: 0, errors: 0 };
        manualSyncCooldownUntilByWs.set(effWsId, Date.now() + MANUAL_SYNC_COOLDOWN_MS);
        res.json({
          ok: true,
          status: 'skipped',
          workspaceId: effWsId,
          lastSyncAt: nowIso,
          summary: emptySummary,
          cooldownSeconds: MANUAL_SYNC_COOLDOWN_SEC,
          cooldownRemainingSec: MANUAL_SYNC_COOLDOWN_SEC,
        });
        return;
      }

      const result = await syncWorkspaceDevicesToSupabase(
        effWsId,
        Array.isArray(ws.routers) ? ws.routers : [],
        Array.isArray(ws.oltDevices) ? ws.oltDevices : [],
        { forceBypassInterval: true }
      );

      const nextCooldownSec =
        result.status === 'error' ? MANUAL_SYNC_ERROR_COOLDOWN_SEC : MANUAL_SYNC_COOLDOWN_SEC;
      manualSyncCooldownUntilByWs.set(effWsId, Date.now() + nextCooldownSec * 1000);

      res.json({
        ok: true,
        status: result.status,
        workspaceId: effWsId,
        lastSyncAt: result.lastSyncAt,
        summary: result.summary,
        error: result.error || null,
        cooldownSeconds: MANUAL_SYNC_COOLDOWN_SEC,
        cooldownRemainingSec: nextCooldownSec,
      });
    } catch (err) {
      manualSyncCooldownUntilByWs.set(effWsId, Date.now() + MANUAL_SYNC_ERROR_COOLDOWN_MS);
      res.status(500).json({
        ok: false,
        status: 'error',
        error:
          err instanceof Error
            ? `Sinkronisasi perangkat gagal: ${err.message}`
            : 'Sinkronisasi perangkat gagal.',
        cooldownSeconds: MANUAL_SYNC_COOLDOWN_SEC,
        cooldownRemainingSec: MANUAL_SYNC_ERROR_COOLDOWN_SEC,
      });
    } finally {
      manualSyncInFlightByWs.delete(effWsId);
    }
  });

  // Fase B+ — Idempotent initial sync from data/app-store.json into Supabase (Super Admin only).
  app.post('/api/admin/sync-to-supabase', requireSuperAdmin, async (req, res) => {
    const storeStatus = getSupabaseStoreStatus();
    if (!storeStatus.configured) {
      res.status(503).json({
        ok: false,
        status: 'unconfigured',
        error:
          'SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server. Sinkronisasi dibatalkan tanpa mengubah data lokal.',
      });
      return;
    }

    const body = (req.body || {}) as {
      dryRun?: boolean;
      workspaceIds?: string[];
      forceOverwrite?: boolean;
    };
    const dryRun = Boolean(body.dryRun);
    const forceOverwrite = Boolean(body.forceOverwrite);
    if (supabaseOverwriteBlocked && !forceOverwrite && !dryRun) {
      res.status(409).json({
        ok: false,
        status: 'recovery_protected',
        error:
          'Sinkronisasi diblokir karena penyimpanan lokal belum pulih penuh dari Supabase. Periksa koneksi Supabase sebelum menyinkronkan ulang.',
      });
      return;
    }
    const filterWsIds =
      Array.isArray(body.workspaceIds) && body.workspaceIds.length > 0
        ? new Set(body.workspaceIds.map((id) => String(id).trim()).filter(Boolean))
        : null;

    const summary = {
      workspaces: { created: 0, updated: 0, skippedNewer: 0, conflicts: 0, errors: 0 },
      workspaceUsers: { synced: 0, errors: 0 },
      routerConfigs: { synced: 0, skipped: 0, conflict: 0, errors: 0 },
      kasirDeposits: { synced: 0, errors: 0 },
      subscriptionSettings: { synced: 0, errors: 0 },
    };
    const errors: string[] = [];
    const pushErr = (msg: string) => {
      if (errors.length < 25) errors.push(msg);
    };

    try {
      const targetWsEntries = Object.entries(appStore.workspaces || {}).filter(
        ([wsId, ws]) => ws && (!filterWsIds || filterWsIds.has(wsId))
      );

      for (const [wsId, ws] of targetWsEntries) {
        const existingRes = await getWorkspaceMetaFromStore(wsId);
        if (!existingRes.ok) {
          summary.workspaces.errors += 1;
          pushErr(`workspace ${wsId}: ${existingRes.error}`);
          continue;
        }

        const rowData = toSupabaseWorkspaceRow({ ...ws, id: wsId });
        if (!existingRes.data) {
          if (dryRun) {
            summary.workspaces.created += 1;
          } else {
            const ins = await upsertWorkspaceInStore({ ...rowData, version: 1 });
            if (ins.ok) {
              summary.workspaces.created += 1;
            } else {
              summary.workspaces.errors += 1;
              pushErr(`workspace insert ${wsId}: ${ins.error}`);
            }
          }
        } else {
          const remoteMs = existingRes.data.updated_at
            ? Date.parse(existingRes.data.updated_at)
            : 0;
          const localMs = ws.updatedAt ? Date.parse(ws.updatedAt) : 0;
          if (!forceOverwrite && isWorkspaceEffectivelyEmpty(ws)) {
            summary.workspaces.skippedNewer += 1;
          } else if (!forceOverwrite && Number.isFinite(remoteMs) && remoteMs > localMs) {
            summary.workspaces.skippedNewer += 1;
          } else if (dryRun) {
            summary.workspaces.updated += 1;
          } else {
            const { id: _id, version: _ver, created_at: _c, ...patch } = rowData;
            const upd = await updateWorkspaceWithVersion(wsId, existingRes.data.version, patch);
            if (upd.ok) {
              summary.workspaces.updated += 1;
            } else if (upd.status === 'conflict') {
              summary.workspaces.conflicts += 1;
              pushErr(`workspace conflict ${wsId}: ${upd.error}`);
            } else {
              summary.workspaces.errors += 1;
              pushErr(`workspace update ${wsId}: ${upd.error}`);
            }
          }
        }

        const devRes = await syncWorkspaceDevicesToSupabase(
          wsId,
          Array.isArray(ws.routers) ? ws.routers : [],
          Array.isArray(ws.oltDevices) ? ws.oltDevices : [],
          { forceBypassInterval: true, dryRun, forceOverwrite }
        );
        summary.routerConfigs.synced += devRes.summary.synced;
        summary.routerConfigs.skipped += devRes.summary.skipped;
        summary.routerConfigs.conflict += devRes.summary.conflict;
        summary.routerConfigs.errors += devRes.summary.errors;
        if (devRes.error) pushErr(`devices ${wsId}: ${devRes.error}`);

        if (Array.isArray(ws.kasirDeposits)) {
          for (const rawDep of ws.kasirDeposits) {
            const depRow = toSupabaseKasirDepositRow(wsId, rawDep);
            if (!depRow) continue;
            if (dryRun) {
              summary.kasirDeposits.synced += 1;
              continue;
            }
            const dRes = await upsertKasirDepositInStore(depRow);
            if (dRes.ok) {
              summary.kasirDeposits.synced += 1;
            } else {
              summary.kasirDeposits.errors += 1;
              pushErr(`deposit ${wsId}/${depRow.id}: ${dRes.error}`);
            }
          }
        }
      }

      const targetUsers = (appStore.users || []).filter(
        (u) => !filterWsIds || filterWsIds.has(u.workspaceId)
      );
      for (const u of targetUsers) {
        if (dryRun) {
          summary.workspaceUsers.synced += 1;
          continue;
        }
        const uRes = await upsertWorkspaceUserInStore(toSupabaseWorkspaceUserRow(u));
        if (uRes.ok) {
          summary.workspaceUsers.synced += 1;
        } else {
          summary.workspaceUsers.errors += 1;
          pushErr(`user ${u.id}: ${uRes.error}`);
        }
      }

      if (!filterWsIds && appStore.subscriptionSettings) {
        if (dryRun) {
          summary.subscriptionSettings.synced += 1;
        } else {
          const sRes = await upsertAppSettingInStore(
            'subscription_plans',
            appStore.subscriptionSettings as unknown as Record<string, unknown>
          );
          if (sRes.ok) {
            summary.subscriptionSettings.synced += 1;
          } else {
            summary.subscriptionSettings.errors += 1;
            pushErr(`subscriptionSettings: ${sRes.error}`);
          }
        }
      }

      res.json({
        ok: true,
        dryRun,
        summary,
        errors,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? `Sinkronisasi ke Supabase gagal: ${err.message}`
            : 'Sinkronisasi ke Supabase gagal.',
        summary,
        errors,
      });
    }
  });

  /* ---------- SUBSCRIPTION PRICING & ADMIN PLAN MANAGEMENT ---------- */

  app.get('/api/subscription/settings', async (_req, res) => {
    const localSettings = getEffectiveSubscriptionSettings();
    const { settings, source } = await fetchSubscriptionSettingsPublicFromSupabase(localSettings);
    if (source === 'supabase') {
      appStore.subscriptionSettings = settings;
    }
    res.json({
      ok: true,
      settings,
      source,
    });
  });

  app.put('/api/super-admin/subscription-settings', requireSuperAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const current = getEffectiveSubscriptionSettings();
    const next = sanitizeSubscriptionSettings(req.body, current);
    next.updatedAt = new Date().toISOString();
    next.updatedBy = authUser.email || authUser.username;
    appStore.subscriptionSettings = next;
    appendLoginAudit(
      authUser,
      'Ubah Pengaturan Langganan',
      `Bulanan Rp${next.monthlyPrice.toLocaleString('id-ID')} · Tahunan Rp${next.yearlyPrice.toLocaleString('id-ID')} · Gratis: ${next.allowFreeRegistration ? (next.freeTrialPermanent ? 'ON (Permanen)' : `ON (${next.freeTrialDays} hari)`) : 'OFF'}`,
      detectDeviceLabel(req)
    );
    saveStore(appStore);
    dualWriteSubscriptionSettings(next);
    res.json({ ok: true, settings: next });
  });

  app.post('/api/super-admin/users/:id/subscription', requireSuperAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Akun pengguna tidak ditemukan.' });
      return;
    }
    if (isSuperAdminStored(target)) {
      res.status(400).json({ ok: false, error: 'Akun Super Admin tidak memerlukan paket langganan.' });
      return;
    }
    const targetRoles = getEffectiveRoles(target);
    if (!targetRoles.includes('admin')) {
      res.status(400).json({
        ok: false,
        error: 'Langganan hanya berlaku untuk akun Admin Induk.',
      });
      return;
    }

    const { action } = (req.body || {}) as {
      action?: 'extend_30d' | 'extend_1y' | 'set_free_permanent';
    };
    const settings = getEffectiveSubscriptionSettings();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const currentExpMs = target.subscriptionExpiresAt
      ? new Date(target.subscriptionExpiresAt).getTime()
      : 0;
    const baseMs = Number.isFinite(currentExpMs) && currentExpMs > nowMs ? currentExpMs : nowMs;

    let label = '';
    if (action === 'extend_30d') {
      target.subscriptionPlan = 'monthly';
      target.subscriptionStatus = 'active';
      target.subscriptionPermanent = false;
      target.subscriptionExpiresAt = new Date(baseMs + 30 * 86_400_000).toISOString();
      target.subscriptionPrice = settings.monthlyPrice;
      label = '+30 hari (Paket Bulanan)';
    } else if (action === 'extend_1y') {
      target.subscriptionPlan = 'yearly';
      target.subscriptionStatus = 'active';
      target.subscriptionPermanent = false;
      target.subscriptionExpiresAt = new Date(baseMs + 365 * 86_400_000).toISOString();
      target.subscriptionPrice = settings.yearlyPrice;
      label = '+1 tahun (Paket Tahunan)';
    } else if (action === 'set_free_permanent') {
      target.subscriptionPlan = 'free';
      target.subscriptionStatus = 'active';
      target.subscriptionPermanent = true;
      target.subscriptionExpiresAt = null;
      target.subscriptionPrice = 0;
      label = 'Gratis Permanen';
    } else {
      res.status(400).json({ ok: false, error: 'Aksi langganan tidak valid.' });
      return;
    }

    // Activate Admin account automatically if it was awaiting payment confirmation
    if (target.status === 'pending') {
      target.status = 'approved';
      target.approvedAt = target.approvedAt || nowIso;
    }
    target.workspaceId = target.workspaceId || `WS-${target.id}`;
    if (!appStore.workspaces[target.workspaceId]) {
      appStore.workspaces[target.workspaceId] = createEmptyWorkspace(target.workspaceId, target.id);
    }
    target.accessVersion = (target.accessVersion ?? 1) + 1;
    invalidateSupabaseUserCache(target.id, target.email);
    appendLoginAudit(
      authUser,
      'Perbarui Langganan Admin',
      `${target.email || target.username} → ${label}${target.subscriptionExpiresAt ? ` (s/d ${target.subscriptionExpiresAt.slice(0, 10)})` : ''}`,
      detectDeviceLabel(req)
    );
    saveStore(appStore);
    dualWriteUser(target);
    res.json({ ok: true, user: toPublicUser(target) });
  });

  /* ---------- SHARED ADMIN & TEAM WORKSPACE SYNC ROUTES ---------- */

  function isPrivilegedWorkspaceOwner(user: StoredUser): boolean {
    return isSuperAdminStored(user) || userHasRole(user, 'admin');
  }

  function sanitizeWorkspaceForRole(ws: WorkspaceData, authUser: StoredUser): WorkspaceData {
    const isSuper = isSuperAdminStored(authUser);
    const isAdminActor = isPrivilegedWorkspaceOwner(authUser);
    const filteredActivities = isSuper
      ? ws.activities || []
      : (ws.activities || []).filter((a) => a.category !== 'auth');

    if (isAdminActor) {
      return {
        ...ws,
        activities: filteredActivities,
      };
    }

    const redactedRouters = Array.isArray(ws.routers)
      ? ws.routers.map((item) => {
          if (!item || typeof item !== 'object') return item;
          const r = item as Record<string, unknown>;
          return {
            ...r,
            password: '',
            hasStoredPassword: Boolean(typeof r.password === 'string' && r.password.length > 0),
          };
        })
      : [];

    const redactedOlts = Array.isArray(ws.oltDevices)
      ? ws.oltDevices.map((item) => {
          if (!item || typeof item !== 'object') return item;
          const o = item as Record<string, unknown>;
          return {
            ...o,
            password: '',
            hasStoredPassword: Boolean(typeof o.password === 'string' && o.password.length > 0),
          };
        })
      : [];

    const redactedRemoteDevices = Array.isArray(ws.remoteDevices)
      ? ws.remoteDevices.map((item) => {
          if (!item || typeof item !== 'object') return item;
          const d = item as Record<string, unknown>;
          return {
            ...d,
            ontPassword: '',
            hasStoredOntPassword: Boolean(
              typeof d.ontPassword === 'string' && d.ontPassword.length > 0
            ),
          };
        })
      : [];

    return {
      ...ws,
      routers: redactedRouters,
      oltDevices: redactedOlts,
      remoteDevices: redactedRemoteDevices,
      activities: filteredActivities,
      pendingMutations: [],
    };
  }

  function preserveStoredPasswordsOnMerge(
    incomingList: unknown[],
    existingList: unknown[] | undefined,
    passwordKey: 'password' | 'ontPassword'
  ): unknown[] {
    const prevArr = Array.isArray(existingList) ? (existingList as Array<Record<string, unknown>>) : [];
    return incomingList.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const raw = item as Record<string, unknown>;
      const clean: Record<string, unknown> = { ...raw };
      delete clean.hasStoredPassword;
      delete clean.hasStoredOntPassword;

      const incomingPw = typeof clean[passwordKey] === 'string' ? (clean[passwordKey] as string) : '';
      if (incomingPw.length > 0) return clean;

      const incomingId = String(clean.id || '').trim();
      const incomingHost = String(clean.host || clean.address || '').trim().toLowerCase();
      const incomingPort = Number(clean.port || 0);
      const match = prevArr.find((pr) => {
        if (!pr || typeof pr !== 'object') return false;
        if (incomingId && String(pr.id || '').trim() === incomingId) return true;
        if (
          incomingHost &&
          String(pr.host || pr.address || '').trim().toLowerCase() === incomingHost &&
          Number(pr.port || 0) === incomingPort
        ) {
          return true;
        }
        return false;
      });
      if (match && typeof match[passwordKey] === 'string' && (match[passwordKey] as string).length > 0) {
        clean[passwordKey] = match[passwordKey];
      }
      return clean;
    });
  }

  function resolveStoredRouterCredentials(
    authUser: StoredUser,
    router?: (RouterCredentials & { id?: string }) | null
  ): RouterCredentials {
    const base: RouterCredentials = {
      address: String(router?.address || router?.host || ''),
      host: String(router?.host || router?.address || ''),
      port: router?.port,
      username: String(router?.username || ''),
      password: String(router?.password || ''),
      mode: router?.mode,
      isolirProfile: router?.isolirProfile,
    };
    if (base.password.length > 0) return base;

    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const ws = appStore.workspaces[effWsId];
    const storedRouters = Array.isArray(ws?.routers)
      ? (ws.routers as Array<Record<string, unknown>>)
      : [];
    if (storedRouters.length === 0) return base;

    const reqId = String(router?.id || '').trim();
    const reqHost = String(base.host || base.address || '').trim().toLowerCase();
    const reqPort = Number(base.port || 0);
    const reqUser = base.username.trim();

    const byId = reqId ? storedRouters.find((r) => String(r.id || '').trim() === reqId) : undefined;
    const matched =
      byId ||
      storedRouters.find((r) => {
        const rHost = String(r.host || r.address || '').trim().toLowerCase();
        const rPort = Number(r.port || 0);
        const rUser = String(r.username || '').trim();
        return (
          Boolean(reqHost) &&
          rHost === reqHost &&
          (!reqPort || !rPort || rPort === reqPort) &&
          (!reqUser || !rUser || rUser === reqUser)
        );
      });

    if (!matched) return base;
    return {
      ...base,
      address: base.address || String(matched.address || matched.host || ''),
      host: base.host || String(matched.host || matched.address || ''),
      port: base.port ?? (Number(matched.port || 0) || undefined),
      username: base.username || String(matched.username || ''),
      password: typeof matched.password === 'string' ? matched.password : '',
      mode: base.mode || (String(matched.mode || 'auto') as RouterCredentials['mode']),
      isolirProfile:
        base.isolirProfile ||
        (typeof matched.isolirProfile === 'string' ? matched.isolirProfile : undefined),
    };
  }

  app.get('/api/rbac/workspace', requireAuth, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const callerSupaToken = String(req.headers['x-supabase-access-token'] || '').trim();
    let bindingChanged = reconcileSubordinateWorkspaceBinding(authUser);
    const parentAdmin = resolveParentAdminForSubordinate(authUser);
    const parentEmailLower = String(parentAdmin?.email || authUser.parentAdminEmail || '')
      .trim()
      .toLowerCase();
    let effWsId = resolveEffectiveWorkspaceId(authUser);
    let ownerId =
      parentAdmin && isUuidString(parentAdmin.id)
        ? parentAdmin.id
        : isUuidString(authUser.parentAdminId)
          ? authUser.parentAdminId
          : getRememberedAdminSupabaseUuid(parentEmailLower) ||
            parentAdmin?.id ||
            authUser.parentAdminId ||
            authUser.id;
    let mutated = bindingChanged;

    // Persist owner UUID whenever an Admin/Super Admin hits this route with a valid UUID
    if (isEligibleParentAdmin(authUser) && isUuidString(authUser.id) && authUser.email) {
      if (rememberAdminSupabaseUuid(authUser.email, authUser.id)) {
        mutated = true;
      }
    }

    const isOwner = ownerId === authUser.id;
    if (!isOwner && !isUuidString(ownerId) && parentEmailLower && callerSupaToken) {
      const discoveredUuid = await resolveAdminUuidFromSupabaseProfiles(
        parentEmailLower,
        callerSupaToken
      );
      if (discoveredUuid) {
        ownerId = discoveredUuid;
        authUser.parentAdminId = discoveredUuid;
        effWsId = `WS-${discoveredUuid}`;
        authUser.workspaceId = effWsId;
        mutated = true;
      }
    }

    if (!appStore.workspaces[effWsId]) {
      appStore.workspaces[effWsId] = createEmptyWorkspace(effWsId, ownerId);
      mutated = true;
    }

    // If subordinate workspace is still empty, attempt safe hydration from same-owner legacy/sibling workspace
    if (!isOwner && isWorkspaceEffectivelyEmpty(appStore.workspaces[effWsId])) {
      const hydrated = tryHydrateWorkspaceFromAdminSibling(
        effWsId,
        parentAdmin,
        parentEmailLower
      );
      if (hydrated) {
        mutated = true;
        console.log(
          `[WorkspaceSync] Hydrated empty subordinate workspace ${effWsId} from sibling Admin workspace (owner=${ownerId}, parentEmail=${parentEmailLower || '-'}).`
        );
      }
    }

    if (mutated) {
      saveStore(appStore);
    }

    let ownerUuidValid = isUuidString(ownerId);
    let emptyReason: string | undefined;
    let supabaseCheckError: string | undefined;
    let supabaseCustomerRowCount: number | undefined;
    let hydratedFromSupabase = false;

    if (!isOwner && isWorkspaceEffectivelyEmpty(appStore.workspaces[effWsId])) {
      if (!ownerUuidValid) {
        emptyReason = isPlaceholderUserId(ownerId)
          ? 'placeholder_parent_id'
          : 'missing_parent_uuid';
      } else {
        // Hydrate automatically from Supabase REST using caller's own JWT (strictly honors RLS; never uses service_role)
        if (callerSupaToken) {
          const supaHydrate = await hydrateWorkspaceFromSupabaseRest(
            ownerId,
            effWsId,
            callerSupaToken
          );
          hydratedFromSupabase = supaHydrate.hydrated;
          supabaseCustomerRowCount = supaHydrate.customerRowCount;
          supabaseCheckError = supaHydrate.error;
        }
        if (isWorkspaceEffectivelyEmpty(appStore.workspaces[effWsId])) {
          emptyReason = 'owner_snapshot_empty';
        }
      }
      if (isWorkspaceEffectivelyEmpty(appStore.workspaces[effWsId])) {
        console.warn(
          `[WorkspaceSync] Empty subordinate workspace GET: user=${authUser.email || authUser.id}, roles=${getEffectiveRoles(authUser).join(',')}, effWsId=${effWsId}, ownerId=${ownerId}, ownerUuidValid=${ownerUuidValid}, reason=${emptyReason}, supaRows=${supabaseCustomerRowCount ?? 'n/a'}, supaErr=${supabaseCheckError || 'none'}`
        );
      }
    }

    const ws = appStore.workspaces[effWsId];
    const wsVersion = normalizeWorkspaceVersion(ws?.version);
    const workspaceEmpty = isWorkspaceEffectivelyEmpty(ws);

    res.json({
      ok: true,
      workspaceId: effWsId,
      ownerUserId: ownerId,
      ownerUuidValid,
      parentAdminEmail: parentEmailLower,
      version: wsVersion,
      workspaceEmpty,
      emptyReason,
      hydratedFromSupabase,
      supabaseCustomerRowCount,
      supabaseCheckError,
      isOwner,
      pendingMutations: isOwner ? ws.pendingMutations || [] : [],
      workspace: {
        ...sanitizeWorkspaceForRole(ws, authUser),
        version: wsVersion,
      },
    });
  });

  app.put('/api/rbac/workspace', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    if (!isSuperAdminStored(authUser) && !userHasRole(authUser, 'admin')) {
      res.status(403).json({ ok: false, error: 'Hanya Admin pemilik workspace yang dapat menimpa snapshot penuh.' });
      return;
    }
    if (isUuidString(authUser.id) && authUser.email) {
      rememberAdminSupabaseUuid(authUser.email, authUser.id);
    }
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const current =
      appStore.workspaces[effWsId] || createEmptyWorkspace(effWsId, authUser.id);
    const currentVersion = normalizeWorkspaceVersion(current.version);
    const body = req.body as Partial<WorkspaceData> & {
      expectedVersion?: unknown;
      expectedUpdatedAt?: unknown;
    };

    // Optimistic locking: cegah simpan penuh saling menimpa secara diam-diam.
    const rawHeaderVersion = String(
      req.headers['x-workspace-version'] || req.headers['if-match'] || ''
    )
      .replace(/["'W/]/g, '')
      .trim();
    const rawExpectedVersion =
      body.expectedVersion !== undefined
        ? body.expectedVersion
        : body.version !== undefined
        ? body.version
        : rawHeaderVersion || undefined;
    if (rawExpectedVersion !== undefined && rawExpectedVersion !== null && rawExpectedVersion !== '') {
      const expectedVersion = Number(rawExpectedVersion);
      if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
        res.status(400).json({
          ok: false,
          status: 'invalid_version',
          error: 'Nilai expectedVersion tidak valid.',
        });
        return;
      }
      if (expectedVersion !== currentVersion) {
        res.status(409).json({
          ok: false,
          status: 'conflict',
          currentVersion,
          currentUpdatedAt: current.updatedAt,
          error: `Konflik versi workspace (dikirim v${expectedVersion}, terbaru v${currentVersion}). Muat ulang data sebelum menyimpan.`,
        });
        return;
      }
    } else if (typeof body.expectedUpdatedAt === 'string' && body.expectedUpdatedAt.trim()) {
      const expectedMs = Date.parse(body.expectedUpdatedAt.trim());
      const currentMs = current.updatedAt ? Date.parse(current.updatedAt) : 0;
      if (
        Number.isFinite(expectedMs) &&
        Number.isFinite(currentMs) &&
        currentMs > expectedMs + 1000
      ) {
        res.status(409).json({
          ok: false,
          status: 'conflict',
          currentVersion,
          currentUpdatedAt: current.updatedAt,
          error: 'Data workspace telah diperbarui dari perangkat/sesi lain. Muat ulang data sebelum menyimpan.',
        });
        return;
      }
    }

    const mergedKasirDeposits = (() => {
      if (!Array.isArray(body.kasirDeposits)) return current.kasirDeposits || [];
      if (Array.isArray(body.customers) && body.customers.length === 0 && body.kasirDeposits.length === 0) {
        return [];
      }
      const rankStatus = (s: unknown) => (s === 'confirmed' || s === 'rejected' ? 2 : 1);
      const map = new Map<string, Record<string, unknown>>();
      for (const item of (current.kasirDeposits || []) as Array<Record<string, unknown>>) {
        const id = String(item?.id || '');
        if (id) map.set(id, item);
      }
      for (const item of body.kasirDeposits as Array<Record<string, unknown>>) {
        const id = String(item?.id || '');
        if (!id) continue;
        const prev = map.get(id);
        if (!prev) {
          map.set(id, item);
        } else {
          const prevRank = rankStatus(prev.status);
          const nextRank = rankStatus(item.status);
          if (nextRank > prevRank) {
            map.set(id, item);
          } else if (nextRank === prevRank) {
            const prevTime = String(prev.reviewedAt || prev.submittedAt || '');
            const nextTime = String(item.reviewedAt || item.submittedAt || '');
            if (nextTime >= prevTime) {
              map.set(id, item);
            }
          }
        }
      }
      return Array.from(map.values()).slice(0, 200);
    })();

    const next: WorkspaceData = {
      ...current,
      version: currentVersion + 1,
      updatedAt: new Date().toISOString(),
      customers: Array.isArray(body.customers) ? body.customers : current.customers,
      payments: Array.isArray(body.payments) ? body.payments : current.payments,
      transactions: Array.isArray(body.transactions)
        ? body.transactions
        : current.transactions || [],
      kasirDeposits: mergedKasirDeposits,
      expenses: Array.isArray(body.expenses) ? body.expenses : current.expenses,
      packages: Array.isArray(body.packages) ? body.packages : current.packages,
      tickets: Array.isArray(body.tickets) ? body.tickets : current.tickets,
      profile:
        body.profile && typeof body.profile === 'object'
          ? {
              ...DEFAULT_PROFILE,
              ...body.profile,
              logoUrl:
                (body.profile as Record<string, unknown>).logoUrl !== undefined
                  ? sanitizeLogoUrl((body.profile as Record<string, unknown>).logoUrl)
                  : sanitizeLogoUrl((current.profile as Record<string, unknown> | undefined)?.logoUrl),
              qrisUrl:
                (body.profile as Record<string, unknown>).qrisUrl !== undefined
                  ? sanitizeQrisUrl((body.profile as Record<string, unknown>).qrisUrl)
                  : sanitizeQrisUrl((current.profile as Record<string, unknown> | undefined)?.qrisUrl),
              toleranceDays: Math.min(
                30,
                Math.max(0, Number((body.profile as Record<string, unknown>).toleranceDays) || 0)
              ),
              autoIsolirEnabled: Boolean(
                (body.profile as Record<string, unknown>).autoIsolirEnabled
              ),
            }
          : current.profile,
      routers: Array.isArray(body.routers)
        ? (body.routers as Array<Record<string, unknown>>).map((incomingRouter) => {
            const { hasStoredPassword: _hasStoredPw, ...cleanIncoming } = incomingRouter;
            const prevRouters = Array.isArray(current.routers)
              ? (current.routers as Array<Record<string, unknown>>)
              : [];
            const prevMatch = prevRouters.find(
              (pr) =>
                (cleanIncoming.id && String(pr.id || '') === String(cleanIncoming.id)) ||
                (cleanIncoming.host &&
                  String(pr.host || '') === String(cleanIncoming.host) &&
                  Number(pr.port || 0) === Number(cleanIncoming.port || 0))
            );
            if (!prevMatch) return cleanIncoming;
            return {
              ...cleanIncoming,
              password:
                typeof cleanIncoming.password === 'string' && cleanIncoming.password.length > 0
                  ? cleanIncoming.password
                  : typeof prevMatch.password === 'string'
                    ? prevMatch.password
                    : '',
              syncedSecrets:
                Array.isArray(cleanIncoming.syncedSecrets) && cleanIncoming.syncedSecrets.length > 0
                  ? cleanIncoming.syncedSecrets
                  : prevMatch.syncedSecrets,
              lastSyncAt: cleanIncoming.lastSyncAt || prevMatch.lastSyncAt,
              systemResource: cleanIncoming.systemResource || prevMatch.systemResource,
            };
          })
        : current.routers,
      oltDevices: Array.isArray(body.oltDevices)
        ? preserveStoredPasswordsOnMerge(body.oltDevices, current.oltDevices, 'password')
        : current.oltDevices || [],
      notifications: Array.isArray(body.notifications)
        ? body.notifications
        : current.notifications,
      remoteDevices: Array.isArray(body.remoteDevices)
        ? preserveStoredPasswordsOnMerge(body.remoteDevices, current.remoteDevices, 'ontPassword')
        : current.remoteDevices || [],
      topology:
        body.topology && typeof body.topology === 'object'
          ? body.topology
          : current.topology,
      activities: Array.isArray(body.activities)
        ? (body.activities as ActivityRecord[]).slice(0, 250)
        : current.activities || [],
      pendingMutations: current.pendingMutations || [],
    };
    appStore.workspaces[effWsId] = next;
    saveStore(appStore);
    dualWriteWorkspaceSnapshot(effWsId, next, {
      includeRouters: Array.isArray(body.routers) || Array.isArray(body.oltDevices),
      includeDeposits: Array.isArray(body.kasirDeposits),
    });
    res.json({
      ok: true,
      workspaceId: effWsId,
      version: next.version,
      updatedAt: next.updatedAt,
    });
  });

  app.post('/api/rbac/workspace/mutate', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const ownerId = authUser.parentAdminId || authUser.id;
    const ws =
      appStore.workspaces[effWsId] || createEmptyWorkspace(effWsId, ownerId);

    const { type, payload } = (req.body || {}) as {
      type?: PendingWorkspaceMutation['type'];
      payload?: Record<string, unknown>;
    };
    if (!type || !payload || typeof payload !== 'object') {
      res.status(400).json({ ok: false, error: 'Payload mutasi tidak valid.' });
      return;
    }

    const canTech = isSuperAdminStored(authUser) || userHasRole(authUser, 'admin') || userHasRole(authUser, 'teknisi');
    const canCashier = isSuperAdminStored(authUser) || userHasRole(authUser, 'admin') || userHasRole(authUser, 'kasir');
    const canAdminOnly = isSuperAdminStored(authUser) || userHasRole(authUser, 'admin');
    const isKasirOnly = canCashier && !canAdminOnly && !canTech;

    if (
      (type === 'upsert_customer' && !canTech && !canCashier) ||
      (type === 'delete_customer' && !canAdminOnly) ||
      ((type === 'record_payment' || type === 'cancel_payment' || type === 'submit_deposit') &&
        !canCashier)
    ) {
      res.status(403).json({ ok: false, error: 'Peran Anda tidak memiliki izin untuk aksi ini.' });
      return;
    }

    const nowIso = new Date().toISOString();
    if (type === 'upsert_customer' && payload.customer && typeof payload.customer === 'object') {
      const c = payload.customer as Record<string, unknown>;
      const prevId = String(payload.previousId || c.id || '');
      const custSupaId = typeof c.supabaseId === 'string' ? c.supabaseId : '';
      const list = (ws.customers as Array<Record<string, unknown>>) || [];
      const idx = list.findIndex(
        (item) =>
          String(item.id || '') === prevId ||
          (Boolean(custSupaId) && String(item.supabaseId || '') === custSupaId)
      );
      if (isKasirOnly) {
        if (idx < 0) {
          res.status(403).json({
            ok: false,
            error: 'Kasir tidak diperbolehkan menambah pelanggan baru.',
          });
          return;
        }
        const wasIsolated = String(list[idx].mikrotikStatus || '') === 'Isolir';
        const unlockingToActive = wasIsolated && String(c.mikrotikStatus || '') === 'Aktif';
        list[idx] = {
          ...list[idx],
          address: String(c.address ?? list[idx].address ?? ''),
          whatsapp: String(c.whatsapp ?? list[idx].whatsapp ?? ''),
          connectedDevicesCount: list[idx].connectedDevicesCount,
          connectedDevicesUpdatedAt: list[idx].connectedDevicesUpdatedAt,
          installationDate: list[idx].installationDate,
          installationFee: list[idx].installationFee,
          activationStatus: list[idx].activationStatus,
          ...(unlockingToActive
            ? {
                mikrotikStatus: 'Aktif',
                pppoeProfile: c.pppoeProfile ?? list[idx].previousPppoeProfile ?? list[idx].pppoeProfile,
                previousPppoeProfile: undefined,
                lastOnlineAt: c.lastOnlineAt ?? nowIso,
                lastStatusAt: c.lastStatusAt ?? nowIso,
                offlineSinceAt: undefined,
                offlineReason: undefined,
              }
            : {}),
        };
      } else {
        const sanitizedDevices =
          c.connectedDevicesCount === null
            ? null
            : typeof c.connectedDevicesCount === 'number' && Number.isFinite(c.connectedDevicesCount)
            ? Math.max(0, Math.min(500, Math.floor(c.connectedDevicesCount)))
            : undefined;
        const rawInstallDate = String(c.installationDate ?? '').trim();
        const sanitizedInstallDate = /^\d{4}-\d{2}-\d{2}/.test(rawInstallDate)
          ? rawInstallDate.slice(0, 10)
          : undefined;
        const rawInstallFee = Number(c.installationFee);
        const sanitizedInstallFee =
          Number.isFinite(rawInstallFee) && rawInstallFee >= 0 ? Math.round(rawInstallFee) : 0;
        const rawActStatus = String(c.activationStatus ?? '').trim().toLowerCase();
        const sanitizedActStatus =
          rawActStatus === 'aktif' || rawActStatus === 'active'
            ? 'Aktif'
            : rawActStatus === 'gratis' || rawActStatus === 'free' || rawActStatus === 'waived'
            ? 'Gratis'
            : 'Menunggu';
        const nextCustomerObj: Record<string, unknown> = {
          ...c,
          installationDate: sanitizedInstallDate,
          installationFee: sanitizedInstallFee,
          activationStatus: sanitizedActStatus,
          ...(sanitizedDevices !== undefined ? { connectedDevicesCount: sanitizedDevices } : {}),
        };
        if (sanitizedDevices === null) {
          nextCustomerObj.connectedDevicesUpdatedAt = c.connectedDevicesUpdatedAt ?? nowIso;
        } else if (sanitizedDevices !== undefined) {
          nextCustomerObj.connectedDevicesUpdatedAt = c.connectedDevicesUpdatedAt ?? nowIso;
        }
        if (idx >= 0) {
          list[idx] = nextCustomerObj;
        } else {
          list.push(nextCustomerObj);
        }
      }
      ws.customers = list;
    } else if (type === 'delete_customer') {
      const custId = String(payload.customerId || '');
      ws.customers = ((ws.customers as Array<Record<string, unknown>>) || []).filter(
        (item) => String(item.id || '') !== custId
      );
    } else if (type === 'record_payment' && payload.payment && typeof payload.payment === 'object') {
      const p = payload.payment as Record<string, unknown>;
      const targetCustId = String(p.customerId || '');
      const targetMonth = Number(p.billingMonth);
      const targetYear = Number(p.billingYear);
      const targetPeriodTag =
        targetYear >= 2000 && targetMonth >= 1 && targetMonth <= 12
          ? `(${targetYear}-${String(targetMonth).padStart(2, '0')})`
          : '';
      const payloadCust =
        payload.customer && typeof payload.customer === 'object'
          ? (payload.customer as Record<string, unknown>)
          : null;
      const targetCustUuid = String(payloadCust?.supabaseId || '');

      const list = (ws.payments as Array<Record<string, unknown>>) || [];
      const existingPay = list.find(
        (item) =>
          (p.id && String(item.id || '') === String(p.id)) ||
          (targetCustId &&
            String(item.customerId || '') === targetCustId &&
            Number(item.billingMonth) === targetMonth &&
            Number(item.billingYear) === targetYear)
      );
      const mergedPayment: Record<string, unknown> = existingPay
        ? {
            ...existingPay,
            ...p,
            supabaseInvoiceId: p.supabaseInvoiceId || existingPay.supabaseInvoiceId,
            supabaseTransactionId: p.supabaseTransactionId || existingPay.supabaseTransactionId,
          }
        : p;
      const filtered = list.filter(
        (item) =>
          !(
            (mergedPayment.id && String(item.id || '') === String(mergedPayment.id)) ||
            (targetCustId &&
              String(item.customerId || '') === targetCustId &&
              Number(item.billingMonth) === targetMonth &&
              Number(item.billingYear) === targetYear)
          )
      );
      ws.payments = [mergedPayment, ...filtered];

      if (payload.transaction && typeof payload.transaction === 'object') {
        const incomingTx = payload.transaction as Record<string, unknown>;
        const txId = String(incomingTx.id || '');
        const txInvoiceId = String(incomingTx.invoiceId || mergedPayment.supabaseInvoiceId || '');
        const prevPayId = String(existingPay?.id || '');
        const prevTxId = String(existingPay?.supabaseTransactionId || '');
        const prevInvId = String(existingPay?.supabaseInvoiceId || '');
        const txCustIds = new Set(
          [targetCustId, targetCustUuid, String(incomingTx.customerId || '')].filter(Boolean)
        );
        const txList = (ws.transactions as Array<Record<string, unknown>>) || [];
        const dedupedTxList = txList.filter((item) => {
          const itemId = String(item.id || '');
          const itemInvId = String(item.invoiceId || '');
          const itemCustId = String(item.customerId || '');
          const itemNotes = String(item.notes || '');
          if (txId && itemId === txId) return false;
          if (prevPayId && itemId === prevPayId) return false;
          if (prevTxId && itemId === prevTxId) return false;
          if (txInvoiceId && itemInvId && itemInvId === txInvoiceId) return false;
          if (prevInvId && itemInvId && itemInvId === prevInvId) return false;
          if (
            targetPeriodTag &&
            itemCustId &&
            txCustIds.has(itemCustId) &&
            itemNotes.includes(targetPeriodTag)
          ) {
            return false;
          }
          return true;
        });
        ws.transactions = [incomingTx, ...dedupedTxList];
      }
      if (payloadCust) {
        const cId = String(payloadCust.id || targetCustId);
        const cList = (ws.customers as Array<Record<string, unknown>>) || [];
        const cIdx = cList.findIndex((item) => String(item.id || '') === cId);
        if (
          cIdx >= 0 &&
          String(cList[cIdx].mikrotikStatus || '') === 'Isolir' &&
          String(payloadCust.mikrotikStatus || '') === 'Aktif'
        ) {
          cList[cIdx] = {
            ...cList[cIdx],
            mikrotikStatus: 'Aktif',
            pppoeProfile:
              payloadCust.pppoeProfile ??
              cList[cIdx].previousPppoeProfile ??
              cList[cIdx].pppoeProfile,
            previousPppoeProfile: undefined,
            lastOnlineAt: payloadCust.lastOnlineAt ?? nowIso,
            lastStatusAt: payloadCust.lastStatusAt ?? nowIso,
            offlineSinceAt: undefined,
            offlineReason: undefined,
          };
          ws.customers = cList;
        }
      }
    } else if (type === 'cancel_payment') {
      const custId = String(payload.customerId || '');
      const custUuid = String(payload.customerUuid || '');
      const m = Number(payload.month);
      const y = Number(payload.year);
      const periodTag =
        y >= 2000 && m >= 1 && m <= 12
          ? `(${y}-${String(m).padStart(2, '0')})`
          : '';
      const existingPayments = (ws.payments as Array<Record<string, unknown>>) || [];
      const removedPayments = existingPayments.filter(
        (item) =>
          String(item.customerId || '') === custId &&
          Number(item.billingMonth) === m &&
          Number(item.billingYear) === y
      );
      const removedIds = new Set<string>();
      const removedInvIds = new Set<string>();
      for (const rp of removedPayments) {
        if (rp.id) removedIds.add(String(rp.id));
        if (rp.supabaseTransactionId) removedIds.add(String(rp.supabaseTransactionId));
        if (rp.supabaseInvoiceId) removedInvIds.add(String(rp.supabaseInvoiceId));
      }
      if (payload.transactionId) removedIds.add(String(payload.transactionId));
      if (payload.invoiceId) removedInvIds.add(String(payload.invoiceId));
      const matchCustIds = new Set([custId, custUuid].filter(Boolean));

      ws.payments = existingPayments.filter(
        (item) =>
          !(
            String(item.customerId || '') === custId &&
            Number(item.billingMonth) === m &&
            Number(item.billingYear) === y
          )
      );
      ws.transactions = ((ws.transactions as Array<Record<string, unknown>>) || []).filter((tx) => {
        const txId = String(tx.id || '');
        const txInvId = String(tx.invoiceId || '');
        const txCustId = String(tx.customerId || '');
        const txNotes = String(tx.notes || '');
        if (txId && removedIds.has(txId)) return false;
        if (txInvId && removedInvIds.has(txInvId)) return false;
        if (periodTag && txCustId && matchCustIds.has(txCustId) && txNotes.includes(periodTag)) {
          return false;
        }
        return true;
      });
    } else if (type === 'meta_change') {
      if (Array.isArray(payload.tickets) && canTech) ws.tickets = payload.tickets;
      if (Array.isArray(payload.routers) && canTech) {
        ws.routers = preserveStoredPasswordsOnMerge(payload.routers, ws.routers, 'password');
      }
      if (Array.isArray(payload.oltDevices) && canTech) {
        ws.oltDevices = preserveStoredPasswordsOnMerge(payload.oltDevices, ws.oltDevices, 'password');
      }
      if (Array.isArray(payload.remoteDevices) && canTech) {
        ws.remoteDevices = preserveStoredPasswordsOnMerge(
          payload.remoteDevices,
          ws.remoteDevices,
          'ontPassword'
        );
      }
      if (payload.topology && typeof payload.topology === 'object' && canTech) {
        ws.topology = payload.topology;
      }
      if (Array.isArray(payload.expenses) && canCashier) ws.expenses = payload.expenses;
      // Only Admin/Super Admin may overwrite kasirDeposits directly via meta_change.
      // Cashiers must use /api/deposits/submit and cannot alter approval statuses or other cashiers' deposits.
      if (Array.isArray(payload.kasirDeposits) && canAdminOnly) {
        ws.kasirDeposits = payload.kasirDeposits;
      }
    }

    if (payload.activity && typeof payload.activity === 'object') {
      const act = payload.activity as ActivityRecord;
      if (act.category !== 'auth') {
        ws.activities = [act, ...(ws.activities || [])].slice(0, 250);
      }
    }

    if (ownerId !== authUser.id) {
      if (!Array.isArray(ws.pendingMutations)) ws.pendingMutations = [];
      const sanitizedMutationPayload: Record<string, unknown> = { ...payload };
      if (!canAdminOnly) {
        delete sanitizedMutationPayload.kasirDeposits;
      }
      if (type === 'meta_change') {
        if (Array.isArray(ws.routers) && Array.isArray(sanitizedMutationPayload.routers)) {
          sanitizedMutationPayload.routers = ws.routers;
        }
        if (Array.isArray(ws.oltDevices) && Array.isArray(sanitizedMutationPayload.oltDevices)) {
          sanitizedMutationPayload.oltDevices = ws.oltDevices;
        }
        if (Array.isArray(ws.remoteDevices) && Array.isArray(sanitizedMutationPayload.remoteDevices)) {
          sanitizedMutationPayload.remoteDevices = ws.remoteDevices;
        }
      }
      ws.pendingMutations.push({
        id: `MUT-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        type,
        actorUserId: authUser.id,
        actorEmail: authUser.email || authUser.username,
        payload: sanitizedMutationPayload,
        createdAt: nowIso,
      });
    }

    touchWorkspaceVersion(ws, nowIso);
    appStore.workspaces[effWsId] = ws;
    saveStore(appStore);
    dualWriteWorkspaceSnapshot(effWsId, ws, {
      includeRouters:
        type === 'meta_change' &&
        (Array.isArray(payload.routers) || Array.isArray(payload.oltDevices)),
      includeDeposits:
        type === 'meta_change' && Array.isArray(payload.kasirDeposits) && canAdminOnly,
    });
    res.json({ ok: true, workspaceId: effWsId, version: ws.version, updatedAt: nowIso });
  });

  app.post('/api/rbac/workspace/ack-mutations', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const ws = appStore.workspaces[effWsId];
    if (ws && Array.isArray(ws.pendingMutations)) {
      const { ids } = (req.body || {}) as { ids?: string[] };
      if (Array.isArray(ids) && ids.length > 0) {
        const ackSet = new Set(ids);
        ws.pendingMutations = ws.pendingMutations.filter((m) => !ackSet.has(m.id));
      } else {
        ws.pendingMutations = [];
      }
      saveStore(appStore);
    }
    res.json({ ok: true });
  });

  /* ---------- KASIR SETORAN (DEPOSIT) & ACCOUNT DATA WIPE ROUTES ---------- */

  app.post('/api/deposits/submit', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const isAdminActor = isPrivilegedWorkspaceOwner(authUser);
    const canCashier = isAdminActor || userHasRole(authUser, 'kasir');
    if (!canCashier) {
      res.status(403).json({ ok: false, error: 'Hanya Kasir atau Admin yang dapat mengajukan setoran.' });
      return;
    }

    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const ownerId = authUser.parentAdminId || authUser.id;
    const ws = appStore.workspaces[effWsId] || createEmptyWorkspace(effWsId, ownerId);

    const { paymentIds, transactionIds, amount, note } = (req.body || {}) as {
      paymentIds?: string[];
      transactionIds?: string[];
      amount?: number;
      note?: string;
    };

    const cleanIds = Array.from(
      new Set(
        Array.isArray(paymentIds)
          ? paymentIds.map((x) => String(x || '').trim()).filter(Boolean)
          : []
      )
    );
    const cleanTxIds = Array.from(
      new Set(
        Array.isArray(transactionIds)
          ? transactionIds.map((x) => String(x || '').trim()).filter(Boolean)
          : []
      )
    );
    if (cleanIds.length === 0 && cleanTxIds.length === 0) {
      res.status(400).json({ ok: false, error: 'Pilih minimal satu transaksi tertahan dengan nominal > Rp 0.' });
      return;
    }

    const requestedSet = new Set([...cleanIds, ...cleanTxIds]);
    const wsPayments = Array.isArray(ws.payments)
      ? (ws.payments as Array<Record<string, unknown>>)
      : [];
    const wsTransactions = Array.isArray(ws.transactions)
      ? (ws.transactions as Array<Record<string, unknown>>)
      : [];

    const matchedPaymentIdx = new Set<number>();
    const matchedTxIdx = new Set<number>();
    const coveredByPaymentKeys = new Set<string>();
    const verifiedPaymentIds = new Set<string>();
    const verifiedTxIds = new Set<string>();
    let verifiedAmount = 0;

    for (let i = 0; i < wsPayments.length; i += 1) {
      const p = wsPayments[i];
      const pid = String(p.id || '').trim();
      const invId = String(p.supabaseInvoiceId || '').trim();
      const txId = String(p.supabaseTransactionId || '').trim();
      const matched =
        (pid && requestedSet.has(pid)) ||
        (invId && requestedSet.has(invId)) ||
        (txId && requestedSet.has(txId));
      if (!matched) continue;

      const depStatus = String(p.depositStatus || '').trim().toLowerCase();
      if (depStatus === 'pending_deposit' || depStatus === 'deposited') {
        res.status(409).json({
          ok: false,
          error: 'Sebagian transaksi yang dipilih sudah diajukan atau telah disetor.',
        });
        return;
      }
      if (!isAdminActor) {
        const collectorUid = String(p.collectorUserId || '').trim();
        const collectorRole = String(p.collectorRole || '').trim().toLowerCase();
        if (collectorUid && collectorUid !== authUser.id) {
          res.status(403).json({
            ok: false,
            error: 'Anda tidak dapat menyetor transaksi milik kasir lain.',
          });
          return;
        }
        if (collectorRole === 'admin') {
          res.status(403).json({
            ok: false,
            error: 'Transaksi milik Admin tidak dapat diajukan sebagai setoran Kasir.',
          });
          return;
        }
      }
      const amt = Number(p.amount) || 0;
      if (amt <= 0) continue;

      matchedPaymentIdx.add(i);
      verifiedAmount += amt;
      if (pid) {
        verifiedPaymentIds.add(pid);
        coveredByPaymentKeys.add(pid);
      }
      if (invId) {
        verifiedPaymentIds.add(invId);
        coveredByPaymentKeys.add(invId);
      }
      if (txId) {
        verifiedTxIds.add(txId);
        coveredByPaymentKeys.add(txId);
      }
    }

    for (let i = 0; i < wsTransactions.length; i += 1) {
      const t = wsTransactions[i];
      const tid = String(t.id || '').trim();
      const invId = String(t.invoiceId || '').trim();
      const matched =
        (tid && requestedSet.has(tid)) || (invId && requestedSet.has(invId));
      if (!matched) continue;

      const depStatus = String(t.depositStatus || '').trim().toLowerCase();
      if (depStatus === 'pending_deposit' || depStatus === 'deposited') {
        res.status(409).json({
          ok: false,
          error: 'Sebagian transaksi yang dipilih sudah diajukan atau telah disetor.',
        });
        return;
      }
      if (!isAdminActor) {
        const collectorUid = String(t.collectorUserId || '').trim();
        const collectorRole = String(t.collectorRole || '').trim().toLowerCase();
        if (collectorUid && collectorUid !== authUser.id) {
          res.status(403).json({
            ok: false,
            error: 'Anda tidak dapat menyetor transaksi milik kasir lain.',
          });
          return;
        }
        if (collectorRole === 'admin') {
          res.status(403).json({
            ok: false,
            error: 'Transaksi milik Admin tidak dapat diajukan sebagai setoran Kasir.',
          });
          return;
        }
      }

      matchedTxIdx.add(i);
      if (tid) verifiedTxIds.add(tid);
      if (invId) verifiedPaymentIds.add(invId);

      // Avoid double-counting a transaction that already matched a payment record
      const alreadyCounted =
        (tid && coveredByPaymentKeys.has(tid)) || (invId && coveredByPaymentKeys.has(invId));
      if (!alreadyCounted) {
        const amt = Number(t.amount) || 0;
        if (amt > 0) {
          verifiedAmount += amt;
        }
      }
    }

    verifiedAmount = Math.round(verifiedAmount);
    const totalMatchedCount = matchedPaymentIdx.size + matchedTxIdx.size;
    if (totalMatchedCount === 0 || verifiedAmount <= 0) {
      res.status(400).json({
        ok: false,
        error: 'Transaksi pembayaran yang dipilih tidak ditemukan di workspace atau belum terverifikasi di server.',
      });
      return;
    }

    const clientAmount = Number(amount);
    if (
      Number.isFinite(clientAmount) &&
      clientAmount > 0 &&
      Math.abs(Math.round(clientAmount) - verifiedAmount) > 1
    ) {
      res.status(400).json({
        ok: false,
        error: `Nominal setoran tidak sesuai dengan total transaksi terverifikasi di server (Rp ${verifiedAmount.toLocaleString('id-ID')}).`,
      });
      return;
    }

    const finalPaymentIds = Array.from(verifiedPaymentIds);
    const finalTxIds = Array.from(verifiedTxIds);
    const depositId = `DEP-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const depositRecord = {
      id: depositId,
      kasirUserId: authUser.id,
      kasirName: authUser.displayName || authUser.username,
      kasirEmail: authUser.email || '',
      paymentIds: finalPaymentIds,
      amount: verifiedAmount,
      note: String(note || '').trim().slice(0, 240) || undefined,
      status: 'pending' as const,
      submittedAt: nowIso,
    };

    ws.payments = wsPayments.map((p, idx) =>
      matchedPaymentIdx.has(idx) ? { ...p, depositStatus: 'pending_deposit', depositId } : p
    );
    ws.transactions = wsTransactions.map((t, idx) =>
      matchedTxIdx.has(idx) ? { ...t, depositStatus: 'pending_deposit', depositId } : t
    );
    ws.kasirDeposits = [
      depositRecord,
      ...((ws.kasirDeposits as Array<Record<string, unknown>>) || []),
    ].slice(0, 200);
    touchWorkspaceVersion(ws, nowIso);

    if (ownerId !== authUser.id) {
      if (!Array.isArray(ws.pendingMutations)) ws.pendingMutations = [];
      ws.pendingMutations.push({
        id: `MUT-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        type: 'submit_deposit',
        actorUserId: authUser.id,
        actorEmail: authUser.email || authUser.username,
        payload: {
          deposit: depositRecord,
          paymentIds: finalPaymentIds,
          transactionIds: finalTxIds,
        },
        createdAt: nowIso,
      });
    }

    appendUserActivity(authUser, {
      action: 'Ajukan Setoran Kasir',
      detail: `${depositRecord.kasirName} mengajukan setoran ${Math.max(matchedPaymentIdx.size, matchedTxIdx.size)} transaksi senilai Rp ${verifiedAmount.toLocaleString('id-ID')}.`,
      category: 'payment',
      deviceLabel: detectDeviceLabel(req),
    });

    appStore.workspaces[effWsId] = ws;
    saveStore(appStore);
    dualWriteKasirDeposit(effWsId, depositRecord);
    dualWriteWorkspaceSnapshot(effWsId, ws);
    res.json({
      ok: true,
      deposit: depositRecord,
      workspaceId: effWsId,
      workspaceVersion: ws.version,
      updatedAt: ws.updatedAt,
    });
  });

  app.post('/api/deposits/:id/confirm', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const ws = appStore.workspaces[effWsId];
    if (!ws) {
      res.status(404).json({ ok: false, error: 'Workspace tidak ditemukan.' });
      return;
    }

    const deposits = (ws.kasirDeposits as Array<Record<string, unknown>>) || [];
    const idx = deposits.findIndex((d) => String(d.id || '') === req.params.id);
    if (idx < 0) {
      res.status(404).json({ ok: false, error: 'Data setoran tidak ditemukan.' });
      return;
    }

    const target = deposits[idx];
    if (String(target.status || '') !== 'pending') {
      res.status(409).json({ ok: false, error: 'Setoran ini sudah diproses sebelumnya.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const updatedDeposit = {
      ...target,
      status: 'confirmed' as const,
      reviewedAt: nowIso,
      reviewedByUserId: authUser.id,
      reviewedByName: authUser.displayName || authUser.email || authUser.username,
    };
    deposits[idx] = updatedDeposit;
    ws.kasirDeposits = deposits;

    const pidSet = new Set(
      Array.isArray(target.paymentIds) ? target.paymentIds.map((x) => String(x)) : []
    );
    ws.payments = ((ws.payments as Array<Record<string, unknown>>) || []).map((p) => {
      const matchPay =
        pidSet.has(String(p.id || '')) ||
        (p.supabaseInvoiceId && pidSet.has(String(p.supabaseInvoiceId))) ||
        (p.supabaseTransactionId && pidSet.has(String(p.supabaseTransactionId))) ||
        String(p.depositId || '') === req.params.id;
      return matchPay ? { ...p, depositStatus: 'deposited', depositId: req.params.id } : p;
    });
    ws.transactions = ((ws.transactions as Array<Record<string, unknown>>) || []).map((t) => {
      const matchTx =
        pidSet.has(String(t.id || '')) ||
        (t.invoiceId && pidSet.has(String(t.invoiceId))) ||
        String(t.depositId || '') === req.params.id;
      return matchTx ? { ...t, depositStatus: 'deposited', depositId: req.params.id } : t;
    });
    touchWorkspaceVersion(ws, nowIso);

    appendUserActivity(authUser, {
      action: 'Konfirmasi Terima Setoran Kasir',
      detail: `Setoran ${String(target.kasirName || 'Kasir')} Rp ${(Number(target.amount) || 0).toLocaleString('id-ID')} diterima Admin ${updatedDeposit.reviewedByName}.`,
      category: 'payment',
      deviceLabel: detectDeviceLabel(req),
    });

    saveStore(appStore);
    dualWriteKasirDeposit(effWsId, updatedDeposit);
    dualWriteWorkspaceSnapshot(effWsId, ws);
    res.json({
      ok: true,
      deposit: updatedDeposit,
      workspaceId: effWsId,
      workspaceVersion: ws.version,
      updatedAt: ws.updatedAt,
    });
  });

  app.post('/api/deposits/:id/reject', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const ws = appStore.workspaces[effWsId];
    if (!ws) {
      res.status(404).json({ ok: false, error: 'Workspace tidak ditemukan.' });
      return;
    }

    const deposits = (ws.kasirDeposits as Array<Record<string, unknown>>) || [];
    const idx = deposits.findIndex((d) => String(d.id || '') === req.params.id);
    if (idx < 0) {
      res.status(404).json({ ok: false, error: 'Data setoran tidak ditemukan.' });
      return;
    }

    const target = deposits[idx];
    if (String(target.status || '') !== 'pending') {
      res.status(409).json({ ok: false, error: 'Setoran ini sudah diproses sebelumnya.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const updatedDeposit = {
      ...target,
      status: 'rejected' as const,
      reviewedAt: nowIso,
      reviewedByUserId: authUser.id,
      reviewedByName: authUser.displayName || authUser.email || authUser.username,
    };
    deposits[idx] = updatedDeposit;
    ws.kasirDeposits = deposits;

    const pidSet = new Set(
      Array.isArray(target.paymentIds) ? target.paymentIds.map((x) => String(x)) : []
    );
    ws.payments = ((ws.payments as Array<Record<string, unknown>>) || []).map((p) => {
      const matchPay =
        pidSet.has(String(p.id || '')) ||
        (p.supabaseInvoiceId && pidSet.has(String(p.supabaseInvoiceId))) ||
        (p.supabaseTransactionId && pidSet.has(String(p.supabaseTransactionId))) ||
        String(p.depositId || '') === req.params.id;
      return matchPay ? { ...p, depositStatus: 'held_kasir', depositId: undefined } : p;
    });
    ws.transactions = ((ws.transactions as Array<Record<string, unknown>>) || []).map((t) => {
      const matchTx =
        pidSet.has(String(t.id || '')) ||
        (t.invoiceId && pidSet.has(String(t.invoiceId))) ||
        String(t.depositId || '') === req.params.id;
      return matchTx ? { ...t, depositStatus: 'held_kasir', depositId: undefined } : t;
    });
    touchWorkspaceVersion(ws, nowIso);

    saveStore(appStore);
    dualWriteKasirDeposit(effWsId, updatedDeposit);
    dualWriteWorkspaceSnapshot(effWsId, ws);
    res.json({
      ok: true,
      deposit: updatedDeposit,
      workspaceId: effWsId,
      workspaceVersion: ws.version,
      updatedAt: ws.updatedAt,
    });
  });

  app.post('/api/account/delete-data', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const canAdminOnly = isSuperAdminStored(authUser) || userHasRole(authUser, 'admin');
    const effWsId = canAdminOnly ? resolveEffectiveWorkspaceId(authUser) : `WS-${authUser.id}`;

    appStore.workspaces[effWsId] = createEmptyWorkspace(effWsId, authUser.id);
    for (const [key, claim] of Object.entries(appStore.routerWorkspaceMap)) {
      if (claim.ownerUserId === authUser.id || claim.workspaceId === effWsId) {
        delete appStore.routerWorkspaceMap[key];
      }
    }
    invalidateSupabaseUserCache(authUser.id, authUser.email);
    appendLoginAudit(
      authUser,
      'Hapus Semua Data Akun',
      `Seluruh data cloud & workspace ${effWsId} dihapus oleh ${authUser.email || authUser.username}.`,
      detectDeviceLabel(req)
    );
    saveStore(appStore);
    res.json({ ok: true, workspaceId: effWsId });
  });

  app.post('/api/account/delete-customers', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const canAdminOnly = isSuperAdminStored(authUser) || userHasRole(authUser, 'admin');
    if (!canAdminOnly) {
      res.status(403).json({
        ok: false,
        error: 'Hanya Admin atau Super Admin yang dapat menghapus seluruh pelanggan.',
      });
      return;
    }
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const ws = appStore.workspaces[effWsId];
    const deletedCount = Array.isArray(ws?.customers) ? ws.customers.length : 0;
    if (ws) {
      ws.customers = [];
      ws.payments = [];
      ws.transactions = [];
      ws.kasirDeposits = [];
      touchWorkspaceVersion(ws);
    }
    if (Array.isArray(appStore.customerSessions)) {
      appStore.customerSessions = appStore.customerSessions.filter(
        (s) => s.workspaceId !== effWsId
      );
    }
    appendLoginAudit(
      authUser,
      'Hapus Seluruh Pelanggan',
      `${deletedCount} pelanggan di workspace ${effWsId} dihapus permanen oleh ${
        authUser.email || authUser.username
      }.`,
      detectDeviceLabel(req)
    );
    saveStore(appStore);
    res.json({ ok: true, workspaceId: effWsId, deletedCount });
  });

  /* ---------- LEGACY ADMIN USER MANAGEMENT (KEPT FOR COMPAT) ---------- */

  app.get('/api/admin/users', requireSuperAdmin, (_req, res) => {
    const list = [...appStore.users]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((u) => {
        const ws = appStore.workspaces[resolveEffectiveWorkspaceId(u)];
        return {
          ...toPublicUser(u),
          cloudStats: ws
            ? {
                customersCount: Array.isArray(ws.customers) ? ws.customers.length : 0,
                paymentsCount: Array.isArray(ws.payments) ? ws.payments.length : 0,
                activitiesCount: Array.isArray(ws.activities) ? ws.activities.length : 0,
                updatedAt: ws.updatedAt,
              }
            : null,
        };
      });
    res.json({ ok: true, users: list });
  });

  app.post('/api/admin/users/:id/approve', requireSuperAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'User tidak ditemukan.' });
      return;
    }

    const rawSupaHeader = req.headers['x-supabase-access-token'];
    const bearerHeader = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const callerSupaToken =
      (typeof rawSupaHeader === 'string' && rawSupaHeader.split('.').length === 3
        ? rawSupaHeader.trim()
        : '') ||
      (bearerHeader.split('.').length === 3 ? bearerHeader : '');

    target.status = 'approved';
    target.approvedAt = new Date().toISOString();
    target.accessVersion = (target.accessVersion ?? 1) + 1;

    const targetRoles = getEffectiveRoles(target);
    let profileSync: ProfileParentSyncResult | undefined;

    if (targetRoles.includes('admin') || isSuperAdminStored(target)) {
      if (isUuidString(target.id) && target.email) {
        rememberAdminSupabaseUuid(target.email, target.id);
      }
      target.workspaceId = target.workspaceId || `WS-${target.id}`;
      if (!appStore.workspaces[target.workspaceId]) {
        appStore.workspaces[target.workspaceId] = createEmptyWorkspace(target.workspaceId, target.id);
      }
    } else {
      const bound = await resolveSubordinateParentBindingForApproval(
        authUser,
        target,
        callerSupaToken
      );
      profileSync = await syncSubordinateParentProfileToSupabase(
        target,
        bound.parentId,
        callerSupaToken
      );
    }
    invalidateSupabaseUserCache(target.id, target.email);
    saveStore(appStore);
    res.json({ ok: true, user: toPublicUser(target), profileSync });
  });

  app.post('/api/admin/users/:id/reject', requireSuperAdmin, (req, res) => {
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'User tidak ditemukan.' });
      return;
    }
    if (isSuperAdminStored(target)) {
      res.status(400).json({ ok: false, error: 'Tidak dapat menolak akun Super Admin utama.' });
      return;
    }
    target.status = 'rejected';
    target.tokenVersion += 1;
    saveStore(appStore);
    res.json({ ok: true, user: toPublicUser(target) });
  });

  app.delete('/api/admin/users/:id', requireSuperAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'User tidak ditemukan.' });
      return;
    }
    if (target.id === authUser.id || isSuperAdminStored(target)) {
      res.status(400).json({ ok: false, error: 'Tidak dapat menghapus akun Super Admin.' });
      return;
    }

    const callerSupaToken = extractCallerSupabaseJwt(req);
    const targetIsAdmin = getEffectiveRoles(target).includes('admin');
    const actorLabel = authUser.email || authUser.username;

    let cascadeResult:
      | Awaited<ReturnType<typeof cleanupAdminSubordinatesAndTopology>>
      | undefined;
    if (targetIsAdmin) {
      cascadeResult = await cleanupAdminSubordinatesAndTopology(
        target,
        actorLabel,
        'delete',
        callerSupaToken
      );
    } else {
      await revokeOrDeleteSupabaseAuthUser(target.id, 'delete');
    }

    recordPermanentUserDeletion(target, actorLabel);
    const freshIdx = appStore.users.findIndex((u) => u.id === target.id);
    if (freshIdx >= 0) {
      appStore.users.splice(freshIdx, 1);
    }
    appendLoginAudit(
      authUser,
      'Hapus Akun Pengguna',
      `Akun ${target.email || target.username} dihapus permanen oleh ${actorLabel}${
        cascadeResult
          ? ` · ${cascadeResult.affectedSubordinates.length} bawahan dicabut/dihapus`
          : ''
      }`,
      detectDeviceLabel(req)
    );
    saveStore(appStore);
    res.json({
      ok: true,
      ...(cascadeResult
        ? {
            removedSubordinates: cascadeResult.affectedSubordinates,
            topologyCleanup: cascadeResult.topologyCleanup,
            adminAuthCleanup: cascadeResult.adminAuthCleanup,
          }
        : {}),
    });
  });

  /* ---------- PER-USERNAME CLOUD WORKSPACE ROUTES ---------- */

  app.get('/api/workspace', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    if (!appStore.workspaces[effWsId]) {
      appStore.workspaces[effWsId] = createEmptyWorkspace(effWsId, authUser.id);
      saveStore(appStore);
    }
    const ws = appStore.workspaces[effWsId];
    res.json({
      ok: true,
      workspaceId: effWsId,
      workspace: sanitizeWorkspaceForRole(ws, authUser),
    });
  });

  app.put('/api/workspace', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    if (!isSuperAdminStored(authUser) && !userHasRole(authUser, 'admin')) {
      res.status(403).json({ ok: false, error: 'Hanya Admin pemilik workspace yang dapat mengubah konfigurasi workspace.' });
      return;
    }
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const current =
      appStore.workspaces[effWsId] || createEmptyWorkspace(effWsId, authUser.id);

    const body = req.body as Partial<WorkspaceData>;
    const next: WorkspaceData = {
      ...current,
      version: normalizeWorkspaceVersion(current.version) + 1,
      updatedAt: new Date().toISOString(),
      customers: Array.isArray(body.customers) ? body.customers : current.customers,
      payments: Array.isArray(body.payments) ? body.payments : current.payments,
      expenses: Array.isArray(body.expenses) ? body.expenses : current.expenses,
      packages: Array.isArray(body.packages) ? body.packages : current.packages,
      tickets: Array.isArray(body.tickets) ? body.tickets : current.tickets,
      profile:
        body.profile && typeof body.profile === 'object'
          ? {
              ...DEFAULT_PROFILE,
              ...body.profile,
              logoUrl:
                (body.profile as Record<string, unknown>).logoUrl !== undefined
                  ? sanitizeLogoUrl((body.profile as Record<string, unknown>).logoUrl)
                  : sanitizeLogoUrl((current.profile as Record<string, unknown> | undefined)?.logoUrl),
              qrisUrl:
                (body.profile as Record<string, unknown>).qrisUrl !== undefined
                  ? sanitizeQrisUrl((body.profile as Record<string, unknown>).qrisUrl)
                  : sanitizeQrisUrl((current.profile as Record<string, unknown> | undefined)?.qrisUrl),
              bankName: String((body.profile as Record<string, unknown>).bankName ?? '').slice(0, 60),
              bankAccountNumber: String((body.profile as Record<string, unknown>).bankAccountNumber ?? '').slice(0, 60),
              bankAccountHolder: String((body.profile as Record<string, unknown>).bankAccountHolder ?? '').slice(0, 120),
              dueStartDay: Math.min(
                28,
                Math.max(1, Number((body.profile as Record<string, unknown>).dueStartDay) || 1)
              ),
              dueDay: Math.min(
                28,
                Math.max(1, Number((body.profile as Record<string, unknown>).dueDay) || 5)
              ),
            }
          : current.profile,
      routers: Array.isArray(body.routers) ? body.routers : current.routers,
      oltDevices: Array.isArray(body.oltDevices) ? body.oltDevices : current.oltDevices || [],
      notifications: Array.isArray(body.notifications)
        ? body.notifications
        : current.notifications,
      remoteDevices: Array.isArray(body.remoteDevices)
        ? body.remoteDevices
        : current.remoteDevices || [],
      topology:
        body.topology && typeof body.topology === 'object'
          ? body.topology
          : current.topology,
      activities: Array.isArray(body.activities)
        ? (body.activities as ActivityRecord[]).slice(0, 250)
        : current.activities || [],
    };

    appStore.workspaces[effWsId] = next;
    saveStore(appStore);
    res.json({ ok: true, workspaceId: effWsId, version: next.version, updatedAt: next.updatedAt });
  });

  app.post('/api/workspace/activity', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const { action, detail, category, deviceLabel } = req.body as {
      action?: string;
      detail?: string;
      category?: ActivityRecord['category'];
      deviceLabel?: string;
    };
    const allowedCategories = new Set<ActivityRecord['category']>([
      'auth',
      'customer',
      'payment',
      'mikrotik',
      'olt',
      'topology',
      'remote-ont',
      'settings',
    ]);
    const safeCategory: ActivityRecord['category'] =
      category && allowedCategories.has(category) ? category : 'settings';
    const record = appendUserActivity(authUser, {
      action: action || 'Aktivitas Sistem',
      detail: detail || '',
      category: safeCategory,
      deviceLabel: detectDeviceLabel(req, deviceLabel),
    });
    saveStore(appStore);
    res.json({ ok: true, activity: record });
  });

  // Preserve endpoint signature for compatibility, while keeping each tenant's cloud strictly isolated
  app.post('/api/mikrotik/claim-workspace', requireTeknisiOrAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    if (!appStore.workspaces[effWsId]) {
      appStore.workspaces[effWsId] = createEmptyWorkspace(effWsId, authUser.parentAdminId || authUser.id);
      saveStore(appStore);
    }
    res.json({
      ok: true,
      shared: false,
      adoptedExisting: false,
      ownerUsername: authUser.username,
      workspaceId: effWsId,
      user: toPublicUser(authUser),
    });
  });

  /* ---------- MIKROTIK PROXY ROUTES (ADMIN / TEKNISI ONLY) ---------- */

  app.post('/api/mikrotik/test', requireTeknisiOrAdmin, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const creds = resolveStoredRouterCredentials(authUser, req.body as RouterCredentials & { id?: string });
      if ((!creds?.address && !creds?.host) || !creds?.username) {
        res.status(400).json({ ok: false, error: 'Address dan username MikroTik wajib diisi.' });
        return;
      }
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      const result = await smartSyncMikrotik(creds, effWsId);
      res.json({ ok: true, ...result });
    } catch (err) {
      const typed = err as MikrotikDiagnosticError;
      res.status(502).json({
        ok: false,
        error: typed.message || 'Gagal terhubung ke MikroTik',
        httpStatus: typed.httpStatus ?? 502,
        diagnostics: typed.diagnostics,
        winboxReachable: Boolean(typed.winboxReachable),
        probe: typed.probe,
      });
    }
  });

  app.post('/api/mikrotik/sync', requireTeknisiOrAdmin, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const creds = resolveStoredRouterCredentials(authUser, req.body as RouterCredentials & { id?: string });
      if ((!creds?.address && !creds?.host) || !creds?.username) {
        res.status(400).json({ ok: false, error: 'Konfigurasi router belum lengkap.' });
        return;
      }
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      const result = await smartSyncMikrotik(creds, effWsId);
      res.json({ ok: true, ...result });
    } catch (err) {
      const typed = err as MikrotikDiagnosticError;
      res.status(502).json({
        ok: false,
        error: typed.message || 'Gagal sinkronisasi MikroTik',
        httpStatus: typed.httpStatus ?? 502,
        diagnostics: typed.diagnostics,
        winboxReachable: Boolean(typed.winboxReachable),
        probe: typed.probe,
      });
    }
  });

  app.post('/api/mikrotik/set-status', requireAuth, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const {
        router,
        pppoeUsername,
        customerName,
        customerIp,
        targetStatus,
        normalProfile,
        restoreProfile,
      } = req.body as {
        router: RouterCredentials;
        pppoeUsername?: string;
        customerName?: string;
        customerIp?: string;
        targetStatus: 'Aktif' | 'Non Aktif' | 'Isolir';
        normalProfile?: string;
        restoreProfile?: string;
      };

      const canTechOrAdmin =
        isSuperAdminStored(authUser) ||
        userHasRole(authUser, 'admin') ||
        userHasRole(authUser, 'teknisi');
      const canKasirUnlock = userHasRole(authUser, 'kasir') && targetStatus === 'Aktif';
      if (!canTechOrAdmin && !canKasirUnlock) {
        res.status(403).json({
          ok: false,
          error: 'Peran Anda tidak memiliki izin mengubah status MikroTik ini.',
        });
        return;
      }

      if (
        (!router?.address && !router?.host) ||
        (!String(pppoeUsername || '').trim() &&
          !String(customerIp || '').trim() &&
          !String(customerName || '').trim())
      ) {
        res.status(400).json({
          error: 'Data router dan identitas pelanggan (PPPoE / IP / Nama) diperlukan.',
        });
        return;
      }
      const resolvedRouter = resolveStoredRouterCredentials(
        authUser,
        router as RouterCredentials & { id?: string }
      );
      const result = await setMikrotikCustomerStatus(
        resolvedRouter,
        {
          pppoeUsername,
          customerName,
          customerIp,
        },
        targetStatus,
        normalProfile || restoreProfile
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      const typed = err as Error & { errorCode?: string; availableProfiles?: string[] };
      const rawMessage = err instanceof Error ? err.message : 'Gagal mengubah status di MikroTik';
      console.error('[POST /api/mikrotik/set-status]', {
        targetStatus: req.body?.targetStatus,
        pppoeUsername: req.body?.pppoeUsername,
        normalProfile: req.body?.normalProfile || req.body?.restoreProfile,
        errorCode: typed.errorCode,
        error: rawMessage,
      });
      const isProfileErr =
        typed.errorCode === 'PROFILE_NOT_FOUND' ||
        rawMessage.toLowerCase().includes('does not match any value of profile');
      const isSecretErr = typed.errorCode === 'SECRET_NOT_FOUND';
      const isPermErr = typed.errorCode === 'PERMISSION_DENIED';
      const isIsolirReq = req.body?.targetStatus === 'Isolir';
      const friendlyMessage =
        isProfileErr && !rawMessage.toLowerCase().includes('tidak ditemukan')
          ? `Profile ${isIsolirReq ? 'isolir' : 'PPPoE tujuan'} tidak ditemukan di MikroTik (${rawMessage}).`
          : rawMessage;
      res.status(isPermErr ? 403 : isProfileErr || isSecretErr ? 422 : 502).json({
        ok: false,
        error: friendlyMessage,
        errorCode: typed.errorCode || (isProfileErr ? 'PROFILE_NOT_FOUND' : undefined),
        availableProfiles: typed.availableProfiles,
      });
    }
  });

  app.post('/api/mikrotik/ping', requireTeknisiOrAdmin, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const { router, target } = req.body as {
        router: RouterCredentials & { id?: string };
        target?: string;
      };
      const resolvedRouter = resolveStoredRouterCredentials(authUser, router);
      const cleanTarget = String(target || '').trim();
      if ((!resolvedRouter?.address && !resolvedRouter?.host) || !resolvedRouter?.username) {
        res.status(400).json({ ok: false, error: 'Data router diperlukan.' });
        return;
      }
      if (!cleanTarget || cleanTarget.length > 253 || !/^[a-zA-Z0-9.-]+$/.test(cleanTarget)) {
        res.status(400).json({ ok: false, error: 'Alamat IP / host tujuan ping tidak valid.' });
        return;
      }
      const results = await runMikrotikPing(resolvedRouter, cleanTarget);
      res.json({ ok: true, target: cleanTarget, results });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menjalankan ping dari MikroTik';
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.post('/api/mikrotik/logs', requireTeknisiOrAdmin, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const { router } = req.body as { router: RouterCredentials & { id?: string } };
      const resolvedRouter = resolveStoredRouterCredentials(authUser, router);
      if ((!resolvedRouter?.address && !resolvedRouter?.host) || !resolvedRouter?.username) {
        res.status(400).json({ ok: false, error: 'Data router diperlukan.' });
        return;
      }
      const logs = await fetchMikrotikLogs(resolvedRouter);
      res.json({ ok: true, logs });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengambil log MikroTik';
      res.status(502).json({ ok: false, error: message });
    }
  });

  /* ---------- REMOTE ROUTER / ONT KLIEN ACCESS & PORT FORWARD ---------- */

  function isBlockedIpAddress(ip: string): boolean {
    const clean = ip.trim().toLowerCase();
    if (!clean) return true;
    if (clean === '::1' || clean === '::' || clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
      return true;
    }
    const ipv4 = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const a = Number(ipv4[1]);
      const b = Number(ipv4[2]);
      if (a === 127 || a === 0) return true; // Loopback / unspecified
      if (a === 169 && b === 254) return true; // Link-local & cloud metadata 169.254.169.254
      if (a >= 224) return true; // Multicast / reserved
    }
    return false;
  }

  async function validateOntTarget(rawHost: string, rawPort: number, rawProtocol: string) {
    const cleanHost = String(rawHost || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    const cleanProto = rawProtocol === 'https' ? 'https' : 'http';
    const portNum = Number(rawPort) || (cleanProto === 'https' ? 443 : 80);

    if (!cleanHost || cleanHost.length > 253 || !/^[a-zA-Z0-9.-]+$/.test(cleanHost)) {
      throw new Error('Alamat IP / domain ONT tidak valid.');
    }
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error('Port ONT harus antara 1 sampai 65535.');
    }
    const lowerHost = cleanHost.toLowerCase();
    if (
      lowerHost === 'localhost' ||
      lowerHost.endsWith('.local') ||
      lowerHost.endsWith('.internal') ||
      isBlockedIpAddress(lowerHost)
    ) {
      throw new Error('Host tujuan tidak diizinkan untuk akses remote.');
    }

    if (net.isIP(cleanHost) === 0) {
      const resolved = await dns.lookup(cleanHost).catch(() => null);
      if (resolved && isBlockedIpAddress(resolved.address)) {
        throw new Error('Host mengarah ke alamat jaringan yang dibatasi.');
      }
    }

    return { host: cleanHost, port: portNum, protocol: cleanProto };
  }

  app.post('/api/ont/probe', requireTeknisiOrAdmin, async (req, res) => {
    try {
      const { host, port, protocol } = req.body as {
        host?: string;
        port?: number;
        protocol?: string;
      };
      const target = await validateOntTarget(host || '', Number(port) || 80, protocol || 'http');
      const startMs = Date.now();
      const tcpOpen = await checkTcpPort(target.host, target.port, 3500);
      const latencyMs = Date.now() - startMs;

      let httpStatus: number | null = null;
      let serverHeader = '';
      if (tcpOpen) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        try {
          const probeUrl = `${target.protocol}://${target.host}:${target.port}/`;
          const resp = await fetch(probeUrl, {
            method: 'HEAD',
            redirect: 'manual',
            signal: controller.signal,
          });
          httpStatus = resp.status;
          serverHeader = resp.headers.get('server') || '';
        } catch {
          // Some ONTs block HEAD or use self-signed TLS; TCP reachability is still reported
        } finally {
          clearTimeout(timer);
        }
      }

      res.json({
        ok: true,
        host: target.host,
        port: target.port,
        protocol: target.protocol,
        tcpReachable: tcpOpen,
        httpStatus,
        serverHeader,
        latencyMs,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memeriksa koneksi ONT';
      res.status(400).json({ ok: false, error: message });
    }
  });

  app.post('/api/mikrotik/ont-forward', requireTeknisiOrAdmin, async (req, res) => {
    try {
      const { router, wanPort, ontIp, ontPort, clientLabel } = req.body as {
        router?: RouterCredentials;
        wanPort?: number;
        ontIp?: string;
        ontPort?: number;
        clientLabel?: string;
      };
      if ((!router?.address && !router?.host) || !router?.username) {
        res.status(400).json({ ok: false, error: 'Router MikroTik belum dipilih.' });
        return;
      }
      const cleanOntIp = String(ontIp || '').trim().split('/')[0];
      if (!net.isIPv4(cleanOntIp) || isBlockedIpAddress(cleanOntIp)) {
        res.status(400).json({ ok: false, error: 'IP Address ONT tujuan harus IPv4 yang valid.' });
        return;
      }
      const cleanWanPort = Number(wanPort);
      const cleanOntPort = Number(ontPort) || 80;
      if (
        !Number.isInteger(cleanWanPort) ||
        cleanWanPort < 1024 ||
        cleanWanPort > 65535 ||
        !Number.isInteger(cleanOntPort) ||
        cleanOntPort < 1 ||
        cleanOntPort > 65535
      ) {
        res.status(400).json({
          ok: false,
          error: 'Port WAN harus 1024–65535 dan Port ONT harus 1–65535.',
        });
        return;
      }

      const safeLabel = String(clientLabel || cleanOntIp)
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 48);
      const comment = `ONT-REMOTE-${safeLabel}`;
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const resolvedRouter = resolveStoredRouterCredentials(
        authUser,
        router as RouterCredentials & { id?: string }
      );
      const { host, port } = parseHostAndPort(resolvedRouter);
      const apiPort = port === 8470 || port === 8291 ? 8728 : port;

      if (resolvedRouter.mode === 'rest-http' || resolvedRouter.mode === 'rest-https' || port === 80 || port === 443) {
        const useHttps = resolvedRouter.mode === 'rest-https' || port === 443;
        await fetchRestApi(
          host,
          port,
          useHttps,
          resolvedRouter.username,
          resolvedRouter.password,
          '/ip/firewall/nat/add',
          'POST',
          {
            chain: 'dstnat',
            protocol: 'tcp',
            'dst-port': String(cleanWanPort),
            action: 'dst-nat',
            'to-addresses': cleanOntIp,
            'to-ports': String(cleanOntPort),
            comment,
          }
        );
      } else {
        const client = new RouterOsApiClient();
        try {
          await client.connect(host, apiPort, resolvedRouter.mode === 'api-ssl' || apiPort === 8729);
          await client.login(resolvedRouter.username, resolvedRouter.password);
          await client.command([
            '/ip/firewall/nat/add',
            '=chain=dstnat',
            '=protocol=tcp',
            `=dst-port=${cleanWanPort}`,
            '=action=dst-nat',
            `=to-addresses=${cleanOntIp}`,
            `=to-ports=${cleanOntPort}`,
            `=comment=${comment}`,
          ]);
        } finally {
          client.close();
        }
      }

      appendUserActivity(authUser, {
        action: 'Buat Port Forward ONT',
        detail: `Rule dst-nat port ${cleanWanPort} → ${cleanOntIp}:${cleanOntPort} (${safeLabel})`,
        category: 'remote-ont',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);

      res.json({
        ok: true,
        wanHost: host,
        wanPort: cleanWanPort,
        ontIp: cleanOntIp,
        ontPort: cleanOntPort,
        comment,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal membuat port forward dst-nat di MikroTik';
      res.status(502).json({ ok: false, error: message });
    }
  });

  /* ---------- MIKROTIK PROFILES, DIRECT SECRET UPSERT & AI AGENT ANALYZER ---------- */

  app.post('/api/mikrotik/profiles', requireTeknisiOrAdmin, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const { router } = req.body as { router?: RouterCredentials & { id?: string } };
      const resolvedRouter = resolveStoredRouterCredentials(authUser, router);
      if ((!resolvedRouter?.address && !resolvedRouter?.host) || !resolvedRouter?.username) {
        res.status(400).json({ ok: false, error: 'Router MikroTik belum dipilih.' });
        return;
      }
      const profiles = await fetchMikrotikProfiles(resolvedRouter);
      res.json({ ok: true, profiles });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal mengambil daftar profil PPPoE dari MikroTik';
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.post('/api/mikrotik/secret/upsert', requireTeknisiOrAdmin, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const { router, secret } = req.body as {
        router?: RouterCredentials & { id?: string };
        secret?: UpsertSecretInput;
      };
      const resolvedRouter = resolveStoredRouterCredentials(authUser, router);
      if ((!resolvedRouter?.address && !resolvedRouter?.host) || !resolvedRouter?.username) {
        res.status(400).json({ ok: false, error: 'Router MikroTik belum dipilih.' });
        return;
      }
      if (!secret?.name || !String(secret.name).trim()) {
        res.status(400).json({ ok: false, error: 'Username PPPoE wajib diisi.' });
        return;
      }
      const result = await upsertMikrotikPppoeSecret(resolvedRouter, secret);
      appendUserActivity(authUser, {
        action: result.action === 'created' ? 'Tambah PPPoE di MikroTik' : 'Edit PPPoE di MikroTik',
        detail: `Secret ${result.name} (${secret.profile || 'default'}) disinkronkan ke router.`,
        category: 'mikrotik',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);
      res.json({ ok: true, ...result });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal menyimpan PPPoE Secret ke MikroTik';
      res.status(502).json({ ok: false, error: message });
    }
  });

  /* ---------- HOTSPOT & VOUCHER ROUTES (ADMIN / KASIR ONLY) ---------- */

  const HOTSPOT_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  const generateHotspotRandomCode = (len: number) => {
    const safeLen = Math.max(4, Math.min(10, Math.floor(len) || 6));
    let out = '';
    for (let i = 0; i < safeLen; i += 1) {
      out += HOTSPOT_CODE_CHARS[crypto.randomInt(0, HOTSPOT_CODE_CHARS.length)];
    }
    return out;
  };

  const getWorkspaceHotspotRouters = (ws: WorkspaceData) => {
    return (Array.isArray(ws.routers) ? ws.routers : [])
      .map((item) => item as Record<string, unknown>)
      .filter((r) => Boolean(String(r.address || r.host || '').trim()) && Boolean(String(r.username || '').trim()));
  };

  const sanitizeHotspotRouterSummary = (r: Record<string, unknown>) => ({
    id: String(r.id || ''),
    name: String(r.name || r.address || r.host || 'Router MikroTik'),
    address: String(r.address || r.host || ''),
    port: Number(r.port || 0) || undefined,
    mode: (String(r.mode || 'auto') as RouterCredentials['mode']),
  });

  const toRouterCredentials = (r: Record<string, unknown>): RouterCredentials => ({
    address: String(r.address || r.host || ''),
    host: String(r.host || r.address || ''),
    port: Number(r.port || 0) || undefined,
    username: String(r.username || ''),
    password: String(r.password || ''),
    mode: (String(r.mode || 'auto') as RouterCredentials['mode']),
  });

  const encodeHotspotComment = (meta: {
    expiresAt?: string;
    expireAction?: 'isolir' | 'disable' | 'remove';
    isolirProfile?: string;
    notes?: string;
  }): string => {
    const cleanNote = String(meta.notes || '')
      .replace(/[\r\n|]+/g, ' ')
      .trim()
      .slice(0, 110);
    const parts: string[] = ['ABZ-HS'];
    if (meta.expiresAt) {
      const d = new Date(meta.expiresAt);
      if (!Number.isNaN(d.getTime())) {
        parts.push(`exp:${d.toISOString()}`);
      }
    }
    if (meta.expireAction) {
      parts.push(`act:${meta.expireAction}`);
    }
    if (meta.isolirProfile) {
      const iso = String(meta.isolirProfile).replace(/[|\r\n]+/g, '').trim().slice(0, 50);
      if (iso) parts.push(`iso:${iso}`);
    }
    const header = parts.join('|');
    return cleanNote ? `${header} -- ${cleanNote}` : header;
  };

  const decodeHotspotComment = (raw?: string): {
    expiresAt?: string;
    expireAction?: 'isolir' | 'disable' | 'remove';
    isolirProfile?: string;
    notes?: string;
  } => {
    const text = String(raw || '').trim();
    if (!text) return {};
    if (!text.startsWith('ABZ-HS')) {
      return { notes: text };
    }
    const dashIdx = text.indexOf(' -- ');
    const metaPart = dashIdx >= 0 ? text.slice(0, dashIdx) : text;
    const notePart = dashIdx >= 0 ? text.slice(dashIdx + 4).trim() : '';
    let expiresAt: string | undefined;
    let expireAction: 'isolir' | 'disable' | 'remove' | undefined;
    let isolirProfile: string | undefined;
    for (const seg of metaPart.split('|').slice(1)) {
      if (seg.startsWith('exp:')) {
        const val = seg.slice(4).trim();
        const d = new Date(val);
        if (!Number.isNaN(d.getTime())) expiresAt = d.toISOString();
      } else if (seg.startsWith('act:')) {
        const val = seg.slice(4).trim();
        if (val === 'isolir' || val === 'disable' || val === 'remove') {
          expireAction = val;
        }
      } else if (seg.startsWith('iso:')) {
        const val = seg.slice(4).trim();
        if (val) isolirProfile = val;
      }
    }
    return {
      expiresAt,
      expireAction,
      isolirProfile,
      notes: notePart || undefined,
    };
  };

  const normalizeHotspotProfiles = (
    userProfilesRaw: Array<Record<string, unknown>>,
    serverProfilesRaw: Array<Record<string, unknown>> = []
  ) => {
    const byName = new Map<
      string,
      {
        name: string;
        rateLimit?: string;
        sessionTimeout?: string;
        sharedUsers?: string;
        source: 'user-profile' | 'server-profile';
      }
    >();
    for (const p of userProfilesRaw) {
      const name = String(p?.name || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!byName.has(key)) {
        byName.set(key, {
          name,
          rateLimit: p['rate-limit'] ? String(p['rate-limit']) : undefined,
          sessionTimeout: p['session-timeout'] ? String(p['session-timeout']) : undefined,
          sharedUsers: p['shared-users'] ? String(p['shared-users']) : undefined,
          source: 'user-profile',
        });
      }
    }
    for (const p of serverProfilesRaw) {
      const name = String(p?.name || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!byName.has(key)) {
        byName.set(key, {
          name,
          rateLimit: p['rate-limit'] ? String(p['rate-limit']) : undefined,
          sessionTimeout: p['session-timeout'] ? String(p['session-timeout']) : undefined,
          sharedUsers: p['shared-users'] ? String(p['shared-users']) : undefined,
          source: 'server-profile',
        });
      }
    }
    return Array.from(byName.values());
  };

  const fetchHotspotLiveFromRouter = async (creds: RouterCredentials) => {
    const { host, port } = parseHostAndPort(creds);
    if (!host) {
      throw new Error('Alamat router MikroTik belum diisi.');
    }
    const useRest =
      creds.mode === 'rest-http' || creds.mode === 'rest-https' || port === 80 || port === 443;

    const tryRest = async (useHttps: boolean, targetPort: number) => {
      const usersRaw = await fetchRestApi(
        host,
        targetPort,
        useHttps,
        creds.username,
        creds.password,
        '/ip/hotspot/user'
      );
      const activeRaw = await fetchRestApi(
        host,
        targetPort,
        useHttps,
        creds.username,
        creds.password,
        '/ip/hotspot/active'
      ).catch(() => []);

      let profilesError = '';
      let userProfilesRaw: Array<Record<string, unknown>> = [];
      let serverProfilesRaw: Array<Record<string, unknown>> = [];
      try {
        const res = await fetchRestApi(
          host,
          targetPort,
          useHttps,
          creds.username,
          creds.password,
          '/ip/hotspot/user/profile'
        );
        userProfilesRaw = Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];
      } catch (err) {
        profilesError = err instanceof Error ? err.message : String(err);
      }
      if (userProfilesRaw.length === 0) {
        try {
          const resSrv = await fetchRestApi(
            host,
            targetPort,
            useHttps,
            creds.username,
            creds.password,
            '/ip/hotspot/profile'
          );
          serverProfilesRaw = Array.isArray(resSrv)
            ? (resSrv as Array<Record<string, unknown>>)
            : [];
          if (serverProfilesRaw.length > 0 && profilesError) {
            profilesError = '';
          }
        } catch (err) {
          if (!profilesError) {
            profilesError = err instanceof Error ? err.message : String(err);
          }
        }
      }

      return {
        syncMode: useHttps ? 'REST HTTPS' : 'REST HTTP',
        users: Array.isArray(usersRaw) ? (usersRaw as Array<Record<string, unknown>>) : [],
        active: Array.isArray(activeRaw) ? (activeRaw as Array<Record<string, unknown>>) : [],
        profiles: normalizeHotspotProfiles(userProfilesRaw, serverProfilesRaw),
        profilesError: profilesError || undefined,
      };
    };

    const tryBinary = async (useSsl: boolean, targetPort: number) => {
      const client = new RouterOsApiClient();
      try {
        await client.connect(host, targetPort, useSsl);
        await client.login(creds.username, creds.password);

        // Execute commands SEQUENTIALLY on the single RouterOS binary TCP socket
        // so responses never collide or drop profiles!
        const usersRes = await client.command(['/ip/hotspot/user/print'], 10000);
        const activeRes = await client.command(['/ip/hotspot/active/print'], 8000).catch(() => []);

        let profilesError = '';
        let userProfilesRaw: Array<Record<string, unknown>> = [];
        let serverProfilesRaw: Array<Record<string, unknown>> = [];
        try {
          const profilesRes = await client.command(['/ip/hotspot/user/profile/print'], 10000);
          userProfilesRaw = profilesRes
            .filter((r) => r.type === '!re')
            .map((r) => r.attrs as Record<string, unknown>);
        } catch (err) {
          profilesError = err instanceof Error ? err.message : String(err);
        }
        if (userProfilesRaw.length === 0) {
          try {
            const srvRes = await client.command(['/ip/hotspot/profile/print'], 8000);
            serverProfilesRaw = srvRes
              .filter((r) => r.type === '!re')
              .map((r) => r.attrs as Record<string, unknown>);
            if (serverProfilesRaw.length > 0 && profilesError) {
              profilesError = '';
            }
          } catch (err) {
            if (!profilesError) {
              profilesError = err instanceof Error ? err.message : String(err);
            }
          }
        }

        return {
          syncMode: useSsl ? 'API-SSL' : 'API Binary',
          users: usersRes.filter((r) => r.type === '!re').map((r) => r.attrs as Record<string, unknown>),
          active: activeRes.filter((r) => r.type === '!re').map((r) => r.attrs as Record<string, unknown>),
          profiles: normalizeHotspotProfiles(userProfilesRaw, serverProfilesRaw),
          profilesError: profilesError || undefined,
        };
      } finally {
        client.close();
      }
    };

    if (useRest) {
      return await tryRest(creds.mode === 'rest-https' || port === 443, port);
    }

    const apiPort = port === 8470 || port === 8291 ? 8728 : port;
    try {
      return await tryBinary(creds.mode === 'api-ssl' || apiPort === 8729, apiPort);
    } catch (binErr) {
      if (creds.mode === 'auto' || !creds.mode) {
        try {
          return await tryRest(false, 80);
        } catch {
          throw binErr;
        }
      }
      throw binErr;
    }
  };

  const fetchHotspotProfilesOnlyFromRouter = async (creds: RouterCredentials) => {
    const { host, port } = parseHostAndPort(creds);
    if (!host) throw new Error('Alamat router MikroTik belum diisi.');
    const useRest =
      creds.mode === 'rest-http' || creds.mode === 'rest-https' || port === 80 || port === 443;

    const tryRest = async (useHttps: boolean, targetPort: number) => {
      let userProfilesRaw: Array<Record<string, unknown>> = [];
      let serverProfilesRaw: Array<Record<string, unknown>> = [];
      let firstErr: unknown = null;
      try {
        const res = await fetchRestApi(
          host,
          targetPort,
          useHttps,
          creds.username,
          creds.password,
          '/ip/hotspot/user/profile'
        );
        userProfilesRaw = Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];
      } catch (err) {
        firstErr = err;
      }
      try {
        const srv = await fetchRestApi(
          host,
          targetPort,
          useHttps,
          creds.username,
          creds.password,
          '/ip/hotspot/profile'
        );
        serverProfilesRaw = Array.isArray(srv) ? (srv as Array<Record<string, unknown>>) : [];
      } catch (err) {
        if (!firstErr && userProfilesRaw.length === 0) firstErr = err;
      }
      if (userProfilesRaw.length === 0 && serverProfilesRaw.length === 0 && firstErr) {
        throw firstErr;
      }
      return {
        syncMode: useHttps ? 'REST HTTPS' : 'REST HTTP',
        profiles: normalizeHotspotProfiles(userProfilesRaw, serverProfilesRaw),
      };
    };

    const tryBinary = async (useSsl: boolean, targetPort: number) => {
      const client = new RouterOsApiClient();
      try {
        await client.connect(host, targetPort, useSsl);
        await client.login(creds.username, creds.password);
        let userProfilesRaw: Array<Record<string, unknown>> = [];
        let serverProfilesRaw: Array<Record<string, unknown>> = [];
        let firstErr: unknown = null;
        try {
          const res = await client.command(['/ip/hotspot/user/profile/print'], 10000);
          userProfilesRaw = res
            .filter((r) => r.type === '!re')
            .map((r) => r.attrs as Record<string, unknown>);
        } catch (err) {
          firstErr = err;
        }
        try {
          const srv = await client.command(['/ip/hotspot/profile/print'], 8000);
          serverProfilesRaw = srv
            .filter((r) => r.type === '!re')
            .map((r) => r.attrs as Record<string, unknown>);
        } catch (err) {
          if (!firstErr && userProfilesRaw.length === 0) firstErr = err;
        }
        if (userProfilesRaw.length === 0 && serverProfilesRaw.length === 0 && firstErr) {
          throw firstErr;
        }
        return {
          syncMode: useSsl ? 'API-SSL' : 'API Binary',
          profiles: normalizeHotspotProfiles(userProfilesRaw, serverProfilesRaw),
        };
      } finally {
        client.close();
      }
    };

    if (useRest) return await tryRest(creds.mode === 'rest-https' || port === 443, port);
    const apiPort = port === 8470 || port === 8291 ? 8728 : port;
    try {
      return await tryBinary(creds.mode === 'api-ssl' || apiPort === 8729, apiPort);
    } catch (binErr) {
      if (creds.mode === 'auto' || !creds.mode) {
        try {
          return await tryRest(false, 80);
        } catch {
          throw binErr;
        }
      }
      throw binErr;
    }
  };

  const pushHotspotUserToRouter = async (
    creds: RouterCredentials,
    voucher: {
      username: string;
      password: string;
      profile: string;
      limitUptime?: string;
      comment?: string;
      disabled?: boolean;
    }
  ) => {
    const { host, port } = parseHostAndPort(creds);
    const useRest =
      creds.mode === 'rest-http' || creds.mode === 'rest-https' || port === 80 || port === 443;

    if (useRest) {
      const payload: Record<string, string> = {
        name: voucher.username,
        password: voucher.password,
        profile: voucher.profile || 'default',
        disabled: voucher.disabled ? 'true' : 'false',
      };
      if (voucher.limitUptime) payload['limit-uptime'] = voucher.limitUptime;
      if (voucher.comment) payload.comment = voucher.comment;
      await fetchRestApi(
        host,
        port,
        creds.mode === 'rest-https' || port === 443,
        creds.username,
        creds.password,
        '/ip/hotspot/user',
        'PUT',
        payload
      );
      return;
    }

    const apiPort = port === 8470 || port === 8291 ? 8728 : port;
    const client = new RouterOsApiClient();
    try {
      await client.connect(host, apiPort, creds.mode === 'api-ssl' || apiPort === 8729);
      await client.login(creds.username, creds.password);
      const args = [
        '/ip/hotspot/user/add',
        `=name=${voucher.username}`,
        `=password=${voucher.password}`,
        `=profile=${voucher.profile || 'default'}`,
        `=disabled=${voucher.disabled ? 'yes' : 'no'}`,
      ];
      if (voucher.limitUptime) args.push(`=limit-uptime=${voucher.limitUptime}`);
      if (voucher.comment) args.push(`=comment=${voucher.comment}`);
      await client.command(args, 8000);
    } finally {
      client.close();
    }
  };

  const upsertHotspotUserOnRouter = async (
    creds: RouterCredentials,
    input: {
      originalUsername?: string;
      username: string;
      password: string;
      profile: string;
      limitUptime?: string;
      comment?: string;
      disabled?: boolean;
    }
  ): Promise<'created' | 'updated'> => {
    const { host, port } = parseHostAndPort(creds);
    const useRest =
      creds.mode === 'rest-http' || creds.mode === 'rest-https' || port === 80 || port === 443;
    const lookupName = String(input.originalUsername || input.username).trim();

    if (useRest) {
      const useHttps = creds.mode === 'rest-https' || port === 443;
      const list = (await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        `/ip/hotspot/user?name=${encodeURIComponent(lookupName)}`
      )) as Array<Record<string, unknown>>;
      const existing = Array.isArray(list) ? list[0] : undefined;
      if (existing && existing['.id']) {
        const patch: Record<string, string> = {
          name: input.username,
          profile: input.profile || 'default',
          disabled: input.disabled ? 'true' : 'false',
          'limit-uptime': input.limitUptime || '0s',
          comment: input.comment || '',
        };
        if (input.password) patch.password = input.password;
        await fetchRestApi(
          host,
          port,
          useHttps,
          creds.username,
          creds.password,
          `/ip/hotspot/user/${encodeURIComponent(String(existing['.id']))}`,
          'PATCH',
          patch
        );
        if (input.disabled) {
          const actives = (await fetchRestApi(
            host,
            port,
            useHttps,
            creds.username,
            creds.password,
            `/ip/hotspot/active?user=${encodeURIComponent(input.username)}`
          ).catch(() => [])) as Array<Record<string, unknown>>;
          for (const a of Array.isArray(actives) ? actives : []) {
            if (a['.id']) {
              await fetchRestApi(
                host,
                port,
                useHttps,
                creds.username,
                creds.password,
                `/ip/hotspot/active/${encodeURIComponent(String(a['.id']))}`,
                'DELETE'
              ).catch(() => {});
            }
          }
        }
        return 'updated';
      }
      await pushHotspotUserToRouter(creds, input);
      return 'created';
    }

    const apiPort = port === 8470 || port === 8291 ? 8728 : port;
    const client = new RouterOsApiClient();
    try {
      await client.connect(host, apiPort, creds.mode === 'api-ssl' || apiPort === 8729);
      await client.login(creds.username, creds.password);
      const found = await client.command(['/ip/hotspot/user/print', `?name=${lookupName}`], 8000);
      const existing = found.find((r) => r.type === '!re' && r.attrs['.id']);
      if (existing?.attrs['.id']) {
        const setArgs = [
          '/ip/hotspot/user/set',
          `=.id=${existing.attrs['.id']}`,
          `=name=${input.username}`,
          `=profile=${input.profile || 'default'}`,
          `=disabled=${input.disabled ? 'yes' : 'no'}`,
          `=limit-uptime=${input.limitUptime || '0s'}`,
          `=comment=${input.comment || ''}`,
        ];
        if (input.password) setArgs.push(`=password=${input.password}`);
        await client.command(setArgs, 8000);
        if (input.disabled) {
          const actives = await client
            .command(['/ip/hotspot/active/print', `?user=${input.username}`], 8000)
            .catch(() => []);
          for (const a of actives.filter((r) => r.type === '!re' && r.attrs['.id'])) {
            await client
              .command(['/ip/hotspot/active/remove', `=.id=${a.attrs['.id']}`], 8000)
              .catch(() => {});
          }
        }
        return 'updated';
      }
      const addArgs = [
        '/ip/hotspot/user/add',
        `=name=${input.username}`,
        `=password=${input.password}`,
        `=profile=${input.profile || 'default'}`,
        `=disabled=${input.disabled ? 'yes' : 'no'}`,
      ];
      if (input.limitUptime) addArgs.push(`=limit-uptime=${input.limitUptime}`);
      if (input.comment) addArgs.push(`=comment=${input.comment}`);
      await client.command(addArgs, 8000);
      return 'created';
    } finally {
      client.close();
    }
  };

  const disconnectHotspotSessionFromRouter = async (
    creds: RouterCredentials,
    username: string,
    activeId?: string
  ) => {
    const { host, port } = parseHostAndPort(creds);
    const useRest =
      creds.mode === 'rest-http' || creds.mode === 'rest-https' || port === 80 || port === 443;

    if (useRest) {
      const useHttps = creds.mode === 'rest-https' || port === 443;
      let targetId = String(activeId || '').trim();
      if (!targetId) {
        const list = (await fetchRestApi(
          host,
          port,
          useHttps,
          creds.username,
          creds.password,
          `/ip/hotspot/active?user=${encodeURIComponent(username)}`
        )) as Array<Record<string, unknown>>;
        targetId = String(Array.isArray(list) && list[0] ? list[0]['.id'] || '' : '');
      }
      if (!targetId) {
        throw new Error(`Sesi aktif "${username}" tidak ditemukan di router.`);
      }
      await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        `/ip/hotspot/active/${encodeURIComponent(targetId)}`,
        'DELETE'
      );
      return;
    }

    const apiPort = port === 8470 || port === 8291 ? 8728 : port;
    const client = new RouterOsApiClient();
    try {
      await client.connect(host, apiPort, creds.mode === 'api-ssl' || apiPort === 8729);
      await client.login(creds.username, creds.password);
      let targetId = String(activeId || '').trim();
      if (!targetId) {
        const rows = await client.command(['/ip/hotspot/active/print', `?user=${username}`], 8000);
        const hit = rows.find((r) => r.type === '!re' && r.attrs['.id']);
        targetId = hit?.attrs['.id'] || '';
      }
      if (!targetId) {
        throw new Error(`Sesi aktif "${username}" tidak ditemukan di router.`);
      }
      await client.command(['/ip/hotspot/active/remove', `=.id=${targetId}`], 8000);
    } finally {
      client.close();
    }
  };

  const removeHotspotUserFromRouter = async (creds: RouterCredentials, username: string) => {
    const { host, port } = parseHostAndPort(creds);
    const useRest =
      creds.mode === 'rest-http' || creds.mode === 'rest-https' || port === 80 || port === 443;

    if (useRest) {
      const useHttps = creds.mode === 'rest-https' || port === 443;
      const list = (await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        `/ip/hotspot/user?name=${encodeURIComponent(username)}`
      )) as Array<Record<string, unknown>>;
      const hit = Array.isArray(list) ? list[0] : undefined;
      if (hit && hit['.id']) {
        await fetchRestApi(
          host,
          port,
          useHttps,
          creds.username,
          creds.password,
          `/ip/hotspot/user/${encodeURIComponent(String(hit['.id']))}`,
          'DELETE'
        );
      }
      return;
    }

    const apiPort = port === 8470 || port === 8291 ? 8728 : port;
    const client = new RouterOsApiClient();
    try {
      await client.connect(host, apiPort, creds.mode === 'api-ssl' || apiPort === 8729);
      await client.login(creds.username, creds.password);
      const rows = await client.command(['/ip/hotspot/user/print', `?name=${username}`], 8000);
      const hit = rows.find((r) => r.type === '!re' && r.attrs['.id']);
      if (hit?.attrs['.id']) {
        await client.command(['/ip/hotspot/user/remove', `=.id=${hit.attrs['.id']}`], 8000);
      }
    } finally {
      client.close();
    }
  };

  const isSameLocalDay = (iso: string | undefined) => {
    if (!iso) return false;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return false;
    const now = new Date();
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  };

  app.get('/api/hotspot/overview', requireHotspotAccess, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      if (!appStore.workspaces[effWsId]) {
        appStore.workspaces[effWsId] = createEmptyWorkspace(effWsId, authUser.id);
      }
      const ws = appStore.workspaces[effWsId];
      if (!Array.isArray(ws.hotspotVouchers)) ws.hotspotVouchers = [];
      if (!Array.isArray(ws.hotspotSales)) ws.hotspotSales = [];

      const rawRouters = getWorkspaceHotspotRouters(ws);
      const requestedRouterId = String(req.query.routerId || '').trim();
      const selectedRawRouter = requestedRouterId
        ? rawRouters.find((r) => String(r.id || '') === requestedRouterId)
        : rawRouters[0];

      const storedVouchers = ws.hotspotVouchers as HotspotStoredVoucher[];
      const sales = ws.hotspotSales as HotspotStoredSale[];

      let routerStatus: 'connected' | 'offline' | 'unconfigured' = 'unconfigured';
      let routerMessage =
        'Belum ada router MikroTik yang dikonfigurasi. Tambahkan router di menu MikroTik untuk sinkronisasi otomatis.';
      let syncMode = '';
      let profiles: Array<{
        name: string;
        rateLimit?: string;
        sessionTimeout?: string;
        sharedUsers?: string;
        source?: 'user-profile' | 'server-profile';
      }> = [];
      let profilesError = '';
      let mergedVouchers: HotspotStoredVoucher[] = storedVouchers.map((v) => ({ ...v }));

      if (selectedRawRouter) {
        const routerName = String(selectedRawRouter.name || selectedRawRouter.address || 'Router');
        const routerId = String(selectedRawRouter.id || '');
        try {
          const live = await fetchHotspotLiveFromRouter(toRouterCredentials(selectedRawRouter));
          routerStatus = 'connected';
          syncMode = live.syncMode;
          routerMessage = `Terhubung ke ${routerName} via ${live.syncMode}.`;
          profiles = live.profiles;
          profilesError = live.profilesError || '';

          const activeByUser = new Map<string, Record<string, unknown>>();
          for (const a of live.active) {
            const u = String(a.user || '').trim().toLowerCase();
            if (u) activeByUser.set(u, a);
          }

          const storedByUser = new Map<string, HotspotStoredVoucher>();
          for (const sv of mergedVouchers) {
            storedByUser.set(sv.username.trim().toLowerCase(), sv);
          }

          const liveNames = new Set<string>();
          const combined: HotspotStoredVoucher[] = [];

          for (const u of live.users) {
            const uname = String(u.name || '').trim();
            if (!uname || uname === 'default-trial') continue;
            const key = uname.toLowerCase();
            liveNames.add(key);
            const activeInfo = activeByUser.get(key);
            const localMeta = storedByUser.get(key);
            const isDisabled = String(u.disabled || 'false').toLowerCase() === 'true';
            const uptime = String(activeInfo?.uptime || u.uptime || '').trim();
            const rawLimit = String(u['limit-uptime'] || '').trim();
            const limitUptime =
              rawLimit && rawLimit !== '0s' ? rawLimit : localMeta?.limitUptime || '';
            const rawComment = String(u.comment || localMeta?.comment || '').trim();
            const decodedComment = decodeHotspotComment(rawComment);
            const status: HotspotStoredVoucher['status'] = activeInfo
              ? 'Online'
              : isDisabled
                ? 'Nonaktif'
                : uptime && limitUptime && uptime === limitUptime
                  ? 'Terpakai'
                  : localMeta?.status === 'Terpakai'
                    ? 'Terpakai'
                    : 'Aktif';

            combined.push({
              id: localMeta?.id || `mt-${routerId}-${uname}`,
              routerId,
              routerName,
              username: uname,
              password: String(u.password || localMeta?.password || ''),
              profile: String(u.profile || localMeta?.profile || 'default'),
              durationLabel: localMeta?.durationLabel || limitUptime || 'Unlimited',
              limitUptime: limitUptime || undefined,
              price: localMeta?.price ?? 0,
              status,
              prefix: localMeta?.prefix,
              comment: rawComment || undefined,
              notes: localMeta?.notes || decodedComment.notes,
              disabled: isDisabled,
              expiresAt: localMeta?.expiresAt || decodedComment.expiresAt,
              expireAction: localMeta?.expireAction || decodedComment.expireAction,
              isolirProfile: localMeta?.isolirProfile || decodedComment.isolirProfile,
              expiredHandledAt: localMeta?.expiredHandledAt,
              expiredResult: localMeta?.expiredResult,
              previousProfile: localMeta?.previousProfile,
              customerPhone: localMeta?.customerPhone,
              portalToken: localMeta?.portalToken,
              isIsolated: Boolean(
                localMeta?.isIsolated ||
                  /isolir|expired|habis|suspend/i.test(
                    String(u.profile || localMeta?.profile || 'default')
                  )
              ),
              uptime: uptime || undefined,
              bytesIn: Number(activeInfo?.['bytes-in'] ?? u['bytes-in'] ?? 0) || 0,
              bytesOut: Number(activeInfo?.['bytes-out'] ?? u['bytes-out'] ?? 0) || 0,
              macAddress: activeInfo?.['mac-address']
                ? String(activeInfo['mac-address'])
                : u['mac-address']
                  ? String(u['mac-address'])
                  : undefined,
              ipAddress: activeInfo?.address ? String(activeInfo.address) : undefined,
              activeId: activeInfo?.['.id'] ? String(activeInfo['.id']) : undefined,
              soldAt: localMeta?.soldAt,
              createdAt: localMeta?.createdAt || new Date().toISOString(),
              createdByName: localMeta?.createdByName,
              syncedToMikrotik: true,
              source: localMeta ? localMeta.source : 'mikrotik',
            });
          }

          for (const sv of mergedVouchers) {
            if (!liveNames.has(sv.username.trim().toLowerCase())) {
              combined.push({
                ...sv,
                status: sv.status === 'Online' ? 'Aktif' : sv.status,
              });
            }
          }
          mergedVouchers = combined;
        } catch (err) {
          routerStatus = 'offline';
          const rawErr = err instanceof Error ? err.message : String(err);
          routerMessage = `Router "${routerName}" sedang offline atau tidak dapat dijangkau (${rawErr.slice(0, 140)}). Data lokal tetap ditampilkan.`;
        }
      }

      const soldTodayLogs = sales.filter((s) => isSameLocalDay(s.soldAt));
      const soldTodayCount = soldTodayLogs.reduce((acc, s) => acc + (Number(s.count) || 0), 0);
      const soldTodayRevenue = soldTodayLogs.reduce((acc, s) => acc + (Number(s.totalAmount) || 0), 0);
      const totalActive = mergedVouchers.filter(
        (v) => v.status === 'Aktif' || v.status === 'Online'
      ).length;
      const onlineCount = mergedVouchers.filter((v) => v.status === 'Online').length;

      res.json({
        ok: true,
        routers: rawRouters.map(sanitizeHotspotRouterSummary),
        selectedRouterId: selectedRawRouter ? String(selectedRawRouter.id || '') : '',
        profiles,
        vouchers: mergedVouchers.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        ),
        sales: [...sales].sort(
          (a, b) => new Date(b.soldAt).getTime() - new Date(a.soldAt).getTime()
        ),
        summary: {
          totalActive,
          soldTodayCount,
          soldTodayRevenue,
          onlineCount,
          routerStatus,
          routerMessage,
          routerName: selectedRawRouter
            ? String(selectedRawRouter.name || selectedRawRouter.address || '')
            : undefined,
          syncMode: syncMode || undefined,
          lastSyncedAt: new Date().toISOString(),
          profilesError: profilesError || undefined,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memuat data Hotspot.';
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.get('/api/hotspot/profiles', requireHotspotAccess, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      const ws = appStore.workspaces[effWsId];
      if (!ws) {
        res.json({
          ok: true,
          profiles: [],
          routerStatus: 'unconfigured',
          message: 'Workspace belum memiliki konfigurasi router MikroTik.',
        });
        return;
      }

      const rawRouters = getWorkspaceHotspotRouters(ws);
      const requestedRouterId = String(req.query.routerId || '').trim();
      const selectedRawRouter = requestedRouterId
        ? rawRouters.find((r) => String(r.id || '') === requestedRouterId)
        : rawRouters[0];
      if (!selectedRawRouter) {
        res.json({
          ok: true,
          profiles: [],
          routerStatus: 'unconfigured',
          message: 'Belum ada router MikroTik yang dikonfigurasi.',
        });
        return;
      }

      const routerName = String(selectedRawRouter.name || selectedRawRouter.address || 'Router');
      const live = await fetchHotspotProfilesOnlyFromRouter(toRouterCredentials(selectedRawRouter));
      res.json({
        ok: true,
        profiles: live.profiles,
        routerStatus: 'connected',
        syncMode: live.syncMode,
        message: `${live.profiles.length} profil Hotspot dimuat dari ${routerName} (${live.syncMode}).`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memuat profil Hotspot dari MikroTik.';
      res.status(502).json({
        ok: false,
        profiles: [],
        routerStatus: 'offline',
        error: message,
      });
    }
  });

  app.post('/api/hotspot/users/upsert', requireHotspotAccess, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      if (!appStore.workspaces[effWsId]) {
        appStore.workspaces[effWsId] = createEmptyWorkspace(effWsId, authUser.id);
      }
      const ws = appStore.workspaces[effWsId];
      if (!Array.isArray(ws.hotspotVouchers)) ws.hotspotVouchers = [];
      if (!Array.isArray(ws.hotspotSales)) ws.hotspotSales = [];
      if (!Array.isArray(ws.transactions)) ws.transactions = [];

      const body = (req.body || {}) as {
        id?: string;
        routerId?: string;
        originalUsername?: string;
        username?: string;
        password?: string;
        profile?: string;
        durationLabel?: string;
        limitUptime?: string;
        price?: number;
        notes?: string;
        disabled?: boolean;
        expiresAt?: string;
        expireAction?: 'isolir' | 'disable' | 'remove';
        isolirProfile?: string;
        customerPhone?: string;
        paymentMethod?: string;
        recordAsSale?: boolean;
      };

      const username = String(body.username || '')
        .trim()
        .replace(/[\r\n\s]+/g, '')
        .slice(0, 64);
      if (!username) {
        res.status(400).json({ ok: false, error: 'Username Hotspot wajib diisi.' });
        return;
      }
      const originalUsername = String(body.originalUsername || '').trim() || undefined;
      const password = String(body.password ?? '').slice(0, 64);
      const profile = String(body.profile || 'default').trim().slice(0, 64) || 'default';
      const limitUptime = String(body.limitUptime || '')
        .trim()
        .replace(/[^0-9a-zA-Z:]/g, '')
        .slice(0, 20);
      const durationLabel =
        String(body.durationLabel || '').trim().slice(0, 40) || limitUptime || 'Unlimited';
      const price = Math.max(0, Math.round(Number(body.price) || 0));
      const notes = String(body.notes || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 140);
      const customerPhone = String(body.customerPhone || '')
        .replace(/[^0-9+]/g, '')
        .slice(0, 20);
      const disabled = Boolean(body.disabled);
      const expireAction: 'isolir' | 'disable' | 'remove' =
        body.expireAction === 'disable' || body.expireAction === 'remove'
          ? body.expireAction
          : 'isolir';
      const isolirProfile = String(body.isolirProfile || '').trim().slice(0, 64);
      let expiresAt: string | undefined;
      if (body.expiresAt) {
        const d = new Date(body.expiresAt);
        if (!Number.isNaN(d.getTime())) expiresAt = d.toISOString();
      }
      const paymentMethod = String(body.paymentMethod || 'Tunai').trim().slice(0, 40) || 'Tunai';
      const isEdit = Boolean(body.id || originalUsername);

      const comment = encodeHotspotComment({
        expiresAt,
        expireAction,
        isolirProfile: isolirProfile || undefined,
        notes: notes || undefined,
      });

      const rawRouters = getWorkspaceHotspotRouters(ws);
      const requestedRouterId = String(body.routerId || '').trim();
      const selectedRawRouter = requestedRouterId
        ? rawRouters.find((r) => String(r.id || '') === requestedRouterId)
        : rawRouters[0];
      const routerName = selectedRawRouter
        ? String(selectedRawRouter.name || selectedRawRouter.address || 'Router')
        : undefined;
      const routerId = selectedRawRouter ? String(selectedRawRouter.id || '') : undefined;

      let syncedToMikrotik = false;
      let routerAction: 'created' | 'updated' | 'local' = 'local';
      let routerStatus: 'connected' | 'offline' | 'unconfigured' = selectedRawRouter
        ? 'offline'
        : 'unconfigured';
      let routerMessage = selectedRawRouter
        ? ''
        : 'User disimpan lokal karena belum ada router MikroTik terkonfigurasi.';

      if (selectedRawRouter) {
        try {
          routerAction = await upsertHotspotUserOnRouter(toRouterCredentials(selectedRawRouter), {
            originalUsername,
            username,
            password,
            profile,
            limitUptime: limitUptime || undefined,
            comment,
            disabled,
          });
          syncedToMikrotik = true;
          routerStatus = 'connected';
          routerMessage = `User Hotspot "${username}" berhasil ${
            routerAction === 'updated' ? 'diperbarui di' : 'ditambahkan ke'
          } router "${routerName}".`;
        } catch (err) {
          const rawErr = err instanceof Error ? err.message : String(err);
          routerMessage = `Tersimpan lokal, namun gagal sinkron ke router "${routerName}": ${rawErr.slice(0, 140)}`;
        }
      }

      const nowIso = new Date().toISOString();
      const sellerName = String(authUser.displayName || authUser.username || authUser.email || 'Admin');
      const storedList = ws.hotspotVouchers as HotspotStoredVoucher[];
      const matchIdx = storedList.findIndex(
        (v) =>
          (body.id && v.id === body.id) ||
          (originalUsername && v.username.toLowerCase() === originalUsername.toLowerCase()) ||
          v.username.toLowerCase() === username.toLowerCase()
      );

      const savedVoucher: HotspotStoredVoucher = {
        ...(matchIdx >= 0 ? storedList[matchIdx] : {}),
        id:
          matchIdx >= 0
            ? storedList[matchIdx].id
            : body.id && !body.id.startsWith('mt-')
              ? body.id
              : crypto.randomUUID(),
        routerId,
        routerName,
        username,
        password:
          password || (matchIdx >= 0 ? storedList[matchIdx].password : username),
        profile,
        durationLabel,
        limitUptime: limitUptime || undefined,
        price,
        status: disabled
          ? 'Nonaktif'
          : matchIdx >= 0 && storedList[matchIdx].status === 'Online'
            ? 'Online'
            : 'Aktif',
        comment,
        notes: notes || undefined,
        disabled,
        expiresAt,
        expireAction,
        isolirProfile: isolirProfile || undefined,
        customerPhone: customerPhone || (matchIdx >= 0 ? storedList[matchIdx].customerPhone : undefined),
        portalToken: matchIdx >= 0 ? storedList[matchIdx].portalToken : undefined,
        previousProfile: matchIdx >= 0 ? storedList[matchIdx].previousProfile : undefined,
        isIsolated: /isolir|expired|habis|suspend/i.test(profile),
        // Clear handled flag when expiry date is moved to the future
        expiredHandledAt:
          expiresAt && new Date(expiresAt).getTime() > Date.now()
            ? undefined
            : matchIdx >= 0
              ? storedList[matchIdx].expiredHandledAt
              : undefined,
        expiredResult:
          expiresAt && new Date(expiresAt).getTime() > Date.now()
            ? undefined
            : matchIdx >= 0
              ? storedList[matchIdx].expiredResult
              : undefined,
        createdAt: matchIdx >= 0 ? storedList[matchIdx].createdAt : nowIso,
        createdByName: matchIdx >= 0 ? storedList[matchIdx].createdByName || sellerName : sellerName,
        syncedToMikrotik,
        source: matchIdx >= 0 ? storedList[matchIdx].source : 'generated',
      };

      if (matchIdx >= 0) {
        storedList[matchIdx] = savedVoucher;
      } else {
        storedList.unshift(savedVoucher);
      }

      let saleLog: HotspotStoredSale | null = null;
      let transactionEntry: Record<string, unknown> | null = null;
      if (!isEdit && body.recordAsSale && price >= 0) {
        const saleId = crypto.randomUUID();
        const createdSale: HotspotStoredSale = {
          id: saleId,
          voucherUsernames: [username],
          batchLabel: username,
          profile,
          durationLabel,
          price,
          count: 1,
          totalAmount: price,
          paymentMethod,
          soldByName: sellerName,
          soldAt: nowIso,
          routerId,
          routerName,
          syncedToMikrotik,
          syncedToSupabase: false,
        };
        saleLog = createdSale;
        (ws.hotspotSales as HotspotStoredSale[]).unshift(createdSale);
        transactionEntry = {
          id: saleId,
          customerId: null,
          customerName: `User Hotspot (${username})`,
          invoiceId: null,
          amount: price,
          paymentMethod,
          notes: `User Hotspot ${username} · ${profile} (${durationLabel}) [hotspot|oleh:${sellerName}]`,
          createdAt: nowIso,
          confirmedByName: sellerName,
          collectorRole: userHasRole(authUser, 'admin') || isSuperAdminStored(authUser) ? 'admin' : 'kasir',
        };
        ws.transactions.unshift(transactionEntry);
      }

      touchWorkspaceVersion(ws, nowIso);
      appendUserActivity(authUser, {
        action: isEdit ? 'Edit User Hotspot' : 'Tambah User Hotspot',
        detail: `User "${username}" (${profile}${expiresAt ? ` · Exp ${expiresAt.slice(0, 16)}` : ''}) · Aksi: ${expireAction}.`,
        category: 'hotspot',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);

      res.json({
        ok: true,
        voucher: savedVoucher,
        saleLog,
        transaction: transactionEntry,
        routerAction,
        routerStatus,
        routerMessage,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menyimpan user Hotspot.';
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.post('/api/hotspot/vouchers/generate', requireHotspotAccess, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      if (!appStore.workspaces[effWsId]) {
        appStore.workspaces[effWsId] = createEmptyWorkspace(effWsId, authUser.id);
      }
      const ws = appStore.workspaces[effWsId];
      if (!Array.isArray(ws.hotspotVouchers)) ws.hotspotVouchers = [];
      if (!Array.isArray(ws.hotspotSales)) ws.hotspotSales = [];
      if (!Array.isArray(ws.transactions)) ws.transactions = [];

      const body = (req.body || {}) as {
        routerId?: string;
        count?: number;
        prefix?: string;
        profile?: string;
        durationLabel?: string;
        limitUptime?: string;
        price?: number;
        codeLength?: number;
        passwordMode?: 'same' | 'random';
        paymentMethod?: string;
        recordAsSale?: boolean;
        disabled?: boolean;
        expiresAt?: string;
        expireAction?: 'isolir' | 'disable' | 'remove';
        isolirProfile?: string;
        notes?: string;
      };

      const count = Math.floor(Number(body.count));
      if (!Number.isFinite(count) || count < 1 || count > 50) {
        res.status(400).json({ ok: false, error: 'Jumlah voucher harus antara 1 sampai 50.' });
        return;
      }
      const prefix = String(body.prefix || '')
        .trim()
        .replace(/[^A-Za-z0-9_-]/g, '')
        .slice(0, 12);
      const profile = String(body.profile || 'default')
        .trim()
        .replace(/[^A-Za-z0-9_.:\-\s]/g, '')
        .slice(0, 60) || 'default';
      const durationLabel = String(body.durationLabel || body.limitUptime || '1 Hari')
        .trim()
        .slice(0, 40);
      const limitUptime = String(body.limitUptime || '')
        .trim()
        .replace(/[^0-9a-zA-Z:]/g, '')
        .slice(0, 20);
      const price = Math.max(0, Math.round(Number(body.price) || 0));
      const codeLength = Math.max(4, Math.min(10, Math.floor(Number(body.codeLength) || 6)));
      const passwordMode = body.passwordMode === 'random' ? 'random' : 'same';
      const paymentMethod = String(body.paymentMethod || 'Tunai').trim().slice(0, 40) || 'Tunai';
      const recordAsSale = body.recordAsSale !== false;
      const disabled = Boolean(body.disabled);
      const expireAction: 'isolir' | 'disable' | 'remove' =
        body.expireAction === 'disable' || body.expireAction === 'remove'
          ? body.expireAction
          : 'isolir';
      const isolirProfile = String(body.isolirProfile || '').trim().slice(0, 64);
      const notes = String(body.notes || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 140);
      let expiresAt: string | undefined;
      if (body.expiresAt) {
        const d = new Date(body.expiresAt);
        if (!Number.isNaN(d.getTime())) expiresAt = d.toISOString();
      }

      const rawRouters = getWorkspaceHotspotRouters(ws);
      const requestedRouterId = String(body.routerId || '').trim();
      const selectedRawRouter = requestedRouterId
        ? rawRouters.find((r) => String(r.id || '') === requestedRouterId)
        : rawRouters[0];
      const routerName = selectedRawRouter
        ? String(selectedRawRouter.name || selectedRawRouter.address || 'Router')
        : undefined;
      const routerId = selectedRawRouter ? String(selectedRawRouter.id || '') : undefined;

      const existingNames = new Set(
        (ws.hotspotVouchers as HotspotStoredVoucher[]).map((v) => v.username.toLowerCase())
      );

      const nowIso = new Date().toISOString();
      const sellerName = String(authUser.displayName || authUser.username || authUser.email || 'Admin');
      const batchId = crypto.randomUUID();
      const commentTag = encodeHotspotComment({
        expiresAt,
        expireAction,
        isolirProfile: isolirProfile || undefined,
        notes: notes || undefined,
      });

      const created: HotspotStoredVoucher[] = [];
      let routerSyncedCount = 0;
      let routerStatus: 'connected' | 'offline' | 'unconfigured' = selectedRawRouter
        ? 'offline'
        : 'unconfigured';
      let routerMessage = selectedRawRouter
        ? ''
        : 'Voucher disimpan lokal karena belum ada router MikroTik terkonfigurasi.';
      let routerPushFailed = false;

      for (let i = 0; i < count; i += 1) {
        let username = '';
        for (let attempt = 0; attempt < 25; attempt += 1) {
          const candidate = `${prefix}${generateHotspotRandomCode(codeLength)}`;
          if (!existingNames.has(candidate.toLowerCase())) {
            username = candidate;
            existingNames.add(candidate.toLowerCase());
            break;
          }
        }
        if (!username) {
          username = `${prefix}${generateHotspotRandomCode(codeLength + 2)}`;
        }
        const password =
          passwordMode === 'random' ? generateHotspotRandomCode(Math.max(4, codeLength - 1)) : username;

        let syncedToMikrotik = false;
        if (selectedRawRouter && !routerPushFailed) {
          try {
            await pushHotspotUserToRouter(toRouterCredentials(selectedRawRouter), {
              username,
              password,
              profile,
              limitUptime: limitUptime || undefined,
              comment: commentTag,
              disabled,
            });
            syncedToMikrotik = true;
            routerSyncedCount += 1;
            routerStatus = 'connected';
          } catch (err) {
            routerPushFailed = true;
            routerStatus = 'offline';
            const rawErr = err instanceof Error ? err.message : String(err);
            routerMessage = `Gagal mengirim ke router "${routerName}" (${rawErr.slice(0, 140)}). Voucher tetap tersimpan lokal untuk dicetak/disinkronkan nanti.`;
          }
        }

        created.push({
          id: crypto.randomUUID(),
          routerId,
          routerName,
          username,
          password,
          profile,
          durationLabel,
          limitUptime: limitUptime || undefined,
          price,
          status: disabled ? 'Nonaktif' : 'Aktif',
          prefix: prefix || undefined,
          comment: commentTag,
          notes: notes || undefined,
          disabled,
          expiresAt,
          expireAction,
          isolirProfile: isolirProfile || undefined,
          soldAt: recordAsSale ? nowIso : undefined,
          createdAt: nowIso,
          createdByName: sellerName,
          syncedToMikrotik,
          source: 'generated',
        });
      }

      if (selectedRawRouter && !routerPushFailed) {
        routerMessage = `${routerSyncedCount} voucher berhasil dikirim ke router "${routerName}".`;
      }

      (ws.hotspotVouchers as HotspotStoredVoucher[]).unshift(...created);

      let saleLog: HotspotStoredSale | null = null;
      let transactionEntry: Record<string, unknown> | null = null;
      if (recordAsSale && created.length > 0) {
        const totalAmount = created.length * price;
        const batchLabel =
          created.length === 1
            ? created[0].username
            : `${created[0].username} s/d ${created[created.length - 1].username}`;
        const createdSaleLog: HotspotStoredSale = {
          id: batchId,
          voucherUsernames: created.map((v) => v.username),
          batchLabel,
          profile,
          durationLabel,
          price,
          count: created.length,
          totalAmount,
          paymentMethod,
          soldByName: sellerName || 'Admin',
          soldAt: nowIso,
          routerId,
          routerName,
          syncedToMikrotik: routerSyncedCount === created.length,
          syncedToSupabase: false,
        };
        saleLog = createdSaleLog;
        (ws.hotspotSales as HotspotStoredSale[]).unshift(createdSaleLog);

        transactionEntry = {
          id: batchId,
          customerId: null,
          customerName: `Voucher Hotspot (${created.length}x)`,
          invoiceId: null,
          amount: totalAmount,
          paymentMethod,
          notes: `Voucher Hotspot ${batchLabel} · ${profile} (${durationLabel}) [hotspot|oleh:${sellerName}]`,
          createdAt: nowIso,
          confirmedByName: sellerName,
          collectorRole: userHasRole(authUser, 'admin') || isSuperAdminStored(authUser) ? 'admin' : 'kasir',
        };
        ws.transactions.unshift(transactionEntry);
      }

      touchWorkspaceVersion(ws, nowIso);
      appendUserActivity(authUser, {
        action: `Generate ${created.length} Voucher Hotspot`,
        detail: `Profil ${profile} (${durationLabel}) · Rp ${price.toLocaleString('id-ID')}/pcs · Sinkron MikroTik: ${routerSyncedCount}/${created.length}.`,
        category: 'hotspot',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);

      res.json({
        ok: true,
        vouchers: created,
        saleLog,
        transaction: transactionEntry,
        routerSyncedCount,
        routerStatus,
        routerMessage,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal membuat voucher Hotspot.';
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.post('/api/hotspot/vouchers/disconnect', requireHotspotAccess, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      const ws = appStore.workspaces[effWsId];
      if (!ws) {
        res.status(404).json({ ok: false, error: 'Workspace tidak ditemukan.' });
        return;
      }

      const { routerId, username, activeId } = (req.body || {}) as {
        routerId?: string;
        username?: string;
        activeId?: string;
      };
      const cleanUser = String(username || '').trim();
      if (!cleanUser) {
        res.status(400).json({ ok: false, error: 'Username Hotspot wajib diisi.' });
        return;
      }

      const rawRouters = getWorkspaceHotspotRouters(ws);
      const selectedRawRouter = routerId
        ? rawRouters.find((r) => String(r.id || '') === String(routerId))
        : rawRouters[0];
      if (!selectedRawRouter) {
        res.status(400).json({
          ok: false,
          error: 'Belum ada router MikroTik yang dikonfigurasi untuk memutuskan sesi Hotspot.',
        });
        return;
      }

      await disconnectHotspotSessionFromRouter(
        toRouterCredentials(selectedRawRouter),
        cleanUser,
        activeId
      );

      appendUserActivity(authUser, {
        action: 'Putuskan Sesi Hotspot',
        detail: `User hotspot "${cleanUser}" diputuskan dari router.`,
        category: 'hotspot',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);

      res.json({ ok: true, message: `Sesi Hotspot "${cleanUser}" berhasil diputuskan.` });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memutuskan sesi Hotspot.';
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.delete('/api/hotspot/vouchers/:id', requireHotspotAccess, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      const ws = appStore.workspaces[effWsId];
      if (!ws) {
        res.status(404).json({ ok: false, error: 'Workspace tidak ditemukan.' });
        return;
      }
      if (!Array.isArray(ws.hotspotVouchers)) ws.hotspotVouchers = [];

      const voucherId = String(req.params.id || '').trim();
      const queryRouterId = String(req.query.routerId || '').trim();
      const queryUsername = String(req.query.username || '').trim();

      const storedList = ws.hotspotVouchers as HotspotStoredVoucher[];
      const idx = storedList.findIndex(
        (v) => v.id === voucherId || (queryUsername && v.username.toLowerCase() === queryUsername.toLowerCase())
      );
      const targetUsername = idx >= 0 ? storedList[idx].username : queryUsername;
      const targetRouterId = (idx >= 0 ? storedList[idx].routerId : undefined) || queryRouterId;

      if (!targetUsername) {
        res.status(404).json({ ok: false, error: 'Voucher Hotspot tidak ditemukan.' });
        return;
      }

      const rawRouters = getWorkspaceHotspotRouters(ws);
      const selectedRawRouter = targetRouterId
        ? rawRouters.find((r) => String(r.id || '') === targetRouterId)
        : rawRouters[0];

      let routerRemoved = false;
      let routerWarning = '';
      if (selectedRawRouter) {
        try {
          await removeHotspotUserFromRouter(toRouterCredentials(selectedRawRouter), targetUsername);
          routerRemoved = true;
        } catch (err) {
          const rawErr = err instanceof Error ? err.message : String(err);
          routerWarning = `Voucher dihapus dari daftar lokal, namun router belum merespons (${rawErr.slice(0, 120)}).`;
        }
      }

      if (idx >= 0) {
        storedList.splice(idx, 1);
      }
      touchWorkspaceVersion(ws);
      appendUserActivity(authUser, {
        action: 'Hapus Voucher Hotspot',
        detail: `Voucher "${targetUsername}" dihapus${routerRemoved ? ' dari MikroTik & aplikasi.' : ' dari aplikasi.'}`,
        category: 'hotspot',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);

      res.json({
        ok: true,
        routerRemoved,
        warning: routerWarning || undefined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menghapus voucher Hotspot.';
      res.status(500).json({ ok: false, error: message });
    }
  });

  // Trigger immediate Hotspot expiry/isolir check for current workspace ONLY
  app.post('/api/hotspot/run-expiry-check', requireHotspotAccess, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      const ws = appStore.workspaces[effWsId];
      if (!ws) {
        res.json({
          ok: true,
          checkedCount: 0,
          processedCount: 0,
          skippedOfflineCount: 0,
          results: [],
          message: 'Belum ada data Hotspot di workspace ini.',
        });
        return;
      }
      if (!Array.isArray(ws.hotspotVouchers)) ws.hotspotVouchers = [];

      const rawRouters = getWorkspaceHotspotRouters(ws);
      const nowMs = Date.now();
      let checkedCount = 0;
      let processedCount = 0;
      let skippedOfflineCount = 0;
      const results: Array<{ username: string; result: string; status: string }> = [];

      for (let i = ws.hotspotVouchers.length - 1; i >= 0; i -= 1) {
        const v = ws.hotspotVouchers[i] as HotspotStoredVoucher;
        if (!v?.expiresAt || v.expiredHandledAt) continue;
        const expMs = new Date(v.expiresAt).getTime();
        if (Number.isNaN(expMs) || expMs > nowMs) continue;
        checkedCount += 1;

        const targetRouter = v.routerId
          ? rawRouters.find((r) => String(r.id || '') === v.routerId)
          : rawRouters[0];
        if (!targetRouter) {
          skippedOfflineCount += 1;
          continue;
        }

        try {
          const outcome = await executeHotspotExpiryOnRouter(
            toRouterCredentials(targetRouter),
            v
          );
          const nowIso = new Date().toISOString();
          v.expiredHandledAt = nowIso;
          v.expiredResult = outcome.resultText;
          v.status = outcome.status;
          v.disabled = outcome.disabled;
          if (!outcome.removed && v.expireAction !== 'remove' && outcome.resultText.includes('Dipindah ke profil')) {
            v.isIsolated = true;
          }
          results.push({
            username: v.username,
            result: outcome.resultText,
            status: outcome.status,
          });
          if (outcome.removed) {
            ws.hotspotVouchers.splice(i, 1);
          }
          processedCount += 1;
        } catch {
          skippedOfflineCount += 1;
        }
      }

      if (processedCount > 0) {
        touchWorkspaceVersion(ws);
        appendUserActivity(authUser, {
          action: 'Cek Expired Hotspot Manual',
          detail: `${processedCount} user expired diproses (${skippedOfflineCount} dilewati/offline).`,
          category: 'hotspot',
          deviceLabel: detectDeviceLabel(req),
        });
        saveStore(appStore);
      }

      const message =
        checkedCount === 0
          ? 'Tidak ada user Hotspot yang melewati waktu habis.'
          : processedCount > 0
            ? `${processedCount} dari ${checkedCount} user expired berhasil diproses${skippedOfflineCount > 0 ? ` (${skippedOfflineCount} gagal/offline)` : ''}.`
            : `${checkedCount} user sudah melewati waktu habis, namun router belum terhubung/dikonfigurasi.`;

      res.json({
        ok: true,
        checkedCount,
        processedCount,
        skippedOfflineCount,
        results,
        message,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menjalankan cek expired Hotspot.';
      res.status(500).json({ ok: false, error: message });
    }
  });

  // Extend a single Hotspot user's duration/masa aktif & restore from isolir/disable
  app.post('/api/hotspot/users/extend', requireHotspotAccess, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      if (!appStore.workspaces[effWsId]) {
        appStore.workspaces[effWsId] = createEmptyWorkspace(effWsId, authUser.id);
      }
      const ws = appStore.workspaces[effWsId];
      if (!Array.isArray(ws.hotspotVouchers)) ws.hotspotVouchers = [];
      if (!Array.isArray(ws.hotspotSales)) ws.hotspotSales = [];
      if (!Array.isArray(ws.transactions)) ws.transactions = [];

      const body = (req.body || {}) as {
        id?: string;
        routerId?: string;
        username?: string;
        password?: string;
        profile?: string;
        addHours?: number;
        newExpiresAt?: string;
        durationLabel?: string;
        price?: number;
        paymentMethod?: string;
        recordAsSale?: boolean;
        restoreProfile?: string;
      };

      const cleanUser = String(body.username || '').trim();
      if (!cleanUser) {
        res.status(400).json({ ok: false, error: 'Username Hotspot wajib diisi.' });
        return;
      }

      const storedList = ws.hotspotVouchers as HotspotStoredVoucher[];
      const matchIdx = storedList.findIndex(
        (v) =>
          (body.id && v.id === body.id) ||
          v.username.toLowerCase() === cleanUser.toLowerCase()
      );
      const existing = matchIdx >= 0 ? storedList[matchIdx] : undefined;

      const nowMs = Date.now();
      let nextExpiresIso: string | undefined;
      if (body.newExpiresAt) {
        const d = new Date(body.newExpiresAt);
        if (Number.isNaN(d.getTime())) {
          res.status(400).json({ ok: false, error: 'Format tanggal perpanjangan tidak valid.' });
          return;
        }
        nextExpiresIso = d.toISOString();
      } else {
        const hours = Number(body.addHours);
        if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365) {
          res.status(400).json({ ok: false, error: 'Durasi perpanjangan tidak valid.' });
          return;
        }
        const currentExpMs = existing?.expiresAt ? new Date(existing.expiresAt).getTime() : 0;
        const baseMs = Number.isFinite(currentExpMs) && currentExpMs > nowMs ? currentExpMs : nowMs;
        nextExpiresIso = new Date(baseMs + hours * 3600 * 1000).toISOString();
      }

      const targetProfile =
        String(body.restoreProfile || '').trim() ||
        existing?.previousProfile ||
        String(body.profile || '').trim() ||
        existing?.profile ||
        'default';
      const safeProfile =
        /isolir|expired|habis|suspend/i.test(targetProfile) && existing?.previousProfile
          ? existing.previousProfile
          : targetProfile;
      const expireAction: 'isolir' | 'disable' | 'remove' = existing?.expireAction || 'isolir';
      const isolirProfile = existing?.isolirProfile;
      const notes = existing?.notes;
      const durationLabel =
        String(body.durationLabel || '').trim().slice(0, 40) ||
        existing?.durationLabel ||
        'Perpanjangan';
      const price = Math.max(0, Math.round(Number(body.price ?? existing?.price) || 0));
      const paymentMethod = String(body.paymentMethod || 'Tunai').trim().slice(0, 40) || 'Tunai';

      const comment = encodeHotspotComment({
        expiresAt: nextExpiresIso,
        expireAction,
        isolirProfile,
        notes,
      });

      const rawRouters = getWorkspaceHotspotRouters(ws);
      const targetRouterId = String(body.routerId || existing?.routerId || '').trim();
      const selectedRawRouter = targetRouterId
        ? rawRouters.find((r) => String(r.id || '') === targetRouterId)
        : rawRouters[0];
      const routerName = selectedRawRouter
        ? String(selectedRawRouter.name || selectedRawRouter.address || 'Router')
        : undefined;

      let syncedToMikrotik = false;
      let routerStatus: 'connected' | 'offline' | 'unconfigured' = selectedRawRouter
        ? 'offline'
        : 'unconfigured';
      let routerMessage = selectedRawRouter
        ? ''
        : 'Perpanjangan disimpan lokal karena belum ada router MikroTik terkonfigurasi.';

      if (selectedRawRouter) {
        try {
          await upsertHotspotUserOnRouter(toRouterCredentials(selectedRawRouter), {
            originalUsername: cleanUser,
            username: cleanUser,
            password: body.password || existing?.password || '',
            profile: safeProfile,
            limitUptime: existing?.limitUptime,
            comment,
            disabled: false,
          });
          syncedToMikrotik = true;
          routerStatus = 'connected';
          routerMessage = `User "${cleanUser}" diperpanjang dan aktif di router "${routerName}".`;
        } catch (err) {
          const rawErr = err instanceof Error ? err.message : String(err);
          routerMessage = `Perpanjangan disimpan lokal, namun gagal sinkron ke router "${routerName}": ${rawErr.slice(0, 140)}`;
        }
      }

      const nowIso = new Date().toISOString();
      const sellerName = String(authUser.displayName || authUser.username || authUser.email || 'Admin');
      const updatedVoucher: HotspotStoredVoucher = {
        ...(existing || {
          id: body.id && !body.id.startsWith('mt-') ? body.id : crypto.randomUUID(),
          username: cleanUser,
          password: body.password || cleanUser,
          durationLabel,
          createdAt: nowIso,
          createdByName: sellerName,
          source: 'mikrotik' as const,
        }),
        routerId: selectedRawRouter ? String(selectedRawRouter.id || '') : existing?.routerId,
        routerName: routerName || existing?.routerName,
        username: cleanUser,
        profile: safeProfile,
        previousProfile: undefined,
        durationLabel,
        price,
        status: existing?.status === 'Online' ? 'Online' : 'Aktif',
        disabled: false,
        isIsolated: false,
        comment,
        expiresAt: nextExpiresIso,
        expireAction,
        isolirProfile,
        expiredHandledAt: undefined,
        expiredResult: undefined,
        syncedToMikrotik,
      };

      if (matchIdx >= 0) {
        storedList[matchIdx] = updatedVoucher;
      } else {
        storedList.unshift(updatedVoucher);
      }

      let saleLog: HotspotStoredSale | null = null;
      let transactionEntry: Record<string, unknown> | null = null;
      if (body.recordAsSale && price > 0) {
        const saleId = crypto.randomUUID();
        const createdSale: HotspotStoredSale = {
          id: saleId,
          voucherUsernames: [cleanUser],
          batchLabel: `Perpanjang ${cleanUser}`,
          profile: safeProfile,
          durationLabel,
          price,
          count: 1,
          totalAmount: price,
          paymentMethod,
          soldByName: sellerName,
          soldAt: nowIso,
          routerId: updatedVoucher.routerId,
          routerName: updatedVoucher.routerName,
          syncedToMikrotik,
          syncedToSupabase: false,
        };
        saleLog = createdSale;
        (ws.hotspotSales as HotspotStoredSale[]).unshift(createdSale);
        transactionEntry = {
          id: saleId,
          customerId: null,
          customerName: `Perpanjang Hotspot (${cleanUser})`,
          invoiceId: null,
          amount: price,
          paymentMethod,
          notes: `Perpanjang Hotspot ${cleanUser} · ${safeProfile} (${durationLabel}) [hotspot|oleh:${sellerName}]`,
          createdAt: nowIso,
          confirmedByName: sellerName,
          collectorRole: userHasRole(authUser, 'admin') || isSuperAdminStored(authUser) ? 'admin' : 'kasir',
        };
        ws.transactions.unshift(transactionEntry);
      }

      touchWorkspaceVersion(ws, nowIso);
      appendUserActivity(authUser, {
        action: 'Perpanjang User Hotspot',
        detail: `User "${cleanUser}" diperpanjang hingga ${nextExpiresIso.slice(0, 16)} (${safeProfile}).`,
        category: 'hotspot',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);

      res.json({
        ok: true,
        voucher: updatedVoucher,
        saleLog,
        transaction: transactionEntry,
        routerStatus,
        routerMessage,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memperpanjang user Hotspot.';
      res.status(500).json({ ok: false, error: message });
    }
  });

  // Immediately isolate a single Hotspot user (move to isolir profile or disable + disconnect active session)
  app.post('/api/hotspot/users/isolate', requireHotspotAccess, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      if (!appStore.workspaces[effWsId]) {
        appStore.workspaces[effWsId] = createEmptyWorkspace(effWsId, authUser.id);
      }
      const ws = appStore.workspaces[effWsId];
      if (!Array.isArray(ws.hotspotVouchers)) ws.hotspotVouchers = [];

      const body = (req.body || {}) as {
        id?: string;
        routerId?: string;
        username?: string;
        profile?: string;
        isolirProfile?: string;
      };
      const cleanUser = String(body.username || '').trim();
      if (!cleanUser) {
        res.status(400).json({ ok: false, error: 'Username Hotspot wajib diisi.' });
        return;
      }

      const storedList = ws.hotspotVouchers as HotspotStoredVoucher[];
      const matchIdx = storedList.findIndex(
        (v) =>
          (body.id && v.id === body.id) ||
          v.username.toLowerCase() === cleanUser.toLowerCase()
      );
      const existing = matchIdx >= 0 ? storedList[matchIdx] : undefined;

      const rawRouters = getWorkspaceHotspotRouters(ws);
      const targetRouterId = String(body.routerId || existing?.routerId || '').trim();
      const selectedRawRouter = targetRouterId
        ? rawRouters.find((r) => String(r.id || '') === targetRouterId)
        : rawRouters[0];
      if (!selectedRawRouter) {
        res.status(400).json({
          ok: false,
          error: 'Belum ada router MikroTik yang dikonfigurasi untuk mengisolir user Hotspot.',
        });
        return;
      }

      const currentProf = String(body.profile || existing?.profile || 'default').trim();
      const previousProfile =
        /isolir|expired|habis|suspend/i.test(currentProf)
          ? existing?.previousProfile
          : currentProf;

      const isoTarget: HotspotStoredVoucher = {
        ...(existing || {
          id: body.id && !body.id.startsWith('mt-') ? body.id : crypto.randomUUID(),
          username: cleanUser,
          password: cleanUser,
          profile: currentProf,
          durationLabel: 'Unlimited',
          price: 0,
          status: 'Aktif' as const,
          createdAt: new Date().toISOString(),
          syncedToMikrotik: true,
          source: 'mikrotik' as const,
        }),
        expireAction: 'isolir',
        isolirProfile: String(body.isolirProfile || existing?.isolirProfile || '').trim() || undefined,
      };

      const outcome = await executeHotspotExpiryOnRouter(
        toRouterCredentials(selectedRawRouter),
        isoTarget
      );

      const movedMatch = outcome.resultText.match(/Dipindah ke profil\s+(.+?)\s+&/i);
      const appliedIsolirProfile = movedMatch ? movedMatch[1].trim() : '';

      const nowIso = new Date().toISOString();
      const updatedVoucher: HotspotStoredVoucher = {
        ...isoTarget,
        routerId: String(selectedRawRouter.id || ''),
        routerName: String(selectedRawRouter.name || selectedRawRouter.address || 'Router'),
        previousProfile,
        profile: appliedIsolirProfile || isoTarget.profile,
        status: outcome.status,
        disabled: outcome.disabled,
        isIsolated: true,
        expiredHandledAt: nowIso,
        expiredResult: outcome.resultText,
        syncedToMikrotik: true,
      };

      if (matchIdx >= 0) {
        storedList[matchIdx] = updatedVoucher;
      } else {
        storedList.unshift(updatedVoucher);
      }

      touchWorkspaceVersion(ws, nowIso);
      appendUserActivity(authUser, {
        action: 'Isolir User Hotspot',
        detail: `User "${cleanUser}" diisolir: ${outcome.resultText}.`,
        category: 'hotspot',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);

      res.json({
        ok: true,
        voucher: updatedVoucher,
        routerStatus: 'connected',
        routerMessage: `User "${cleanUser}": ${outcome.resultText}.`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengisolir user Hotspot di MikroTik.';
      res.status(502).json({ ok: false, error: message });
    }
  });

  // Toggle disabled/enabled status for a single Hotspot user on MikroTik
  app.post('/api/hotspot/users/toggle-disabled', requireHotspotAccess, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      if (!appStore.workspaces[effWsId]) {
        appStore.workspaces[effWsId] = createEmptyWorkspace(effWsId, authUser.id);
      }
      const ws = appStore.workspaces[effWsId];
      if (!Array.isArray(ws.hotspotVouchers)) ws.hotspotVouchers = [];

      const body = (req.body || {}) as {
        id?: string;
        routerId?: string;
        username?: string;
        password?: string;
        profile?: string;
        disabled?: boolean;
      };
      const cleanUser = String(body.username || '').trim();
      if (!cleanUser) {
        res.status(400).json({ ok: false, error: 'Username Hotspot wajib diisi.' });
        return;
      }
      const nextDisabled = Boolean(body.disabled);

      const storedList = ws.hotspotVouchers as HotspotStoredVoucher[];
      const matchIdx = storedList.findIndex(
        (v) =>
          (body.id && v.id === body.id) ||
          v.username.toLowerCase() === cleanUser.toLowerCase()
      );
      const existing = matchIdx >= 0 ? storedList[matchIdx] : undefined;

      const rawRouters = getWorkspaceHotspotRouters(ws);
      const targetRouterId = String(body.routerId || existing?.routerId || '').trim();
      const selectedRawRouter = targetRouterId
        ? rawRouters.find((r) => String(r.id || '') === targetRouterId)
        : rawRouters[0];
      if (!selectedRawRouter) {
        res.status(400).json({
          ok: false,
          error: 'Belum ada router MikroTik yang dikonfigurasi untuk mengubah status user.',
        });
        return;
      }

      const targetProfile = nextDisabled
        ? String(body.profile || existing?.profile || 'default')
        : existing?.previousProfile || String(body.profile || existing?.profile || 'default');

      const comment = encodeHotspotComment({
        expiresAt: existing?.expiresAt,
        expireAction: existing?.expireAction,
        isolirProfile: existing?.isolirProfile,
        notes: existing?.notes,
      });

      await upsertHotspotUserOnRouter(toRouterCredentials(selectedRawRouter), {
        originalUsername: cleanUser,
        username: cleanUser,
        password: body.password || existing?.password || '',
        profile: targetProfile,
        limitUptime: existing?.limitUptime,
        comment,
        disabled: nextDisabled,
      });

      const nowIso = new Date().toISOString();
      const updatedVoucher: HotspotStoredVoucher = {
        ...(existing || {
          id: body.id && !body.id.startsWith('mt-') ? body.id : crypto.randomUUID(),
          username: cleanUser,
          password: body.password || cleanUser,
          durationLabel: 'Unlimited',
          price: 0,
          createdAt: nowIso,
          source: 'mikrotik' as const,
        }),
        routerId: String(selectedRawRouter.id || ''),
        routerName: String(selectedRawRouter.name || selectedRawRouter.address || 'Router'),
        profile: targetProfile,
        previousProfile: nextDisabled ? existing?.previousProfile : undefined,
        disabled: nextDisabled,
        isIsolated: nextDisabled ? existing?.isIsolated : false,
        status: nextDisabled ? 'Nonaktif' : 'Aktif',
        expiredHandledAt: nextDisabled ? existing?.expiredHandledAt : undefined,
        expiredResult: nextDisabled ? existing?.expiredResult : undefined,
        syncedToMikrotik: true,
      };

      if (matchIdx >= 0) {
        storedList[matchIdx] = updatedVoucher;
      } else {
        storedList.unshift(updatedVoucher);
      }

      touchWorkspaceVersion(ws, nowIso);
      appendUserActivity(authUser, {
        action: nextDisabled ? 'Nonaktifkan User Hotspot' : 'Aktifkan User Hotspot',
        detail: `User "${cleanUser}" ${nextDisabled ? 'dinonaktifkan & sesi diputus' : 'diaktifkan kembali'}.`,
        category: 'hotspot',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);

      res.json({
        ok: true,
        voucher: updatedVoucher,
        routerStatus: 'connected',
        routerMessage: nextDisabled
          ? `User "${cleanUser}" berhasil dinonaktifkan dan sesi aktif diputus.`
          : `User "${cleanUser}" berhasil diaktifkan kembali.`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengubah status user Hotspot.';
      res.status(502).json({ ok: false, error: message });
    }
  });

  // Ensure a persistent opaque portal token exists for a Hotspot user
  app.post('/api/hotspot/users/portal-link', requireHotspotAccess, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      if (!appStore.workspaces[effWsId]) {
        appStore.workspaces[effWsId] = createEmptyWorkspace(effWsId, authUser.id);
      }
      const ws = appStore.workspaces[effWsId];
      if (!Array.isArray(ws.hotspotVouchers)) ws.hotspotVouchers = [];

      const body = (req.body || {}) as {
        id?: string;
        username?: string;
        profile?: string;
        durationLabel?: string;
        price?: number;
        status?: 'Aktif' | 'Online' | 'Terpakai' | 'Nonaktif';
        expiresAt?: string;
        isIsolated?: boolean;
        customerPhone?: string;
      };
      const cleanUser = String(body.username || '').trim();
      if (!cleanUser) {
        res.status(400).json({ ok: false, error: 'Username Hotspot wajib diisi.' });
        return;
      }

      const storedList = ws.hotspotVouchers as HotspotStoredVoucher[];
      let matchIdx = storedList.findIndex(
        (v) =>
          (body.id && v.id === body.id) ||
          v.username.toLowerCase() === cleanUser.toLowerCase()
      );
      if (matchIdx < 0) {
        const nowIso = new Date().toISOString();
        storedList.unshift({
          id: crypto.randomUUID(),
          username: cleanUser,
          password: '',
          profile: String(body.profile || 'default').slice(0, 64),
          durationLabel: String(body.durationLabel || 'Unlimited').slice(0, 40),
          price: Math.max(0, Math.round(Number(body.price) || 0)),
          status: body.status || 'Aktif',
          expiresAt: body.expiresAt,
          isIsolated: Boolean(body.isIsolated),
          customerPhone: body.customerPhone,
          portalToken: crypto.randomBytes(16).toString('hex'),
          createdAt: nowIso,
          syncedToMikrotik: true,
          source: 'mikrotik',
        });
        matchIdx = 0;
        saveStore(appStore);
      } else if (!storedList[matchIdx].portalToken) {
        storedList[matchIdx].portalToken = crypto.randomBytes(16).toString('hex');
        saveStore(appStore);
      }

      const portalToken = storedList[matchIdx].portalToken as string;
      res.json({
        ok: true,
        portalToken,
        portalPath: `/hotspot-portal/${portalToken}`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal membuat link portal user.';
      res.status(500).json({ ok: false, error: message });
    }
  });

  // Public read-only helpers for tokenized Hotspot User Portal (no passwords, no router creds)
  const escapePortalHtml = (input: unknown): string =>
    String(input ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const findHotspotPortalRecord = (token: string) => {
    const cleanToken = String(token || '').trim();
    if (!/^[a-f0-9]{16,64}$/i.test(cleanToken)) return null;
    for (const ws of Object.values(appStore.workspaces)) {
      if (!Array.isArray(ws.hotspotVouchers)) continue;
      const found = (ws.hotspotVouchers as HotspotStoredVoucher[]).find(
        (v) => v.portalToken && v.portalToken === cleanToken
      );
      if (found) {
        const wsProf = (ws.profile || {}) as Record<string, unknown>;
        const businessName =
          typeof wsProf.businessName === 'string' && wsProf.businessName.trim()
            ? wsProf.businessName.trim()
            : '';
        const adminWa =
          typeof wsProf.adminWa === 'string' ? wsProf.adminWa.replace(/[^0-9]/g, '') : '';
        const logoUrl = sanitizeLogoUrl(wsProf.logoUrl);
        return { voucher: found, businessName, adminWa, logoUrl };
      }
    }
    return null;
  };

  app.get('/hotspot-portal/:token/manifest.json', (req, res) => {
    const record = findHotspotPortalRecord(String(req.params.token || ''));
    if (!record) {
      res.status(404).json({ error: 'Portal tidak ditemukan.' });
      return;
    }
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    const appName = `${record.businessName} - ${record.voucher.username}`.slice(0, 48);
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.json({
      name: appName,
      short_name: record.voucher.username.slice(0, 12),
      description: `Portal status WiFi Hotspot ${record.voucher.username} — ${record.businessName}`,
      start_url: `/hotspot-portal/${encodeURIComponent(String(req.params.token))}${qs}`,
      display: 'standalone',
      background_color: '#0f172a',
      theme_color: '#1d4ed8',
      icons: [
        { src: '/abrizam-billing-icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/abrizam-billing-icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    });
  });

  app.get('/hotspot-portal/:token', (req, res) => {
    const token = String(req.params.token || '').trim();
    const record = findHotspotPortalRecord(token);
    if (!record) {
      res
        .status(404)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .send(
          `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Portal Tidak Ditemukan</title></head><body style="font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;text-align:center"><div><h1 style="font-size:20px;margin-bottom:8px">Link Portal Tidak Ditemukan</h1><p style="font-size:14px;color:#94a3b8">Link mungkin sudah tidak berlaku atau user Hotspot telah dihapus.</p></div></body></html>`
        );
      return;
    }

    const showStatus = req.query.s !== '0';
    const showPrice = req.query.p !== '0';
    const showWa = req.query.w !== '0';
    const qs = `?s=${showStatus ? '1' : '0'}&p=${showPrice ? '1' : '0'}&w=${showWa ? '1' : '0'}`;

    const { voucher, businessName, adminWa, logoUrl } = record;
    const isExpired =
      Boolean(voucher.expiresAt) &&
      !Number.isNaN(new Date(voucher.expiresAt!).getTime()) &&
      new Date(voucher.expiresAt!).getTime() <= Date.now();
    const isIsolated =
      Boolean(voucher.isIsolated) ||
      /isolir|expired|habis|suspend/i.test(voucher.profile || '');

    let statusText = voucher.status === 'Online' ? 'Online' : 'Aktif';
    let badgeBg = '#ecfdf5';
    let badgeColor = '#047857';
    if (voucher.disabled || voucher.status === 'Nonaktif') {
      statusText = 'Nonaktif';
      badgeBg = '#f1f5f9';
      badgeColor = '#475569';
    } else if (isIsolated) {
      statusText = 'Terisolir';
      badgeBg = '#fef2f2';
      badgeColor = '#b91c1c';
    } else if (isExpired) {
      statusText = 'Habis';
      badgeBg = '#fffbeb';
      badgeColor = '#b45309';
    }

    const expiryLabel = voucher.expiresAt
      ? new Date(voucher.expiresAt).toLocaleString('id-ID', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : 'Tanpa batas waktu';
    const priceLabel =
      voucher.price > 0
        ? `Rp ${Number(voucher.price).toLocaleString('id-ID')}`
        : 'Tidak ditetapkan';

    const waNormalized = adminWa.startsWith('0')
      ? `62${adminWa.slice(1)}`
      : adminWa;
    const waText = encodeURIComponent(
      `Halo Admin ${businessName}, saya ingin tanya / perpanjang akun Hotspot *${voucher.username}* (Profil: ${voucher.profile}).`
    );
    const waHref = waNormalized ? `https://wa.me/${waNormalized}?text=${waText}` : '';

    const html = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <meta name="theme-color" content="#1d4ed8" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="${escapePortalHtml(voucher.username)}" />
  <link rel="icon" href="/abrizam-billing-favicon.png" />
  <link rel="apple-touch-icon" href="/abrizam-billing-touch-icon.png" />
  <link rel="manifest" href="/hotspot-portal/${encodeURIComponent(token)}/manifest.json${qs}" />
  <title>${escapePortalHtml(businessName)} — ${escapePortalHtml(voucher.username)}</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;min-height:100vh;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:linear-gradient(155deg,#0f172a 0%,#1e3a8a 52%,#312e81 100%);color:#0f172a;display:flex;align-items:center;justify-content:center;padding:20px}
    .card{width:100%;max-width:390px;background:#fff;border-radius:24px;overflow:hidden;box-shadow:0 24px 60px rgba(2,6,23,.45)}
    .head{padding:26px 22px 20px;text-align:center;background:linear-gradient(135deg,#0f172a 0%,#1d4ed8 100%);color:#fff}
    .logo{width:64px;height:64px;border-radius:18px;background:#fff;padding:8px;margin:0 auto 12px;box-shadow:0 8px 20px rgba(0,0,0,.2)}
    .logo img{width:100%;height:100%;object-fit:contain;display:block}
    .biz{font-size:13px;opacity:.88;margin:0 0 4px;font-weight:600;letter-spacing:.3px}
    .user{font-size:22px;font-weight:800;margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
    .body{padding:20px}
    .row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 14px;border-radius:14px;background:#f8fafc;border:1px solid #e2e8f0;margin-bottom:10px;font-size:13px}
    .label{color:#64748b;font-weight:600}
    .val{color:#0f172a;font-weight:700;text-align:right}
    .badge{display:inline-flex;align-items:center;gap:6px;padding:5px 12px;border-radius:999px;font-size:12px;font-weight:800;background:${badgeBg};color:${badgeColor}}
    .btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:46px;border-radius:14px;text-decoration:none;font-size:14px;font-weight:700;margin-top:12px}
    .btn-wa{background:linear-gradient(135deg,#16a34a,#15803d);color:#fff}
    .hint{margin:14px 0 0;text-align:center;font-size:11px;color:#64748b;line-height:1.5}
  </style>
</head>
<body>
  <main class="card">
    <div class="head">
      ${logoUrl ? `<div class="logo"><img src="${escapePortalHtml(logoUrl)}" alt="${escapePortalHtml(businessName)}" /></div>` : ''}
      ${businessName ? `<p class="biz">${escapePortalHtml(businessName)}</p>` : ''}
      <h1 class="user">${escapePortalHtml(voucher.username)}</h1>
    </div>
    <div class="body">
      ${showStatus ? `
      <div class="row"><span class="label">Status</span><span class="badge">${escapePortalHtml(statusText)}</span></div>
      <div class="row"><span class="label">Masa Aktif s/d</span><span class="val">${escapePortalHtml(expiryLabel)}</span></div>` : ''}
      ${showPrice ? `
      <div class="row"><span class="label">Profil / Paket</span><span class="val">${escapePortalHtml(voucher.profile)}</span></div>
      <div class="row"><span class="label">Durasi</span><span class="val">${escapePortalHtml(voucher.durationLabel || '-')}</span></div>
      <div class="row"><span class="label">Harga</span><span class="val">${escapePortalHtml(priceLabel)}</span></div>` : ''}
      ${showWa && waHref ? `<a class="btn btn-wa" href="${escapePortalHtml(waHref)}" target="_blank" rel="noopener noreferrer">Hubungi Admin via WhatsApp</a>` : ''}
      <p class="hint">Simpan halaman ini ke Layar Utama (Add to Home Screen) agar mudah memantau status WiFi Anda kapan saja.</p>
    </div>
  </main>
</body>
</html>`;

    res
      .status(200)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('Referrer-Policy', 'no-referrer')
      .send(html);
  });

  /* ---------- REAL-TIME CUSTOMER USAGE & OLT MONITORING / CONTROL ---------- */

  app.post('/api/mikrotik/customer-usage', requireAuth, async (req, res) => {
    try {
      const { router, pppoeUsername } = req.body as {
        router?: RouterCredentials;
        pppoeUsername?: string;
      };
      const cleanName = String(pppoeUsername || '').trim();
      if ((!router?.address && !router?.host) || !router?.username || !cleanName) {
        res.status(400).json({
          ok: false,
          error: 'Data router dan username PPPoE pelanggan wajib diisi.',
        });
        return;
      }
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const resolvedRouter = resolveStoredRouterCredentials(
        authUser,
        router as RouterCredentials & { id?: string }
      );
      const effWsId = resolveEffectiveWorkspaceId(authUser);
      const usage = await fetchMikrotikSingleCustomerUsage(resolvedRouter, cleanName, effWsId);
      if (!usage) {
        res.status(404).json({ ok: false, error: 'Data pemakaian pelanggan tidak ditemukan.' });
        return;
      }
      res.json({ ok: true, pppoeUsername: cleanName, usage });
    } catch (err) {
      const typed = err as MikrotikDiagnosticError;
      res.status(502).json({
        ok: false,
        error: typed.message || 'Gagal membaca trafik real-time pelanggan dari MikroTik.',
        httpStatus: typed.httpStatus ?? 502,
        diagnostics: typed.diagnostics,
      });
    }
  });

  interface OltConnectionInput {
    id?: string;
    name?: string;
    vendor?: string;
    host?: string;
    port?: number;
    mode?: 'http' | 'https' | 'telnet';
    accessType?: 'direct' | 'vpn-remote' | 'vpn-mikrotik';
    vpnType?: string;
    vpnRouterId?: string;
    localHost?: string;
    localPort?: number;
    wanForwardPort?: number;
    username?: string;
    password?: string;
  }

  function runTelnetCommandBatch(
    host: string,
    port: number,
    username: string,
    password: string,
    commands: string[],
    timeoutMs = 7000
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const sock = net.connect({ host, port });
      let buffer = '';
      let sentUser = false;
      let sentPass = false;
      let cmdIdx = 0;
      let done = false;

      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        sock.destroy();
        if (err) reject(err);
        else resolve(buffer);
      };

      const timer = setTimeout(() => {
        finish(
          buffer.trim().length > 0
            ? undefined
            : new Error(`Timeout membaca respons CLI Telnet dari OLT ${host}:${port}`)
        );
      }, timeoutMs);

      sock.on('data', (chunk: Buffer) => {
        // Strip telnet IAC negotiation bytes (255 x y)
        const cleanBytes: number[] = [];
        for (let i = 0; i < chunk.length; i++) {
          if (chunk[i] === 0xff && i + 2 < chunk.length) {
            i += 2;
            continue;
          }
          cleanBytes.push(chunk[i]);
        }
        const text = Buffer.from(cleanBytes).toString('utf8');
        buffer += text;

        const lowerTail = buffer.slice(-240).toLowerCase();
        if (!sentUser && /(username|login|user)\s*[:>]/i.test(lowerTail)) {
          sentUser = true;
          sock.write(`${username}\r\n`);
          return;
        }
        if (sentUser && !sentPass && /password\s*[:>]/i.test(lowerTail)) {
          sentPass = true;
          sock.write(`${password}\r\n`);
          return;
        }
        if (/authentication failed|login incorrect|bad password|invalid password/i.test(lowerTail)) {
          finish(new Error('Username atau password OLT Telnet ditolak perangkat.'));
          return;
        }
        if (sentPass && /[>#\$]\s*$/.test(buffer.trimEnd())) {
          if (cmdIdx < commands.length) {
            const nextCmd = commands[cmdIdx++];
            sock.write(`${nextCmd}\r\n`);
          } else {
            finish();
          }
        }
      });

      sock.on('error', (err) => finish(err instanceof Error ? err : new Error(String(err))));
      sock.on('close', () => finish());
    });
  }

  function parseOltHostAndPort(
    hostInput: string,
    portInput?: number,
    modeInput?: string
  ): { host: string; port: number; mode: 'http' | 'https' | 'telnet' } {
    const rawTrimmed = String(hostInput || '').trim();
    let inferredMode: 'http' | 'https' | 'telnet' =
      modeInput === 'https' ? 'https' : modeInput === 'telnet' ? 'telnet' : 'http';
    if (/^https:\/\//i.test(rawTrimmed)) {
      inferredMode = 'https';
    } else if (/^http:\/\//i.test(rawTrimmed) && modeInput !== 'telnet') {
      inferredMode = 'http';
    }

    const stripped = rawTrimmed.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
    const hostPortMatch = stripped.match(/^([^:]+):(\d+)$/);
    const cleanHost = (hostPortMatch ? hostPortMatch[1] : stripped).trim();
    const explicitPort = Number(portInput);
    const urlPort = hostPortMatch ? Number(hostPortMatch[2]) : 0;
    const portNum =
      (Number.isInteger(explicitPort) && explicitPort > 0 ? explicitPort : 0) ||
      (Number.isInteger(urlPort) && urlPort > 0 ? urlPort : 0) ||
      (inferredMode === 'https' ? 443 : inferredMode === 'telnet' ? 23 : 80);

    return {
      host: cleanHost,
      port: portNum,
      mode: inferredMode,
    };
  }

  function resolveStoredOltPassword(authUser: StoredUser, olt?: OltConnectionInput): string {
    if (olt?.password && olt.password.length > 0) {
      return olt.password;
    }
    const effWsId = resolveEffectiveWorkspaceId(authUser);
    const ws = appStore.workspaces[effWsId];
    const storedList = Array.isArray(ws?.oltDevices)
      ? (ws.oltDevices as Array<Record<string, unknown>>)
      : [];
    if (storedList.length === 0 || !olt) return '';
    const byId = olt.id
      ? storedList.find((item) => String(item.id || '') === String(olt.id))
      : undefined;
    if (byId && typeof byId.password === 'string' && byId.password.length > 0) {
      return byId.password;
    }
    const reqTarget = parseOltHostAndPort(olt.host || '', olt.port, olt.mode);
    const byTarget = storedList.find((item) => {
      const itemTarget = parseOltHostAndPort(
        String(item.host || ''),
        Number(item.port) || undefined,
        String(item.mode || 'http')
      );
      return (
        itemTarget.host.toLowerCase() === reqTarget.host.toLowerCase() &&
        itemTarget.port === reqTarget.port &&
        String(item.username || '').trim() === String(olt.username || '').trim()
      );
    });
    return byTarget && typeof byTarget.password === 'string' ? byTarget.password : '';
  }

  function formatOltConnectionFailureMessage(
    rawMessage: string,
    host: string,
    port: number,
    mode: string
  ): string {
    if (/ECONNREFUSED/i.test(rawMessage)) {
      return `Koneksi ke ${host}:${port} ditolak (port tertutup atau port forward VPN belum aktif).`;
    }
    if (/ETIMEDOUT|Timeout/i.test(rawMessage)) {
      return `Timeout menghubungi ${host}:${port}. Pastikan tunnel VPN aktif & perangkat OLT bisa dijangkau.`;
    }
    if (/ENOTFOUND|EAI_AGAIN/i.test(rawMessage)) {
      return `Host/DDNS "${host}" tidak ditemukan. Periksa alamat DDNS atau IP OLT.`;
    }
    if (/ECONNRESET|socket hang up/i.test(rawMessage)) {
      return `Koneksi ke ${host}:${port} terputus saat handshake (${mode.toUpperCase()}). Periksa protokol HTTP/HTTPS atau port.`;
    }
    return rawMessage;
  }

  interface OltHttpResponse {
    status: number;
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }

  function httpRequestOlt(
    host: string,
    port: number,
    useHttps: boolean,
    pathUrl: string,
    options?: {
      method?: 'GET' | 'POST';
      headers?: Record<string, string>;
      body?: string;
      timeoutMs?: number;
      redirectsLeft?: number;
    }
  ): Promise<OltHttpResponse> {
    const method = options?.method || 'GET';
    const timeoutMs = options?.timeoutMs ?? 8000;
    const redirectsLeft = options?.redirectsLeft ?? 1;
    return new Promise((resolve, reject) => {
      const transport = useHttps ? https : http;
      const reqHeaders: Record<string, string> = {
        Accept: 'application/json, text/plain, text/html, */*',
        'User-Agent': 'AbrizamBilling-OLT/1.0',
        ...(options?.headers || {}),
      };
      if (options?.body !== undefined && !reqHeaders['Content-Length']) {
        reqHeaders['Content-Length'] = String(Buffer.byteLength(options.body, 'utf8'));
      }
      const req = transport.request(
        {
          host,
          port,
          path: pathUrl,
          method,
          headers: reqHeaders,
          timeout: timeoutMs,
          ...(useHttps ? { rejectUnauthorized: false } : {}),
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const loc = res.headers.location;
          if (
            redirectsLeft > 0 &&
            method === 'GET' &&
            (status === 301 || status === 302 || status === 307 || status === 308) &&
            loc &&
            loc.startsWith('/')
          ) {
            res.resume();
            httpRequestOlt(host, port, useHttps, loc, {
              ...options,
              redirectsLeft: redirectsLeft - 1,
            })
              .then(resolve)
              .catch(reject);
            return;
          }
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            resolve({
              status,
              headers: res.headers as Record<string, string | string[] | undefined>,
              body: Buffer.concat(chunks).toString('utf8'),
            });
          });
        }
      );
      req.on('timeout', () => req.destroy(new Error(`Timeout OLT HTTP ke ${host}:${port}`)));
      req.on('error', (err) => reject(err));
      if (options?.body !== undefined) {
        req.write(options.body);
      }
      req.end();
    });
  }

  function fetchOltHttpEndpoint(
    host: string,
    port: number,
    useHttps: boolean,
    pathUrl: string,
    username: string,
    password: string,
    redirectsLeft = 1
  ): Promise<{ status: number; body: string }> {
    const auth = Buffer.from(`${username}:${password ?? ''}`).toString('base64');
    return httpRequestOlt(host, port, useHttps, pathUrl, {
      method: 'GET',
      headers: {
        Authorization: `Basic ${auth}`,
      },
      redirectsLeft,
      timeoutMs: 7500,
    }).then((r) => ({ status: r.status, body: r.body }));
  }

  function safeParseJsonRecord(raw: string): Record<string, unknown> | null {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore non-JSON
    }
    return null;
  }

  function parseOpticNumber(raw: unknown): number | null {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) && raw > -99 && raw < 99 ? Math.round(raw * 100) / 100 : null;
    }
    if (typeof raw !== 'string') return null;
    const cleaned = raw.trim().replace(/dBm/gi, '').replace(/°?C/gi, '').trim();
    if (!cleaned || cleaned === '-' || cleaned === '--' || /^n\/?a$/i.test(cleaned)) {
      return null;
    }
    const num = Number(cleaned);
    return Number.isFinite(num) && num > -99 && num < 99 ? Math.round(num * 100) / 100 : null;
  }

  function parseNullableInt(raw: unknown): number | null {
    if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : null;
    if (typeof raw !== 'string') return null;
    const m = raw.trim().match(/-?\d+/);
    return m ? Number(m[0]) : null;
  }

  function normalizeHsgqTimestamp(raw: unknown): string | undefined {
    const s = String(raw ?? '').trim();
    if (
      !s ||
      s === '-' ||
      s === '--' ||
      s === '0' ||
      s.startsWith('0000-00-00') ||
      s.startsWith('1970-01-01')
    ) {
      return undefined;
    }
    return s;
  }

  function mapHsgqOfflineReason(raw: unknown): 'LOS' | 'Power Off' | 'Dying Gasp' | 'Offline' | '-' {
    const lower = String(raw ?? '').trim().toLowerCase();
    if (!lower || lower === '-' || lower === '--' || lower === 'none' || lower === 'normal') {
      return 'Offline';
    }
    if (lower.includes('dying') || lower.includes('gasp')) return 'Dying Gasp';
    if (
      lower.includes('power') ||
      lower.includes('mati listrik') ||
      lower.includes('daya mati') ||
      lower === 'pd'
    ) {
      return 'Power Off';
    }
    if (
      lower.includes('los') ||
      lower.includes('lofi') ||
      lower.includes('loss of signal') ||
      lower.includes('signal loss') ||
      /\bsf\b/.test(lower)
    ) {
      return 'LOS';
    }
    return 'Offline';
  }

  interface HsgqAuthSession {
    token: string;
    cookieHeader: string;
    model?: string;
    isHsgqDevice: boolean;
  }

  async function loginHsgqWebSession(
    host: string,
    port: number,
    useHttps: boolean,
    username: string,
    password: string
  ): Promise<HsgqAuthSession> {
    let detectedModel = '';
    const customResp = await httpRequestOlt(host, port, useHttps, '/system_custom', {
      method: 'GET',
      timeoutMs: 6500,
    }).catch(() => null);
    if (customResp && customResp.status >= 200 && customResp.status < 300) {
      const customJson = safeParseJsonRecord(customResp.body);
      const customData =
        customJson && customJson.data && typeof customJson.data === 'object'
          ? (customJson.data as Record<string, unknown>)
          : null;
      if (customData && typeof customData.product_name === 'string') {
        detectedModel = customData.product_name;
      }
    }

    const md5Key = crypto
      .createHash('md5')
      .update(`${username}:${password ?? ''}`)
      .digest('hex');
    const b64Value = Buffer.from(password ?? '', 'utf8').toString('base64');
    const loginBody = JSON.stringify({
      method: 'set',
      param: {
        name: username,
        key: md5Key,
        value: b64Value,
        captcha_v: '',
        captcha_f: '',
      },
    });

    const loginResp = await httpRequestOlt(host, port, useHttps, '/userlogin?form=login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json;charset=UTF-8',
      },
      body: loginBody,
      timeoutMs: 8000,
    });

    if (loginResp.status === 401 || loginResp.status === 403) {
      const err = new Error(
        `Autentikasi OLT ditolak (HTTP ${loginResp.status}). Periksa username & password OLT.`
      ) as Error & { httpStatus?: number; responsePreview?: string };
      err.httpStatus = loginResp.status;
      err.responsePreview = loginResp.body.slice(0, 300);
      throw err;
    }

    const loginJson = safeParseJsonRecord(loginResp.body);
    if (!loginJson) {
      const previewLower = loginResp.body.slice(0, 200).toLowerCase();
      const errMsg = previewLower.includes('<html')
        ? `Perangkat merespons halaman web HTML (HTTP ${loginResp.status}) pada /userlogin?form=login, bukan API JSON HSGQ.`
        : `Respons login OLT tidak dikenali (HTTP ${loginResp.status}).`;
      const err = new Error(errMsg) as Error & { httpStatus?: number; responsePreview?: string };
      err.httpStatus = loginResp.status || 502;
      err.responsePreview = loginResp.body.slice(0, 300);
      throw err;
    }

    if (Number(loginJson.code) !== 1) {
      const rawMsg = String(loginJson.message || loginJson.msg || 'Login gagal');
      const isAuthErr = /pass|user|pwd|auth|login|incorrect|invalid|wrong|fail/i.test(rawMsg);
      const isCaptchaErr = /captcha|code/i.test(rawMsg);
      const friendly = isCaptchaErr
        ? `Login OLT membutuhkan verifikasi captcha pada web OLT (${rawMsg}).`
        : isAuthErr
        ? `Username atau password OLT salah (${rawMsg}).`
        : `Login OLT ditolak perangkat (${rawMsg}).`;
      const err = new Error(friendly) as Error & { httpStatus?: number; responsePreview?: string };
      err.httpStatus = isAuthErr ? 401 : 502;
      err.responsePreview = loginResp.body.slice(0, 300);
      throw err;
    }

    const rawXToken = loginResp.headers['x-token'];
    const token = Array.isArray(rawXToken) ? rawXToken[0] || '' : String(rawXToken || '');
    const rawSetCookie = loginResp.headers['set-cookie'];
    const cookieHeader = Array.isArray(rawSetCookie)
      ? rawSetCookie.map((c) => c.split(';')[0]).join('; ')
      : typeof rawSetCookie === 'string'
      ? rawSetCookie.split(';')[0]
      : '';

    if (!token && !cookieHeader) {
      const err = new Error(
        'Login OLT diterima namun token sesi (X-Token) tidak dikirim oleh perangkat.'
      ) as Error & { httpStatus?: number; responsePreview?: string };
      err.httpStatus = 502;
      err.responsePreview = loginResp.body.slice(0, 300);
      throw err;
    }

    return {
      token,
      cookieHeader,
      model: detectedModel || undefined,
      isHsgqDevice: true,
    };
  }

  async function logoutHsgqWebSession(
    host: string,
    port: number,
    useHttps: boolean,
    username: string,
    session: HsgqAuthSession
  ) {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json;charset=UTF-8',
      };
      if (session.token) headers['X-Token'] = session.token;
      if (session.cookieHeader) headers.Cookie = session.cookieHeader;
      await httpRequestOlt(host, port, useHttps, '/userlogin?form=logout', {
        method: 'POST',
        headers,
        body: JSON.stringify({ method: 'set', param: { name: username } }),
        timeoutMs: 3000,
      });
    } catch {
      // Ignore logout cleanup failure
    }
  }

  async function fetchHsgqJsonEndpoint(
    host: string,
    port: number,
    useHttps: boolean,
    pathUrl: string,
    session: HsgqAuthSession
  ): Promise<Record<string, unknown> | null> {
    const headers: Record<string, string> = {};
    if (session.token) headers['X-Token'] = session.token;
    if (session.cookieHeader) headers.Cookie = session.cookieHeader;
    const resp = await httpRequestOlt(host, port, useHttps, pathUrl, {
      method: 'GET',
      headers,
      timeoutMs: 7500,
    }).catch(() => null);
    if (!resp || resp.status < 200 || resp.status >= 300) return null;
    const parsed = safeParseJsonRecord(resp.body);
    if (!parsed) return null;
    if (parsed.code !== undefined && Number(parsed.code) !== 1) return null;
    return parsed;
  }

  async function connectHsgqWebOlt(
    host: string,
    port: number,
    useHttps: boolean,
    username: string,
    password: string,
    options?: { testOnly?: boolean }
  ) {
    const session = await loginHsgqWebSession(host, port, useHttps, username, password);
    try {
      const [sysResp, cpuResp] = await Promise.all([
        fetchHsgqJsonEndpoint(host, port, useHttps, '/board?info=system', session),
        fetchHsgqJsonEndpoint(host, port, useHttps, '/board?info=cpu', session),
      ]);

      const sysData =
        sysResp && sysResp.data && typeof sysResp.data === 'object'
          ? (sysResp.data as Record<string, unknown>)
          : {};
      const cpuData =
        cpuResp && cpuResp.data && typeof cpuResp.data === 'object'
          ? (cpuResp.data as Record<string, unknown>)
          : {};

      const model =
        String(
          sysData.product_name ||
            sysData.dev_type ||
            sysData.device_type ||
            sysData.model ||
            session.model ||
            'HSGQ OLT'
        ).trim() || 'HSGQ OLT';
      const ponPortCountHint = Math.max(
        0,
        Math.min(16, Number(sysData.ponports || sysData.pon_ports || sysData.pon_num || 0) || 0)
      );
      const cpuPercent =
        parseOpticNumber(cpuData.cpu_usage ?? cpuData.cpu ?? sysData.cpu_usage) ?? null;
      const memoryPercent =
        parseOpticNumber(cpuData.memory_usage ?? cpuData.mem_usage ?? sysData.memory_usage) ?? null;
      const uptime = String(
        sysData.uptime || sysData.sys_uptime || sysData.run_time || `${model} Terhubung`
      ).trim();

      if (options?.testOnly) {
        return {
          vendorDetected: 'hsgq',
          model,
          cpuPercent,
          memoryPercent,
          temperatureC: null as number | null,
          uptime,
          ponCount: ponPortCountHint,
          ponPorts: [] as Array<{
            portName: string;
            status: 'Aktif' | 'Down';
            txPowerDbm: number | null;
            temperatureC: number | null;
            onlineOntCount: number;
            totalOntCount: number;
          }>,
          ontList: [] as Array<Record<string, unknown>>,
        };
      }

      const [fanResp, fanInfoResp] = await Promise.all([
        fetchHsgqJsonEndpoint(host, port, useHttps, '/board?info=fan', session),
        fetchHsgqJsonEndpoint(host, port, useHttps, '/board?info=faninfo', session),
      ]);

      let temperatureC: number | null = null;
      for (const fResp of [fanResp, fanInfoResp]) {
        if (!fResp) continue;
        const d = fResp.data;
        if (Array.isArray(d)) {
          for (const entry of d) {
            if (entry && typeof entry === 'object') {
              const e = entry as Record<string, unknown>;
              const t = parseOpticNumber(e.temp ?? e.temperature ?? e.board_temp ?? e.sys_temp);
              if (t !== null) {
                temperatureC = temperatureC === null ? t : Math.max(temperatureC, t);
              }
            }
          }
        } else if (d && typeof d === 'object') {
          const e = d as Record<string, unknown>;
          const t = parseOpticNumber(e.temp ?? e.temperature ?? e.board_temp ?? e.sys_temp);
          if (t !== null) temperatureC = t;
        }
      }

      const ponOpticCandidates = [
        '/gponmgmt?form=optical_poninfo',
        '/ponmgmt?form=optical_poninfo',
        '/gponmgmt?form=optical_poninfo&is_xgs=1',
        '/pon_optical',
        '/pon_info',
      ];
      let ponRows: Array<Record<string, unknown>> = [];
      for (const pUrl of ponOpticCandidates) {
        const pResp = await fetchHsgqJsonEndpoint(host, port, useHttps, pUrl, session);
        if (pResp && Array.isArray(pResp.data) && pResp.data.length > 0) {
          ponRows = pResp.data as Array<Record<string, unknown>>;
          break;
        }
      }

      const ponMap = new Map<
        number,
        {
          portName: string;
          status: 'Aktif' | 'Down';
          txPowerDbm: number | null;
          temperatureC: number | null;
          onlineOntCount: number;
          totalOntCount: number;
        }
      >();

      for (const pRow of ponRows) {
        const portId = Number(pRow.port_id ?? pRow.pon_id ?? pRow.portid ?? 0);
        if (!portId) continue;
        const rawState = String(
          pRow.portstate ?? pRow.port_state ?? pRow.state ?? pRow.link_state ?? pRow.status ?? ''
        )
          .trim()
          .toLowerCase();
        const isPortUp =
          rawState === '1' ||
          rawState === 'up' ||
          rawState === 'online' ||
          rawState === 'active' ||
          rawState === 'linkup';
        const txPowerDbm = parseOpticNumber(
          pRow.transmit_power ?? pRow.tx_power ?? pRow.txpower
        );
        const portTemp = parseOpticNumber(
          pRow.work_temperature ?? pRow.temperature ?? pRow.temp
        );
        if (portTemp !== null && temperatureC === null) {
          temperatureC = portTemp;
        }
        const portName = String(pRow.portname || pRow.port_name || `PON ${portId}`).trim();
        ponMap.set(portId, {
          portName,
          status: isPortUp ? 'Aktif' : 'Down',
          txPowerDbm,
          temperatureC: portTemp,
          onlineOntCount: 0,
          totalOntCount: 0,
        });
      }

      let rawOntRows: Array<Record<string, unknown>> = [];
      const [ontTableResp, authAllResp] = await Promise.all([
        fetchHsgqJsonEndpoint(host, port, useHttps, '/ontinfo_table', session),
        fetchHsgqJsonEndpoint(host, port, useHttps, '/gponont_mgmt?form=auth&port_id=0', session),
      ]);
      if (authAllResp && Array.isArray(authAllResp.data) && authAllResp.data.length > 0) {
        rawOntRows = authAllResp.data as Array<Record<string, unknown>>;
      } else if (ontTableResp && Array.isArray(ontTableResp.data) && ontTableResp.data.length > 0) {
        rawOntRows = ontTableResp.data as Array<Record<string, unknown>>;
      }

      const maxPonToCheck = Math.max(ponMap.size, ponPortCountHint, 0);
      const opticByIdentifier = new Map<number, Record<string, unknown>>();
      if (maxPonToCheck > 0) {
        const portIdsToFetch =
          ponMap.size > 0
            ? Array.from(ponMap.keys()).slice(0, 16)
            : Array.from({ length: Math.min(16, maxPonToCheck) }, (_, idx) => idx + 1);

        if (rawOntRows.length === 0) {
          for (const pid of portIdsToFetch) {
            const perPonAuth = await fetchHsgqJsonEndpoint(
              host,
              port,
              useHttps,
              `/gponont_mgmt?form=auth&port_id=${pid}`,
              session
            );
            if (perPonAuth && Array.isArray(perPonAuth.data)) {
              rawOntRows.push(...(perPonAuth.data as Array<Record<string, unknown>>));
            }
          }
        }

        for (const pid of portIdsToFetch) {
          const perPonOpt = await fetchHsgqJsonEndpoint(
            host,
            port,
            useHttps,
            `/gponmgmt?form=optical_onu&port_id=${pid}`,
            session
          );
          if (perPonOpt && Array.isArray(perPonOpt.data)) {
            for (const optRow of perPonOpt.data as Array<Record<string, unknown>>) {
              const ident = Number(optRow.identifier || 0);
              if (ident > 0) opticByIdentifier.set(ident, optRow);
            }
          }
        }
      }

      if (rawOntRows.length === 0) {
        for (const eponPath of ['/onu_allow_list?port_id=0', '/onutable', '/action/onu_list.json']) {
          const eponResp = await fetchHsgqJsonEndpoint(host, port, useHttps, eponPath, session);
          if (eponResp && Array.isArray(eponResp.data) && eponResp.data.length > 0) {
            rawOntRows = eponResp.data as Array<Record<string, unknown>>;
            break;
          }
        }
      }

      const ontList = rawOntRows.map((row, idx) => {
        const identifier = Number(row.identifier || 0);
        const portId =
          Number(row.port_id ?? row.pon_id ?? 0) ||
          (identifier > 0 ? (identifier >> 8) & 0xff : 1);
        const ontId =
          Number(row.ont_id ?? row.onu_id ?? 0) ||
          (identifier > 0 ? identifier & 0xff : idx + 1);
        const optExtra = identifier > 0 ? opticByIdentifier.get(identifier) : undefined;

        const existingPon = ponMap.get(portId);
        const ponLabel = existingPon?.portName || `PON ${portId}`;
        if (!existingPon) {
          ponMap.set(portId, {
            portName: ponLabel,
            status: 'Aktif',
            txPowerDbm: null,
            temperatureC: null,
            onlineOntCount: 0,
            totalOntCount: 0,
          });
        }

        const sn = String(
          row.ont_sn || row.onu_sn || row.macaddr || row.mac || row.sn || '-'
        ).trim();
        const readOnlyName = String(
          row.ont_name || row.onu_name || row.name || row.ont_description || sn
        ).trim();

        const rstateVal = row.rstate ?? row.run_state ?? row.online ?? row.status ?? row.state;
        const rstateStr = String(rstateVal ?? '').trim().toLowerCase();
        const isUp =
          rstateVal === 1 ||
          rstateStr === '1' ||
          rstateStr === 'online' ||
          rstateStr === 'up' ||
          rstateStr === 'active' ||
          rstateStr === 'working';

        const rxPowerDbm = parseOpticNumber(
          row.receive_power ??
            row.rx_power ??
            row.onu_rx_power ??
            optExtra?.receive_power ??
            optExtra?.rx_power
        );
        const txPowerDbm = parseOpticNumber(
          row.transmit_power ??
            row.tx_power ??
            row.onu_tx_power ??
            optExtra?.transmit_power ??
            optExtra?.tx_power
        );
        const distanceMeters = parseNullableInt(
          row.distance ?? row.rang ?? row.onu_distance ?? optExtra?.distance
        );

        const lastActiveAt = normalizeHsgqTimestamp(row.last_u_time ?? row.up_time);
        const lastInactiveAt = normalizeHsgqTimestamp(row.last_d_time ?? row.down_time);
        const rawCauseVal =
          row.last_d_cause ??
          row.offline_reason ??
          row.deregister_reason ??
          row.down_cause ??
          row.reason ??
          row.cause ??
          optExtra?.last_d_cause ??
          (!isUp ? rstateVal : undefined);
        const rawInactiveReason =
          !isUp && rawCauseVal !== undefined && rawCauseVal !== null && String(rawCauseVal).trim() !== ''
            ? String(rawCauseVal).trim()
            : undefined;

        return {
          id: identifier > 0 ? `${portId}:${ontId}:${identifier}` : `${ponLabel}:${ontId}`,
          ponPort: ponLabel,
          ontIndex: String(ontId),
          sn,
          customerName: readOnlyName || sn,
          rxPowerDbm,
          txPowerDbm,
          distanceMeters,
          status: (isUp ? 'Aktif' : 'Tidak Aktif') as 'Aktif' | 'Tidak Aktif',
          inactiveReason: isUp ? ('-' as const) : mapHsgqOfflineReason(rawCauseVal),
          rawInactiveReason,
          lastActiveAt,
          lastInactiveAt,
        };
      });

      const ponPorts = Array.from(ponMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, pon]) => {
          const matched = ontList.filter((o) => o.ponPort === pon.portName);
          return {
            ...pon,
            totalOntCount: matched.length,
            onlineOntCount: matched.filter((o) => o.status === 'Aktif').length,
          };
        });

      return {
        vendorDetected: 'hsgq',
        model,
        cpuPercent,
        memoryPercent,
        temperatureC,
        uptime,
        ponCount: ponPorts.length,
        ponPorts,
        ontList,
      };
    } finally {
      await logoutHsgqWebSession(host, port, useHttps, username, session);
    }
  }

  function parseOltTelemetryOutput(rawText: string, vendor: string) {
    try {
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const ponPorts = Array.isArray(parsed.ponPorts) ? parsed.ponPorts : [];
      const ontList = Array.isArray(parsed.ontList) ? parsed.ontList : [];
      return {
        cpuPercent: parsed.cpuPercent !== undefined ? Number(parsed.cpuPercent) : null,
        memoryPercent: parsed.memoryPercent !== undefined ? Number(parsed.memoryPercent) : null,
        temperatureC: parsed.temperatureC !== undefined ? Number(parsed.temperatureC) : null,
        uptime: parsed.uptime ? String(parsed.uptime) : '',
        ponPorts,
        ontList,
      };
    } catch {
      // Parse CLI text output
    }

    const cpuMatch = rawText.match(/cpu[^0-9]{0,20}(\d{1,3}(?:\.\d+)?)\s*%/i);
    const memMatch = rawText.match(/(?:mem|memory|ram)[^0-9]{0,20}(\d{1,3}(?:\.\d+)?)\s*%/i);
    const tempMatch = rawText.match(/(?:temp|temperature|suhu)[^0-9-]{0,20}(-?\d{1,3}(?:\.\d+)?)\s*(?:C|°C)?/i);
    const uptimeMatch = rawText.match(/uptime\s*[:=]?\s*([^\r\n]{3,40})/i);

    const ponPorts: Array<{
      portName: string;
      status: 'Aktif' | 'Down';
      txPowerDbm: number | null;
      temperatureC: number | null;
      onlineOntCount: number;
      totalOntCount: number;
    }> = [];

    const ontList: Array<{
      id: string;
      ponPort: string;
      ontIndex: string;
      sn: string;
      customerName: string;
      pppoeUsername?: string;
      rxPowerDbm: number | null;
      txPowerDbm: number | null;
      distanceMeters: number | null;
      status: 'Aktif' | 'Tidak Aktif';
      inactiveReason: 'LOS' | 'Power Off' | 'Dying Gasp' | 'Offline' | '-';
      rawInactiveReason?: string;
      lastActiveAt?: string;
      lastInactiveAt?: string;
      uptime?: string;
    }> = [];

    const lines = rawText.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      const ponLine = trimmed.match(/((?:gpon|epon|pon)[-_a-zA-Z0-9/:.]+)\s+.*\b(up|online|active|down|offline|los)\b/i);
      if (ponLine && !trimmed.match(/:\d+\s/)) {
        const stLower = ponLine[2].toLowerCase();
        const txP = trimmed.match(/([+-]?\d+(?:\.\d+)?)\s*dBm/i);
        const tmp = trimmed.match(/(\d{2}(?:\.\d+)?)\s*°?C/i);
        ponPorts.push({
          portName: ponLine[1],
          status: stLower === 'up' || stLower === 'online' || stLower === 'active' ? 'Aktif' : 'Down',
          txPowerDbm: txP ? Number(txP[1]) : null,
          temperatureC: tmp ? Number(tmp[1]) : null,
          onlineOntCount: 0,
          totalOntCount: 0,
        });
      }

      const ontMatch = trimmed.match(
        /(?:(\d+\/\d+\/\d+|\d+\/\d+):(\d+)|(?:ont|onu)\s*(\d+))\s+([A-Za-z0-9:_-]{4,24}).*?\b(online|working|active|up|offline|los|dying[-_ ]?gasp|power[-_ ]?off|power[-_ ]?down|down)\b/i
      );
      if (ontMatch) {
        const ponPort = ontMatch[1] || 'PON 0/1';
        const ontIdx = ontMatch[2] || ontMatch[3] || String(ontList.length + 1);
        const sn = ontMatch[4];
        const rawStatus = ontMatch[5].toLowerCase();
        const isUp = rawStatus === 'online' || rawStatus === 'working' || rawStatus === 'active' || rawStatus === 'up';
        const rxMatch = trimmed.match(/(-?\d{1,2}\.\d+)\s*(?:dBm)?/g);
        const rxVal = rxMatch && rxMatch[0] ? Number(rxMatch[0].replace(/dBm/i, '')) : null;
        const txVal = rxMatch && rxMatch[1] ? Number(rxMatch[1].replace(/dBm/i, '')) : null;
        const distMatch = trimmed.match(/(\d+)\s*m(?:eters?)?\b/i);

        let inactiveReason: 'LOS' | 'Power Off' | 'Dying Gasp' | 'Offline' | '-' = '-';
        if (!isUp) {
          if (rawStatus.includes('los')) inactiveReason = 'LOS';
          else if (rawStatus.includes('power')) inactiveReason = 'Power Off';
          else if (rawStatus.includes('dying')) inactiveReason = 'Dying Gasp';
          else inactiveReason = 'Offline';
        }

        ontList.push({
          id: `${ponPort}:${ontIdx}`,
          ponPort,
          ontIndex: ontIdx,
          sn,
          customerName: sn,
          rxPowerDbm: rxVal,
          txPowerDbm: txVal,
          distanceMeters: distMatch ? Number(distMatch[1]) : null,
          status: isUp ? 'Aktif' : 'Tidak Aktif',
          inactiveReason,
          rawInactiveReason: !isUp ? ontMatch[5] : undefined,
        });
      }
    }

    for (const p of ponPorts) {
      const matching = ontList.filter((o) => o.ponPort === p.portName);
      p.totalOntCount = matching.length;
      p.onlineOntCount = matching.filter((o) => o.status === 'Aktif').length;
    }

    return {
      cpuPercent: cpuMatch ? Number(cpuMatch[1]) : null,
      memoryPercent: memMatch ? Number(memMatch[1]) : null,
      temperatureC: tempMatch ? Number(tempMatch[1]) : null,
      uptime: uptimeMatch ? uptimeMatch[1].trim() : `${vendor.toUpperCase()} Connected`,
      ponPorts,
      ontList,
    };
  }

  app.post('/api/olt/vpn-forward', requireTeknisiOrAdmin, async (req, res) => {
    try {
      const { router, wanPort, oltIp, oltPort, oltLabel } = req.body as {
        router?: RouterCredentials;
        wanPort?: number;
        oltIp?: string;
        oltPort?: number;
        oltLabel?: string;
      };
      if ((!router?.address && !router?.host) || !router?.username) {
        res.status(400).json({ ok: false, error: 'Router MikroTik VPN belum dipilih.' });
        return;
      }
      const cleanOltIp = String(oltIp || '').trim().split('/')[0];
      if (!net.isIPv4(cleanOltIp) || isBlockedIpAddress(cleanOltIp)) {
        res.status(400).json({ ok: false, error: 'IP LAN lokal OLT harus IPv4 yang valid (mis. 192.168.10.2).' });
        return;
      }
      const cleanWanPort = Number(wanPort);
      const cleanOltPort = Number(oltPort) || 80;
      if (
        !Number.isInteger(cleanWanPort) ||
        cleanWanPort < 1024 ||
        cleanWanPort > 65535 ||
        !Number.isInteger(cleanOltPort) ||
        cleanOltPort < 1 ||
        cleanOltPort > 65535
      ) {
        res.status(400).json({
          ok: false,
          error: 'Port Forward WAN harus 1024–65535 dan Port OLT lokal harus 1–65535.',
        });
        return;
      }

      const safeLabel = String(oltLabel || cleanOltIp)
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 48);
      const comment = `OLT-VPN-${safeLabel}`;
      const { host, port } = parseHostAndPort(router);
      const apiPort = port === 8470 || port === 8291 ? 8728 : port;

      if (router.mode === 'rest-http' || router.mode === 'rest-https' || port === 80 || port === 443) {
        const useHttps = router.mode === 'rest-https' || port === 443;
        await fetchRestApi(
          host,
          port,
          useHttps,
          router.username,
          router.password,
          '/ip/firewall/nat/add',
          'POST',
          {
            chain: 'dstnat',
            protocol: 'tcp',
            'dst-port': String(cleanWanPort),
            action: 'dst-nat',
            'to-addresses': cleanOltIp,
            'to-ports': String(cleanOltPort),
            comment,
          }
        );
      } else {
        const client = new RouterOsApiClient();
        try {
          await client.connect(host, apiPort, router.mode === 'api-ssl' || apiPort === 8729);
          await client.login(router.username, router.password);
          await client.command([
            '/ip/firewall/nat/add',
            '=chain=dstnat',
            '=protocol=tcp',
            `=dst-port=${cleanWanPort}`,
            '=action=dst-nat',
            `=to-addresses=${cleanOltIp}`,
            `=to-ports=${cleanOltPort}`,
            `=comment=${comment}`,
          ]);
        } finally {
          client.close();
        }
      }

      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      appendUserActivity(authUser, {
        action: 'Buat Port Forward VPN OLT',
        detail: `Rule dst-nat ${host}:${cleanWanPort} → ${cleanOltIp}:${cleanOltPort} (${safeLabel})`,
        category: 'olt',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);

      res.json({
        ok: true,
        wanHost: host,
        wanPort: cleanWanPort,
        oltIp: cleanOltIp,
        oltPort: cleanOltPort,
        comment,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal membuat Port Forward VPN OLT di MikroTik';
      res.status(502).json({ ok: false, error: message });
    }
  });

  async function executeOltProbeOrSync(
    authUser: StoredUser,
    olt: OltConnectionInput,
    options?: { testOnly?: boolean }
  ) {
    const parsedTarget = parseOltHostAndPort(olt.host || '', olt.port, olt.mode);
    const mode = parsedTarget.mode;
    const vendor = (olt.vendor || 'hsgq').toLowerCase();
    const resolvedPassword = resolveStoredOltPassword(authUser, olt);

    const validated = await validateOntTarget(
      parsedTarget.host,
      parsedTarget.port,
      mode === 'https' ? 'https' : 'http'
    );

    if (mode === 'telnet') {
      const commands = options?.testOnly
        ? vendor === 'huawei'
          ? ['enable', 'display version', 'quit']
          : ['terminal length 0', 'show version', 'exit']
        : vendor === 'huawei'
        ? ['enable', 'scroll 512', 'display cpu', 'display mem', 'display temperature all', 'display ont info 0 all', 'quit']
        : vendor === 'zte'
        ? ['terminal length 0', 'show processor', 'show temperature', 'show gpon onu state', 'show pon power onu-rx', 'exit']
        : ['terminal length 0', 'show cpu', 'show memory', 'show temperature', 'show pon status', 'show onu status', 'exit'];

      const rawCli = await runTelnetCommandBatch(
        validated.host,
        validated.port,
        olt.username || '',
        resolvedPassword,
        commands
      );
      const telemetry = parseOltTelemetryOutput(rawCli, vendor);
      return {
        vendorDetected: vendor,
        model: `${vendor.toUpperCase()} Telnet`,
        ...telemetry,
        rawPreview: rawCli.slice(0, 600),
        validated,
        mode,
      };
    }

    const useHttps = mode === 'https';

    // Detect HSGQ or run HSGQ web protocol directly when vendor === 'hsgq'
    let useHsgqProtocol = vendor === 'hsgq';
    if (!useHsgqProtocol && (vendor === 'generic' || vendor === 'cdata' || vendor === 'vsol' || vendor === 'hioso')) {
      const probeCustom = await httpRequestOlt(validated.host, validated.port, useHttps, '/system_custom', {
        method: 'GET',
        timeoutMs: 4500,
      }).catch(() => null);
      if (probeCustom && probeCustom.status >= 200 && probeCustom.status < 300) {
        const customJson = safeParseJsonRecord(probeCustom.body);
        const customData =
          customJson && customJson.data && typeof customJson.data === 'object'
            ? (customJson.data as Record<string, unknown>)
            : null;
        if (customData && (customData.hsgq === 1 || customData.hsgq === '1')) {
          useHsgqProtocol = true;
        }
      }
    }

    if (useHsgqProtocol) {
      const hsgqTelemetry = await connectHsgqWebOlt(
        validated.host,
        validated.port,
        useHttps,
        olt.username || '',
        resolvedPassword,
        { testOnly: options?.testOnly }
      );
      return {
        ...hsgqTelemetry,
        validated,
        mode,
      };
    }

    // Generic / C-Data / VSOL / HiOSO HTTP JSON API endpoints
    const candidatePaths = ['/api/olt/status', '/cgi-bin/olt_status.json', '/status.json', '/action/system_info.json'];
    let lastStatus = 0;
    let lastBody = '';

    for (const pathUrl of candidatePaths) {
      const resp = await fetchOltHttpEndpoint(
        validated.host,
        validated.port,
        useHttps,
        pathUrl,
        olt.username || '',
        resolvedPassword
      );
      lastStatus = resp.status;
      lastBody = resp.body;
      if (resp.status >= 200 && resp.status < 300 && resp.body.trim().startsWith('{')) {
        const telemetry = parseOltTelemetryOutput(resp.body, vendor);
        return {
          vendorDetected: vendor,
          model: `${vendor.toUpperCase()} HTTP API`,
          ...telemetry,
          validated,
          mode,
        };
      }
      if (resp.status === 401 || resp.status === 403) {
        const err = new Error(
          `Autentikasi OLT gagal (HTTP ${resp.status}). Periksa username & password OLT.`
        ) as Error & { httpStatus?: number; responsePreview?: string };
        err.httpStatus = resp.status;
        err.responsePreview = resp.body.slice(0, 300);
        throw err;
      }
    }

    // Check root `/` solely to diagnose if port is reachable HTML login page vs closed
    const rootResp = await fetchOltHttpEndpoint(
      validated.host,
      validated.port,
      useHttps,
      '/',
      olt.username || '',
      resolvedPassword
    );
    if (rootResp.status === 401 || rootResp.status === 403) {
      const err = new Error(
        `Autentikasi OLT gagal (HTTP ${rootResp.status}). Periksa username & password OLT.`
      ) as Error & { httpStatus?: number; responsePreview?: string };
      err.httpStatus = rootResp.status;
      err.responsePreview = rootResp.body.slice(0, 300);
      throw err;
    }

    const htmlHint = rootResp.body.trim().startsWith('<') || lastBody.trim().startsWith('<');
    const err = new Error(
      htmlHint
        ? `Perangkat di ${validated.host}:${validated.port} merespons halaman web HTML (HTTP ${rootResp.status}), namun endpoint API untuk merk "${vendor.toUpperCase()}" tidak cocok atau belum login. Jika OLT Anda HSGQ, pilih merk HSGQ EPON / GPON.`
        : `OLT tidak mengembalikan data JSON yang dikenali (HTTP ${lastStatus || rootResp.status || 502}).`
    ) as Error & { httpStatus?: number; responsePreview?: string };
    err.httpStatus = lastStatus || rootResp.status || 502;
    err.responsePreview = (rootResp.body || lastBody).slice(0, 300);
    throw err;
  }

  app.post('/api/olt/test', requireTeknisiOrAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const { olt } = req.body as { olt?: OltConnectionInput };
    if (!olt?.host || !olt?.username) {
      res.status(400).json({ ok: false, error: 'Host/URL OLT dan Username wajib diisi.' });
      return;
    }

    const parsedTarget = parseOltHostAndPort(olt.host, olt.port, olt.mode);
    const startMs = Date.now();
    try {
      const result = await executeOltProbeOrSync(authUser, olt, { testOnly: true });
      const latencyMs = Date.now() - startMs;
      res.json({
        ok: true,
        latencyMs,
        vendorDetected: result.vendorDetected,
        model: result.model,
        uptime: result.uptime,
        cpuPercent: result.cpuPercent,
        memoryPercent: result.memoryPercent,
        ponCount: Array.isArray(result.ponPorts) ? result.ponPorts.length : 0,
        message: `Berhasil login ke ${result.model || parsedTarget.host} (${latencyMs} ms).`,
      });
    } catch (err) {
      const typedErr = err as Error & { httpStatus?: number; responsePreview?: string };
      const rawMessage = typedErr?.message || 'Gagal menguji koneksi OLT';
      const friendlyMessage = formatOltConnectionFailureMessage(
        rawMessage,
        parsedTarget.host,
        parsedTarget.port,
        parsedTarget.mode
      );
      const httpStatus = typedErr.httpStatus ?? 502;
      res.status(httpStatus === 401 || httpStatus === 403 ? 401 : 502).json({
        ok: false,
        error: friendlyMessage,
        httpStatus,
        diagnostics: {
          timestamp: new Date().toISOString(),
          host: parsedTarget.host,
          port: parsedTarget.port,
          mode: parsedTarget.mode,
          username: olt.username,
          httpStatus,
          rawError: rawMessage,
          responsePreview: typedErr.responsePreview,
        },
      });
    }
  });

  app.post('/api/olt/sync', requireTeknisiOrAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const { olt } = req.body as { olt?: OltConnectionInput };
    if (!olt?.host || !olt?.username) {
      res.status(400).json({ ok: false, error: 'Host/IP OLT dan Username wajib diisi.' });
      return;
    }

    const parsedTarget = parseOltHostAndPort(olt.host, olt.port, olt.mode);

    try {
      const telemetry = await executeOltProbeOrSync(authUser, olt, { testOnly: false });
      res.json({
        ok: true,
        syncedAt: new Date().toISOString(),
        cpuPercent: telemetry.cpuPercent,
        memoryPercent: telemetry.memoryPercent,
        temperatureC: telemetry.temperatureC,
        uptime: telemetry.uptime,
        ponPorts: telemetry.ponPorts,
        ontList: telemetry.ontList,
        model: telemetry.model,
      });
    } catch (err) {
      const typedErr = err as Error & { httpStatus?: number; responsePreview?: string };
      const rawMessage = typedErr?.message || 'Gagal terhubung ke OLT';
      const message = formatOltConnectionFailureMessage(
        rawMessage,
        parsedTarget.host,
        parsedTarget.port,
        parsedTarget.mode
      );
      const httpStatus = typedErr.httpStatus ?? 502;
      res.status(502).json({
        ok: false,
        error: message,
        httpStatus,
        diagnostics: {
          timestamp: new Date().toISOString(),
          host: parsedTarget.host,
          port: parsedTarget.port,
          mode: parsedTarget.mode,
          username: olt.username,
          httpStatus,
          rawError: rawMessage,
          responsePreview: typedErr.responsePreview,
        },
      });
    }
  });

  app.post('/api/olt/ont-action', requireTeknisiOrAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const { olt, action, ponPort, ontIndex, ontSn } = req.body as {
      olt?: OltConnectionInput;
      action?: 'reboot' | 'refresh';
      ponPort?: string;
      ontIndex?: string;
      ontSn?: string;
    };

    if (!olt?.host || !olt?.username || !action) {
      res.status(400).json({ ok: false, error: 'Konfigurasi OLT dan aksi ONT wajib diisi.' });
      return;
    }

    const parsedTarget = parseOltHostAndPort(olt.host, olt.port, olt.mode || 'telnet');
    const mode = parsedTarget.mode;
    const vendor = (olt.vendor || 'zte').toLowerCase();
    const resolvedPassword = resolveStoredOltPassword(authUser, olt);

    try {
      const validated = await validateOntTarget(
        parsedTarget.host,
        parsedTarget.port,
        mode === 'https' ? 'https' : 'http'
      );

      if (mode === 'telnet') {
        const cleanPon = String(ponPort || '1/1/1').replace(/[^0-9/:-]/g, '');
        const cleanIdx = String(ontIndex || '1').replace(/[^0-9]/g, '');
        const cmd =
          action === 'reboot'
            ? vendor === 'zte'
              ? [`configure terminal`, `pon-onu-mng gpon-onu_${cleanPon}:${cleanIdx}`, `reboot`, `exit`, `exit`]
              : [`enable`, `reboot ont ${cleanPon} ${cleanIdx}`, `exit`]
            : [`show onu status ${cleanPon} ${cleanIdx}`, `exit`];

        await runTelnetCommandBatch(
          validated.host,
          validated.port,
          olt.username,
          resolvedPassword,
          cmd
        );
      } else if (vendor === 'hsgq' && action === 'reboot') {
        const useHttps = mode === 'https';
        const session = await loginHsgqWebSession(
          validated.host,
          validated.port,
          useHttps,
          olt.username,
          resolvedPassword
        );
        try {
          const ponNumMatch = String(ponPort || '').match(/(\d+)\s*$/);
          const pid = ponNumMatch ? Number(ponNumMatch[1]) : 1;
          const oid = Number(String(ontIndex || '1').replace(/[^0-9]/g, '')) || 1;
          const identifier = ((pid & 0xff) << 8) | (oid & 0xff);
          const headers: Record<string, string> = {
            'Content-Type': 'application/json;charset=UTF-8',
          };
          if (session.token) headers['X-Token'] = session.token;
          if (session.cookieHeader) headers.Cookie = session.cookieHeader;

          const rebootResp = await httpRequestOlt(
            validated.host,
            validated.port,
            useHttps,
            '/gponont_mgmt?form=info',
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                method: 'set',
                param: {
                  identifier,
                  flags: 4,
                  ont_name: '',
                  ont_description: '',
                },
              }),
              timeoutMs: 8000,
            }
          );
          const rebootJson = safeParseJsonRecord(rebootResp.body);
          if (rebootJson && Number(rebootJson.code) !== 1) {
            throw new Error(String(rebootJson.message || 'Perintah reboot ONT ditolak OLT HSGQ'));
          }
        } finally {
          await logoutHsgqWebSession(validated.host, validated.port, useHttps, olt.username, session);
        }
      } else if (action === 'reboot') {
        await fetchOltHttpEndpoint(
          validated.host,
          validated.port,
          mode === 'https',
          `/api/olt/ont/${encodeURIComponent(String(ontIndex || '1'))}/${action}`,
          olt.username,
          resolvedPassword
        );
      }

      appendUserActivity(authUser, {
        action: action === 'reboot' ? 'Reboot ONT via OLT' : 'Refresh Status ONT',
        detail: `OLT ${olt.name || validated.host} · PON ${ponPort || '-'} ONT #${ontIndex || '-'} (${ontSn || '-'})`,
        category: 'olt',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);

      res.json({ ok: true, action, ponPort, ontIndex });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengirim perintah ke ONT via OLT';
      res.status(502).json({
        ok: false,
        error: message,
        httpStatus: 502,
        diagnostics: {
          timestamp: new Date().toISOString(),
          host: parsedTarget.host,
          port: parsedTarget.port,
          mode,
          username: olt.username,
          httpStatus: 502,
          rawError: message,
        },
      });
    }
  });

  /* ---------- CUSTOMER SELF-SERVICE LOGIN, PORTAL & GANGGUAN ---------- */

  const BULAN_INDO_SERVER = [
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
  ];

  function parseFirstBillingPeriodServer(rawDate: unknown): { year: number; month: number; dateStr: string } | null {
    const s = String(rawDate ?? '').trim();
    const m = s.match(/^(\d{4})-(\d{1,2})/);
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
    return { year, month, dateStr: s };
  }

  function computeServerBillStatus(
    payment: Record<string, unknown> | null,
    billingMonth: number,
    billingYear: number,
    dueDay: number,
    firstBillingDate?: unknown
  ): 'Lunas' | 'Belum Bayar' | 'Tunggakan/Terlambat' | 'Belum Masuk Periode' {
    if (payment) return 'Lunas';
    const fb = parseFirstBillingPeriodServer(firstBillingDate);
    if (fb && billingYear * 12 + billingMonth < fb.year * 12 + fb.month) {
      return 'Belum Masuk Periode';
    }
    const nowWib = getNowWibPartsServer();
    const y = nowWib.year;
    const m = nowWib.month;
    const d = nowWib.day;
    if (y > billingYear) return 'Tunggakan/Terlambat';
    if (y === billingYear && m > billingMonth) return 'Tunggakan/Terlambat';
    if (y === billingYear && m === billingMonth && d > dueDay) return 'Tunggakan/Terlambat';
    return 'Belum Bayar';
  }

  function resolveAdminBrandingProfile(ws: WorkspaceData) {
    // Strict tenant isolation: read ONLY from the active workspace's own profile (never fall back to another admin's workspace or Abrizam defaults).
    const wsP = (ws.profile || {}) as Record<string, unknown>;

    const pickStr = (key: string) =>
      typeof wsP[key] === 'string' ? String(wsP[key]).trim() : '';

    return {
      businessName: pickStr('businessName'),
      waBrandName: pickStr('waBrandName'),
      adminWa: pickStr('adminWa'),
      logoUrl: sanitizeLogoUrl(wsP.logoUrl),
      bankName: pickStr('bankName'),
      bankAccountNumber: pickStr('bankAccountNumber'),
      bankAccountHolder: pickStr('bankAccountHolder'),
      bankInfo: pickStr('bankInfo'),
      qrisUrl: sanitizeQrisUrl(wsP.qrisUrl),
      dueDay: Math.min(28, Math.max(1, Number(wsP.dueDay) || 5)),
    };
  }

  async function buildCustomerPortalPayload(
    ws: WorkspaceData,
    customer: Record<string, unknown>,
    tryLiveMikrotik = true
  ) {
    const branding = resolveAdminBrandingProfile(ws);
    const nowWib = getNowWibPartsServer();
    const billingMonth = nowWib.month;
    const billingYear = nowWib.year;
    const usageMonth = billingMonth === 1 ? 12 : billingMonth - 1;
    const usageYear = billingMonth === 1 ? billingYear - 1 : billingYear;
    const dueDateIso = `${billingYear}-${String(billingMonth).padStart(2, '0')}-${String(
      branding.dueDay
    ).padStart(2, '0')}`;

    const customerId = String(customer.id || '');
    const customerPppoe = resolvePrimaryCustomerPppoe(customer);
    const customerName = String(customer.name || '');

    const allPayments = (Array.isArray(ws.payments) ? ws.payments : []) as Array<
      Record<string, unknown>
    >;
    const customerPayments = allPayments
      .filter((p) => String(p.customerId || '') === customerId)
      .sort((a, b) => {
        const yDiff = (Number(b.billingYear) || 0) - (Number(a.billingYear) || 0);
        if (yDiff !== 0) return yDiff;
        const mDiff = (Number(b.billingMonth) || 0) - (Number(a.billingMonth) || 0);
        if (mDiff !== 0) return mDiff;
        return String(b.paidDate || '').localeCompare(String(a.paidDate || ''));
      });

    const currentPayment =
      customerPayments.find(
        (p) => Number(p.billingMonth) === billingMonth && Number(p.billingYear) === billingYear
      ) || null;

    const rawFirstBilling = customer.firstBillingDate ?? customer.first_billing_date;
    const parsedFb = parseFirstBillingPeriodServer(rawFirstBilling);
    const status = computeServerBillStatus(
      currentPayment,
      billingMonth,
      billingYear,
      branding.dueDay,
      rawFirstBilling
    );
    const firstBillingLabel = parsedFb
      ? `${BULAN_INDO_SERVER[parsedFb.month - 1] || ''} ${parsedFb.year}`
      : undefined;

    const packages = (Array.isArray(ws.packages) ? ws.packages : []) as Array<
      Record<string, unknown>
    >;
    const pkgNameLower = String(customer.packageName || '').toLowerCase();
    const custProfileLower = String(customer.pppoeProfile || '').toLowerCase();
    const packageInfo =
      packages.find((pkg) => {
        const n = String(pkg.name || '').toLowerCase();
        const p = String(pkg.pppoeProfile || '').toLowerCase();
        return (
          (n && (pkgNameLower === n || pkgNameLower.startsWith(n) || pkgNameLower.includes(n))) ||
          (custProfileLower && p && p === custProfileLower)
        );
      }) || null;

    const allTickets = (Array.isArray(ws.tickets) ? ws.tickets : []) as Array<
      Record<string, unknown>
    >;
    const customerTickets = allTickets
      .filter((t) => {
        if (t.customerId && String(t.customerId) === customerId) return true;
        if (
          !t.customerId &&
          customerPppoe &&
          t.pppoeUsername &&
          String(t.pppoeUsername).toLowerCase() === customerPppoe.toLowerCase()
        ) {
          return true;
        }
        return false;
      })
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    // Usage lookup: cached router syncedSecrets first, then live MikroTik query if configured
    const routers = (Array.isArray(ws.routers) ? ws.routers : []) as Array<Record<string, unknown>>;
    const custRouterId = String(customer.routerId || '').trim();
    const targetRouter = custRouterId
      ? routers.find((r) => String(r.id || '') === custRouterId)
      : routers[0];

    let cachedSecret: Record<string, unknown> | undefined;
    if (targetRouter && Array.isArray(targetRouter.syncedSecrets) && customerPppoe) {
      cachedSecret = (targetRouter.syncedSecrets as Array<Record<string, unknown>>).find(
        (s) => String(s.name || '').toLowerCase() === customerPppoe.toLowerCase()
      );
    }

    let usage = {
      updatedAt: String(targetRouter?.lastSyncAt || new Date().toISOString()),
      online: cachedSecret
        ? Boolean(cachedSecret.online)
        : String(customer.mikrotikStatus || 'Aktif') === 'Aktif',
      uptime: String(cachedSecret?.uptime || customer.lastUptime || ''),
      address: String(cachedSecret?.address || customer.lastIpAddress || ''),
      downloadBytes: Number(cachedSecret?.downloadBytes || 0),
      uploadBytes: Number(cachedSecret?.uploadBytes || 0),
      totalBytes: Number(cachedSecret?.totalBytes || 0),
      downloadMbps: Number(cachedSecret?.downloadMbps || 0),
      uploadMbps: Number(cachedSecret?.uploadMbps || 0),
      routerAvailable: false,
    };

    if (
      tryLiveMikrotik &&
      targetRouter &&
      customerPppoe &&
      (targetRouter.host || targetRouter.address) &&
      targetRouter.username
    ) {
      try {
        const live = await Promise.race([
          fetchMikrotikSingleCustomerUsage(
            targetRouter as unknown as RouterCredentials,
            customerPppoe,
            ws.id
          ),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
        ]);
        if (live) {
          usage = {
            ...live,
            downloadMbps: usage.downloadMbps,
            uploadMbps: usage.uploadMbps,
          };
        }
      } catch {
        // Keep cached usage gracefully if router unreachable
      }
    }

    return {
      customer: {
        id: customerId,
        name: customerName,
        address: String(customer.address || ''),
        whatsapp: String(
          customer.whatsapp || customer.phone || customer.noHp || customer.no_hp || ''
        ),
        packageName: String(customer.packageName || ''),
        monthlyFee: Number(customer.monthlyFee || 0),
        pppoeUsername: customerPppoe,
        pppoeProfile: customer.pppoeProfile ? String(customer.pppoeProfile) : undefined,
        mikrotikStatus: (customer.mikrotikStatus as string) || 'Aktif',
        lastIpAddress: customer.lastIpAddress ? String(customer.lastIpAddress) : undefined,
        lastUptime: customer.lastUptime ? String(customer.lastUptime) : undefined,
        connectedDevicesCount:
          customer.connectedDevicesCount === null
            ? null
            : typeof customer.connectedDevicesCount === 'number' &&
              Number.isFinite(customer.connectedDevicesCount) &&
              customer.connectedDevicesCount >= 0
            ? Math.floor(customer.connectedDevicesCount)
            : undefined,
        connectedDevicesUpdatedAt: customer.connectedDevicesUpdatedAt
          ? String(customer.connectedDevicesUpdatedAt)
          : undefined,
      },
      packageInfo,
      billingPeriod: {
        month: billingMonth,
        year: billingYear,
        label: `${BULAN_INDO_SERVER[billingMonth - 1] || ''} ${billingYear}`,
        usageLabel: `${BULAN_INDO_SERVER[usageMonth - 1] || ''} ${usageYear}`,
        dueDateIso,
        status,
        firstBillingDate: parsedFb?.dateStr,
        firstBillingLabel,
        currentPayment,
      },
      payments: customerPayments,
      tickets: customerTickets,
      branding: await (async () => {
        const wsOwnerId = String(ws.ownerUserId || ws.id || '').trim();
        const publicReceipt = await fetchReceiptSettingsPublicFromSupabase(wsOwnerId);
        return {
          workspaceId: wsOwnerId,
          businessName: branding.businessName,
          waBrandName: branding.waBrandName,
          adminWa: branding.adminWa,
          logoUrl: branding.logoUrl,
          bankName: branding.bankName,
          bankAccountNumber: branding.bankAccountNumber,
          bankAccountHolder: branding.bankAccountHolder,
          bankInfo: branding.bankInfo,
          extraBanks: publicReceipt.extraBanks,
          qrisUrl: sanitizeQrisUrl(publicReceipt.qrisUrl) || branding.qrisUrl,
        };
      })(),
      usage,
    };
  }

  const CUSTOMER_LOGIN_WINDOW_MS = 5 * 60_000;
  const CUSTOMER_LOGIN_IP_LIMIT = 60; // CGNAT-safe: generous ceiling per shared NAT IP
  const CUSTOMER_LOGIN_ACCT_FAIL_LIMIT = 8; // Tight limit per (IP + workspace + identity)
  const CUSTOMER_LOGIN_GENERIC_ERROR =
    'Login gagal. Pastikan pilihan usaha WiFi, ID/Username PPPoE, dan Nomor HP terdaftar sudah sesuai.';
  const customerLoginIpHits = new Map<string, { count: number; resetAt: number }>();
  const customerLoginAcctHits = new Map<string, { count: number; resetAt: number }>();

  app.post('/api/auth/customer-login', async (req, res) => {
    const nowMs = Date.now();
    pruneRateBucket(customerLoginIpHits, nowMs);
    pruneRateBucket(customerLoginAcctHits, nowMs);

    const clientIp = getTrustedClientIp(req);

    const ipBucket = customerLoginIpHits.get(clientIp);
    if (!ipBucket || ipBucket.resetAt <= nowMs) {
      customerLoginIpHits.set(clientIp, {
        count: 1,
        resetAt: nowMs + CUSTOMER_LOGIN_WINDOW_MS,
      });
    } else if (ipBucket.count >= CUSTOMER_LOGIN_IP_LIMIT) {
      const retrySec = Math.max(1, Math.ceil((ipBucket.resetAt - nowMs) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        ok: false,
        error: 'Terlalu banyak percobaan login. Silakan coba lagi beberapa menit lagi.',
      });
      return;
    } else {
      ipBucket.count += 1;
    }

    const { workspaceId, businessName, pppoeUsername, phone } = req.body as {
      workspaceId?: string;
      businessName?: string;
      pppoeUsername?: string;
      phone?: string;
    };
    const cleanPppoe = String(pppoeUsername || '').trim().toLowerCase();
    const cleanPhone = normalizePhoneDigits(phone);
    const cleanWsId = String(workspaceId || '').trim();
    const cleanBusinessName = String(businessName || '').trim().toLowerCase();
    const relaxedBusinessName = normalizeBusinessRelaxed(businessName);

    if (!cleanPppoe || !cleanPhone || cleanPhone.length < 8) {
      res.status(400).json({
        ok: false,
        error: 'Username PPPoE dan Nomor HP/WhatsApp yang terdaftar wajib diisi.',
      });
      return;
    }

    const acctKey = `${clientIp}::${cleanWsId || cleanBusinessName || 'default'}::${cleanPppoe}`;
    const acctBucket = customerLoginAcctHits.get(acctKey);
    if (acctBucket && acctBucket.resetAt > nowMs && acctBucket.count >= CUSTOMER_LOGIN_ACCT_FAIL_LIMIT) {
      const retrySec = Math.max(1, Math.ceil((acctBucket.resetAt - nowMs) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        ok: false,
        error: 'Terlalu banyak percobaan login gagal untuk akun ini. Silakan coba lagi beberapa menit lagi.',
      });
      return;
    }

    const registerFailedLoginAttempt = () => {
      const current = customerLoginAcctHits.get(acctKey);
      if (!current || current.resetAt <= nowMs) {
        customerLoginAcctHits.set(acctKey, {
          count: 1,
          resetAt: nowMs + CUSTOMER_LOGIN_WINDOW_MS,
        });
      } else {
        current.count += 1;
      }
    };

    const collectWorkspaceAliases = (ws: WorkspaceData) => {
      const exactSet = new Set<string>();
      const relaxedSet = new Set<string>();
      const pushAlias = (val: unknown) => {
        const s = String(val || '').trim().toLowerCase();
        if (!s) return;
        exactSet.add(s);
        const r = normalizeBusinessRelaxed(s);
        if (r) relaxedSet.add(r);
      };

      pushAlias(ws.id);
      pushAlias(ws.ownerUserId);
      if (ws.ownerUserId) pushAlias(`WS-${ws.ownerUserId}`);
      pushAlias(ws.profile?.businessName);
      pushAlias(ws.profile?.waBrandName);

      const ownerUser = appStore.users.find(
        (u) =>
          u.id === ws.ownerUserId ||
          u.workspaceId === ws.id ||
          resolveEffectiveWorkspaceId(u) === ws.id
      );
      if (ownerUser) {
        pushAlias(ownerUser.id);
        pushAlias(ownerUser.workspaceId);
        pushAlias(ownerUser.displayName);
        pushAlias(ownerUser.username);
      }

      return { exactSet, relaxedSet };
    };

    const allWorkspaces = Object.values(appStore.workspaces).filter(Boolean);
    const matchWorkspacesByBusinessName = (targetExact: string, targetRelaxed: string) => {
      if (!targetExact && !targetRelaxed) return [];
      const exactMatches = allWorkspaces.filter((ws) =>
        collectWorkspaceAliases(ws).exactSet.has(targetExact)
      );
      if (exactMatches.length > 0) return exactMatches;
      if (!targetRelaxed) return [];
      return allWorkspaces.filter((ws) =>
        collectWorkspaceAliases(ws).relaxedSet.has(targetRelaxed)
      );
    };

    let candidateWorkspaces: WorkspaceData[] = [];
    if (cleanWsId) {
      const cleanWsLower = cleanWsId.toLowerCase();
      const matchedById =
        appStore.workspaces[cleanWsId] ||
        appStore.workspaces[`WS-${cleanWsId}`] ||
        allWorkspaces.find((ws) => {
          const aliases = collectWorkspaceAliases(ws);
          return aliases.exactSet.has(cleanWsLower);
        });

      if (matchedById) {
        candidateWorkspaces.push(matchedById);
      } else {
        const matchedUser = appStore.users.find(
          (u) =>
            u.id === cleanWsId ||
            u.workspaceId === cleanWsId ||
            (u.parentAdminId && u.parentAdminId === cleanWsId)
        );
        if (matchedUser) {
          const resolvedWs = appStore.workspaces[resolveEffectiveWorkspaceId(matchedUser)];
          if (resolvedWs) candidateWorkspaces.push(resolvedWs);
        }
      }

      if (
        (candidateWorkspaces.length === 0 ||
          candidateWorkspaces.every((w) => !Array.isArray(w.customers) || w.customers.length === 0)) &&
        cleanBusinessName
      ) {
        const byName = matchWorkspacesByBusinessName(cleanBusinessName, relaxedBusinessName);
        for (const ws of byName) {
          if (!candidateWorkspaces.some((c) => c.id === ws.id)) {
            candidateWorkspaces.push(ws);
          }
        }
      }

      if (candidateWorkspaces.length === 0) {
        registerFailedLoginAttempt();
        res.status(401).json({
          ok: false,
          error: CUSTOMER_LOGIN_GENERIC_ERROR,
        });
        return;
      }
    } else if (cleanBusinessName) {
      candidateWorkspaces = matchWorkspacesByBusinessName(cleanBusinessName, relaxedBusinessName);
      if (candidateWorkspaces.length === 0) {
        registerFailedLoginAttempt();
        res.status(401).json({
          ok: false,
          error: CUSTOMER_LOGIN_GENERIC_ERROR,
        });
        return;
      }
    } else {
      const workspacesWithCustomers = allWorkspaces.filter(
        (ws) => Array.isArray(ws?.customers) && ws.customers.length > 0
      );
      if (workspacesWithCustomers.length > 1) {
        res.status(400).json({
          ok: false,
          error: 'Pilih nama usaha / provider WiFi Anda terlebih dahulu.',
        });
        return;
      }
      candidateWorkspaces =
        workspacesWithCustomers.length === 1 ? workspacesWithCustomers : allWorkspaces;
    }

    let matchedWs: WorkspaceData | null = null;
    let matchedCustomer: Record<string, unknown> | null = null;
    let bestScore = 0;

    for (const ws of candidateWorkspaces) {
      if (!ws || !Array.isArray(ws.customers)) continue;
      const secretNames = resolveWorkspaceRouterSecretNames(ws);

      for (const c of ws.customers as Array<Record<string, unknown>>) {
        const identityScore = scoreCustomerIdentityMatch(c, cleanPppoe, secretNames);
        const custPhones = extractCustomerPhones(c);
        const phoneMatched = custPhones.includes(cleanPhone);

        if (identityScore > 0 && phoneMatched) {
          if (identityScore > bestScore) {
            bestScore = identityScore;
            matchedWs = ws;
            matchedCustomer = c;
          }
        }
      }
    }

    if (!matchedWs || !matchedCustomer) {
      registerFailedLoginAttempt();
      res.status(401).json({
        ok: false,
        error: CUSTOMER_LOGIN_GENERIC_ERROR,
      });
      return;
    }

    customerLoginAcctHits.delete(acctKey);
    const sessionPppoe = resolvePrimaryCustomerPppoe(matchedCustomer) || cleanPppoe;
    const token = issueCustomerSession(
      String(matchedCustomer.id || ''),
      matchedWs.id,
      sessionPppoe,
      appStore
    );
    setCustomerSessionCookie(res, token);
    const portal = await buildCustomerPortalPayload(matchedWs, matchedCustomer, true);
    res.json({ ok: true, token, portal });
  });

  app.get('/api/customer/session', async (req, res) => {
    const session = verifyCustomerSessionRequest(req, appStore);
    if (!session) {
      res.json({ ok: true, authenticated: false });
      return;
    }
    if (session.token) {
      setCustomerSessionCookie(res, session.token);
    }
    const portal = await buildCustomerPortalPayload(session.workspace, session.customer, false);
    res.json({
      ok: true,
      authenticated: true,
      token: session.token || '',
      portal,
    });
  });

  app.post('/api/auth/customer-logout', (req, res) => {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ ok: false, error: 'Permintaan lintas domain tidak diizinkan.' });
      return;
    }
    const cookies = parseCookies(req);
    const cookieToken = cookies[CUSTOMER_COOKIE_NAME];
    const bearer = getBearerToken(req);
    const tokensToRevoke = [cookieToken, bearer].filter(
      (t): t is string => Boolean(t && t.trim())
    );
    if (tokensToRevoke.length > 0 && Array.isArray(appStore.customerSessions)) {
      const hashes = new Set(tokensToRevoke.map((t) => hashCustomerToken(t)));
      appStore.customerSessions = appStore.customerSessions.filter(
        (s) => !hashes.has(s.tokenHash)
      );
      saveStore(appStore);
    }
    clearCustomerSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/customer/portal', requireCustomerAuth, async (req, res) => {
    const { customer, workspace } = (
      req as express.Request & { customerSession: VerifiedCustomerSession }
    ).customerSession;
    const portal = await buildCustomerPortalPayload(workspace, customer, true);
    res.json({ ok: true, portal });
  });

  app.post('/api/customer/tickets', requireCustomerAuth, (req, res) => {
    const { customer, workspace } = (
      req as express.Request & { customerSession: VerifiedCustomerSession }
    ).customerSession;
    const { issue } = req.body as { issue?: string };
    const cleanIssue = String(issue || '').trim();
    if (cleanIssue.length < 5 || cleanIssue.length > 500) {
      res.status(400).json({
        ok: false,
        error: 'Keluhan gangguan harus diisi antara 5 sampai 500 karakter.',
      });
      return;
    }

    const ticket = {
      id: `TKT-${Date.now()}`,
      customerId: String(customer.id || ''),
      pppoeUsername: String(customer.pppoeUsername || ''),
      customerName: String(customer.name || 'Pelanggan'),
      issue: cleanIssue,
      status: 'Terbuka',
      createdAt: new Date().toISOString(),
    };

    if (!Array.isArray(workspace.tickets)) {
      workspace.tickets = [];
    }
    workspace.tickets = [ticket, ...workspace.tickets].slice(0, 500);
    touchWorkspaceVersion(workspace, ticket.createdAt);

    const owner = appStore.users.find((u) => u.id === workspace.ownerUserId);
    if (owner) {
      appendUserActivity(owner, {
        action: 'Laporan Gangguan Pelanggan',
        detail: `${ticket.customerName} (${ticket.pppoeUsername || '-'}): ${cleanIssue}`,
        category: 'customer',
        deviceLabel: detectDeviceLabel(req, 'Portal Pelanggan'),
      });
    }

    saveStore(appStore);
    res.json({ ok: true, ticket });
  });

  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!err) {
      next();
      return;
    }
    const status =
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : typeof (err as { statusCode?: unknown }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 400;
    const message = err instanceof Error ? err.message : 'Permintaan API tidak valid.';
    if (res.headersSent) {
      next(err);
      return;
    }
    res.status(status >= 400 && status < 600 ? status : 400).json({
      ok: false,
      error: message,
    });
  });

  const httpServer = http.createServer({ maxHeaderSize: 65536 }, app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Abrizam Billing server running on http://0.0.0.0:${PORT}`);
    startAutoIsolirBackendScheduler();
    startHotspotExpiryScheduler();
  });
}

// ============================================================================
// SCHEDULER WORKER HOTSPOT EXPIRE / ISOLIR (TERPISAH DARI AUTO-ISOLIR PPPoE)
// ============================================================================

let hotspotExpiryTimer: ReturnType<typeof setInterval> | null = null;
let hotspotExpiryBusy = false;

async function executeHotspotExpiryOnRouter(
  creds: RouterCredentials,
  voucher: HotspotStoredVoucher
): Promise<{ status: HotspotStoredVoucher['status']; disabled: boolean; resultText: string; removed?: boolean }> {
  const action = voucher.expireAction || 'isolir';
  const { host, port } = parseHostAndPort(creds);
  const useRest =
    creds.mode === 'rest-http' || creds.mode === 'rest-https' || port === 80 || port === 443;

  const findAutoIsolirProfile = (profileNames: string[]) => {
    if (voucher.isolirProfile && profileNames.includes(voucher.isolirProfile)) {
      return voucher.isolirProfile;
    }
    if (voucher.isolirProfile) return voucher.isolirProfile;
    return profileNames.find((n) => /isolir|expired|habis|suspend/i.test(n)) || '';
  };

  if (useRest) {
    const useHttps = creds.mode === 'rest-https' || port === 443;
    const usersList = (await fetchRestApi(
      host,
      port,
      useHttps,
      creds.username,
      creds.password,
      `/ip/hotspot/user?name=${encodeURIComponent(voucher.username)}`
    )) as Array<Record<string, unknown>>;
    const targetUser = Array.isArray(usersList) ? usersList[0] : undefined;

    const removeActive = async () => {
      const actives = (await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        `/ip/hotspot/active?user=${encodeURIComponent(voucher.username)}`
      ).catch(() => [])) as Array<Record<string, unknown>>;
      for (const a of Array.isArray(actives) ? actives : []) {
        if (a['.id']) {
          await fetchRestApi(
            host,
            port,
            useHttps,
            creds.username,
            creds.password,
            `/ip/hotspot/active/${encodeURIComponent(String(a['.id']))}`,
            'DELETE'
          ).catch(() => {});
        }
      }
    };

    if (action === 'remove') {
      await removeActive();
      if (targetUser?.['.id']) {
        await fetchRestApi(
          host,
          port,
          useHttps,
          creds.username,
          creds.password,
          `/ip/hotspot/user/${encodeURIComponent(String(targetUser['.id']))}`,
          'DELETE'
        );
      }
      return { status: 'Terpakai', disabled: true, removed: true, resultText: 'Dihapus dari MikroTik' };
    }

    if (action === 'isolir') {
      const profsRaw = (await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        '/ip/hotspot/user/profile'
      ).catch(() => [])) as Array<Record<string, unknown>>;
      const profNames = (Array.isArray(profsRaw) ? profsRaw : [])
        .map((p) => String(p.name || '').trim())
        .filter(Boolean);
      const targetIso = findAutoIsolirProfile(profNames);
      if (targetUser?.['.id']) {
        await fetchRestApi(
          host,
          port,
          useHttps,
          creds.username,
          creds.password,
          `/ip/hotspot/user/${encodeURIComponent(String(targetUser['.id']))}`,
          'PATCH',
          targetIso ? { profile: targetIso } : { disabled: 'true' }
        );
      }
      await removeActive();
      return targetIso
        ? { status: 'Terpakai', disabled: false, resultText: `Dipindah ke profil ${targetIso} & diputus` }
        : { status: 'Nonaktif', disabled: true, resultText: 'Profil isolir tidak ditemukan, dinonaktifkan & diputus' };
    }

    if (targetUser?.['.id']) {
      await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        `/ip/hotspot/user/${encodeURIComponent(String(targetUser['.id']))}`,
        'PATCH',
        { disabled: 'true' }
      );
    }
    await removeActive();
    return { status: 'Nonaktif', disabled: true, resultText: 'Dinonaktifkan & diputus' };
  }

  const apiPort = port === 8470 || port === 8291 ? 8728 : port;
  const client = new RouterOsApiClient();
  try {
    await client.connect(host, apiPort, creds.mode === 'api-ssl' || apiPort === 8729);
    await client.login(creds.username, creds.password);
    const userRows = await client.command(['/ip/hotspot/user/print', `?name=${voucher.username}`], 8000);
    const targetUser = userRows.find((r) => r.type === '!re' && r.attrs['.id']);

    const removeActive = async () => {
      const activeRows = await client
        .command(['/ip/hotspot/active/print', `?user=${voucher.username}`], 8000)
        .catch(() => []);
      for (const a of activeRows.filter((r) => r.type === '!re' && r.attrs['.id'])) {
        await client.command(['/ip/hotspot/active/remove', `=.id=${a.attrs['.id']}`], 8000).catch(() => {});
      }
    };

    if (action === 'remove') {
      await removeActive();
      if (targetUser?.attrs['.id']) {
        await client.command(['/ip/hotspot/user/remove', `=.id=${targetUser.attrs['.id']}`], 8000);
      }
      return { status: 'Terpakai', disabled: true, removed: true, resultText: 'Dihapus dari MikroTik' };
    }

    if (action === 'isolir') {
      const profRes = await client.command(['/ip/hotspot/user/profile/print'], 8000).catch(() => []);
      const profNames = profRes
        .filter((r) => r.type === '!re')
        .map((r) => String(r.attrs.name || '').trim())
        .filter(Boolean);
      const targetIso = findAutoIsolirProfile(profNames);
      if (targetUser?.attrs['.id']) {
        await client.command(
          targetIso
            ? ['/ip/hotspot/user/set', `=.id=${targetUser.attrs['.id']}`, `=profile=${targetIso}`]
            : ['/ip/hotspot/user/set', `=.id=${targetUser.attrs['.id']}`, '=disabled=yes'],
          8000
        );
      }
      await removeActive();
      return targetIso
        ? { status: 'Terpakai', disabled: false, resultText: `Dipindah ke profil ${targetIso} & diputus` }
        : { status: 'Nonaktif', disabled: true, resultText: 'Profil isolir tidak ditemukan, dinonaktifkan & diputus' };
    }

    if (targetUser?.attrs['.id']) {
      await client.command(
        ['/ip/hotspot/user/set', `=.id=${targetUser.attrs['.id']}`, '=disabled=yes'],
        8000
      );
    }
    await removeActive();
    return { status: 'Nonaktif', disabled: true, resultText: 'Dinonaktifkan & diputus' };
  } finally {
    client.close();
  }
}

async function runHotspotExpiryWorkerTick() {
  if (hotspotExpiryBusy) return;
  hotspotExpiryBusy = true;
  try {
    const nowMs = Date.now();
    let changed = false;
    for (const ws of Object.values(appStore.workspaces)) {
      if (!Array.isArray(ws.hotspotVouchers) || ws.hotspotVouchers.length === 0) continue;
      const routers = (Array.isArray(ws.routers) ? ws.routers : [])
        .map((r) => r as Record<string, unknown>)
        .filter((r) => Boolean(String(r.address || r.host || '').trim()) && Boolean(String(r.username || '').trim()));

      for (let i = ws.hotspotVouchers.length - 1; i >= 0; i -= 1) {
        const v = ws.hotspotVouchers[i];
        if (!v?.expiresAt || v.expiredHandledAt) continue;
        const expMs = new Date(v.expiresAt).getTime();
        if (Number.isNaN(expMs) || expMs > nowMs) continue;

        const targetRouter = v.routerId
          ? routers.find((r) => String(r.id || '') === v.routerId)
          : routers[0];
        if (!targetRouter) continue;

        try {
          const creds: RouterCredentials = {
            address: String(targetRouter.address || targetRouter.host || ''),
            host: String(targetRouter.host || targetRouter.address || ''),
            port: Number(targetRouter.port || 0) || undefined,
            username: String(targetRouter.username || ''),
            password: String(targetRouter.password || ''),
            mode: String(targetRouter.mode || 'auto') as RouterCredentials['mode'],
          };
          const outcome = await executeHotspotExpiryOnRouter(creds, v);
          v.expiredHandledAt = new Date().toISOString();
          v.expiredResult = outcome.resultText;
          v.status = outcome.status;
          v.disabled = outcome.disabled;
          ws.activities.unshift({
            id: crypto.randomUUID(),
            username: 'Hotspot Worker',
            action: `Waktu Habis Hotspot: ${v.username}`,
            detail: outcome.resultText,
            category: 'hotspot',
            deviceLabel: 'Server Worker',
            timestamp: new Date().toISOString(),
          });
          if (outcome.removed) {
            ws.hotspotVouchers.splice(i, 1);
          }
          touchWorkspaceVersion(ws);
          changed = true;
        } catch {
          // Router may be temporarily offline; retry on next tick
        }
      }
    }
    if (changed) {
      saveStore(appStore);
    }
  } finally {
    hotspotExpiryBusy = false;
  }
}

function startHotspotExpiryScheduler() {
  if (hotspotExpiryTimer) return;
  hotspotExpiryTimer = setInterval(() => {
    void runHotspotExpiryWorkerTick();
  }, 60 * 1000);
  console.log('[Hotspot Worker] Scheduler masa aktif & isolir Hotspot aktif (cek tiap 60 detik).');
}

// ============================================================================
// SCHEDULER BACKEND AUTO-ISOLIR 24/7 (ZONA WAKTU TERKUNCI: Asia/Jakarta / WIB)
// ============================================================================

const AUTO_ISOLIR_TIMEZONE = 'Asia/Jakarta';
const AUTO_ISOLIR_RUN_HOUR_WIB = 1;
const AUTO_ISOLIR_RUN_MINUTE_WIB = 0;
const AUTO_ISOLIR_MAX_SUCCEEDED_KEYS = 5000;
const AUTO_ISOLIR_CATCHUP_DELAY_MS = 15 * 1000;

let autoIsolirBatchRunning = false;
let lastAutoIsolirWibDateKey = '';
const autoIsolirSucceededKeys = new Set<string>();
const autoIsolirAttemptedByDayKeys = new Set<string>();
let autoIsolirTimer: ReturnType<typeof setInterval> | null = null;
let autoIsolirCatchupTimer: ReturnType<typeof setTimeout> | null = null;

function isAtOrPastAutoIsolirTimeWib(wib: { hour: number; minute: number }): boolean {
  const currentMinutes = wib.hour * 60 + wib.minute;
  const scheduledMinutes = AUTO_ISOLIR_RUN_HOUR_WIB * 60 + AUTO_ISOLIR_RUN_MINUTE_WIB;
  return currentMinutes >= scheduledMinutes;
}

function getPersistedAutoIsolirDailyLockKey(): string {
  const st = appStore.autoIsolirState;
  return String(st?.lastCompletedWibDateKey || st?.lastStartedWibDateKey || '').trim();
}

function isAutoIsolirDayLocked(wibDateKey: string): boolean {
  if (!wibDateKey) return false;
  const st = appStore.autoIsolirState;
  return (
    lastAutoIsolirWibDateKey === wibDateKey ||
    st?.lastCompletedWibDateKey === wibDateKey ||
    st?.lastStartedWibDateKey === wibDateKey
  );
}

function hydrateAutoIsolirSchedulerState() {
  const st = appStore.autoIsolirState;
  if (!st) return;
  const lockKey = getPersistedAutoIsolirDailyLockKey();
  if (lockKey) {
    lastAutoIsolirWibDateKey = lockKey;
  }
  if (Array.isArray(st.succeededKeys)) {
    for (const k of st.succeededKeys) {
      if (k) autoIsolirSucceededKeys.add(k);
    }
  }
}

function persistAutoIsolirState(patch: Partial<AutoIsolirSchedulerState>) {
  const prev = appStore.autoIsolirState || {};
  const nextKeys = Array.from(autoIsolirSucceededKeys).slice(-AUTO_ISOLIR_MAX_SUCCEEDED_KEYS);
  appStore.autoIsolirState = {
    ...prev,
    ...patch,
    succeededKeys: nextKeys,
  };
  saveStore(appStore);
}

function getNowWibPartsServer(nowMs: number = Date.now()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateKey: string;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: AUTO_ISOLIR_TIMEZONE,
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

function isPastAutoIsolirDateWib(
  billingMonth: number,
  billingYear: number,
  dueDay = 5,
  toleranceDays = 0,
  nowMs: number = Date.now()
): boolean {
  const safeDueDay = Math.min(28, Math.max(1, Number(dueDay) || 5));
  const safeTolerance = Math.min(30, Math.max(0, Number(toleranceDays) || 0));
  // Asia/Jakarta (WIB) selalu UTC+07:00 tanpa DST -> 23:59:59 WIB = 16:59:59 UTC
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

function parseFirstBillingPeriodForScheduler(
  rawDate: unknown
): { year: number; month: number } | null {
  const s = String(rawDate ?? '').trim();
  const m = s.match(/^(\d{4})-(\d{1,2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
}

function resolveServerSafeOriginalProfile(
  cust: Record<string, unknown>,
  router: Record<string, unknown> | undefined,
  packages: Array<Record<string, unknown>>,
  isolirProfileName: string
): string | undefined {
  const storedPrev = String(cust.previousPppoeProfile ?? cust.previous_profile ?? '').trim();
  if (storedPrev && !isIsolirProfileName(storedPrev, isolirProfileName)) return storedPrev;

  const pkgId = String(cust.packageId ?? '').trim();
  const matchedPkg = pkgId ? packages.find((p) => String(p.id || '') === pkgId) : undefined;
  const pkgProfile = String(matchedPkg?.pppoeProfile ?? '').trim();
  if (pkgProfile && !isIsolirProfileName(pkgProfile, isolirProfileName)) return pkgProfile;

  const currProfile = String(cust.pppoeProfile ?? '').trim();
  if (currProfile && !isIsolirProfileName(currProfile, isolirProfileName)) return currProfile;

  const pppoeUser = String(cust.pppoeUsername ?? '').trim().toLowerCase();
  const syncedSecrets = Array.isArray(router?.syncedSecrets)
    ? (router?.syncedSecrets as Array<Record<string, unknown>>)
    : [];
  if (pppoeUser && syncedSecrets.length > 0) {
    const matchedSecret = syncedSecrets.find(
      (s) => String(s.name ?? '').trim().toLowerCase() === pppoeUser
    );
    const secProf = String(matchedSecret?.profile ?? '').trim();
    if (secProf && !isIsolirProfileName(secProf, isolirProfileName)) return secProf;
  }
  return undefined;
}

function findOverdueUnpaidPeriodKeysWib(
  cust: Record<string, unknown>,
  custPayments: Array<Record<string, unknown>>,
  dueDay: number,
  toleranceDays: number,
  wibNow: { year: number; month: number },
  nowMs: number
): string[] {
  const currentOrd = wibNow.year * 12 + wibNow.month;
  const firstBilling = parseFirstBillingPeriodForScheduler(
    cust.firstBillingDate ?? cust.first_billing_date
  );
  let startOrd = currentOrd;
  if (firstBilling) {
    startOrd = firstBilling.year * 12 + firstBilling.month;
  } else {
    for (const p of custPayments) {
      const py = Number(p.billingYear ?? p.billing_year);
      const pm = Number(p.billingMonth ?? p.billing_month);
      if (Number.isInteger(py) && Number.isInteger(pm) && py >= 2000 && pm >= 1 && pm <= 12) {
        const ord = py * 12 + pm;
        if (ord < startOrd) startOrd = ord;
      }
    }
  }
  // Batasi lookback maksimal 24 bulan agar tetap ringan dan aman
  const minOrd = currentOrd - 24;
  if (startOrd < minOrd) startOrd = minOrd;

  const paidSet = new Set<string>();
  for (const p of custPayments) {
    const py = Number(p.billingYear ?? p.billing_year);
    const pm = Number(p.billingMonth ?? p.billing_month);
    if (Number.isInteger(py) && Number.isInteger(pm) && pm >= 1 && pm <= 12) {
      paidSet.add(`${py}-${String(pm).padStart(2, '0')}`);
    }
  }

  const overdue: string[] = [];
  for (let ord = startOrd; ord <= currentOrd; ord += 1) {
    const y = Math.floor((ord - 1) / 12);
    const m = ((ord - 1) % 12) + 1;
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (paidSet.has(key)) continue;
    if (isPastAutoIsolirDateWib(m, y, dueDay, toleranceDays, nowMs)) {
      overdue.push(key);
    }
  }
  return overdue;
}

async function runAutoIsolirSchedulerBatch(
  trigger: 'cron' | 'catchup' | 'manual',
  wibDateKey: string
) {
  if (autoIsolirBatchRunning) {
    console.log(
      `[Auto-Isolir WIB] Skip trigger=${trigger} tanggal=${wibDateKey}: batch sebelumnya masih berjalan.`
    );
    return;
  }

  const isDailyScheduled = trigger === 'cron' || trigger === 'catchup';
  if (
    isDailyScheduled &&
    (appStore.autoIsolirState?.lastCompletedWibDateKey === wibDateKey ||
      appStore.autoIsolirState?.lastStartedWibDateKey === wibDateKey)
  ) {
    lastAutoIsolirWibDateKey = wibDateKey;
    console.log(
      `[Auto-Isolir WIB] Skip trigger=${trigger} tanggal=${wibDateKey}: lock harian WIB sudah tercatat.`
    );
    return;
  }

  autoIsolirBatchRunning = true;
  const startedAt = Date.now();
  const startedAtIso = new Date(startedAt).toISOString();
  const wibNow = getNowWibPartsServer(startedAt);
  let totalSuccess = 0;
  let totalSkipped = 0;
  let totalFailed = 0;
  let storeChanged = false;

  if (isDailyScheduled) {
    lastAutoIsolirWibDateKey = wibDateKey;
    try {
      persistAutoIsolirState({
        lastStartedWibDateKey: wibDateKey,
        lastTrigger: trigger,
        lastStartedAt: startedAtIso,
      });
    } catch (err) {
      console.error('[Auto-Isolir WIB] Gagal menyimpan lock mulai harian:', err);
    }
  }

  try {
    console.log(
      `[Auto-Isolir WIB] Mulai batch trigger=${trigger} tanggalWIB=${wibDateKey} jamWIB=${String(wibNow.hour).padStart(2, '0')}:${String(wibNow.minute).padStart(2, '0')}`
    );

    // Bersihkan marker attempt harian lama agar retry gagal bisa jalan di hari berikutnya
    for (const k of Array.from(autoIsolirAttemptedByDayKeys)) {
      if (!k.startsWith(`${wibDateKey}::`)) {
        autoIsolirAttemptedByDayKeys.delete(k);
      }
    }

    const workspaces = Object.values(appStore.workspaces || {});
    for (const ws of workspaces) {
      if (!ws || !ws.profile?.autoIsolirEnabled) continue;

      const wsId = ws.id;
      const dueDay = Math.min(28, Math.max(1, Number(ws.profile.dueDay ?? 5) || 5));
      const toleranceDays = Math.min(30, Math.max(0, Number(ws.profile.toleranceDays ?? 0) || 0));
      const defaultIsolirProfile = String(ws.profile.isolirProfile || 'isolir').trim() || 'isolir';

      const customers = Array.isArray(ws.customers)
        ? (ws.customers as Array<Record<string, unknown>>)
        : [];
      const payments = Array.isArray(ws.payments)
        ? (ws.payments as Array<Record<string, unknown>>)
        : [];
      const routers = Array.isArray(ws.routers)
        ? (ws.routers as Array<Record<string, unknown>>)
        : [];
      const packages = Array.isArray(ws.packages)
        ? (ws.packages as Array<Record<string, unknown>>)
        : [];

      const paymentsByCustomer = new Map<string, Array<Record<string, unknown>>>();
      for (const p of payments) {
        const cid = String(p.customerId ?? p.customer_id ?? '').trim();
        if (!cid) continue;
        const list = paymentsByCustomer.get(cid);
        if (list) list.push(p);
        else paymentsByCustomer.set(cid, [p]);
      }

      let wsSuccess = 0;
      let wsSkipped = 0;
      let wsFailed = 0;
      const wsSuccessLabels: string[] = [];

      for (const cust of customers) {
        const custId = String(cust.id || '').trim();
        const custName = String(cust.name || custId || 'Pelanggan').trim();
        const pppoeUsername = String(cust.pppoeUsername ?? cust.pppoe_username ?? '').trim();
        const currentStatus = String(cust.mikrotikStatus ?? cust.mikrotik_status ?? 'Aktif').trim();
        const activationStatus = String(
          cust.activationStatus ?? cust.activation_status ?? ''
        ).trim();
        const isExempt =
          activationStatus === 'Gratis' ||
          Boolean(cust.isIsolirExempt) ||
          Boolean(cust.isVip) ||
          Boolean(cust.bebasIsolir);

        if (!custId) continue;

        if (isExempt) {
          wsSkipped += 1;
          totalSkipped += 1;
          continue;
        }
        if (currentStatus === 'Isolir' || currentStatus === 'Non Aktif') {
          wsSkipped += 1;
          totalSkipped += 1;
          continue;
        }

        const custPayments = paymentsByCustomer.get(custId) || [];
        const overduePeriods = findOverdueUnpaidPeriodKeysWib(
          cust,
          custPayments,
          dueDay,
          toleranceDays,
          wibNow,
          startedAt
        );
        if (overduePeriods.length === 0) {
          continue;
        }

        const latestOverdueKey = overduePeriods[overduePeriods.length - 1];
        const idempotencyKey = `${wsId}::${custId}::${latestOverdueKey}`;
        const dailyAttemptKey = `${wibDateKey}::${wsId}::${custId}`;

        if (
          autoIsolirSucceededKeys.has(idempotencyKey) ||
          autoIsolirAttemptedByDayKeys.has(dailyAttemptKey)
        ) {
          wsSkipped += 1;
          totalSkipped += 1;
          console.log('[Auto-Isolir WIB] dilewati (idempotency)', {
            workspaceId: wsId,
            customerId: custId,
            customerName: custName,
            pppoeUsername,
            periods: overduePeriods,
          });
          continue;
        }

        if (!pppoeUsername) {
          wsSkipped += 1;
          totalSkipped += 1;
          autoIsolirAttemptedByDayKeys.add(dailyAttemptKey);
          console.log('[Auto-Isolir WIB] dilewati (pppoeUsername kosong)', {
            workspaceId: wsId,
            customerId: custId,
            customerName: custName,
            periods: overduePeriods,
          });
          continue;
        }

        const custRouterId = String(cust.routerId ?? cust.router_id ?? '').trim();
        const linkedRouterRaw =
          (custRouterId ? routers.find((r) => String(r.id || '') === custRouterId) : undefined) ||
          routers.find((r) => r.lastSyncStatus === 'connected') ||
          routers[0];

        if (
          !linkedRouterRaw ||
          (!String(linkedRouterRaw.host || '').trim() &&
            !String(linkedRouterRaw.address || '').trim())
        ) {
          wsSkipped += 1;
          totalSkipped += 1;
          autoIsolirAttemptedByDayKeys.add(dailyAttemptKey);
          console.log('[Auto-Isolir WIB] dilewati (router MikroTik belum dikonfigurasi)', {
            workspaceId: wsId,
            customerId: custId,
            customerName: custName,
            pppoeUsername,
          });
          continue;
        }

        const isolirProfileName =
          String(linkedRouterRaw.isolirProfile || defaultIsolirProfile).trim() || 'isolir';
        const safeFallbackProfile = resolveServerSafeOriginalProfile(
          cust,
          linkedRouterRaw,
          packages,
          isolirProfileName
        );
        const routerCreds: RouterCredentials = {
          host: linkedRouterRaw.host ? String(linkedRouterRaw.host) : undefined,
          address: linkedRouterRaw.address ? String(linkedRouterRaw.address) : undefined,
          port: linkedRouterRaw.port ? Number(linkedRouterRaw.port) : undefined,
          username: String(linkedRouterRaw.username || ''),
          password: String(linkedRouterRaw.password || ''),
          mode: linkedRouterRaw.mode as RouterCredentials['mode'],
          isolirProfile: isolirProfileName,
        };

        autoIsolirAttemptedByDayKeys.add(dailyAttemptKey);
        try {
          // Gunakan fungsi yang sama dengan Isolir manual: cari berdasarkan PPPoE name,
          // simpan profil lama, ubah ke profil isolir, lalu disconnect /ppp/active.
          const mtRes = await setMikrotikCustomerStatus(
            routerCreds,
            { pppoeUsername },
            'Isolir'
          );

          const preservedPreviousProfile =
            (mtRes.previousProfile &&
            !isIsolirProfileName(mtRes.previousProfile, isolirProfileName)
              ? mtRes.previousProfile.trim()
              : undefined) || safeFallbackProfile;
          const appliedProfile = String(mtRes.appliedProfile || isolirProfileName).trim();
          const nowIso = new Date().toISOString();

          cust.mikrotikStatus = 'Isolir';
          cust.pppoeProfile = appliedProfile;
          if (preservedPreviousProfile) {
            cust.previousPppoeProfile = preservedPreviousProfile;
            cust.previous_profile = preservedPreviousProfile;
          }
          cust.offlineSince = cust.offlineSince || nowIso;
          cust.lastStatusChangeAt = nowIso;
          cust.lastUpdatedAt = nowIso;
          touchWorkspaceVersion(ws, nowIso);

          autoIsolirSucceededKeys.add(idempotencyKey);
          storeChanged = true;
          wsSuccess += 1;
          totalSuccess += 1;
          wsSuccessLabels.push(`${custName} (${pppoeUsername})`);
          console.log('[Auto-Isolir WIB] sukses', {
            workspaceId: wsId,
            customerId: custId,
            customerName: custName,
            pppoeUsername,
            previousProfile: preservedPreviousProfile || '',
            appliedProfile,
            kickedSessions: mtRes.kickedSessions,
            periods: overduePeriods,
          });
        } catch (err) {
          wsFailed += 1;
          totalFailed += 1;
          const errMsg = err instanceof Error ? err.message : String(err);
          console.error('[Auto-Isolir WIB] gagal', {
            workspaceId: wsId,
            customerId: custId,
            customerName: custName,
            pppoeUsername,
            periods: overduePeriods,
            error: errMsg,
          });
        }
      }

      if (wsSuccess > 0 || wsFailed > 0) {
        console.log('[Auto-Isolir WIB] ringkasan workspace', {
          workspaceId: wsId,
          sukses: wsSuccess,
          dilewati: wsSkipped,
          gagal: wsFailed,
        });
      }

      if (wsSuccess > 0) {
        const owner = appStore.users.find((u) => u.id === ws.ownerUserId);
        if (owner) {
          const activityAction =
            trigger === 'catchup'
              ? 'Auto-Isolir Terjadwal Catch-Up (WIB)'
              : trigger === 'manual'
              ? 'Auto-Isolir Manual (WIB)'
              : 'Auto-Isolir Terjadwal (01:00 WIB)';
          appendUserActivity(owner, {
            action: activityAction,
            detail: `${wsSuccess} sukses, ${wsSkipped} dilewati, ${wsFailed} gagal (jatuh tempo tgl ${dueDay} + ${toleranceDays} hr WIB). ${wsSuccessLabels.slice(0, 5).join(', ')}`,
            category: 'mikrotik',
            deviceLabel: 'Server Scheduler WIB',
          });
        }
        dualWriteWorkspaceSnapshot(wsId, ws);
      }
    }

    if (isDailyScheduled) {
      persistAutoIsolirState({
        lastStartedWibDateKey: wibDateKey,
        lastCompletedWibDateKey: wibDateKey,
        lastTrigger: trigger,
        lastCompletedAt: new Date().toISOString(),
      });
    } else if (storeChanged) {
      saveStore(appStore);
    }

    console.log(
      `[Auto-Isolir WIB] Selesai batch trigger=${trigger} tanggalWIB=${wibDateKey} durasi=${Date.now() - startedAt}ms sukses=${totalSuccess} dilewati=${totalSkipped} gagal=${totalFailed}`
    );
  } finally {
    autoIsolirBatchRunning = false;
  }
}

function startAutoIsolirBackendScheduler() {
  if (autoIsolirTimer) return;
  hydrateAutoIsolirSchedulerState();

  const checkTick = () => {
    const wib = getNowWibPartsServer();
    if (!isAtOrPastAutoIsolirTimeWib(wib)) return;
    if (isAutoIsolirDayLocked(wib.dateKey)) return;

    const isExactMinute =
      wib.hour === AUTO_ISOLIR_RUN_HOUR_WIB &&
      wib.minute === AUTO_ISOLIR_RUN_MINUTE_WIB;
    const trigger: 'cron' | 'catchup' = isExactMinute ? 'cron' : 'catchup';

    if (trigger === 'catchup') {
      console.log(
        `[Auto-Isolir WIB] Catch-up aktif untuk tanggalWIB=${wib.dateKey} (server aktif pada ${String(wib.hour).padStart(2, '0')}:${String(wib.minute).padStart(2, '0')} WIB, melewati 01:00 WIB).`
      );
    }
    void runAutoIsolirSchedulerBatch(trigger, wib.dateKey);
  };

  autoIsolirTimer = setInterval(checkTick, 30 * 1000);
  const wibNow = getNowWibPartsServer();
  const alreadyLockedToday = isAutoIsolirDayLocked(wibNow.dateKey);
  if (isAtOrPastAutoIsolirTimeWib(wibNow) && !alreadyLockedToday) {
    autoIsolirCatchupTimer = setTimeout(() => {
      autoIsolirCatchupTimer = null;
      checkTick();
    }, AUTO_ISOLIR_CATCHUP_DELAY_MS);
    autoIsolirCatchupTimer.unref?.();
    console.log(
      `[Auto-Isolir WIB] Jadwal catch-up disiapkan dalam ${AUTO_ISOLIR_CATCHUP_DELAY_MS / 1000} detik untuk tanggalWIB=${wibNow.dateKey} (waktu saat ini ${String(wibNow.hour).padStart(2, '0')}:${String(wibNow.minute).padStart(2, '0')} WIB).`
    );
  }
  console.log(
    `[Auto-Isolir WIB] Scheduler aktif (harian pukul 01:00 WIB + catch-up aman / ${AUTO_ISOLIR_TIMEZONE}). Waktu server saat ini: ${wibNow.dateKey} ${String(wibNow.hour).padStart(2, '0')}:${String(wibNow.minute).padStart(2, '0')} WIB${alreadyLockedToday ? ` · lock harian ${wibNow.dateKey} aktif` : ''}`
  );
}

startServer();

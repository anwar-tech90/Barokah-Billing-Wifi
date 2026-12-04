import express from 'express';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'app-store.json');
const BACKUP_STORE_PATH = path.resolve(DATA_DIR, 'app-store.backup.json');
const SECRET_PATH = path.resolve(DATA_DIR, '.app-secret');
if (
  !STORE_PATH.startsWith(DATA_DIR + path.sep) ||
  !BACKUP_STORE_PATH.startsWith(DATA_DIR + path.sep) ||
  !SECRET_PATH.startsWith(DATA_DIR + path.sep)
) {
  throw new Error('Invalid store path');
}

function loadOrCreateAppSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(SECRET_PATH)) {
      const existing = fs.readFileSync(SECRET_PATH, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SECRET_PATH, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = loadOrCreateAppSecret();
const VAULT_KEY = crypto.createHash('sha256').update(`${SESSION_SECRET}:admin-vault`).digest();

function encryptVault(plaintext: string): string {
  if (!plaintext) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', VAULT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptVault(vault?: string): string | null {
  if (!vault || !vault.includes(':')) return null;
  const parts = vault.split(':');
  if (parts.length !== 3) return null;
  const [ivHex, tagHex, ctHex] = parts;
  if (!ivHex || !tagHex || !ctHex) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', VAULT_KEY, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(ctHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

const USER_COOKIE_NAME = 'brkn_session';
const CUSTOMER_COOKIE_NAME = 'brkn_customer_session';

function parseCookies(req: express.Request): Record<string, string> {
  const raw = req.headers.cookie || '';
  const result: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function formatSetCookie(
  req: express.Request,
  name: string,
  value: string,
  maxAgeSec: number
): string {
  const isHttps =
    req.secure ||
    String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https' ||
    String(req.headers.origin || '').startsWith('https://');
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'HttpOnly',
    'Path=/',
    maxAgeSec > 0
      ? `Max-Age=${maxAgeSec}`
      : 'Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    isHttps ? 'Secure; SameSite=None; Partitioned' : 'SameSite=Lax',
  ];
  return attrs.join('; ');
}

function setSessionCookies(
  req: express.Request,
  res: express.Response,
  cookies: Array<{ name: string; value: string; maxAgeSec: number }>
) {
  res.setHeader(
    'Set-Cookie',
    cookies.map((c) => formatSetCookie(req, c.name, c.value, c.maxAgeSec))
  );
}

const DEFAULT_LOGO_URL = '/assets/aistudio/Logo_Barokah_net_78eb2be1.jpeg';

const DEFAULT_PROFILE = {
  businessName: 'Barokah.Net',
  waBrandName: 'Abrizam.Net',
  adminWa: '085230807992',
  logoUrl: DEFAULT_LOGO_URL,
  dueStartDay: 1,
  dueDay: 5,
  lateToleranceDays: 3,
  autoIsolirEnabled: false,
  isolirProfile: 'isolir',
  bankInfo: 'Transfer BRI / Transfer Dana / Tunai',
  bankMethodLabel: 'Transfer BRI',
  ewalletMethodLabel: 'Transfer Dana',
  cashMethodLabel: 'Tunai',
  bankName: 'BRI',
  bankAccountNumber: '',
  bankAccountHolder: '',
  qrisUrl: '',
  receiptFooter: 'Layanan Anda tetap aktif. Sampai jumpa bulan depan!',
  autoSyncSeconds: 0,
};

function sanitizeImageDataUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (trimmed === DEFAULT_LOGO_URL) return DEFAULT_LOGO_URL;
  if (
    trimmed.length <= 800_000 &&
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
  ) {
    return trimmed;
  }
  return fallback;
}

function sanitizeLogoUrl(raw: unknown): string {
  return sanitizeImageDataUrl(raw, DEFAULT_LOGO_URL);
}

function sanitizeQrisUrl(raw: unknown): string {
  return sanitizeImageDataUrl(raw, '');
}

type RoleTag = 'admin' | 'teknisi' | 'kasir';

interface StoredUser {
  id: string;
  username: string;
  displayName: string;
  whatsapp?: string;
  passwordHash: string;
  passwordVault?: string;
  role: 'admin' | 'user';
  roles?: RoleTag[];
  isSuperAdmin?: boolean;
  googleEmail?: string;
  parentAdminId?: string;
  status: 'pending' | 'approved' | 'rejected';
  workspaceId: string;
  tokenVersion: number;
  createdAt: string;
  approvedAt?: string;
  firstLoginAt?: string;
}

interface ActivityRecord {
  id: string;
  username: string;
  action: string;
  detail: string;
  category: 'auth' | 'customer' | 'payment' | 'mikrotik' | 'remote-ont' | 'settings';
  deviceLabel: string;
  timestamp: string;
}

interface DepositRecordItem {
  id: string;
  kasirUserId?: string;
  kasirUsername: string;
  kasirName: string;
  amount: number;
  paymentIds: string[];
  paymentCount: number;
  billingMonth?: number;
  billingYear?: number;
  note?: string;
  status: 'Menunggu' | 'Diterima';
  submittedAt: string;
  confirmedAt?: string;
  confirmedByUsername?: string;
  confirmedByName?: string;
}

interface WorkspaceData {
  id: string;
  ownerUserId: string;
  createdAt: string;
  updatedAt: string;
  customers: unknown[];
  payments: unknown[];
  expenses: unknown[];
  packages: unknown[];
  tickets: unknown[];
  profile: Record<string, unknown>;
  routers: unknown[];
  notifications: unknown[];
  remoteDevices: unknown[];
  deposits?: DepositRecordItem[];
  activities: ActivityRecord[];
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

interface AppStore {
  users: StoredUser[];
  workspaces: Record<string, WorkspaceData>;
  routerWorkspaceMap: Record<string, RouterClaim>;
  trafficHistory: Record<string, TrafficPoint[]>;
}

function createEmptyWorkspace(id: string, ownerUserId: string): WorkspaceData {
  const nowIso = new Date().toISOString();
  return {
    id,
    ownerUserId,
    createdAt: nowIso,
    updatedAt: nowIso,
    customers: [],
    payments: [],
    expenses: [],
    packages: [],
    tickets: [],
    profile: { ...DEFAULT_PROFILE },
    routers: [],
    notifications: [],
    remoteDevices: [],
    deposits: [],
    activities: [],
  };
}

function normalizeParsedStore(parsed: Partial<AppStore>): AppStore {
  return {
    users: Array.isArray(parsed.users) ? parsed.users : [],
    workspaces: parsed.workspaces && typeof parsed.workspaces === 'object' ? parsed.workspaces : {},
    routerWorkspaceMap:
      parsed.routerWorkspaceMap && typeof parsed.routerWorkspaceMap === 'object'
        ? parsed.routerWorkspaceMap
        : {},
    trafficHistory:
      parsed.trafficHistory && typeof parsed.trafficHistory === 'object'
        ? parsed.trafficHistory
        : {},
  };
}

function tryReadStoreFile(filePath: string): AppStore | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw) as Partial<AppStore>;
    return normalizeParsedStore(parsed);
  } catch {
    return null;
  }
}

function loadStore(): AppStore {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const primary = tryReadStoreFile(STORE_PATH);
    const backup = tryReadStoreFile(BACKUP_STORE_PATH);

    if (primary && primary.users.length > 0) {
      if (backup && backup.users.length > primary.users.length) {
        return backup;
      }
      return primary;
    }
    if (backup && backup.users.length > 0) {
      try {
        fs.writeFileSync(STORE_PATH, JSON.stringify(backup, null, 2), 'utf8');
      } catch {
        // Ignore write error on recovery
      }
      return backup;
    }
    if (primary) return primary;
    if (backup) return backup;
    return {
      users: [],
      workspaces: {},
      routerWorkspaceMap: {},
      trafficHistory: {},
    };
  } catch {
    return {
      users: [],
      workspaces: {},
      routerWorkspaceMap: {},
      trafficHistory: {},
    };
  }
}

function saveStore(store: AppStore) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const serialized = JSON.stringify(store, null, 2);
  const tmpPath = path.resolve(DATA_DIR, `app-store.${process.pid}.${Date.now()}.tmp`);
  if (!tmpPath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid temp path');
  }
  fs.writeFileSync(tmpPath, serialized, 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);

  // Maintain secondary atomic backup whenever there is meaningful user/workspace data
  if (store.users.length > 0) {
    const tmpBackupPath = path.resolve(DATA_DIR, `app-store-bak.${process.pid}.${Date.now()}.tmp`);
    if (tmpBackupPath.startsWith(DATA_DIR + path.sep)) {
      fs.writeFileSync(tmpBackupPath, serialized, 'utf8');
      fs.renameSync(tmpBackupPath, BACKUP_STORE_PATH);
    }
  }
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
  const cleaned = String(raw || '').replace(/[^0-9]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('0')) return '62' + cleaned.slice(1);
  if (cleaned.startsWith('8')) return '62' + cleaned;
  return cleaned;
}

function signCustomerToken(customerId: string, workspaceId: string, pppoeUsername: string): string {
  const payload = {
    kind: 'customer',
    sub: customerId,
    ws: workspaceId,
    pppoe: pppoeUsername,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

interface VerifiedCustomerSession {
  customer: Record<string, unknown>;
  workspace: WorkspaceData;
}

function verifyCustomerToken(token: string, store: AppStore): VerifiedCustomerSession | null {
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
    return { customer: found, workspace: ws };
  } catch {
    return null;
  }
}

function normalizeRoleTags(raw: unknown, fallbackRole: 'admin' | 'user'): RoleTag[] {
  const allowed = new Set<RoleTag>(['admin', 'teknisi', 'kasir']);
  const arr = Array.isArray(raw) ? raw : [];
  const cleaned: RoleTag[] = [];
  for (const item of arr) {
    const val = String(item || '').trim().toLowerCase() as RoleTag;
    if (allowed.has(val) && !cleaned.includes(val)) {
      cleaned.push(val);
    }
  }
  if (cleaned.length > 0) return cleaned;
  return fallbackRole === 'admin' ? ['admin'] : ['teknisi', 'kasir'];
}

function toPublicUser(user: StoredUser, includeVaultPassword = false) {
  const roles = normalizeRoleTags(user.roles, user.role);
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    whatsapp: user.whatsapp,
    role: user.role,
    roles,
    isSuperAdmin: Boolean(user.isSuperAdmin),
    googleEmail: user.googleEmail,
    parentAdminId: user.parentAdminId,
    ...(includeVaultPassword
      ? { adminPassword: decryptVault(user.passwordVault) }
      : {}),
    status: user.status,
    workspaceId: user.workspaceId,
    createdAt: user.createdAt,
    approvedAt: user.approvedAt,
    firstLoginAt: user.firstLoginAt,
  };
}

const appStore = loadStore();

// Migrate legacy fields, payment method labels, and Super Admin flags
let storeMigrated = false;
for (const ws of Object.values(appStore.workspaces)) {
  if (!ws || typeof ws !== 'object') continue;
  if (!Array.isArray(ws.remoteDevices)) {
    ws.remoteDevices = [];
    storeMigrated = true;
  }
  if (!Array.isArray(ws.deposits)) {
    ws.deposits = [];
    storeMigrated = true;
  }
  if (!Array.isArray(ws.activities)) {
    ws.activities = [];
    storeMigrated = true;
  }
  if (ws.profile && typeof ws.profile === 'object') {
    if (ws.profile.adminWa === '+6285233334444') {
      ws.profile.adminWa = '085230807992';
      storeMigrated = true;
    }
    if (ws.profile.dueStartDay === undefined) {
      ws.profile.dueStartDay = 1;
      storeMigrated = true;
    }
    if (ws.profile.lateToleranceDays === undefined) {
      ws.profile.lateToleranceDays = 3;
      storeMigrated = true;
    }
    if (ws.profile.autoIsolirEnabled === undefined) {
      ws.profile.autoIsolirEnabled = false;
      storeMigrated = true;
    }
    if (ws.profile.logoUrl === undefined) {
      ws.profile.logoUrl = DEFAULT_LOGO_URL;
      storeMigrated = true;
    }
    if (ws.profile.bankMethodLabel === undefined) {
      ws.profile.bankMethodLabel = DEFAULT_PROFILE.bankMethodLabel;
      storeMigrated = true;
    }
    if (ws.profile.ewalletMethodLabel === undefined) {
      ws.profile.ewalletMethodLabel = DEFAULT_PROFILE.ewalletMethodLabel;
      storeMigrated = true;
    }
    if (ws.profile.cashMethodLabel === undefined) {
      ws.profile.cashMethodLabel = DEFAULT_PROFILE.cashMethodLabel;
      storeMigrated = true;
    }
    if (ws.profile.bankName === undefined) {
      ws.profile.bankName = DEFAULT_PROFILE.bankName;
      storeMigrated = true;
    }
    if (ws.profile.bankAccountNumber === undefined) {
      ws.profile.bankAccountNumber = DEFAULT_PROFILE.bankAccountNumber;
      storeMigrated = true;
    }
    if (ws.profile.bankAccountHolder === undefined) {
      ws.profile.bankAccountHolder = DEFAULT_PROFILE.bankAccountHolder;
      storeMigrated = true;
    }
    if (ws.profile.qrisUrl === undefined) {
      ws.profile.qrisUrl = DEFAULT_PROFILE.qrisUrl;
      storeMigrated = true;
    }
  }
}

for (const u of appStore.users) {
  if (!Array.isArray(u.roles) || u.roles.length === 0) {
    u.roles = u.role === 'admin' ? ['admin'] : ['teknisi', 'kasir'];
    storeMigrated = true;
  }
}

if (!appStore.users.some((u) => u.isSuperAdmin)) {
  const superTarget =
    appStore.users.find((u) => u.username.toLowerCase() === 'abrizam' && u.role === 'admin') ||
    appStore.users.find((u) => u.role === 'admin');
  if (superTarget) {
    superTarget.isSuperAdmin = true;
    superTarget.roles = ['admin'];
    storeMigrated = true;
  }
}

if (storeMigrated) {
  saveStore(appStore);
}

// Bootstrap primary Super Admin account safely using env override or precomputed salted scrypt hash
const DEFAULT_ADMIN_SCRYPT_HASH =
  '114fa418b186539b2c19aee278b9c5ea:1a1be65fd2ff355ed6b2862e5ebfb12453a60e5cff93b6bdcc311d23f4a9b4f90d0d54b29cab9b8135fb01a94e7e2384af75ff47377e0ae5f8c6badfeaaae954';
const envAdminPass = (process.env.ADMIN_PASSCODE || '').trim();
const envAdminUser = (process.env.ADMIN_USERNAME || 'abrizam').trim();
if (!appStore.users.some((u) => u.role === 'admin')) {
  const adminId = `USR-ADMIN-${Date.now()}`;
  const wsId = `WS-${adminId}`;
  const nowIso = new Date().toISOString();
  const initialUsername =
    envAdminUser === 'MY_ADMIN_USERNAME' || !envAdminUser ? 'abrizam' : envAdminUser;
  const hasCustomPass = Boolean(envAdminPass && envAdminPass !== 'MY_ADMIN_PASSCODE');
  const initialHash = hasCustomPass
    ? hashPassword(envAdminPass)
    : DEFAULT_ADMIN_SCRYPT_HASH;
  appStore.users.push({
    id: adminId,
    username: initialUsername,
    displayName: 'Ahmad Saiful Anwar',
    role: 'admin',
    roles: ['admin'],
    isSuperAdmin: true,
    status: 'approved',
    passwordHash: initialHash,
    workspaceId: wsId,
    tokenVersion: 1,
    createdAt: nowIso,
    approvedAt: nowIso,
  });
  appStore.workspaces[wsId] = createEmptyWorkspace(wsId, adminId);
  saveStore(appStore);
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
  ws.updatedAt = record.timestamp;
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
const previousSingleCustomerSnapshots = new Map<
  string,
  { timestamp: number; down: number; up: number }
>();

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

function getRouterKey(host: string, port: number): string {
  return `${host.trim().toLowerCase()}:${port}`;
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

class RouterOsApiClient {
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer = Buffer.alloc(0);
  private pendingSentences: RouterOsSentence[] = [];
  private currentWords: string[] = [];
  private waiters: Array<() => void> = [];

  async connect(host: string, port: number, useTls: boolean, timeoutMs = 5500): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.close();
          reject(new Error(`Timeout koneksi ke ${host}:${port} (${timeoutMs}ms)`));
        }
      }, timeoutMs);

      const onConnect = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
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

      sock.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
    });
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
          if (w) w();
        }
      } else {
        this.currentWords.push(word);
      }
    }

    if (offset > 0) {
      this.buffer = this.buffer.subarray(offset);
    }
  }

  private async nextSentence(timeoutMs = 7000): Promise<RouterOsSentence> {
    if (this.pendingSentences.length > 0) {
      return this.pendingSentences.shift()!;
    }
    return await new Promise<RouterOsSentence>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('RouterOS tidak merespons tepat waktu'));
      }, timeoutMs);

      this.waiters.push(() => {
        clearTimeout(timer);
        const s = this.pendingSentences.shift();
        if (s) resolve(s);
        else reject(new Error('Respons RouterOS kosong'));
      });
    });
  }

  async command(words: string[], timeoutMs = 7000): Promise<RouterOsSentence[]> {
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

  async login(username: string, password: string): Promise<void> {
    const res = await this.command(['/login', `=name=${username}`, `=password=${password}`]);
    const done = res.find((r) => r.type === '!done');
    if (done?.attrs.ret) {
      const challenge = Buffer.from(done.attrs.ret, 'hex');
      const md5 = crypto
        .createHash('md5')
        .update(Buffer.concat([Buffer.from([0x00]), Buffer.from(password, 'utf8'), challenge]))
        .digest('hex');
      await this.command(['/login', `=name=${username}`, `=response=00${md5}`]);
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
  const portPart = port ? `:${port}` : '';
  const url = `${protocol}://${host}${portPart}/rest${endpoint}`;
  const auth = Buffer.from(`${username}:${password}`).toString('base64');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!response.ok) {
      const txt = await response.text();
      throw new Error(`HTTP ${response.status}: ${txt || response.statusText}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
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

function parseQueueRate(rateStr?: string): { upBps: number; downBps: number } {
  if (!rateStr || !rateStr.includes('/')) return { upBps: 0, downBps: 0 };
  const [upStr, downStr] = rateStr.split('/');
  return {
    upBps: Number(upStr) || 0,
    downBps: Number(downStr) || 0,
  };
}

function normalizePppoeIfaceName(ifaceName: string): string {
  let trimmed = ifaceName.trim();
  if (/^<pppoe-/i.test(trimmed) && trimmed.endsWith('>')) {
    trimmed = trimmed.slice(7, -1);
  } else if (/^pppoe-/i.test(trimmed)) {
    trimmed = trimmed.slice(6);
  }
  return trimmed.trim().toLowerCase();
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
    callerId: string;
    downloadBytes: number;
    uploadBytes: number;
    totalBytes: number;
    queueDownBps?: number;
    queueUpBps?: number;
  }>,
  detectedIspIfaceName?: string
) {
  const now = Date.now();
  const prev = previousTrafficSnapshots.get(routerKey);
  const deltaSec = prev ? (now - prev.timestamp) / 1000 : 0;
  const validDelta = deltaSec >= 0.5 && deltaSec <= 300;

  const nextIfaceSnap: Record<string, { rx: number; tx: number }> = {};
  const interfaces = rawInterfaces
    .filter((i) => !/^<pppoe-/i.test(i.name))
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
    const { queueDownBps = 0, queueUpBps = 0, ...cleanSec } = sec;
    nextPppoeSnap[cleanSec.name] = { down: cleanSec.downloadBytes, up: cleanSec.uploadBytes };
    let downloadMbps = 0;
    let uploadMbps = 0;
    if (validDelta && prev?.pppoe[cleanSec.name]) {
      const dDown = cleanSec.downloadBytes - prev.pppoe[cleanSec.name].down;
      const dUp = cleanSec.uploadBytes - prev.pppoe[cleanSec.name].up;
      if (dDown > 0) downloadMbps = Number(((dDown * 8) / deltaSec / 1_000_000).toFixed(2));
      if (dUp > 0) uploadMbps = Number(((dUp * 8) / deltaSec / 1_000_000).toFixed(2));
    }
    if (downloadMbps === 0 && queueDownBps > 0) {
      downloadMbps = Number((queueDownBps / 1_000_000).toFixed(2));
    }
    if (uploadMbps === 0 && queueUpBps > 0) {
      uploadMbps = Number((queueUpBps / 1_000_000).toFixed(2));
    }
    sumPppoeDownMbps += downloadMbps;
    sumPppoeUpMbps += uploadMbps;
    return {
      ...cleanSec,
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

async function syncViaRest(
  host: string,
  port: number,
  useHttps: boolean,
  creds: RouterCredentials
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
      if (a?.name) activeMap.set(String(a.name).trim().toLowerCase(), a);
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
      if (iface?.type === 'pppoe-in' || /^<pppoe-/i.test(iName)) {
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

  const queueByName = new Map<
    string,
    { up: number; down: number; upBps: number; downBps: number }
  >();
  const queueByIp = new Map<
    string,
    { up: number; down: number; upBps: number; downBps: number }
  >();
  if (Array.isArray(queues)) {
    for (const q of queues) {
      const parsedBytes = parseQueueBytes(String(q?.bytes || ''));
      const parsedRate = parseQueueRate(String(q?.rate || ''));
      const entry = { ...parsedBytes, ...parsedRate };
      if (q?.name) queueByName.set(normalizePppoeIfaceName(String(q.name)), entry);
      if (q?.target) {
        const ip = String(q.target).split(',')[0].split('/')[0].trim();
        if (ip) queueByIp.set(ip, entry);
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
  const items = secretList
    .map((s) => {
      const name = String(s.name || '');
      const act = activeMap.get(name.trim().toLowerCase());
      const disabled = s.disabled === 'true' || s.disabled === true;
      const profile = String(s.profile || '');
      const isIsolir =
        Boolean(creds.isolirProfile) &&
        profile.toLowerCase() === String(creds.isolirProfile).toLowerCase();
      const remoteAddress = String(s['remote-address'] || '').trim();
      const activeAddress = act?.address ? String(act.address).trim() : '';
      const effectiveIp = remoteAddress || activeAddress;

      const ifaceStats = ifaceMap.get(name.trim().toLowerCase());
      const qStats =
        queueByName.get(name.trim().toLowerCase()) ||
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
        callerId: String(s['caller-id'] || act?.['caller-id'] || '').trim(),
        downloadBytes,
        uploadBytes,
        totalBytes: downloadBytes + uploadBytes,
        queueDownBps: qStats?.downBps || 0,
        queueUpBps: qStats?.upBps || 0,
      };
    })
    .sort((a, b) => {
      const ipDiff = compareRemoteIp(a.remoteAddress || a.address, b.remoteAddress || b.address);
      return ipDiff !== 0 ? ipDiff : a.name.localeCompare(b.name);
    });

  const routerKey = getRouterKey(host, port);
  const telemetry = buildTelemetryAndTraffic(routerKey, rawInterfaces, items, detectedIspIfaceName);

  const activeCount = items.filter((i) => !i.isIsolir && i.online && !i.disabled).length;
  const isolirCount = items.filter((i) => i.isIsolir).length;
  const nonActiveCount = items.filter((i) => !i.isIsolir && (i.disabled || !i.online)).length;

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
  creds: RouterCredentials
) {
  const client = new RouterOsApiClient();
  try {
    await client.connect(host, port, useTls);
    await client.login(creds.username, creds.password);

    const identityRes = await client.command(['/system/identity/print']);
    const resourceRes = await client.command(['/system/resource/print']).catch(() => []);
    const healthRes = await client.command(['/system/health/print']).catch(() => []);
    const secretRes = await client.command(['/ppp/secret/print']);
    const activeRes = await client.command(['/ppp/active/print']);
    const ifaceRes = await client
      .command([
        '/interface/print',
        '=stats=',
        '=.proplist=name,type,running,disabled,rx-byte,tx-byte,comment',
      ])
      .catch(() =>
        client
          .command([
            '/interface/print',
            '=.proplist=name,type,running,disabled,rx-byte,tx-byte,comment',
          ])
          .catch(() => client.command(['/interface/print']).catch(() => []))
      );
    const queueRes = await client
      .command(['/queue/simple/print', '=stats=', '=.proplist=name,target,bytes,rate'])
      .catch(() =>
        client
          .command(['/queue/simple/print', '=.proplist=name,target,bytes,rate'])
          .catch(() => client.command(['/queue/simple/print']).catch(() => []))
      );
    const dhcpClientRes = await client.command(['/ip/dhcp-client/print']).catch(() => []);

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
      if (row.type === '!re' && row.attrs.name) {
        activeMap.set(row.attrs.name.trim().toLowerCase(), row.attrs);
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
      if (row.attrs.type === 'pppoe-in' || /^<pppoe-/i.test(iName)) {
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
        .command(['/interface/monitor-traffic', `=interface=${candidateWan.name}`, '=once='], 3000)
        .catch(() => []);
      const monAttrs = monRes.find((r) => r.type === '!re')?.attrs;
      if (monAttrs) {
        candidateWan.rxBpsDirect = Number(monAttrs['rx-bits-per-second']) || 0;
        candidateWan.txBpsDirect = Number(monAttrs['tx-bits-per-second']) || 0;
      }
    }

    const queueByName = new Map<
      string,
      { up: number; down: number; upBps: number; downBps: number }
    >();
    const queueByIp = new Map<
      string,
      { up: number; down: number; upBps: number; downBps: number }
    >();
    for (const row of queueRes) {
      if (row.type !== '!re') continue;
      const parsedBytes = parseQueueBytes(row.attrs.bytes);
      const parsedRate = parseQueueRate(row.attrs.rate);
      const entry = { ...parsedBytes, ...parsedRate };
      if (row.attrs.name) queueByName.set(normalizePppoeIfaceName(row.attrs.name), entry);
      if (row.attrs.target) {
        const ip = row.attrs.target.split(',')[0].split('/')[0].trim();
        if (ip) queueByIp.set(ip, entry);
      }
    }

    const items = secretRes
      .filter((r) => r.type === '!re')
      .map((r) => {
        const s = r.attrs;
        const name = s.name || '';
        const act = activeMap.get(name.trim().toLowerCase());
        const disabled = s.disabled === 'true' || s.disabled === 'yes';
        const profile = s.profile || '';
        const isIsolir =
          Boolean(creds.isolirProfile) &&
          profile.toLowerCase() === String(creds.isolirProfile).toLowerCase();
        const remoteAddress = String(s['remote-address'] || '').trim();
        const activeAddress = String(act?.address || '').trim();
        const effectiveIp = remoteAddress || activeAddress;

        const ifaceStats = ifaceMap.get(name.trim().toLowerCase());
        const qStats =
          queueByName.get(name.trim().toLowerCase()) ||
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
          callerId: String(s['caller-id'] || act?.['caller-id'] || '').trim(),
          downloadBytes,
          uploadBytes,
          totalBytes: downloadBytes + uploadBytes,
          queueDownBps: qStats?.downBps || 0,
          queueUpBps: qStats?.upBps || 0,
        };
      })
      .sort((a, b) => {
        const ipDiff = compareRemoteIp(a.remoteAddress || a.address, b.remoteAddress || b.address);
        return ipDiff !== 0 ? ipDiff : a.name.localeCompare(b.name);
      });

    const routerKey = getRouterKey(host, port);
    const telemetry = buildTelemetryAndTraffic(routerKey, rawInterfaces, items, detectedIspIfaceName);

    const activeCount = items.filter((i) => !i.isIsolir && i.online && !i.disabled).length;
    const isolirCount = items.filter((i) => i.isIsolir).length;
    const nonActiveCount = items.filter((i) => !i.isIsolir && (i.disabled || !i.online)).length;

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

async function smartSyncMikrotik(creds: RouterCredentials) {
  const { host, port } = parseHostAndPort(creds);
  if (!host) {
    throw new Error('Alamat / IP MikroTik wajib diisi.');
  }

  const mode = creds.mode || 'auto';

  if (mode === 'rest-http' || mode === 'rest-https') {
    return await syncViaRest(host, port, mode === 'rest-https', creds);
  }
  if (mode === 'api' || mode === 'api-ssl') {
    return await syncViaBinaryApi(host, port, mode === 'api-ssl', creds);
  }

  const isLikelyWinboxPort = port === 8291 || port === 8470 || mode === 'winbox';

  if (!isLikelyWinboxPort) {
    if (port === 443) {
      return await syncViaRest(host, port, true, creds);
    }
    if (port === 80) {
      return await syncViaRest(host, port, false, creds);
    }
    try {
      return await syncViaBinaryApi(host, port, port === 8729, creds);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('invalid user') || msg.toLowerCase().includes('cannot log in')) {
        throw err;
      }
    }
  }

  const [enteredOpen, apiOpen, apiSslOpen, httpsOpen, httpOpen] = await Promise.all([
    checkTcpPort(host, port),
    port === 8728 ? Promise.resolve(false) : checkTcpPort(host, 8728),
    port === 8729 ? Promise.resolve(false) : checkTcpPort(host, 8729),
    port === 443 ? Promise.resolve(false) : checkTcpPort(host, 443),
    port === 80 ? Promise.resolve(false) : checkTcpPort(host, 80),
  ]);

  if (apiOpen) return await syncViaBinaryApi(host, 8728, false, creds);
  if (apiSslOpen) return await syncViaBinaryApi(host, 8729, true, creds);
  if (httpsOpen) return await syncViaRest(host, 443, true, creds);
  if (httpOpen) return await syncViaRest(host, 80, false, creds);

  if (enteredOpen && isLikelyWinboxPort) {
    const err = new Error(
      `Port Winbox ${host}:${port} AKTIF dan dapat dijangkau, namun layanan API (port 8728/8729) masih non-aktif (X) di MikroTik. Aktifkan service "api" di Winbox: IP → Services → api → Enable.`
    ) as Error & { winboxReachable?: boolean; probe?: Record<string, boolean> };
    err.winboxReachable = true;
    err.probe = { winbox: true, api: false, apiSsl: false, www: false, wwwSsl: false };
    throw err;
  }

  throw new Error(
    `Tidak dapat menjangkau ${host}:${port} maupun port API 8728/8729. Periksa IP publik/tunnel dan firewall MikroTik.`
  );
}

async function setMikrotikCustomerStatus(
  creds: RouterCredentials,
  pppoeUsername: string,
  targetStatus: 'Aktif' | 'Non Aktif' | 'Isolir',
  normalProfile?: string,
  kickActive = false
) {
  const { host, port } = parseHostAndPort(creds);
  const isolirProfile = creds.isolirProfile || 'isolir';
  const effectiveMode =
    creds.mode === 'rest-http' || creds.mode === 'rest-https'
      ? creds.mode
      : port === 443
      ? 'rest-https'
      : port === 80
      ? 'rest-http'
      : 'api';

  if (effectiveMode === 'rest-http' || effectiveMode === 'rest-https') {
    const useHttps = effectiveMode === 'rest-https';
    const secrets = await fetchRestApi(
      host,
      port,
      useHttps,
      creds.username,
      creds.password,
      `/ppp/secret?name=${encodeURIComponent(pppoeUsername)}`
    );
    const secret = Array.isArray(secrets) ? secrets[0] : null;
    if (!secret?.['.id']) {
      throw new Error(`Secret PPPoE "${pppoeUsername}" tidak ditemukan di router`);
    }
    const patchBody: Record<string, string> = {};
    if (targetStatus === 'Non Aktif') {
      patchBody.disabled = 'true';
    } else if (targetStatus === 'Isolir') {
      patchBody.disabled = 'false';
      patchBody.profile = isolirProfile;
    } else {
      patchBody.disabled = 'false';
      if (normalProfile) patchBody.profile = normalProfile;
    }
    await fetchRestApi(
      host,
      port,
      useHttps,
      creds.username,
      creds.password,
      `/ppp/secret/${secret['.id']}`,
      'PATCH',
      patchBody
    );
    if (targetStatus !== 'Aktif' || kickActive) {
      const activeList = await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        `/ppp/active?name=${encodeURIComponent(pppoeUsername)}`
      ).catch(() => []);
      if (Array.isArray(activeList)) {
        for (const act of activeList) {
          if (act?.['.id']) {
            await fetchRestApi(
              host,
              port,
              useHttps,
              creds.username,
              creds.password,
              `/ppp/active/${act['.id']}`,
              'DELETE'
            ).catch(() => {});
          }
        }
      }
    }
    return { updated: true };
  }

  const apiPort = port === 8470 || port === 8291 ? 8728 : port;
  const client = new RouterOsApiClient();
  try {
    await client.connect(host, apiPort, creds.mode === 'api-ssl' || apiPort === 8729);
    await client.login(creds.username, creds.password);

    const secretRes = await client.command(['/ppp/secret/print', `?name=${pppoeUsername}`]);
    const secret = secretRes.find((r) => r.type === '!re');
    if (!secret?.attrs['.id']) {
      throw new Error(`Secret PPPoE "${pppoeUsername}" tidak ditemukan di router`);
    }

    const args = ['/ppp/secret/set', `=.id=${secret.attrs['.id']}`];
    if (targetStatus === 'Non Aktif') {
      args.push('=disabled=yes');
    } else if (targetStatus === 'Isolir') {
      args.push('=disabled=no', `=profile=${isolirProfile}`);
    } else {
      args.push('=disabled=no');
      if (normalProfile) args.push(`=profile=${normalProfile}`);
    }

    await client.command(args);

    if (targetStatus !== 'Aktif' || kickActive) {
      const activeRes = await client.command(['/ppp/active/print', `?name=${pppoeUsername}`]);
      for (const act of activeRes) {
        if (act.type === '!re' && act.attrs['.id']) {
          await client.command(['/ppp/active/remove', `=.id=${act.attrs['.id']}`]);
        }
      }
    }

    return { updated: true };
  } finally {
    client.close();
  }
}

const WHATSAPP_WALLED_GARDEN_HOSTS = [
  'whatsapp.net',
  'whatsapp.com',
  'web.whatsapp.com',
  'wa.me',
  'g.whatsapp.net',
  'dit.whatsapp.net',
  'static.whatsapp.net',
  'mmg.whatsapp.net',
  'pps.whatsapp.net',
  'media.whatsapp.net',
];

function sanitizeAppHostInput(rawHost?: string): string {
  const cleaned = String(rawHost || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
  if (!cleaned || cleaned.length > 200 || !/^[a-zA-Z0-9.-]+$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function buildIsolirRouterOsScript(isolirProfile: string, appHost?: string): string {
  const safeProfile = (isolirProfile || 'isolir').replace(/[^a-zA-Z0-9._-]/g, '_') || 'isolir';
  const cleanHost = sanitizeAppHostInput(appHost);
  const hosts = cleanHost && !WHATSAPP_WALLED_GARDEN_HOSTS.includes(cleanHost)
    ? [...WHATSAPP_WALLED_GARDEN_HOSTS, cleanHost]
    : [...WHATSAPP_WALLED_GARDEN_HOSTS];

  const lines: string[] = [
    `# === BAROKAH.NET ISOLIR WALLED GARDEN (Hanya WhatsApp & Aplikasi Ini) ===`,
    `/ppp profile`,
    `:if ([:len [find name="${safeProfile}"]] = 0) do={ add name="${safeProfile}" address-list="isolir_clients" rate-limit="1M/1M" } else={ set [find name="${safeProfile}"] address-list="isolir_clients" }`,
    ``,
    `/ip firewall address-list`,
    `remove [find comment~"^BAROKAH-ISOLIR"]`,
    ...hosts.map(
      (h) => `add list="isolir_wa_allow" address="${h}" comment="BAROKAH-ISOLIR-ALLOW"`
    ),
    ``,
    `/ip firewall filter`,
    `remove [find comment~"^BAROKAH-ISOLIR"]`,
    `add chain=forward action=accept src-address-list="isolir_clients" protocol=udp dst-port=53 place-before=0 comment="BAROKAH-ISOLIR-DNS-UDP"`,
    `add chain=forward action=accept src-address-list="isolir_clients" protocol=tcp dst-port=53 place-before=1 comment="BAROKAH-ISOLIR-DNS-TCP"`,
    `add chain=forward action=accept src-address-list="isolir_clients" dst-address-list="isolir_wa_allow" place-before=2 comment="BAROKAH-ISOLIR-ALLOW-WA-APP"`,
    `add chain=forward action=accept dst-address-list="isolir_clients" src-address-list="isolir_wa_allow" place-before=3 comment="BAROKAH-ISOLIR-ALLOW-RETURN"`,
    `add chain=forward action=drop src-address-list="isolir_clients" place-before=4 comment="BAROKAH-ISOLIR-DROP-ALL"`,
  ];
  return lines.join('\n');
}

async function setupMikrotikIsolirWalledGarden(
  creds: RouterCredentials,
  isolirProfile: string,
  appHost?: string
) {
  const { host, port } = parseHostAndPort(creds);
  const { isRest, useHttps } = isRestMode(creds, port);
  const safeProfile = String(isolirProfile || creds.isolirProfile || 'isolir').trim() || 'isolir';
  const cleanHost = sanitizeAppHostInput(appHost);
  const allowHosts = cleanHost && !WHATSAPP_WALLED_GARDEN_HOSTS.includes(cleanHost)
    ? [...WHATSAPP_WALLED_GARDEN_HOSTS, cleanHost]
    : [...WHATSAPP_WALLED_GARDEN_HOSTS];

  if (isRest) {
    const profiles = (await fetchRestApi(
      host,
      port,
      useHttps,
      creds.username,
      creds.password,
      `/ppp/profile?name=${encodeURIComponent(safeProfile)}`
    ).catch(() => [])) as Array<Record<string, unknown>>;

    if (Array.isArray(profiles) && profiles[0]?.['.id']) {
      await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        `/ppp/profile/${profiles[0]['.id']}`,
        'PATCH',
        { 'address-list': 'isolir_clients' }
      );
    } else {
      await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        '/ppp/profile',
        'PUT',
        {
          name: safeProfile,
          'address-list': 'isolir_clients',
          'rate-limit': '1M/1M',
        }
      );
    }

    const existingLists = (await fetchRestApi(
      host,
      port,
      useHttps,
      creds.username,
      creds.password,
      '/ip/firewall/address-list'
    ).catch(() => [])) as Array<Record<string, unknown>>;

    for (const row of Array.isArray(existingLists) ? existingLists : []) {
      if (String(row.comment || '').startsWith('BAROKAH-ISOLIR') && row['.id']) {
        await fetchRestApi(
          host,
          port,
          useHttps,
          creds.username,
          creds.password,
          `/ip/firewall/address-list/${row['.id']}`,
          'DELETE'
        ).catch(() => {});
      }
    }

    for (const h of allowHosts) {
      await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        '/ip/firewall/address-list',
        'PUT',
        {
          list: 'isolir_wa_allow',
          address: h,
          comment: 'BAROKAH-ISOLIR-ALLOW',
        }
      );
    }

    const existingFilter = (await fetchRestApi(
      host,
      port,
      useHttps,
      creds.username,
      creds.password,
      '/ip/firewall/filter'
    ).catch(() => [])) as Array<Record<string, unknown>>;

    for (const row of Array.isArray(existingFilter) ? existingFilter : []) {
      if (String(row.comment || '').startsWith('BAROKAH-ISOLIR') && row['.id']) {
        await fetchRestApi(
          host,
          port,
          useHttps,
          creds.username,
          creds.password,
          `/ip/firewall/filter/${row['.id']}`,
          'DELETE'
        ).catch(() => {});
      }
    }

    const rules = [
      {
        chain: 'forward',
        action: 'accept',
        'src-address-list': 'isolir_clients',
        protocol: 'udp',
        'dst-port': '53',
        comment: 'BAROKAH-ISOLIR-DNS-UDP',
      },
      {
        chain: 'forward',
        action: 'accept',
        'src-address-list': 'isolir_clients',
        protocol: 'tcp',
        'dst-port': '53',
        comment: 'BAROKAH-ISOLIR-DNS-TCP',
      },
      {
        chain: 'forward',
        action: 'accept',
        'src-address-list': 'isolir_clients',
        'dst-address-list': 'isolir_wa_allow',
        comment: 'BAROKAH-ISOLIR-ALLOW-WA-APP',
      },
      {
        chain: 'forward',
        action: 'accept',
        'dst-address-list': 'isolir_clients',
        'src-address-list': 'isolir_wa_allow',
        comment: 'BAROKAH-ISOLIR-ALLOW-RETURN',
      },
      {
        chain: 'forward',
        action: 'drop',
        'src-address-list': 'isolir_clients',
        comment: 'BAROKAH-ISOLIR-DROP-ALL',
      },
    ];

    for (let i = rules.length - 1; i >= 0; i--) {
      await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        '/ip/firewall/filter/add',
        'POST',
        { ...rules[i], 'place-before': '*0' }
      ).catch(async () => {
        await fetchRestApi(
          host,
          port,
          useHttps,
          creds.username,
          creds.password,
          '/ip/firewall/filter',
          'PUT',
          rules[i]
        );
      });
    }

    return {
      isolirProfile: safeProfile,
      allowedHosts: allowHosts,
      rulesCount: rules.length,
    };
  }

  const apiPort = port === 8470 || port === 8291 ? 8728 : port;
  const client = new RouterOsApiClient();
  try {
    await client.connect(host, apiPort, useHttps || apiPort === 8729);
    await client.login(creds.username, creds.password);

    const profRes = await client.command(['/ppp/profile/print', `?name=${safeProfile}`]);
    const prof = profRes.find((r) => r.type === '!re');
    if (prof?.attrs['.id']) {
      await client.command([
        '/ppp/profile/set',
        `=.id=${prof.attrs['.id']}`,
        '=address-list=isolir_clients',
      ]);
    } else {
      await client.command([
        '/ppp/profile/add',
        `=name=${safeProfile}`,
        '=address-list=isolir_clients',
        '=rate-limit=1M/1M',
      ]);
    }

    const listRes = await client.command(['/ip/firewall/address-list/print']).catch(() => []);
    for (const row of listRes) {
      if (
        row.type === '!re' &&
        row.attrs['.id'] &&
        String(row.attrs.comment || '').startsWith('BAROKAH-ISOLIR')
      ) {
        await client
          .command(['/ip/firewall/address-list/remove', `=.id=${row.attrs['.id']}`])
          .catch(() => {});
      }
    }

    for (const h of allowHosts) {
      await client.command([
        '/ip/firewall/address-list/add',
        '=list=isolir_wa_allow',
        `=address=${h}`,
        '=comment=BAROKAH-ISOLIR-ALLOW',
      ]);
    }

    const filterRes = await client.command(['/ip/firewall/filter/print']).catch(() => []);
    let firstForwardId = '';
    for (const row of filterRes) {
      if (row.type !== '!re' || !row.attrs['.id']) continue;
      if (String(row.attrs.comment || '').startsWith('BAROKAH-ISOLIR')) {
        await client
          .command(['/ip/firewall/filter/remove', `=.id=${row.attrs['.id']}`])
          .catch(() => {});
      } else if (!firstForwardId && row.attrs.chain === 'forward') {
        firstForwardId = row.attrs['.id'];
      }
    }

    const addRule = async (words: string[]) => {
      if (firstForwardId) {
        await client.command([...words, `=place-before=${firstForwardId}`]).catch(async () => {
          await client.command(words);
        });
      } else {
        await client.command(words);
      }
    };

    // Add in reverse order if placing before firstForwardId, or standard order if none
    const ruleArgs: string[][] = [
      [
        '/ip/firewall/filter/add',
        '=chain=forward',
        '=action=accept',
        '=src-address-list=isolir_clients',
        '=protocol=udp',
        '=dst-port=53',
        '=comment=BAROKAH-ISOLIR-DNS-UDP',
      ],
      [
        '/ip/firewall/filter/add',
        '=chain=forward',
        '=action=accept',
        '=src-address-list=isolir_clients',
        '=protocol=tcp',
        '=dst-port=53',
        '=comment=BAROKAH-ISOLIR-DNS-TCP',
      ],
      [
        '/ip/firewall/filter/add',
        '=chain=forward',
        '=action=accept',
        '=src-address-list=isolir_clients',
        '=dst-address-list=isolir_wa_allow',
        '=comment=BAROKAH-ISOLIR-ALLOW-WA-APP',
      ],
      [
        '/ip/firewall/filter/add',
        '=chain=forward',
        '=action=accept',
        '=dst-address-list=isolir_clients',
        '=src-address-list=isolir_wa_allow',
        '=comment=BAROKAH-ISOLIR-ALLOW-RETURN',
      ],
      [
        '/ip/firewall/filter/add',
        '=chain=forward',
        '=action=drop',
        '=src-address-list=isolir_clients',
        '=comment=BAROKAH-ISOLIR-DROP-ALL',
      ],
    ];

    if (firstForwardId) {
      for (let i = ruleArgs.length - 1; i >= 0; i--) {
        await addRule(ruleArgs[i]);
      }
    } else {
      for (const args of ruleArgs) {
        await addRule(args);
      }
    }

    return {
      isolirProfile: safeProfile,
      allowedHosts: allowHosts,
      rulesCount: ruleArgs.length,
    };
  } finally {
    client.close();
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
  remoteAddress?: string;
  callerId?: string;
  routes?: string;
  disabled?: boolean;
  comment?: string;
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
    if (input.remoteAddress !== undefined) {
      body['remote-address'] = input.remoteAddress.trim();
    }
    if (input.callerId !== undefined) {
      body['caller-id'] = input.callerId.trim();
    }
    if (input.routes !== undefined) {
      body.routes = input.routes.trim();
    }
    if (input.disabled !== undefined) {
      body.disabled = input.disabled ? 'true' : 'false';
    }
    if (input.comment !== undefined) {
      body.comment = input.comment.trim();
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
      if (input.remoteAddress !== undefined) {
        args.push(`=remote-address=${input.remoteAddress.trim()}`);
      }
      if (input.callerId !== undefined) {
        args.push(`=caller-id=${input.callerId.trim()}`);
      }
      if (input.routes !== undefined) {
        args.push(`=routes=${input.routes.trim()}`);
      }
      if (input.disabled !== undefined) {
        args.push(`=disabled=${input.disabled ? 'yes' : 'no'}`);
      }
      if (input.comment !== undefined) {
        args.push(`=comment=${input.comment.trim()}`);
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
    if (input.remoteAddress && input.remoteAddress.trim()) {
      args.push(`=remote-address=${input.remoteAddress.trim()}`);
    }
    if (input.callerId && input.callerId.trim()) {
      args.push(`=caller-id=${input.callerId.trim()}`);
    }
    if (input.routes && input.routes.trim()) {
      args.push(`=routes=${input.routes.trim()}`);
    }
    if (input.disabled !== undefined) {
      args.push(`=disabled=${input.disabled ? 'yes' : 'no'}`);
    }
    if (input.comment && input.comment.trim()) {
      args.push(`=comment=${input.comment.trim()}`);
    }
    await client.command(args);
    return { action: 'created' as const, name: cleanName };
  } finally {
    client.close();
  }
}

async function fetchMikrotikSingleCustomerUsage(
  creds: RouterCredentials,
  pppoeUsername: string
) {
  const { host, port } = parseHostAndPort(creds);
  const { isRest, useHttps } = isRestMode(creds, port);
  const targetName = pppoeUsername.trim();
  const targetLower = targetName.toLowerCase();
  if (!targetName) return null;

  let online = false;
  let uptime = '';
  let address = '';
  let downloadBytes = 0;
  let uploadBytes = 0;
  let downloadMbps = 0;
  let uploadMbps = 0;
  let matchedIfaceName = '';

  const matchIface = (name: string, type?: string) => {
    const clean = name.trim();
    const norm = normalizePppoeIfaceName(clean);
    if (norm !== targetLower) return false;
    return type === 'pppoe-in' || /^<pppoe-/i.test(clean) || /^pppoe-/i.test(clean);
  };

  if (isRest) {
    const [activeRows, ifaceRows, queueRows] = await Promise.all([
      fetchRestApi(host, port, useHttps, creds.username, creds.password, '/ppp/active').catch(
        () => []
      ),
      fetchRestApi(host, port, useHttps, creds.username, creds.password, '/interface').catch(
        () => []
      ),
      fetchRestApi(host, port, useHttps, creds.username, creds.password, '/queue/simple').catch(
        () => []
      ),
    ]);
    const act = Array.isArray(activeRows)
      ? activeRows.find((a) => String(a?.name || '').trim().toLowerCase() === targetLower)
      : null;
    const realName = act?.name ? String(act.name) : targetName;
    if (act) {
      online = true;
      uptime = String(act.uptime || '');
      address = String(act.address || '');
      downloadBytes = Number(act['bytes-out'] || 0);
      uploadBytes = Number(act['bytes-in'] || 0);
    }
    if (Array.isArray(ifaceRows)) {
      const matchedIface = ifaceRows.find((i) =>
        matchIface(String(i?.name || ''), i?.type ? String(i.type) : undefined)
      );
      if (matchedIface) {
        matchedIfaceName = String(matchedIface.name || '');
        downloadBytes = Number(matchedIface['tx-byte'] || 0) || downloadBytes;
        uploadBytes = Number(matchedIface['rx-byte'] || 0) || uploadBytes;
      }
    }
    if (Array.isArray(queueRows)) {
      const cleanIp = address.split('/')[0].trim();
      const matchedQueue =
        queueRows.find((q) => normalizePppoeIfaceName(String(q?.name || '')) === targetLower) ||
        (cleanIp
          ? queueRows.find(
              (q) =>
                String(q?.target || '')
                  .split(',')[0]
                  .split('/')[0]
                  .trim() === cleanIp
            )
          : undefined);
      if (matchedQueue) {
        const qBytes = parseQueueBytes(String(matchedQueue.bytes || ''));
        const qRate = parseQueueRate(String(matchedQueue.rate || ''));
        downloadBytes = downloadBytes || qBytes.down;
        uploadBytes = uploadBytes || qBytes.up;
        if (qRate.downBps > 0) downloadMbps = Number((qRate.downBps / 1_000_000).toFixed(2));
        if (qRate.upBps > 0) uploadMbps = Number((qRate.upBps / 1_000_000).toFixed(2));
      }
    }
    if (online && (matchedIfaceName || realName)) {
      const monRes = await fetchRestApi(
        host,
        port,
        useHttps,
        creds.username,
        creds.password,
        '/interface/monitor-traffic',
        'POST',
        { interface: matchedIfaceName || `<pppoe-${realName}>`, once: '' }
      ).catch(() => null);
      const monObj = Array.isArray(monRes) ? monRes[0] : monRes;
      if (monObj && typeof monObj === 'object') {
        const txBps = Number((monObj as Record<string, unknown>)['tx-bits-per-second'] || 0);
        const rxBps = Number((monObj as Record<string, unknown>)['rx-bits-per-second'] || 0);
        if (txBps > 0 || rxBps > 0) {
          downloadMbps = Number((txBps / 1_000_000).toFixed(2));
          uploadMbps = Number((rxBps / 1_000_000).toFixed(2));
        }
      }
    }
  } else {
    const apiPort = port === 8470 || port === 8291 ? 8728 : port;
    const client = new RouterOsApiClient();
    try {
      await client.connect(host, apiPort, useHttps || apiPort === 8729);
      await client.login(creds.username, creds.password);

      const activeRes = await client.command(['/ppp/active/print']).catch(() => []);
      const ifaceRes = await client
        .command(['/interface/print', '=stats=', '=.proplist=name,type,rx-byte,tx-byte'])
        .catch(() =>
          client
            .command(['/interface/print', '=.proplist=name,type,rx-byte,tx-byte'])
            .catch(() => client.command(['/interface/print']).catch(() => []))
        );
      const queueRes = await client
        .command(['/queue/simple/print', '=stats=', '=.proplist=name,target,bytes,rate'])
        .catch(() =>
          client
            .command(['/queue/simple/print', '=.proplist=name,target,bytes,rate'])
            .catch(() => client.command(['/queue/simple/print']).catch(() => []))
        );

      const act = activeRes.find(
        (r) => r.type === '!re' && String(r.attrs.name || '').trim().toLowerCase() === targetLower
      )?.attrs;
      const realName = act?.name || targetName;
      if (act) {
        online = true;
        uptime = act.uptime || '';
        address = act.address || '';
        downloadBytes = Number(act['bytes-out'] || 0);
        uploadBytes = Number(act['bytes-in'] || 0);
      }

      for (const row of ifaceRes) {
        if (row.type !== '!re') continue;
        if (matchIface(row.attrs.name || '', row.attrs.type)) {
          matchedIfaceName = row.attrs.name || '';
          downloadBytes = Number(row.attrs['tx-byte'] || 0) || downloadBytes;
          uploadBytes = Number(row.attrs['rx-byte'] || 0) || uploadBytes;
          break;
        }
      }

      const cleanIp = address.split('/')[0].trim();
      const matchedQueue =
        queueRes.find(
          (r) =>
            r.type === '!re' && normalizePppoeIfaceName(r.attrs.name || '') === targetLower
        ) ||
        (cleanIp
          ? queueRes.find(
              (r) =>
                r.type === '!re' &&
                String(r.attrs.target || '')
                  .split(',')[0]
                  .split('/')[0]
                  .trim() === cleanIp
            )
          : undefined);

      if (matchedQueue?.attrs) {
        const qBytes = parseQueueBytes(matchedQueue.attrs.bytes);
        const qRate = parseQueueRate(matchedQueue.attrs.rate);
        downloadBytes = downloadBytes || qBytes.down;
        uploadBytes = uploadBytes || qBytes.up;
        if (qRate.downBps > 0) downloadMbps = Number((qRate.downBps / 1_000_000).toFixed(2));
        if (qRate.upBps > 0) uploadMbps = Number((qRate.upBps / 1_000_000).toFixed(2));
      }

      if (online && (matchedIfaceName || realName)) {
        const monRes = await client
          .command(
            [
              '/interface/monitor-traffic',
              `=interface=${matchedIfaceName || `<pppoe-${realName}>`}`,
              '=once=',
            ],
            2500
          )
          .catch(() => []);
        const monAttrs = monRes.find((r) => r.type === '!re')?.attrs;
        if (monAttrs) {
          const txBps = Number(monAttrs['tx-bits-per-second'] || 0);
          const rxBps = Number(monAttrs['rx-bits-per-second'] || 0);
          if (txBps > 0 || rxBps > 0) {
            downloadMbps = Number((txBps / 1_000_000).toFixed(2));
            uploadMbps = Number((rxBps / 1_000_000).toFixed(2));
          }
        }
      }
    } finally {
      client.close();
    }
  }

  const snapKey = `${getRouterKey(host, port)}:${targetLower}`;
  const now = Date.now();
  const prevSnap = previousSingleCustomerSnapshots.get(snapKey);
  if (prevSnap && downloadMbps === 0 && uploadMbps === 0) {
    const deltaSec = (now - prevSnap.timestamp) / 1000;
    if (deltaSec >= 0.5 && deltaSec <= 300) {
      const dDown = downloadBytes - prevSnap.down;
      const dUp = uploadBytes - prevSnap.up;
      if (dDown > 0) downloadMbps = Number(((dDown * 8) / deltaSec / 1_000_000).toFixed(2));
      if (dUp > 0) uploadMbps = Number(((dUp * 8) / deltaSec / 1_000_000).toFixed(2));
    }
  }
  previousSingleCustomerSnapshots.set(snapKey, {
    timestamp: now,
    down: downloadBytes,
    up: uploadBytes,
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

function getAuthTokenFromRequest(req: express.Request): string {
  const bearer = getBearerToken(req);
  if (bearer) return bearer;
  const cookies = parseCookies(req);
  return cookies[USER_COOKIE_NAME] || '';
}

function resolveUserWorkspaceId(user: StoredUser): string {
  if (user.parentAdminId) {
    const parent = appStore.users.find((u) => u.id === user.parentAdminId);
    if (parent) {
      user.workspaceId = parent.workspaceId;
      return parent.workspaceId;
    }
  }
  return user.workspaceId || `WS-${user.id}`;
}

function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const token = getAuthTokenFromRequest(req);
  const user = verifySessionToken(token, appStore);
  if (!user) {
    res.status(401).json({ ok: false, error: 'Sesi berakhir atau tidak sah. Silakan login kembali.' });
    return;
  }
  if (user.parentAdminId) {
    const parent = appStore.users.find((u) => u.id === user.parentAdminId);
    if (!parent || parent.status !== 'approved') {
      res.status(403).json({
        ok: false,
        error: 'Akun Admin induk belum disetujui atau aksesnya telah dicabut.',
      });
      return;
    }
    user.workspaceId = parent.workspaceId;
  }
  (req as express.Request & { authUser: StoredUser }).authUser = user;
  next();
}

function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  requireAuth(req, res, () => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    if (authUser.role !== 'admin') {
      res.status(403).json({ ok: false, error: 'Akses khusus Admin diperlukan.' });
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
  const token = getBearerToken(req) || parseCookies(req)[CUSTOMER_COOKIE_NAME] || '';
  const session = verifyCustomerToken(token, appStore);
  if (!session) {
    res.status(401).json({ ok: false, error: 'Sesi pelanggan berakhir atau tidak sah. Silakan login kembali.' });
    return;
  }
  (req as express.Request & { customerSession: VerifiedCustomerSession }).customerSession = session;
  next();
}

function canManageTargetUser(actor: StoredUser, target: StoredUser): boolean {
  if (actor.isSuperAdmin) {
    return true;
  }
  if (actor.role !== 'admin') return false;
  if (target.role === 'admin') return false;
  const actorEmail = (actor.googleEmail || '').trim().toLowerCase();
  const targetEmail = (target.googleEmail || '').trim().toLowerCase();
  return (
    target.parentAdminId === actor.id ||
    (Boolean(actorEmail) && targetEmail === actorEmail)
  );
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  /* ---------- PUBLIC BRANDING ROUTE ---------- */

  app.get('/api/branding', (_req, res) => {
    const adminUser =
      appStore.users.find((u) => u.isSuperAdmin) ||
      appStore.users.find((u) => u.role === 'admin' && u.status === 'approved') ||
      appStore.users.find((u) => u.role === 'admin');
    const adminWs = adminUser ? appStore.workspaces[adminUser.workspaceId] : undefined;
    const firstWs = adminWs || Object.values(appStore.workspaces)[0];
    const p = firstWs?.profile || {};
    res.json({
      ok: true,
      businessName:
        typeof p.businessName === 'string' && p.businessName.trim()
          ? p.businessName.trim()
          : DEFAULT_PROFILE.businessName,
      adminWa:
        typeof p.adminWa === 'string' && p.adminWa.trim()
          ? p.adminWa.trim()
          : DEFAULT_PROFILE.adminWa,
      logoUrl: sanitizeLogoUrl(p.logoUrl),
    });
  });

  /* ---------- AUTH ROUTES ---------- */

  app.get('/api/auth/status', async (req, res) => {
    const hasAdmin = appStore.users.some((u) => u.role === 'admin');
    const cookies = parseCookies(req);
    const bearer = getBearerToken(req);
    const userTokenCandidate = bearer || cookies[USER_COOKIE_NAME] || '';
    const user = userTokenCandidate ? verifySessionToken(userTokenCandidate, appStore) : null;

    if (user) {
      let parentOk = true;
      if (user.parentAdminId) {
        const parent = appStore.users.find((u) => u.id === user.parentAdminId);
        if (!parent || parent.status !== 'approved') {
          parentOk = false;
        } else {
          user.workspaceId = parent.workspaceId;
        }
      }
      if (parentOk) {
        const freshToken = bearer || signSessionToken(user);
        res.json({
          ok: true,
          needsAdminSetup: !hasAdmin,
          authenticated: true,
          kind: 'user',
          token: freshToken,
          user: toPublicUser(user),
        });
        return;
      }
    }

    const custTokenCandidate = cookies[CUSTOMER_COOKIE_NAME] || '';
    const custSession = custTokenCandidate
      ? verifyCustomerToken(custTokenCandidate, appStore)
      : null;
    if (custSession) {
      const portal = await buildCustomerPortalPayload(
        custSession.workspace,
        custSession.customer,
        false
      );
      res.json({
        ok: true,
        needsAdminSetup: !hasAdmin,
        authenticated: true,
        kind: 'customer',
        customerToken: custTokenCandidate,
        portal,
        user: null,
      });
      return;
    }

    res.json({
      ok: true,
      needsAdminSetup: !hasAdmin,
      authenticated: false,
      kind: null,
      user: null,
    });
  });

  app.post('/api/auth/setup-admin', (req, res) => {
    if (appStore.users.some((u) => u.role === 'admin')) {
      res.status(409).json({ ok: false, error: 'Akun Admin utama sudah dikonfigurasi.' });
      return;
    }
    const { username, password, displayName } = req.body as {
      username?: string;
      password?: string;
      displayName?: string;
    };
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
      isSuperAdmin: true,
      status: 'approved',
      passwordHash: hashPassword(cleanPass),
      passwordVault: encryptVault(cleanPass),
      workspaceId: wsId,
      tokenVersion: 1,
      createdAt: nowIso,
      approvedAt: nowIso,
      firstLoginAt: nowIso,
    };

    appStore.users.push(adminUser);
    appStore.workspaces[wsId] = createEmptyWorkspace(wsId, adminId);
    saveStore(appStore);

    const token = signSessionToken(adminUser);
    setSessionCookies(req, res, [
      { name: USER_COOKIE_NAME, value: token, maxAgeSec: 7 * 24 * 60 * 60 },
      { name: CUSTOMER_COOKIE_NAME, value: '', maxAgeSec: 0 },
    ]);
    res.json({ ok: true, token, user: toPublicUser(adminUser) });
  });

  app.post('/api/auth/login', (req, res) => {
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

    const found = appStore.users.find((u) => u.username.toLowerCase() === cleanUser);
    if (!found || !verifyPassword(cleanPass, found.passwordHash)) {
      res.status(401).json({ ok: false, error: 'Username atau password tidak sesuai.' });
      return;
    }

    if (found.status === 'pending') {
      res.status(403).json({
        ok: false,
        error: found.role === 'admin'
          ? 'Akun Admin Anda masih menunggu persetujuan Administrator utama (abrizam).'
          : 'Akun Anda masih menunggu persetujuan Admin sebelum dapat masuk.',
      });
      return;
    }
    if (found.status === 'rejected') {
      res.status(403).json({
        ok: false,
        error: 'Akses akun Anda ditolak atau telah dinonaktifkan oleh Admin.',
      });
      return;
    }

    // Bind staff accounts to parent Admin's cloud workspace; Admins keep their own isolated workspace
    if (found.parentAdminId) {
      const parentAdmin = appStore.users.find((u) => u.id === found.parentAdminId);
      if (!parentAdmin || parentAdmin.status !== 'approved') {
        res.status(403).json({
          ok: false,
          error: 'Akun Admin cloud induk belum aktif atau aksesnya telah dicabut.',
        });
        return;
      }
      found.workspaceId = parentAdmin.workspaceId;
    } else {
      const expectedWsId = found.workspaceId || `WS-${found.id}`;
      found.workspaceId = expectedWsId;
      if (!appStore.workspaces[expectedWsId]) {
        appStore.workspaces[expectedWsId] = createEmptyWorkspace(expectedWsId, found.id);
      }
    }

    if (found.role === 'admin' && !found.passwordVault) {
      found.passwordVault = encryptVault(cleanPass);
    }

    if (!found.firstLoginAt) {
      found.firstLoginAt = new Date().toISOString();
    }
    appendUserActivity(found, {
      action: 'Login ke Cloud Akun',
      detail: `Username @${found.username} masuk dan memuat cloud ${found.parentAdminId ? 'Admin induk' : 'usaha'}.`,
      category: 'auth',
      deviceLabel: detectDeviceLabel(req, deviceLabel),
    });
    saveStore(appStore);

    const token = signSessionToken(found);
    setSessionCookies(req, res, [
      { name: USER_COOKIE_NAME, value: token, maxAgeSec: 7 * 24 * 60 * 60 },
      { name: CUSTOMER_COOKIE_NAME, value: '', maxAgeSec: 0 },
    ]);
    res.json({ ok: true, token, user: toPublicUser(found) });
  });

  app.post('/api/auth/register', (req, res) => {
    const { username, password, displayName, whatsapp, roles, googleEmail } = req.body as {
      username?: string;
      password?: string;
      displayName?: string;
      whatsapp?: string;
      roles?: unknown;
      googleEmail?: string;
    };

    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || '');
    const cleanName = String(displayName || '').trim();
    const cleanGoogleEmail = String(googleEmail || '').trim().toLowerCase();

    const allowedRoleTags = new Set<RoleTag>(['admin', 'teknisi', 'kasir']);
    const normalizedRoles: RoleTag[] = [];
    if (Array.isArray(roles)) {
      for (const item of roles) {
        const tag = String(item || '').trim().toLowerCase() as RoleTag;
        if (allowedRoleTags.has(tag) && !normalizedRoles.includes(tag)) {
          normalizedRoles.push(tag);
        }
      }
    }

    if (normalizedRoles.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'Pilih minimal satu peran: Admin, Teknisi, atau Kasir / Penagihan.',
      });
      return;
    }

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
    if (!cleanGoogleEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanGoogleEmail)) {
      res.status(400).json({
        ok: false,
        error: 'Email Akun Google yang valid wajib diisi sebagai cloud utama.',
      });
      return;
    }

    if (appStore.users.some((u) => u.username.toLowerCase() === cleanUser.toLowerCase())) {
      res.status(409).json({ ok: false, error: 'Username sudah terdaftar. Gunakan username lain.' });
      return;
    }

    const isRegisteringAdmin = normalizedRoles.includes('admin');
    const nowIso = new Date().toISOString();
    const userId = `USR-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

    if (isRegisteringAdmin) {
      const emailTakenByAdmin = appStore.users.some(
        (u) =>
          u.role === 'admin' &&
          (u.googleEmail || '').trim().toLowerCase() === cleanGoogleEmail
      );
      if (emailTakenByAdmin) {
        res.status(409).json({
          ok: false,
          error: 'Akun Google tersebut sudah terdaftar sebagai cloud utama Admin lain.',
        });
        return;
      }

      const wsId = `WS-${userId}`;
      const newAdmin: StoredUser = {
        id: userId,
        username: cleanUser,
        displayName: cleanName,
        whatsapp: String(whatsapp || '').trim() || undefined,
        passwordHash: hashPassword(cleanPass),
        passwordVault: encryptVault(cleanPass),
        role: 'admin',
        roles: normalizedRoles,
        isSuperAdmin: false,
        googleEmail: cleanGoogleEmail,
        status: 'pending',
        workspaceId: wsId,
        tokenVersion: 1,
        createdAt: nowIso,
      };

      appStore.users.push(newAdmin);
      const ws = createEmptyWorkspace(wsId, userId);
      ws.profile.businessName = `${cleanName} WiFi`;
      ws.profile.waBrandName = `${cleanName} WiFi`;
      if (newAdmin.whatsapp) {
        ws.profile.adminWa = newAdmin.whatsapp;
      }
      appStore.workspaces[wsId] = ws;
      saveStore(appStore);

      res.json({
        ok: true,
        message:
          'Registrasi Admin berhasil! Menunggu persetujuan Administrator utama (abrizam) sebelum dapat masuk.',
        user: toPublicUser(newAdmin),
      });
      return;
    }

    // Teknisi / Kasir registration: must reference an already registered & approved Admin's Google account
    const parentAdmin = appStore.users.find(
      (u) =>
        u.role === 'admin' &&
        u.status === 'approved' &&
        (u.googleEmail || '').trim().toLowerCase() === cleanGoogleEmail
    );

    if (!parentAdmin) {
      res.status(400).json({
        ok: false,
        error:
          'Akun Google tersebut belum terdaftar sebagai Admin aktif. Admin harus daftar dan terhubung ke akun Google terlebih dahulu sebelum Teknisi/Kasir dapat mendaftar.',
      });
      return;
    }

    const newStaff: StoredUser = {
      id: userId,
      username: cleanUser,
      displayName: cleanName,
      whatsapp: String(whatsapp || '').trim() || undefined,
      passwordHash: hashPassword(cleanPass),
      role: 'user',
      roles: normalizedRoles,
      googleEmail: cleanGoogleEmail,
      parentAdminId: parentAdmin.id,
      status: 'pending',
      workspaceId: parentAdmin.workspaceId,
      tokenVersion: 1,
      createdAt: nowIso,
    };

    appStore.users.push(newStaff);
    saveStore(appStore);

    res.json({
      ok: true,
      message: `Registrasi berhasil! Menunggu persetujuan Admin (@${parentAdmin.username}) untuk cloud ${cleanGoogleEmail}.`,
      user: toPublicUser(newStaff),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    authUser.tokenVersion += 1;
    saveStore(appStore);
    setSessionCookies(req, res, [
      { name: USER_COOKIE_NAME, value: '', maxAgeSec: 0 },
      { name: CUSTOMER_COOKIE_NAME, value: '', maxAgeSec: 0 },
    ]);
    res.json({ ok: true });
  });

  app.post('/api/auth/customer-logout', (req, res) => {
    setSessionCookies(req, res, [
      { name: CUSTOMER_COOKIE_NAME, value: '', maxAgeSec: 0 },
    ]);
    res.json({ ok: true });
  });

  app.put('/api/auth/credentials', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const { currentPassword, newUsername, newDisplayName, newPassword, newGoogleEmail } =
      req.body as {
        currentPassword?: string;
        newUsername?: string;
        newDisplayName?: string;
        newPassword?: string;
        newGoogleEmail?: string;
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

    if (newGoogleEmail !== undefined && authUser.role === 'admin') {
      const cleanEmail = String(newGoogleEmail).trim().toLowerCase();
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ ok: false, error: 'Format email akun Google tidak valid.' });
        return;
      }
      if (cleanEmail) {
        const emailConflict = appStore.users.some(
          (u) =>
            u.id !== authUser.id &&
            u.role === 'admin' &&
            (u.googleEmail || '').trim().toLowerCase() === cleanEmail
        );
        if (emailConflict) {
          res.status(409).json({ ok: false, error: 'Email Google sudah digunakan oleh Admin lain.' });
          return;
        }
      }
      authUser.googleEmail = cleanEmail || undefined;
      for (const staff of appStore.users) {
        if (staff.parentAdminId === authUser.id) {
          staff.googleEmail = authUser.googleEmail;
        }
      }
    }

    if (newPassword !== undefined && String(newPassword).length > 0) {
      if (String(newPassword).length < 6) {
        res.status(400).json({ ok: false, error: 'Password baru minimal 6 karakter.' });
        return;
      }
      authUser.passwordHash = hashPassword(String(newPassword));
      if (authUser.role === 'admin') {
        authUser.passwordVault = encryptVault(String(newPassword));
      }
    }

    authUser.tokenVersion += 1;
    appendUserActivity(authUser, {
      action: 'Pembaruan Kredensial Akun',
      detail: `Username/password untuk @${authUser.username} diperbarui.`,
      category: 'auth',
      deviceLabel: detectDeviceLabel(req),
    });
    saveStore(appStore);

    const token = signSessionToken(authUser);
    setSessionCookies(req, res, [
      { name: USER_COOKIE_NAME, value: token, maxAgeSec: 7 * 24 * 60 * 60 },
      { name: CUSTOMER_COOKIE_NAME, value: '', maxAgeSec: 0 },
    ]);
    res.json({ ok: true, token, user: toPublicUser(authUser) });
  });

  /* ---------- ADMIN & SUPER ADMIN USER MANAGEMENT ---------- */

  app.get('/api/admin/users', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const isSuper = Boolean(authUser.isSuperAdmin);
    const authEmail = (authUser.googleEmail || '').trim().toLowerCase();

    const visibleUsers = isSuper
      ? appStore.users
      : appStore.users.filter(
          (u) =>
            u.id === authUser.id ||
            u.parentAdminId === authUser.id ||
            (u.role === 'user' &&
              Boolean(authEmail) &&
              (u.googleEmail || '').trim().toLowerCase() === authEmail)
        );

    const list = [...visibleUsers]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((u) => {
        const ws = appStore.workspaces[resolveUserWorkspaceId(u)];
        const revealAdminCreds = isSuper && u.role === 'admin' && !u.isSuperAdmin;
        return {
          ...toPublicUser(u, revealAdminCreds),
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

  app.post('/api/admin/users/:id/approve', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'User tidak ditemukan.' });
      return;
    }
    if (!canManageTargetUser(authUser, target)) {
      res.status(403).json({
        ok: false,
        error: 'Hanya Administrator utama (abrizam) atau Admin induk yang berhak menyetujui akun ini.',
      });
      return;
    }

    target.status = 'approved';
    target.approvedAt = new Date().toISOString();
    if (target.role === 'user') {
      const parentAdmin =
        (target.parentAdminId && appStore.users.find((u) => u.id === target.parentAdminId)) ||
        appStore.users.find(
          (u) =>
            u.role === 'admin' &&
            u.status === 'approved' &&
            Boolean(target.googleEmail) &&
            (u.googleEmail || '').trim().toLowerCase() ===
              (target.googleEmail || '').trim().toLowerCase()
        ) ||
        authUser;
      target.parentAdminId = parentAdmin.id;
      target.workspaceId = parentAdmin.workspaceId;
    } else if (!appStore.workspaces[target.workspaceId]) {
      appStore.workspaces[target.workspaceId] = createEmptyWorkspace(target.workspaceId, target.id);
    }

    saveStore(appStore);
    res.json({ ok: true, user: toPublicUser(target, Boolean(authUser.isSuperAdmin && target.role === 'admin' && !target.isSuperAdmin)) });
  });

  app.post('/api/admin/users/:id/reject', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'User tidak ditemukan.' });
      return;
    }
    if (target.id === authUser.id || target.isSuperAdmin) {
      res.status(400).json({ ok: false, error: 'Tidak dapat menolak akun Administrator utama.' });
      return;
    }
    if (!canManageTargetUser(authUser, target)) {
      res.status(403).json({ ok: false, error: 'Anda tidak memiliki akses untuk menolak akun ini.' });
      return;
    }
    target.status = 'rejected';
    target.tokenVersion += 1;
    saveStore(appStore);
    res.json({ ok: true, user: toPublicUser(target) });
  });

  app.put('/api/admin/users/:id', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const target = appStore.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'User tidak ditemukan.' });
      return;
    }
    if (!canManageTargetUser(authUser, target)) {
      res.status(403).json({ ok: false, error: 'Anda tidak berhak mengedit akun ini.' });
      return;
    }

    const { username, displayName, whatsapp, googleEmail, roles, status, newPassword } =
      req.body as {
        username?: string;
        displayName?: string;
        whatsapp?: string;
        googleEmail?: string;
        roles?: unknown;
        status?: 'pending' | 'approved' | 'rejected';
        newPassword?: string;
      };

    if (username !== undefined) {
      const cleanUser = String(username).trim();
      if (cleanUser.length < 3 || cleanUser.length > 40 || !/^[a-zA-Z0-9._@-]+$/.test(cleanUser)) {
        res.status(400).json({ ok: false, error: 'Username harus 3–40 karakter (huruf/angka/._@-).' });
        return;
      }
      const dup = appStore.users.some(
        (u) => u.id !== target.id && u.username.toLowerCase() === cleanUser.toLowerCase()
      );
      if (dup) {
        res.status(409).json({ ok: false, error: 'Username sudah digunakan akun lain.' });
        return;
      }
      target.username = cleanUser;
    }

    if (displayName !== undefined && String(displayName).trim()) {
      target.displayName = String(displayName).trim();
    }

    if (whatsapp !== undefined) {
      target.whatsapp = String(whatsapp).trim() || undefined;
    }

    if (roles !== undefined && !target.isSuperAdmin) {
      const nextRoles = normalizeRoleTags(roles, target.role);
      if (authUser.isSuperAdmin) {
        target.roles = nextRoles;
        target.role = nextRoles.includes('admin') ? 'admin' : 'user';
      } else {
        const staffOnlyRoles = nextRoles.filter((r) => r !== 'admin');
        target.roles = staffOnlyRoles.length > 0 ? staffOnlyRoles : ['teknisi', 'kasir'];
        target.role = 'user';
      }
    }

    if (googleEmail !== undefined) {
      const cleanEmail = String(googleEmail).trim().toLowerCase();
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ ok: false, error: 'Format email Google tidak valid.' });
        return;
      }
      if (target.role === 'admin' && cleanEmail) {
        const emailConflict = appStore.users.some(
          (u) =>
            u.id !== target.id &&
            u.role === 'admin' &&
            (u.googleEmail || '').trim().toLowerCase() === cleanEmail
        );
        if (emailConflict) {
          res.status(409).json({ ok: false, error: 'Email Google tersebut sudah dipakai Admin lain.' });
          return;
        }
      }
      target.googleEmail = cleanEmail || undefined;
      if (target.role === 'admin') {
        for (const staff of appStore.users) {
          if (staff.parentAdminId === target.id) {
            staff.googleEmail = target.googleEmail;
          }
        }
      }
    }

    if (status !== undefined && !target.isSuperAdmin && target.id !== authUser.id) {
      if (status === 'approved' || status === 'pending' || status === 'rejected') {
        target.status = status;
        if (status === 'approved' && !target.approvedAt) {
          target.approvedAt = new Date().toISOString();
        }
        if (status === 'rejected') {
          target.tokenVersion += 1;
        }
      }
    }

    if (newPassword !== undefined && String(newPassword).length > 0) {
      if (String(newPassword).length < 6) {
        res.status(400).json({ ok: false, error: 'Password baru minimal 6 karakter.' });
        return;
      }
      target.passwordHash = hashPassword(String(newPassword));
      if (target.role === 'admin') {
        target.passwordVault = encryptVault(String(newPassword));
      }
      target.tokenVersion += 1;
    }

    if (target.role === 'admin' && (!target.workspaceId || !appStore.workspaces[target.workspaceId])) {
      const wsId = target.workspaceId || `WS-${target.id}`;
      target.workspaceId = wsId;
      appStore.workspaces[wsId] = createEmptyWorkspace(wsId, target.id);
    }

    saveStore(appStore);
    const revealCreds = Boolean(authUser.isSuperAdmin && target.role === 'admin' && !target.isSuperAdmin);
    res.json({ ok: true, user: toPublicUser(target, revealCreds) });
  });

  app.delete('/api/admin/users/:id', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const idx = appStore.users.findIndex((u) => u.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ ok: false, error: 'User tidak ditemukan.' });
      return;
    }
    const target = appStore.users[idx];
    if (target.id === authUser.id || target.isSuperAdmin) {
      res.status(400).json({ ok: false, error: 'Tidak dapat menghapus akun Administrator utama.' });
      return;
    }
    if (!canManageTargetUser(authUser, target)) {
      res.status(403).json({ ok: false, error: 'Anda tidak berhak menghapus akses user ini.' });
      return;
    }

    if (target.role === 'admin') {
      for (const staff of appStore.users) {
        if (staff.parentAdminId === target.id) {
          staff.status = 'rejected';
          staff.tokenVersion += 1;
        }
      }
    }

    appStore.users.splice(idx, 1);
    saveStore(appStore);
    res.json({ ok: true });
  });

  /* ---------- USER REGISTRY BACKUP / RESTORE (CLOUD RESILIENCE) ---------- */

  app.get('/api/admin/users/export-registry', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const isSuper = Boolean(authUser.isSuperAdmin);
    const authEmail = (authUser.googleEmail || '').trim().toLowerCase();

    const scopedUsers = isSuper
      ? appStore.users
      : appStore.users.filter(
          (u) =>
            u.id === authUser.id ||
            u.parentAdminId === authUser.id ||
            (u.role === 'user' &&
              Boolean(authEmail) &&
              (u.googleEmail || '').trim().toLowerCase() === authEmail)
        );

    const managedUsers = scopedUsers.slice(0, 500).map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      whatsapp: u.whatsapp,
      passwordHash: u.passwordHash,
      passwordVault: u.passwordVault,
      role: u.role,
      roles: normalizeRoleTags(u.roles, u.role),
      isSuperAdmin: Boolean(u.isSuperAdmin),
      googleEmail: u.googleEmail,
      parentAdminId: u.parentAdminId,
      status: u.status,
      workspaceId: u.workspaceId,
      createdAt: u.createdAt,
      approvedAt: u.approvedAt,
      firstLoginAt: u.firstLoginAt,
    }));

    res.json({ ok: true, managedUsers });
  });

  app.post('/api/admin/users/restore-registry', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const isSuper = Boolean(authUser.isSuperAdmin);
    const authEmail = (authUser.googleEmail || '').trim().toLowerCase();
    const { managedUsers } = req.body as { managedUsers?: unknown };

    if (!Array.isArray(managedUsers)) {
      res.status(400).json({ ok: false, error: 'Format registry user tidak valid.' });
      return;
    }

    let restoredCount = 0;
    for (const raw of managedUsers.slice(0, 500)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const id = String(item.id || '').trim();
      const username = String(item.username || '').trim();
      const passwordHash = String(item.passwordHash || '').trim();
      if (!id || !username || !passwordHash.includes(':')) continue;
      if (Boolean(item.isSuperAdmin)) continue;

      const role: 'admin' | 'user' = item.role === 'admin' ? 'admin' : 'user';
      const itemEmail = String(item.googleEmail || '').trim().toLowerCase();
      if (!isSuper) {
        if (role === 'admin') continue;
        const belongsToActor =
          String(item.parentAdminId || '') === authUser.id ||
          (Boolean(authEmail) && itemEmail === authEmail);
        if (!belongsToActor) continue;
      }

      const exists = appStore.users.some(
        (u) => u.id === id || u.username.toLowerCase() === username.toLowerCase()
      );
      if (exists) continue;

      const status: 'pending' | 'approved' | 'rejected' =
        item.status === 'approved' || item.status === 'rejected' ? item.status : 'pending';
      const wsId =
        role === 'user'
          ? authUser.workspaceId
          : String(item.workspaceId || `WS-${id}`);

      const restoredUser: StoredUser = {
        id,
        username,
        displayName: String(item.displayName || username).trim() || username,
        whatsapp: item.whatsapp ? String(item.whatsapp) : undefined,
        passwordHash,
        passwordVault: item.passwordVault ? String(item.passwordVault) : undefined,
        role,
        roles: normalizeRoleTags(item.roles, role),
        isSuperAdmin: false,
        googleEmail: item.googleEmail ? String(item.googleEmail).trim().toLowerCase() : undefined,
        parentAdminId:
          role === 'user'
            ? String(item.parentAdminId || authUser.id)
            : undefined,
        status,
        workspaceId: wsId,
        tokenVersion: 1,
        createdAt: String(item.createdAt || new Date().toISOString()),
        approvedAt: item.approvedAt ? String(item.approvedAt) : undefined,
        firstLoginAt: item.firstLoginAt ? String(item.firstLoginAt) : undefined,
      };

      appStore.users.push(restoredUser);
      if (role === 'admin' && !appStore.workspaces[wsId]) {
        appStore.workspaces[wsId] = createEmptyWorkspace(wsId, restoredUser.id);
      }
      restoredCount += 1;
    }

    if (restoredCount > 0) {
      saveStore(appStore);
    }

    res.json({ ok: true, restoredCount });
  });

  /* ---------- SHARED ADMIN CLOUD WORKSPACE ROUTES ---------- */

  function getActorPermissions(actor: StoredUser) {
    const roles = normalizeRoleTags(actor.roles, actor.role);
    const isAdminActor = actor.role === 'admin' || roles.includes('admin');
    const isTeknisiActor = roles.includes('teknisi');
    const isKasirActor = roles.includes('kasir');
    const isKasirOnly = isKasirActor && !isAdminActor && !isTeknisiActor;
    const canManageMikrotik = isAdminActor || isTeknisiActor;
    return { roles, isAdminActor, isTeknisiActor, isKasirActor, isKasirOnly, canManageMikrotik };
  }

  function filterActivitiesForUser(
    actor: StoredUser,
    activities: ActivityRecord[] | undefined
  ): ActivityRecord[] {
    const list = Array.isArray(activities) ? activities : [];
    if (actor.isSuperAdmin) return list;
    return list.filter((a) => a.category !== 'auth');
  }

  app.get('/api/workspace', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const wsId = resolveUserWorkspaceId(authUser);
    if (!appStore.workspaces[wsId]) {
      appStore.workspaces[wsId] = createEmptyWorkspace(wsId, authUser.parentAdminId || authUser.id);
      saveStore(appStore);
    }
    const ws = appStore.workspaces[wsId];
    if (!Array.isArray(ws.deposits)) {
      ws.deposits = [];
    }
    res.json({
      ok: true,
      workspaceId: wsId,
      workspace: {
        ...ws,
        deposits: ws.deposits,
        activities: filterActivitiesForUser(authUser, ws.activities),
      },
    });
  });

  app.put('/api/workspace', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const wsId = resolveUserWorkspaceId(authUser);
    const current =
      appStore.workspaces[wsId] ||
      createEmptyWorkspace(wsId, authUser.parentAdminId || authUser.id);

    const perms = getActorPermissions(authUser);
    const body = req.body as Partial<WorkspaceData>;
    const isAdminUser = perms.isAdminActor;
    const rawProfile = (body.profile || {}) as Record<string, unknown>;
    const nextProfile =
      isAdminUser && body.profile && typeof body.profile === 'object'
        ? {
            ...DEFAULT_PROFILE,
            ...body.profile,
            logoUrl: sanitizeLogoUrl(rawProfile.logoUrl),
            qrisUrl: sanitizeQrisUrl(rawProfile.qrisUrl),
            bankMethodLabel:
              String(rawProfile.bankMethodLabel ?? DEFAULT_PROFILE.bankMethodLabel)
                .trim()
                .slice(0, 60) || DEFAULT_PROFILE.bankMethodLabel,
            ewalletMethodLabel:
              String(rawProfile.ewalletMethodLabel ?? DEFAULT_PROFILE.ewalletMethodLabel)
                .trim()
                .slice(0, 60) || DEFAULT_PROFILE.ewalletMethodLabel,
            cashMethodLabel:
              String(rawProfile.cashMethodLabel ?? DEFAULT_PROFILE.cashMethodLabel)
                .trim()
                .slice(0, 60) || DEFAULT_PROFILE.cashMethodLabel,
            bankName: String(rawProfile.bankName ?? DEFAULT_PROFILE.bankName).slice(0, 60),
            bankAccountNumber: String(rawProfile.bankAccountNumber ?? '').slice(0, 60),
            bankAccountHolder: String(rawProfile.bankAccountHolder ?? '').slice(0, 120),
            dueStartDay: Math.min(28, Math.max(1, Number(rawProfile.dueStartDay) || 1)),
            dueDay: Math.min(28, Math.max(1, Number(rawProfile.dueDay) || 5)),
            lateToleranceDays: Math.min(
              30,
              Math.max(0, Number(rawProfile.lateToleranceDays ?? current.profile.lateToleranceDays ?? 3) || 0)
            ),
            autoIsolirEnabled: Boolean(
              rawProfile.autoIsolirEnabled ?? current.profile.autoIsolirEnabled ?? false
            ),
          }
        : current.profile;

    // RBAC on customers: kasir-only can ONLY update address & whatsapp on existing customers
    let nextCustomers = current.customers;
    if (Array.isArray(body.customers)) {
      if (perms.isKasirOnly) {
        const incomingById = new Map<string, Record<string, unknown>>();
        for (const item of body.customers) {
          if (item && typeof item === 'object') {
            const rec = item as Record<string, unknown>;
            if (rec.id) incomingById.set(String(rec.id), rec);
          }
        }
        nextCustomers = (Array.isArray(current.customers) ? current.customers : []).map((existingItem) => {
          const ex = existingItem as Record<string, unknown>;
          const inc = ex.id ? incomingById.get(String(ex.id)) : undefined;
          if (!inc) return ex;
          return {
            ...ex,
            address: inc.address !== undefined ? String(inc.address).slice(0, 250) : ex.address,
            whatsapp: inc.whatsapp !== undefined ? String(inc.whatsapp).slice(0, 40) : ex.whatsapp,
          };
        });
      } else {
        nextCustomers = body.customers;
      }
    }

    // RBAC & Credential Preservation on routers: only admin/teknisi may update routers
    let nextRouters = current.routers;
    if (perms.canManageMikrotik && Array.isArray(body.routers)) {
      const existingRouters = (Array.isArray(current.routers) ? current.routers : []) as Array<
        Record<string, unknown>
      >;
      nextRouters = (body.routers as Array<Record<string, unknown>>)
        .filter((r) => r && typeof r === 'object' && !r.ephemeral)
        .map((inc) => {
          const incId = String(inc.id || '');
          const incHost = String(inc.host || inc.address || '').trim().toLowerCase();
          const incPort = Number(inc.port) || 8728;
          const prev = existingRouters.find(
            (e) =>
              (incId && String(e.id || '') === incId) ||
              (incHost &&
                String(e.host || e.address || '').trim().toLowerCase() === incHost &&
                Number(e.port || 8728) === incPort)
          );
          const preservedPassword =
            inc.password && String(inc.password).length > 0
              ? String(inc.password)
              : prev?.password
              ? String(prev.password)
              : '';
          const hasSecrets = Array.isArray(inc.syncedSecrets) && inc.syncedSecrets.length > 0;
          const hasIfaces = Array.isArray(inc.interfaces) && inc.interfaces.length > 0;
          const hasHistory = Array.isArray(inc.trafficHistory) && inc.trafficHistory.length > 0;
          return {
            ...inc,
            password: preservedPassword,
            syncedSecrets: hasSecrets
              ? inc.syncedSecrets
              : Array.isArray(prev?.syncedSecrets)
              ? prev.syncedSecrets
              : [],
            interfaces: hasIfaces
              ? inc.interfaces
              : Array.isArray(prev?.interfaces)
              ? prev.interfaces
              : [],
            trafficHistory: hasHistory
              ? inc.trafficHistory
              : Array.isArray(prev?.trafficHistory)
              ? prev.trafficHistory
              : [],
          };
        });
    }

    // Preserve server 'auth' logs when non-superadmin updates workspace
    let nextActivities = Array.isArray(current.activities) ? current.activities : [];
    if (Array.isArray(body.activities)) {
      const incomingActs = (body.activities as ActivityRecord[]).slice(0, 250);
      if (authUser.isSuperAdmin) {
        nextActivities = incomingActs;
      } else {
        const preservedAuthActs = nextActivities.filter((a) => a.category === 'auth');
        const incomingNonAuth = incomingActs.filter((a) => a.category !== 'auth');
        nextActivities = [...preservedAuthActs, ...incomingNonAuth]
          .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
          .slice(0, 250);
      }
    }

    const next: WorkspaceData = {
      ...current,
      updatedAt: new Date().toISOString(),
      customers: nextCustomers,
      payments: Array.isArray(body.payments) ? body.payments : current.payments,
      expenses: Array.isArray(body.expenses) ? body.expenses : current.expenses,
      packages: isAdminUser && Array.isArray(body.packages) ? body.packages : current.packages,
      tickets: Array.isArray(body.tickets) ? body.tickets : current.tickets,
      profile: nextProfile,
      routers: nextRouters,
      notifications: Array.isArray(body.notifications)
        ? body.notifications
        : current.notifications,
      remoteDevices: Array.isArray(body.remoteDevices)
        ? body.remoteDevices
        : current.remoteDevices || [],
      deposits: Array.isArray(current.deposits) ? current.deposits : [],
      activities: nextActivities,
    };

    appStore.workspaces[wsId] = next;
    saveStore(appStore);
    res.json({ ok: true, workspaceId: wsId, updatedAt: next.updatedAt });
  });

  app.post('/api/workspace/payments', requireAuth, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const wsId = resolveUserWorkspaceId(authUser);
    const ws =
      appStore.workspaces[wsId] ||
      createEmptyWorkspace(wsId, authUser.parentAdminId || authUser.id);

    const { customerId, billingMonth, billingYear, amount, method, methodSlot, paidDate } =
      req.body as {
        customerId?: string;
        billingMonth?: number;
        billingYear?: number;
        amount?: number;
        method?: string;
        methodSlot?: 'bank' | 'ewallet' | 'cash';
        paidDate?: string;
      };

    const cleanCustId = String(customerId || '').trim();
    const m = Number(billingMonth);
    const y = Number(billingYear);
    if (!cleanCustId || !Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 2000) {
      res.status(400).json({ ok: false, error: 'Data pelanggan dan periode tagihan tidak valid.' });
      return;
    }

    const customers = (Array.isArray(ws.customers) ? ws.customers : []) as Array<Record<string, unknown>>;
    const targetCustomer = customers.find((c) => String(c.id || '') === cleanCustId);
    if (!targetCustomer) {
      res.status(404).json({ ok: false, error: 'Pelanggan tidak ditemukan di cloud Admin.' });
      return;
    }

    const cleanSlot: 'bank' | 'ewallet' | 'cash' =
      methodSlot === 'ewallet' || methodSlot === 'cash' ? methodSlot : 'bank';
    const profileObj = (ws.profile || {}) as Record<string, unknown>;
    const fallbackLabel =
      cleanSlot === 'bank'
        ? String(profileObj.bankMethodLabel || DEFAULT_PROFILE.bankMethodLabel)
        : cleanSlot === 'ewallet'
        ? String(profileObj.ewalletMethodLabel || DEFAULT_PROFILE.ewalletMethodLabel)
        : String(profileObj.cashMethodLabel || DEFAULT_PROFILE.cashMethodLabel);

    const perms = getActorPermissions(authUser);
    const payment = {
      id: `PAY-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      customerId: cleanCustId,
      billingMonth: m,
      billingYear: y,
      amount: Math.max(0, Number(amount ?? targetCustomer.monthlyFee) || 0),
      method: String(method || fallbackLabel).trim().slice(0, 80) || fallbackLabel,
      methodSlot: cleanSlot,
      paidDate: String(paidDate || new Date().toISOString().slice(0, 10)).slice(0, 20),
      collectedByUsername: authUser.username,
      collectedByName: authUser.displayName,
      collectedByRoles: perms.roles,
      collectedByIsAdmin: perms.isAdminActor,
      settledToAdmin: perms.isAdminActor,
    };

    const existingPayments = (Array.isArray(ws.payments) ? ws.payments : []) as Array<
      Record<string, unknown>
    >;
    ws.payments = [
      ...existingPayments.filter(
        (p) =>
          !(
            String(p.customerId || '') === cleanCustId &&
            Number(p.billingMonth) === m &&
            Number(p.billingYear) === y
          )
      ),
      payment,
    ];

    // Auto-restore customer MikroTik PPPoE profile if previously isolated
    let mikrotikRestored = false;
    let mikrotikRestoreError = '';
    const wasIsolated =
      String(targetCustomer.mikrotikStatus || '') === 'Isolir' ||
      Boolean(targetCustomer.previousPppoeProfile);
    if (wasIsolated) {
      const isolirProf = String(profileObj.isolirProfile || 'isolir').toLowerCase();
      const packages = (Array.isArray(ws.packages) ? ws.packages : []) as Array<
        Record<string, unknown>
      >;
      const pkgMatch = packages.find(
        (pk) =>
          String(pk.name || '').toLowerCase() ===
          String(targetCustomer.packageName || '').toLowerCase()
      );
      const candidateRestore =
        String(targetCustomer.previousPppoeProfile || '').trim() ||
        (pkgMatch?.pppoeProfile ? String(pkgMatch.pppoeProfile).trim() : '') ||
        (targetCustomer.pppoeProfile &&
        String(targetCustomer.pppoeProfile).toLowerCase() !== isolirProf
          ? String(targetCustomer.pppoeProfile).trim()
          : '') ||
        'default';

      const pppoeUser = String(targetCustomer.pppoeUsername || '').trim();
      const routers = (Array.isArray(ws.routers) ? ws.routers : []) as Array<
        Record<string, unknown>
      >;
      const targetRouter =
        routers.find((r) => String(r.id || '') === String(targetCustomer.routerId || '')) ||
        routers.find((r) => (r.host || r.address) && r.username);

      if (pppoeUser && targetRouter && (targetRouter.host || targetRouter.address) && targetRouter.username) {
        try {
          await setMikrotikCustomerStatus(
            targetRouter as unknown as RouterCredentials,
            pppoeUser,
            'Aktif',
            candidateRestore,
            true
          );
          targetCustomer.mikrotikStatus = 'Aktif';
          targetCustomer.pppoeProfile = candidateRestore;
          delete targetCustomer.previousPppoeProfile;
          targetCustomer.lastStatusAt = new Date().toISOString();
          mikrotikRestored = true;
          const notifs = Array.isArray(ws.notifications) ? ws.notifications : [];
          ws.notifications = [
            {
              id: `NTF-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
              customerId: cleanCustId,
              customerName: String(targetCustomer.name || cleanCustId),
              pppoeUsername: pppoeUser,
              routerName: String(targetRouter.name || ''),
              prevStatus: 'Isolir',
              newStatus: 'Aktif',
              timestamp: new Date().toISOString(),
              read: false,
              source: 'mikrotik',
            },
            ...notifs,
          ].slice(0, 120);
        } catch (err) {
          mikrotikRestoreError = err instanceof Error ? err.message : 'Gagal aktivasi ulang PPPoE';
        }
      } else {
        targetCustomer.mikrotikStatus = 'Aktif';
        if (targetCustomer.previousPppoeProfile) {
          targetCustomer.pppoeProfile = candidateRestore;
          delete targetCustomer.previousPppoeProfile;
        }
        targetCustomer.lastStatusAt = new Date().toISOString();
      }
    }

    appendUserActivity(authUser, {
      action: 'Pembayaran Lunas',
      detail: `${String(targetCustomer.name || cleanCustId)} · ${payment.method} · Rp ${payment.amount.toLocaleString('id-ID')} oleh ${authUser.displayName} (@${authUser.username})${mikrotikRestored ? ' · Internet otomatis dibuka' : ''}`,
      category: 'payment',
      deviceLabel: detectDeviceLabel(req),
    });

    ws.updatedAt = new Date().toISOString();
    appStore.workspaces[wsId] = ws;
    saveStore(appStore);

    res.json({
      ok: true,
      payment,
      payments: ws.payments,
      customers: ws.customers,
      notifications: ws.notifications,
      mikrotikRestored,
      mikrotikRestoreError: mikrotikRestoreError || undefined,
      activities: filterActivitiesForUser(authUser, ws.activities),
    });
  });

  app.delete('/api/workspace/payments/:customerId/:month/:year', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const wsId = resolveUserWorkspaceId(authUser);
    const ws = appStore.workspaces[wsId];
    if (!ws) {
      res.status(404).json({ ok: false, error: 'Workspace tidak ditemukan.' });
      return;
    }

    const cleanCustId = String(req.params.customerId || '').trim();
    const m = Number(req.params.month);
    const y = Number(req.params.year);

    const existingPayments = (Array.isArray(ws.payments) ? ws.payments : []) as Array<
      Record<string, unknown>
    >;
    ws.payments = existingPayments.filter(
      (p) =>
        !(
          String(p.customerId || '') === cleanCustId &&
          Number(p.billingMonth) === m &&
          Number(p.billingYear) === y
        )
    );

    const customers = (Array.isArray(ws.customers) ? ws.customers : []) as Array<Record<string, unknown>>;
    const targetCustomer = customers.find((c) => String(c.id || '') === cleanCustId);
    appendUserActivity(authUser, {
      action: 'Batalkan Pembayaran',
      detail: `${String(targetCustomer?.name || cleanCustId)} (${m}/${y}) oleh @${authUser.username}`,
      category: 'payment',
      deviceLabel: detectDeviceLabel(req),
    });

    ws.updatedAt = new Date().toISOString();
    saveStore(appStore);
    res.json({
      ok: true,
      payments: ws.payments,
      activities: filterActivitiesForUser(authUser, ws.activities),
    });
  });

  /* ---------- CASHIER DEPOSIT / SETORAN KASIR ROUTES ---------- */

  app.post('/api/workspace/deposits', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const wsId = resolveUserWorkspaceId(authUser);
    const ws = appStore.workspaces[wsId];
    if (!ws) {
      res.status(404).json({ ok: false, error: 'Workspace tidak ditemukan.' });
      return;
    }

    const { paymentIds, billingMonth, billingYear, note } = req.body as {
      paymentIds?: string[];
      billingMonth?: number;
      billingYear?: number;
      note?: string;
    };

    const allPayments = (Array.isArray(ws.payments) ? ws.payments : []) as Array<
      Record<string, unknown>
    >;
    const requestedSet =
      Array.isArray(paymentIds) && paymentIds.length > 0
        ? new Set(paymentIds.map((id) => String(id)))
        : null;

    const myUnsettled = allPayments.filter((p) => {
      const sameUser =
        String(p.collectedByUsername || '').toLowerCase() === authUser.username.toLowerCase();
      const notAdminCollected = p.collectedByIsAdmin === false || (!p.collectedByIsAdmin && authUser.role !== 'admin');
      const unsettled = !p.settledToAdmin && !p.depositId;
      if (!sameUser || !notAdminCollected || !unsettled) return false;
      if (requestedSet && !requestedSet.has(String(p.id || ''))) return false;
      if (!requestedSet && billingMonth && billingYear) {
        return Number(p.billingMonth) === Number(billingMonth) && Number(p.billingYear) === Number(billingYear);
      }
      return true;
    });

    if (myUnsettled.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'Tidak ada saldo pembayaran tertahan yang siap disetorkan.',
      });
      return;
    }

    const includedIds = myUnsettled.map((p) => String(p.id || ''));
    const totalAmount = myUnsettled.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const nowIso = new Date().toISOString();
    const deposit: DepositRecordItem = {
      id: `DEP-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      kasirUserId: authUser.id,
      kasirUsername: authUser.username,
      kasirName: authUser.displayName,
      amount: totalAmount,
      paymentIds: includedIds,
      paymentCount: includedIds.length,
      billingMonth: billingMonth ? Number(billingMonth) : Number(myUnsettled[0]?.billingMonth) || undefined,
      billingYear: billingYear ? Number(billingYear) : Number(myUnsettled[0]?.billingYear) || undefined,
      note: note ? String(note).trim().slice(0, 200) : undefined,
      status: 'Menunggu',
      submittedAt: nowIso,
    };

    const idSet = new Set(includedIds);
    ws.payments = allPayments.map((p) =>
      idSet.has(String(p.id || ''))
        ? { ...p, depositId: deposit.id, settledToAdmin: false }
        : p
    );

    const existingDeposits = Array.isArray(ws.deposits) ? ws.deposits : [];
    ws.deposits = [deposit, ...existingDeposits].slice(0, 1000);

    appendUserActivity(authUser, {
      action: 'Ajukan Setoran Kasir',
      detail: `${authUser.displayName} (@${authUser.username}) setor Rp ${totalAmount.toLocaleString('id-ID')} (${includedIds.length} transaksi)`,
      category: 'payment',
      deviceLabel: detectDeviceLabel(req),
    });

    ws.updatedAt = nowIso;
    saveStore(appStore);
    res.json({
      ok: true,
      deposit,
      deposits: ws.deposits,
      payments: ws.payments,
      activities: filterActivitiesForUser(authUser, ws.activities),
    });
  });

  app.post('/api/workspace/deposits/:id/confirm', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const wsId = resolveUserWorkspaceId(authUser);
    const ws = appStore.workspaces[wsId];
    if (!ws || !Array.isArray(ws.deposits)) {
      res.status(404).json({ ok: false, error: 'Data setoran tidak ditemukan.' });
      return;
    }

    const deposit = ws.deposits.find((d) => d.id === req.params.id);
    if (!deposit) {
      res.status(404).json({ ok: false, error: 'Setoran tidak ditemukan.' });
      return;
    }
    if (deposit.status === 'Diterima') {
      res.json({
        ok: true,
        deposit,
        deposits: ws.deposits,
        payments: ws.payments,
        activities: filterActivitiesForUser(authUser, ws.activities),
      });
      return;
    }

    const nowIso = new Date().toISOString();
    deposit.status = 'Diterima';
    deposit.confirmedAt = nowIso;
    deposit.confirmedByUsername = authUser.username;
    deposit.confirmedByName = authUser.displayName;

    const idSet = new Set(deposit.paymentIds || []);
    const allPayments = (Array.isArray(ws.payments) ? ws.payments : []) as Array<
      Record<string, unknown>
    >;
    ws.payments = allPayments.map((p) =>
      String(p.depositId || '') === deposit.id || idSet.has(String(p.id || ''))
        ? { ...p, depositId: deposit.id, settledToAdmin: true }
        : p
    );

    appendUserActivity(authUser, {
      action: 'Terima Setoran Kasir',
      detail: `Admin @${authUser.username} mengonfirmasi setoran ${deposit.kasirName} (@${deposit.kasirUsername}) Rp ${deposit.amount.toLocaleString('id-ID')}`,
      category: 'payment',
      deviceLabel: detectDeviceLabel(req),
    });

    ws.updatedAt = nowIso;
    saveStore(appStore);
    res.json({
      ok: true,
      deposit,
      deposits: ws.deposits,
      payments: ws.payments,
      activities: filterActivitiesForUser(authUser, ws.activities),
    });
  });

  app.delete('/api/workspace/deposits/:id', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const wsId = resolveUserWorkspaceId(authUser);
    const ws = appStore.workspaces[wsId];
    if (!ws || !Array.isArray(ws.deposits)) {
      res.status(404).json({ ok: false, error: 'Data setoran tidak ditemukan.' });
      return;
    }

    const idx = ws.deposits.findIndex((d) => d.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ ok: false, error: 'Setoran tidak ditemukan.' });
      return;
    }
    const target = ws.deposits[idx];
    const perms = getActorPermissions(authUser);
    const isOwnerKasir =
      target.kasirUsername.toLowerCase() === authUser.username.toLowerCase();
    if (!perms.isAdminActor && !isOwnerKasir) {
      res.status(403).json({ ok: false, error: 'Tidak memiliki akses membatalkan setoran ini.' });
      return;
    }
    if (target.status === 'Diterima') {
      res.status(400).json({ ok: false, error: 'Setoran yang sudah diterima tidak dapat dibatalkan.' });
      return;
    }

    ws.deposits.splice(idx, 1);
    const allPayments = (Array.isArray(ws.payments) ? ws.payments : []) as Array<
      Record<string, unknown>
    >;
    ws.payments = allPayments.map((p) =>
      String(p.depositId || '') === target.id
        ? { ...p, depositId: undefined, settledToAdmin: false }
        : p
    );

    appendUserActivity(authUser, {
      action: 'Batalkan Setoran Kasir',
      detail: `Pengajuan setoran @${target.kasirUsername} (Rp ${target.amount.toLocaleString('id-ID')}) dibatalkan oleh @${authUser.username}`,
      category: 'payment',
      deviceLabel: detectDeviceLabel(req),
    });

    ws.updatedAt = new Date().toISOString();
    saveStore(appStore);
    res.json({
      ok: true,
      deposits: ws.deposits,
      payments: ws.payments,
      activities: filterActivitiesForUser(authUser, ws.activities),
    });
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

  // Preserve endpoint signature for compatibility, while keeping each username's cloud strictly isolated
  app.post('/api/mikrotik/claim-workspace', requireAuth, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    if (!appStore.workspaces[authUser.workspaceId]) {
      appStore.workspaces[authUser.workspaceId] = createEmptyWorkspace(
        authUser.workspaceId,
        authUser.id
      );
      saveStore(appStore);
    }
    res.json({
      ok: true,
      shared: false,
      adoptedExisting: false,
      ownerUsername: authUser.username,
      workspaceId: authUser.workspaceId,
      user: toPublicUser(authUser),
    });
  });

  /* ---------- MIKROTIK PROXY ROUTES (AUTH REQUIRED) ---------- */

  app.post('/api/mikrotik/test', requireAuth, async (req, res) => {
    try {
      const creds = req.body as RouterCredentials;
      if ((!creds?.address && !creds?.host) || !creds?.username) {
        res.status(400).json({ error: 'Address dan username MikroTik wajib diisi.' });
        return;
      }
      const result = await smartSyncMikrotik(creds);
      res.json({ ok: true, ...result });
    } catch (err) {
      const typed = err as Error & {
        winboxReachable?: boolean;
        probe?: Record<string, boolean>;
      };
      res.status(502).json({
        ok: false,
        error: typed.message || 'Gagal terhubung ke MikroTik',
        winboxReachable: Boolean(typed.winboxReachable),
        probe: typed.probe,
      });
    }
  });

  app.post('/api/mikrotik/sync', requireAuth, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const creds = req.body as RouterCredentials & { id?: string };
      if ((!creds?.address && !creds?.host) || !creds?.username) {
        res.status(400).json({ error: 'Konfigurasi router belum lengkap.' });
        return;
      }
      const result = await smartSyncMikrotik(creds);

      // Persist connected status & fresh telemetry directly into workspace router list
      const wsId = resolveUserWorkspaceId(authUser);
      const ws = appStore.workspaces[wsId];
      if (ws && Array.isArray(ws.routers)) {
        const parsed = parseHostAndPort(creds);
        const rIdx = (ws.routers as Array<Record<string, unknown>>).findIndex(
          (r) =>
            (creds.id && String(r.id || '') === String(creds.id)) ||
            (String(r.host || r.address || '').trim().toLowerCase() === parsed.host.toLowerCase() &&
              Number(r.port || 8728) === parsed.port)
        );
        if (rIdx >= 0) {
          const prevRouter = (ws.routers as Array<Record<string, unknown>>)[rIdx];
          (ws.routers as Array<Record<string, unknown>>)[rIdx] = {
            ...prevRouter,
            lastSyncAt: new Date().toISOString(),
            lastSyncStatus: 'connected',
            lastSyncError: '',
            routerIdentity: result.routerIdentity,
            routerVersion: result.routerVersion,
            cpuLoad: result.cpuLoad,
            ramPercent: result.ramPercent,
            storagePercent: result.storagePercent,
            freeStorageText: result.freeStorageText,
            temperatureC: result.temperatureC,
            routerUptime: result.routerUptime,
            boardName: result.boardName,
            totalSecrets: result.totalSecrets,
            onlineCount: result.onlineCount,
            activeCount: result.activeCount,
            nonActiveCount: result.nonActiveCount,
            isolirCount: result.isolirCount,
            ispInterfaceName: result.ispInterfaceName,
            ispDownloadMbps: result.ispDownloadMbps,
            ispUploadMbps: result.ispUploadMbps,
            interfaces: result.interfaces,
            trafficHistory: result.trafficHistory,
            syncedSecrets: result.secrets,
          };
          saveStore(appStore);
        }
      }

      res.json({ ok: true, ...result });
    } catch (err) {
      const typed = err as Error & {
        winboxReachable?: boolean;
        probe?: Record<string, boolean>;
      };
      res.status(502).json({
        ok: false,
        error: typed.message || 'Gagal sinkronisasi MikroTik',
        winboxReachable: Boolean(typed.winboxReachable),
        probe: typed.probe,
      });
    }
  });

  app.post('/api/mikrotik/set-status', requireAuth, async (req, res) => {
    try {
      const { router, pppoeUsername, targetStatus, normalProfile, kickActive } = req.body as {
        router: RouterCredentials;
        pppoeUsername: string;
        targetStatus: 'Aktif' | 'Non Aktif' | 'Isolir';
        normalProfile?: string;
        kickActive?: boolean;
      };
      if ((!router?.address && !router?.host) || !pppoeUsername) {
        res.status(400).json({ error: 'Data router dan username PPPoE diperlukan.' });
        return;
      }
      const result = await setMikrotikCustomerStatus(
        router,
        pppoeUsername,
        targetStatus,
        normalProfile,
        Boolean(kickActive)
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengubah status di MikroTik';
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.post('/api/mikrotik/setup-isolir-rules', requireAuth, async (req, res) => {
    let fallbackScript = '';
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const perms = getActorPermissions(authUser);
      if (!perms.canManageMikrotik) {
        res.status(403).json({ ok: false, error: 'Hanya Admin atau Teknisi yang dapat mengatur firewall isolir.' });
        return;
      }
      const wsId = resolveUserWorkspaceId(authUser);
      const ws = appStore.workspaces[wsId];
      const body = req.body as {
        router?: RouterCredentials;
        isolirProfile?: string;
        appHost?: string;
      };
      const routers = (Array.isArray(ws?.routers) ? ws.routers : []) as Array<
        Record<string, unknown>
      >;
      const router =
        (body.router && (body.router.host || body.router.address) ? body.router : null) ||
        (routers.find((r) => (r.host || r.address) && r.username) as unknown as RouterCredentials | undefined);

      const isolirProfile =
        String(
          body.isolirProfile ||
            router?.isolirProfile ||
            ws?.profile?.isolirProfile ||
            'isolir'
        ).trim() || 'isolir';
      const appHost = sanitizeAppHostInput(
        body.appHost || String(req.headers['x-forwarded-host'] || req.headers.host || '')
      );
      const cliScript = buildIsolirRouterOsScript(isolirProfile, appHost);
      fallbackScript = cliScript;

      if (!router || (!router.host && !router.address) || !router.username) {
        res.status(400).json({
          ok: false,
          error: 'Belum ada router MikroTik yang terhubung. Hubungkan router terlebih dahulu atau salin script manual.',
          script: cliScript,
          cliScript,
        });
        return;
      }

      const applied = await setupMikrotikIsolirWalledGarden(router, isolirProfile, appHost);
      appendUserActivity(authUser, {
        action: 'Pasang Rule Firewall Isolir',
        detail: `Profil "${applied.isolirProfile}" dibatasi hanya WhatsApp & aplikasi (${applied.rulesCount} filter rules).`,
        category: 'mikrotik',
        deviceLabel: detectDeviceLabel(req),
      });
      saveStore(appStore);

      res.json({
        ok: true,
        ...applied,
        appliedCount: applied.rulesCount,
        message: `Rule firewall Walled Garden isolir untuk profil "${applied.isolirProfile}" berhasil diterapkan ke MikroTik (${applied.rulesCount} rules).`,
        script: cliScript,
        cliScript,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memasang rule firewall isolir';
      res.status(502).json({
        ok: false,
        error: message,
        ...(fallbackScript ? { script: fallbackScript, cliScript: fallbackScript } : {}),
      });
    }
  });

  app.post('/api/mikrotik/run-auto-isolir', requireAuth, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const perms = getActorPermissions(authUser);
      if (!perms.canManageMikrotik) {
        res.status(403).json({ ok: false, error: 'Hanya Admin atau Teknisi yang dapat menjalankan isolir otomatis.' });
        return;
      }
      const wsId = resolveUserWorkspaceId(authUser);
      const ws = appStore.workspaces[wsId];
      if (!ws) {
        res.status(404).json({ ok: false, error: 'Workspace tidak ditemukan.' });
        return;
      }

      const { forceCheck, force, billingMonth, billingYear } = (req.body || {}) as {
        forceCheck?: boolean;
        force?: boolean;
        billingMonth?: number;
        billingYear?: number;
      };

      const profile = (ws.profile || {}) as Record<string, unknown>;
      const autoEnabled = Boolean(profile.autoIsolirEnabled);
      const dueDay = Math.min(28, Math.max(1, Number(profile.dueDay) || 5));
      const toleranceDays = Math.min(30, Math.max(0, Number(profile.lateToleranceDays ?? 3) || 0));
      const cutoffDay = Math.min(31, dueDay + toleranceDays);

      if (!autoEnabled && !forceCheck && !force) {
        res.json({
          ok: true,
          skipped: true,
          isolatedCount: 0,
          cutoffDay,
          deadlineDay: cutoffDay,
          customers: ws.customers,
        });
        return;
      }

      const now = new Date();
      const targetMonth = Number(billingMonth) || now.getMonth() + 1;
      const targetYear = Number(billingYear) || now.getFullYear();
      const isolirProfileName = String(profile.isolirProfile || 'isolir').trim() || 'isolir';

      const curY = now.getFullYear();
      const curM = now.getMonth() + 1;
      const curD = now.getDate();
      const isPastDeadline =
        curY > targetYear ||
        (curY === targetYear && curM > targetMonth) ||
        (curY === targetYear && curM === targetMonth && curD > cutoffDay);

      if (!isPastDeadline) {
        res.json({
          ok: true,
          skipped: false,
          pastDeadline: false,
          isolatedCount: 0,
          cutoffDay,
          deadlineDay: cutoffDay,
          customers: ws.customers,
        });
        return;
      }

      const payments = (Array.isArray(ws.payments) ? ws.payments : []) as Array<
        Record<string, unknown>
      >;
      const paidSet = new Set(
        payments
          .filter((p) => Number(p.billingMonth) === targetMonth && Number(p.billingYear) === targetYear)
          .map((p) => String(p.customerId || ''))
      );

      const routers = (Array.isArray(ws.routers) ? ws.routers : []) as Array<
        Record<string, unknown>
      >;
      const customers = (Array.isArray(ws.customers) ? ws.customers : []) as Array<
        Record<string, unknown>
      >;
      const packages = (Array.isArray(ws.packages) ? ws.packages : []) as Array<
        Record<string, unknown>
      >;

      const isolatedNames: string[] = [];
      const errors: string[] = [];
      const newNotifs: unknown[] = [];

      for (const cust of customers) {
        const cid = String(cust.id || '');
        const pppoe = String(cust.pppoeUsername || '').trim();
        const status = String(cust.mikrotikStatus || 'Aktif');
        if (!pppoe || paidSet.has(cid) || status === 'Isolir' || status === 'Non Aktif') {
          continue;
        }
        const router =
          routers.find((r) => String(r.id || '') === String(cust.routerId || '')) ||
          routers.find((r) => (r.host || r.address) && r.username);
        if (!router || (!router.host && !router.address) || !router.username) {
          continue;
        }

        const pkgMatch = packages.find(
          (pk) =>
            String(pk.name || '').toLowerCase() === String(cust.packageName || '').toLowerCase()
        );
        const currentProf = String(cust.pppoeProfile || '').trim();
        const prevProfile =
          currentProf && currentProf.toLowerCase() !== isolirProfileName.toLowerCase()
            ? currentProf
            : String(pkgMatch?.pppoeProfile || 'default').trim() || 'default';

        try {
          await setMikrotikCustomerStatus(
            {
              ...(router as unknown as RouterCredentials),
              isolirProfile: String(router.isolirProfile || isolirProfileName),
            },
            pppoe,
            'Isolir',
            undefined,
            true
          );
          cust.previousPppoeProfile = prevProfile;
          cust.pppoeProfile = String(router.isolirProfile || isolirProfileName);
          cust.mikrotikStatus = 'Isolir';
          cust.lastStatusAt = new Date().toISOString();
          isolatedNames.push(String(cust.name || pppoe));
          newNotifs.push({
            id: `NTF-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
            customerId: cid,
            customerName: String(cust.name || pppoe),
            pppoeUsername: pppoe,
            routerName: String(router.name || ''),
            prevStatus: status === 'Non Aktif' ? 'Non Aktif' : 'Aktif',
            newStatus: 'Isolir',
            timestamp: new Date().toISOString(),
            read: false,
            source: 'mikrotik',
          });
        } catch (err) {
          errors.push(`${String(cust.name || pppoe)}: ${err instanceof Error ? err.message : 'gagal'}`);
        }
      }

      if (isolatedNames.length > 0) {
        const existingNotifs = Array.isArray(ws.notifications) ? ws.notifications : [];
        ws.notifications = [...newNotifs, ...existingNotifs].slice(0, 120);
        appendUserActivity(authUser, {
          action: 'Isolir Otomatis Keterlambatan',
          detail: `${isolatedNames.length} pelanggan diisolir otomatis (${isolatedNames.slice(0, 5).join(', ')}${isolatedNames.length > 5 ? ', ...' : ''})`,
          category: 'mikrotik',
          deviceLabel: detectDeviceLabel(req),
        });
        ws.updatedAt = new Date().toISOString();
        saveStore(appStore);
      }

      res.json({
        ok: true,
        pastDeadline: true,
        isolatedCount: isolatedNames.length,
        isolatedNames,
        cutoffDay,
        deadlineDay: cutoffDay,
        errors,
        customers: ws.customers,
        notifications: ws.notifications,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menjalankan isolir otomatis';
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.post('/api/mikrotik/ping', requireAuth, async (req, res) => {
    try {
      const { router, target } = req.body as {
        router: RouterCredentials;
        target?: string;
      };
      const cleanTarget = String(target || '').trim();
      if ((!router?.address && !router?.host) || !router?.username) {
        res.status(400).json({ ok: false, error: 'Data router diperlukan.' });
        return;
      }
      if (!cleanTarget || cleanTarget.length > 253 || !/^[a-zA-Z0-9.-]+$/.test(cleanTarget)) {
        res.status(400).json({ ok: false, error: 'Alamat IP / host tujuan ping tidak valid.' });
        return;
      }
      const results = await runMikrotikPing(router, cleanTarget);
      res.json({ ok: true, target: cleanTarget, results });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menjalankan ping dari MikroTik';
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.post('/api/mikrotik/logs', requireAuth, async (req, res) => {
    try {
      const { router } = req.body as { router: RouterCredentials };
      if ((!router?.address && !router?.host) || !router?.username) {
        res.status(400).json({ ok: false, error: 'Data router diperlukan.' });
        return;
      }
      const logs = await fetchMikrotikLogs(router);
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

  app.post('/api/ont/probe', requireAuth, async (req, res) => {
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

  app.post('/api/mikrotik/ont-forward', requireAuth, async (req, res) => {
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
            'to-addresses': cleanOntIp,
            'to-ports': String(cleanOntPort),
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
            `=to-addresses=${cleanOntIp}`,
            `=to-ports=${cleanOntPort}`,
            `=comment=${comment}`,
          ]);
        } finally {
          client.close();
        }
      }

      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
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

  /* ---------- MIKROTIK PROFILES & DIRECT SECRET UPSERT ---------- */

  app.post('/api/mikrotik/profiles', requireAuth, async (req, res) => {
    try {
      const { router } = req.body as { router?: RouterCredentials };
      if ((!router?.address && !router?.host) || !router?.username) {
        res.status(400).json({ ok: false, error: 'Router MikroTik belum dipilih.' });
        return;
      }
      const profiles = await fetchMikrotikProfiles(router);
      res.json({ ok: true, profiles });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal mengambil daftar profil PPPoE dari MikroTik';
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.post('/api/mikrotik/secret/upsert', requireAuth, async (req, res) => {
    try {
      const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
      const perms = getActorPermissions(authUser);
      if (perms.isKasirOnly) {
        res.status(403).json({
          ok: false,
          error: 'Role Kasir tidak diizinkan mengubah secret PPPoE MikroTik.',
        });
        return;
      }
      const { router, secret } = req.body as {
        router?: RouterCredentials;
        secret?: UpsertSecretInput;
      };
      if ((!router?.address && !router?.host) || !router?.username) {
        res.status(400).json({ ok: false, error: 'Router MikroTik belum dipilih.' });
        return;
      }
      if (!secret?.name || !String(secret.name).trim()) {
        res.status(400).json({ ok: false, error: 'Username PPPoE wajib diisi.' });
        return;
      }
      const result = await upsertMikrotikPppoeSecret(router, secret);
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

  function computeServerBillStatus(
    payment: Record<string, unknown> | null,
    billingMonth: number,
    billingYear: number,
    dueDay: number
  ): 'Lunas' | 'Belum Bayar' | 'Tunggakan/Terlambat' {
    if (payment) return 'Lunas';
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    const d = now.getDate();
    if (y > billingYear) return 'Tunggakan/Terlambat';
    if (y === billingYear && m > billingMonth) return 'Tunggakan/Terlambat';
    if (y === billingYear && m === billingMonth && d > dueDay) return 'Tunggakan/Terlambat';
    return 'Belum Bayar';
  }

  function resolveAdminBrandingProfile(ws: WorkspaceData) {
    const adminUser =
      appStore.users.find((u) => u.workspaceId === ws.id && u.role === 'admin') ||
      appStore.users.find((u) => u.id === ws.ownerUserId && u.role === 'admin') ||
      appStore.users.find((u) => u.isSuperAdmin) ||
      appStore.users.find((u) => u.role === 'admin');
    const adminWs = adminUser ? appStore.workspaces[adminUser.workspaceId] : undefined;
    const adminP = (adminWs?.profile || {}) as Record<string, unknown>;
    const wsP = (ws.profile || {}) as Record<string, unknown>;

    const pickStr = (key: string, fallback = '') => {
      const a = typeof adminP[key] === 'string' ? String(adminP[key]).trim() : '';
      const w = typeof wsP[key] === 'string' ? String(wsP[key]).trim() : '';
      return w || a || fallback;
    };

    const rawLogo =
      (typeof wsP.logoUrl === 'string' && wsP.logoUrl && wsP.logoUrl !== DEFAULT_LOGO_URL
        ? wsP.logoUrl
        : '') ||
      (typeof adminP.logoUrl === 'string' && adminP.logoUrl ? adminP.logoUrl : DEFAULT_LOGO_URL);

    const rawQris =
      (typeof wsP.qrisUrl === 'string' && wsP.qrisUrl.trim() ? wsP.qrisUrl : '') ||
      (typeof adminP.qrisUrl === 'string' && adminP.qrisUrl.trim() ? adminP.qrisUrl : '');

    return {
      businessName: pickStr('businessName', DEFAULT_PROFILE.businessName),
      waBrandName: pickStr('waBrandName', DEFAULT_PROFILE.waBrandName),
      adminWa: pickStr('adminWa', DEFAULT_PROFILE.adminWa),
      logoUrl: sanitizeLogoUrl(rawLogo),
      bankName: pickStr('bankName', DEFAULT_PROFILE.bankName),
      bankAccountNumber: pickStr('bankAccountNumber', ''),
      bankAccountHolder: pickStr('bankAccountHolder', ''),
      bankInfo: pickStr('bankInfo', DEFAULT_PROFILE.bankInfo),
      qrisUrl: sanitizeQrisUrl(rawQris),
      dueDay: Math.min(28, Math.max(1, Number(wsP.dueDay ?? adminP.dueDay) || 5)),
    };
  }

  async function buildCustomerPortalPayload(
    ws: WorkspaceData,
    customer: Record<string, unknown>,
    tryLiveMikrotik = true
  ) {
    const branding = resolveAdminBrandingProfile(ws);
    const now = new Date();
    const billingMonth = now.getMonth() + 1;
    const billingYear = now.getFullYear();
    const usageMonth = billingMonth === 1 ? 12 : billingMonth - 1;
    const usageYear = billingMonth === 1 ? billingYear - 1 : billingYear;
    const dueDateIso = `${billingYear}-${String(billingMonth).padStart(2, '0')}-${String(
      branding.dueDay
    ).padStart(2, '0')}`;

    const customerId = String(customer.id || '');
    const customerPppoe = String(customer.pppoeUsername || '').trim();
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

    const status = computeServerBillStatus(
      currentPayment,
      billingMonth,
      billingYear,
      branding.dueDay
    );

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
      .filter(
        (t) =>
          (t.customerId && String(t.customerId) === customerId) ||
          (customerPppoe &&
            t.pppoeUsername &&
            String(t.pppoeUsername).toLowerCase() === customerPppoe.toLowerCase()) ||
          (customerName &&
            String(t.customerName || '').toLowerCase().trim() === customerName.toLowerCase().trim())
      )
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    // Usage lookup: cached router syncedSecrets first, then live MikroTik query if configured
    const routers = (Array.isArray(ws.routers) ? ws.routers : []) as Array<Record<string, unknown>>;
    let targetRouter = routers.find((r) => String(r.id || '') === String(customer.routerId || ''));

    let cachedSecret: Record<string, unknown> | undefined;
    if (targetRouter && Array.isArray(targetRouter.syncedSecrets) && customerPppoe) {
      cachedSecret = (targetRouter.syncedSecrets as Array<Record<string, unknown>>).find(
        (s) => String(s.name || '').trim().toLowerCase() === customerPppoe.toLowerCase()
      );
    }
    if (!cachedSecret && customerPppoe) {
      for (const r of routers) {
        if (!Array.isArray(r.syncedSecrets)) continue;
        const found = (r.syncedSecrets as Array<Record<string, unknown>>).find(
          (s) => String(s.name || '').trim().toLowerCase() === customerPppoe.toLowerCase()
        );
        if (found) {
          if (!targetRouter) targetRouter = r;
          cachedSecret = found;
          break;
        }
      }
    }
    if (!targetRouter) {
      targetRouter = routers[0];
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
            customerPppoe
          ),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500)),
        ]);
        if (live) {
          const sameActiveSession = live.online && Boolean(cachedSecret?.online);
          const effectiveDownBytes =
            live.downloadBytes > 0
              ? live.downloadBytes
              : sameActiveSession
              ? usage.downloadBytes
              : 0;
          const effectiveUpBytes =
            live.uploadBytes > 0
              ? live.uploadBytes
              : sameActiveSession
              ? usage.uploadBytes
              : 0;
          const effectiveDownMbps =
            live.downloadMbps > 0 || !live.online ? live.downloadMbps : usage.downloadMbps;
          const effectiveUpMbps =
            live.uploadMbps > 0 || !live.online ? live.uploadMbps : usage.uploadMbps;

          usage = {
            ...live,
            downloadBytes: effectiveDownBytes,
            uploadBytes: effectiveUpBytes,
            totalBytes: effectiveDownBytes + effectiveUpBytes,
            downloadMbps: effectiveDownMbps,
            uploadMbps: effectiveUpMbps,
          };

          if (cachedSecret) {
            cachedSecret.online = usage.online;
            cachedSecret.uptime = usage.uptime;
            cachedSecret.address = usage.address || cachedSecret.address;
            cachedSecret.downloadBytes = usage.downloadBytes;
            cachedSecret.uploadBytes = usage.uploadBytes;
            cachedSecret.totalBytes = usage.totalBytes;
            cachedSecret.downloadMbps = usage.downloadMbps;
            cachedSecret.uploadMbps = usage.uploadMbps;
          }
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
        whatsapp: String(customer.whatsapp || ''),
        packageName: String(customer.packageName || ''),
        monthlyFee: Number(customer.monthlyFee || 0),
        pppoeUsername: customerPppoe,
        pppoeProfile: customer.pppoeProfile ? String(customer.pppoeProfile) : undefined,
        mikrotikStatus: (customer.mikrotikStatus as string) || 'Aktif',
        lastIpAddress: customer.lastIpAddress ? String(customer.lastIpAddress) : undefined,
        lastUptime: customer.lastUptime ? String(customer.lastUptime) : undefined,
      },
      packageInfo,
      billingPeriod: {
        month: billingMonth,
        year: billingYear,
        label: `${BULAN_INDO_SERVER[billingMonth - 1] || ''} ${billingYear}`,
        usageLabel: `${BULAN_INDO_SERVER[usageMonth - 1] || ''} ${usageYear}`,
        dueDateIso,
        status,
        currentPayment,
      },
      payments: customerPayments,
      tickets: customerTickets,
      branding: {
        businessName: branding.businessName,
        waBrandName: branding.waBrandName,
        adminWa: branding.adminWa,
        logoUrl: branding.logoUrl,
        bankName: branding.bankName,
        bankAccountNumber: branding.bankAccountNumber,
        bankAccountHolder: branding.bankAccountHolder,
        bankInfo: branding.bankInfo,
        qrisUrl: branding.qrisUrl,
      },
      usage,
    };
  }

  app.post('/api/auth/customer-login', async (req, res) => {
    const { pppoeUsername, phone } = req.body as {
      pppoeUsername?: string;
      phone?: string;
    };
    const cleanPppoe = String(pppoeUsername || '').trim().toLowerCase();
    const cleanPhone = normalizePhoneDigits(phone);

    if (!cleanPppoe || !cleanPhone || cleanPhone.length < 8) {
      res.status(400).json({
        ok: false,
        error: 'Username PPPoE dan Nomor HP/WhatsApp yang terdaftar wajib diisi.',
      });
      return;
    }

    // Search admin workspace first, then other workspaces
    const adminWsId = appStore.users.find((u) => u.role === 'admin')?.workspaceId;
    const orderedWorkspaces = Object.values(appStore.workspaces).sort((a, b) => {
      if (a.id === adminWsId) return -1;
      if (b.id === adminWsId) return 1;
      return 0;
    });

    let matchedWs: WorkspaceData | null = null;
    let matchedCustomer: Record<string, unknown> | null = null;

    for (const ws of orderedWorkspaces) {
      if (!ws || !Array.isArray(ws.customers)) continue;
      const found = (ws.customers as Array<Record<string, unknown>>).find((c) => {
        const custPppoe = String(c.pppoeUsername || '').trim().toLowerCase();
        const custPhone = normalizePhoneDigits(c.whatsapp);
        return Boolean(custPppoe && custPhone && custPppoe === cleanPppoe && custPhone === cleanPhone);
      });
      if (found) {
        matchedWs = ws;
        matchedCustomer = found;
        break;
      }
    }

    if (!matchedWs || !matchedCustomer) {
      res.status(401).json({
        ok: false,
        error:
          'Data pelanggan tidak ditemukan. Pastikan Username PPPoE dan Nomor HP sesuai data yang didaftarkan Admin.',
      });
      return;
    }

    const token = signCustomerToken(
      String(matchedCustomer.id || ''),
      matchedWs.id,
      String(matchedCustomer.pppoeUsername || cleanPppoe)
    );
    const portal = await buildCustomerPortalPayload(matchedWs, matchedCustomer, true);
    setSessionCookies(req, res, [
      { name: CUSTOMER_COOKIE_NAME, value: token, maxAgeSec: 7 * 24 * 60 * 60 },
      { name: USER_COOKIE_NAME, value: '', maxAgeSec: 0 },
    ]);
    res.json({ ok: true, token, portal });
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
    workspace.updatedAt = ticket.createdAt;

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

  const httpServer = http.createServer(app);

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
    console.log(`Barokah.Net server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

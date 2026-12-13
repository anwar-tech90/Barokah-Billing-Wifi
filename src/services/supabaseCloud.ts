import { createClient, type RealtimeChannel, type Session, type User } from '@supabase/supabase-js';
import supabaseConfig from '../config/supabaseConfig.json';
import type {
  ActivityCategory,
  ActivityLogEntry,
  AppRole,
  ApprovedAdminSummary,
  AuthUser,
  BusinessProfile,
  CashierDeposit,
  Customer,
  DepositStatus,
  ExpenseRecord,
  LoginAuditEntry,
  MikrotikCustomerStatus,
  MikrotikRouter,
  OltDevice,
  PaymentMethod,
  PaymentRecord,
  RemoteOntDevice,
  SelectableRole,
  SupportTicket,
  TransactionEntry,
  UserStatus,
  WifiPackage,
} from '../types/billing';
import {
  getPrimaryRole,
  isLoginActivityEntry,
  isSuperAdminUser,
  normalizeRolesList,
  SUPER_ADMIN_EMAIL,
} from '../utils/rbac';

const envUrl =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL
    ? String(import.meta.env.VITE_SUPABASE_URL).trim()
    : '';
const envKey =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_ANON_KEY
    ? String(import.meta.env.VITE_SUPABASE_ANON_KEY).trim()
    : '';

export const SUPABASE_URL =
  envUrl && envUrl !== 'MY_SUPABASE_URL' ? envUrl : supabaseConfig.url;
export const SUPABASE_ANON_KEY =
  envKey && envKey !== 'MY_SUPABASE_ANON_KEY' ? envKey : supabaseConfig.anonKey;

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: 'barokah_supabase_auth_v1',
  },
});

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value?: string | null): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function formatPeriodKey(month: number, year: number): string {
  return `${year}-${pad2(month)}`;
}

export function parsePeriodKey(period: string): { month: number; year: number } | null {
  const m = String(period || '').match(/^(\d{4})-(\d{1,2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || year < 2000) return null;
  return { month, year };
}

export function translateSupabaseError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'Email atau password tidak sesuai.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Email belum dikonfirmasi. Silakan cek kotak masuk / folder spam email Anda.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'Email ini sudah terdaftar. Silakan masuk menggunakan tab Login.';
  }
  if (lower.includes('password should be at least')) {
    return 'Password minimal 6 karakter.';
  }
  if (lower.includes('unable to validate email address') || lower.includes('invalid email')) {
    return 'Format alamat email tidak valid.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Terlalu banyak percobaan. Tunggu beberapa saat lalu coba lagi.';
  }
  if (lower.includes('jwt expired') || lower.includes('invalid jwt') || lower.includes('token is expired')) {
    return 'Sesi login telah berakhir. Silakan masuk kembali.';
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Koneksi internet bermasalah. Tidak dapat terhubung ke server Supabase.';
  }
  return msg || 'Terjadi kesalahan saat menghubungi Supabase.';
}

export function isJwtExpiredError(err: unknown): boolean {
  if (!err) return false;
  const obj = typeof err === 'object' ? (err as { message?: string; code?: string; status?: number }) : null;
  const msg = (err instanceof Error ? err.message : obj?.message || String(err)).toLowerCase();
  const code = String(obj?.code || '').toLowerCase();
  return (
    msg.includes('jwt expired') ||
    msg.includes('invalid jwt') ||
    msg.includes('token is expired') ||
    msg.includes('sesi login telah berakhir') ||
    code === 'pgrst301'
  );
}

export function mapSupabaseUser(user: User): AuthUser {
  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const rbacMeta =
    meta.rbac_profile && typeof meta.rbac_profile === 'object'
      ? (meta.rbac_profile as Record<string, unknown>)
      : {};
  const email = user.email || '';
  const isOwner = email.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
  const emailPrefix = email ? email.split('@')[0] : 'user';
  const username =
    typeof meta.username === 'string' && meta.username.trim()
      ? meta.username.trim()
      : emailPrefix;
  const displayName =
    typeof meta.display_name === 'string' && meta.display_name.trim()
      ? meta.display_name.trim()
      : typeof meta.full_name === 'string' && meta.full_name.trim()
      ? meta.full_name.trim()
      : typeof rbacMeta.displayName === 'string' && rbacMeta.displayName.trim()
      ? rbacMeta.displayName.trim()
      : emailPrefix;
  const whatsapp =
    typeof meta.whatsapp === 'string' && meta.whatsapp.trim()
      ? meta.whatsapp.trim()
      : typeof rbacMeta.whatsapp === 'string'
      ? rbacMeta.whatsapp.trim()
      : undefined;

  const roles = normalizeRolesList(rbacMeta.roles ?? meta.roles, undefined, email);
  const statusRaw = String(rbacMeta.status || meta.status || (isOwner ? 'approved' : 'pending'));
  const status: UserStatus = isOwner
    ? 'approved'
    : statusRaw === 'approved' || statusRaw === 'rejected' || statusRaw === 'disabled'
    ? statusRaw
    : 'pending';

  const parentAdminId =
    typeof rbacMeta.parentAdminId === 'string' ? rbacMeta.parentAdminId : undefined;
  const parentAdminEmail =
    typeof rbacMeta.parentAdminEmail === 'string'
      ? rbacMeta.parentAdminEmail
      : typeof meta.parent_admin_email === 'string'
      ? meta.parent_admin_email
      : undefined;

  return {
    id: user.id,
    email,
    username,
    displayName,
    whatsapp,
    role: getPrimaryRole(roles),
    roles,
    status,
    workspaceId: parentAdminId || user.id,
    parentAdminId,
    parentAdminEmail,
    accessVersion: Number(rbacMeta.accessVersion) || 1,
    createdAt: user.created_at || new Date().toISOString(),
    approvedAt: typeof rbacMeta.approvedAt === 'string' ? rbacMeta.approvedAt : undefined,
  };
}

let inflightSessionRefresh: Promise<Session | null> | null = null;

export async function ensureFreshSupabaseSession(forceRefresh = false): Promise<Session | null> {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) return null;

  const currentSession = data.session;
  const expiresAtMs = (currentSession.expires_at ?? 0) * 1000;
  const isExpiringSoon = !expiresAtMs || expiresAtMs - Date.now() <= 90_000;

  if (!forceRefresh && !isExpiringSoon) {
    return currentSession;
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return forceRefresh ? null : currentSession;
  }

  if (!inflightSessionRefresh) {
    inflightSessionRefresh = (async () => {
      try {
        const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
        if (!refreshError && refreshed.session) {
          return refreshed.session;
        }
        const refreshMsg = (refreshError?.message || '').toLowerCase();
        const isUnrecoverable =
          refreshMsg.includes('refresh_token') ||
          refreshMsg.includes('invalid grant') ||
          refreshMsg.includes('session_not_found') ||
          refreshMsg.includes('jwt') ||
          refreshMsg.includes('expired') ||
          refreshError?.status === 400 ||
          refreshError?.status === 401;
        if (isUnrecoverable) {
          await supabase.auth.signOut().catch(() => {});
          return null;
        }
        return forceRefresh ? null : currentSession;
      } catch {
        return forceRefresh ? null : currentSession;
      } finally {
        inflightSessionRefresh = null;
      }
    })();
  }

  return inflightSessionRefresh;
}

export async function getSupabaseSession(): Promise<Session | null> {
  return ensureFreshSupabaseSession(false);
}

export function subscribeSupabaseAuth(
  callback: (session: Session | null) => void
): () => void {
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    callback(session);
  });
  return () => {
    data.subscription.unsubscribe();
  };
}

export async function signInWithSupabaseEmail(
  email: string,
  password: string
): Promise<{ session: Session | null; user: User | null }> {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) {
    throw new Error(translateSupabaseError(error));
  }
  return { session: data.session, user: data.user };
}

export async function fetchApprovedAdmins(): Promise<ApprovedAdminSummary[]> {
  try {
    const res = await fetch('/api/rbac/approved-admins');
    const json = (await res.json()) as { ok?: boolean; admins?: ApprovedAdminSummary[] };
    return res.ok && json.ok && Array.isArray(json.admins) ? json.admins : [];
  } catch {
    return [];
  }
}

export async function verifyParentAdminEmail(
  email: string
): Promise<{ valid: boolean; admin?: ApprovedAdminSummary; error?: string }> {
  const res = await fetch('/api/rbac/verify-parent-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim() }),
  });
  const json = (await res.json()) as {
    ok?: boolean;
    valid?: boolean;
    admin?: ApprovedAdminSummary;
    error?: string;
  };
  return {
    valid: Boolean(res.ok && json.ok && json.valid),
    admin: json.admin,
    error: json.error,
  };
}

export async function signUpWithSupabaseEmail(params: {
  email: string;
  password: string;
  displayName: string;
  whatsapp?: string;
  roles: SelectableRole[];
  parentAdminEmail?: string;
}): Promise<{
  session: Session | null;
  user: User | null;
  needsEmailConfirmation: boolean;
  registeredUser?: AuthUser;
}> {
  const cleanEmail = params.email.trim();
  const cleanName = params.displayName.trim() || cleanEmail.split('@')[0];
  const cleanUsername = cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '') || 'user';
  const cleanRoles = params.roles.length > 0 ? params.roles : (['admin'] as SelectableRole[]);
  const isOwner = cleanEmail.toLowerCase() === SUPER_ADMIN_EMAIL;
  const needsParent = !isOwner && !cleanRoles.includes('admin');
  const cleanParent = needsParent ? (params.parentAdminEmail || '').trim().toLowerCase() : '';

  if (needsParent) {
    if (!cleanParent) {
      throw new Error('Peran Teknisi / Kasir wajib mencantumkan Email Admin Induk yang sudah disetujui.');
    }
    const verify = await verifyParentAdminEmail(cleanParent);
    if (!verify.valid) {
      throw new Error(
        verify.error || 'Email Admin Induk tidak ditemukan atau belum disetujui Super Admin.'
      );
    }
  }

  const rbacProfilePayload = {
    email: cleanEmail,
    displayName: cleanName,
    username: cleanUsername,
    whatsapp: params.whatsapp?.trim() || '',
    roles: isOwner ? ['super_admin', 'admin', 'teknisi', 'kasir'] : cleanRoles,
    status: isOwner ? 'approved' : 'pending',
    parentAdminEmail: cleanParent,
    updatedAt: new Date().toISOString(),
  };

  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password: params.password,
    options: {
      data: {
        display_name: cleanName,
        username: cleanUsername,
        whatsapp: params.whatsapp?.trim() || '',
        roles: rbacProfilePayload.roles,
        parent_admin_email: cleanParent,
        rbac_profile: rbacProfilePayload,
      },
    },
  });

  if (error) {
    throw new Error(translateSupabaseError(error));
  }

  let registeredUser: AuthUser | undefined;
  if (data.user?.id) {
    try {
      const regRes = await fetch('/api/rbac/register-pending', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supabaseUserId: data.user.id,
          email: cleanEmail,
          displayName: cleanName,
          whatsapp: params.whatsapp?.trim() || '',
          roles: cleanRoles,
          parentAdminEmail: cleanParent || undefined,
        }),
      });
      const regJson = (await regRes.json()) as {
        ok?: boolean;
        user?: AuthUser;
        accountDeleted?: boolean;
        error?: string;
      };
      if (regRes.status === 403 && regJson.accountDeleted) {
        await supabase.auth.signOut().catch(() => {});
        throw new AccountDeletedError(
          regJson.error ||
            'Akun ini telah dihapus secara permanen oleh Super Admin dan tidak dapat digunakan untuk mendaftar kembali.'
        );
      }
      if (regRes.ok && regJson.ok && regJson.user) {
        registeredUser = regJson.user;
      }
    } catch (err) {
      if (err instanceof AccountDeletedError) {
        throw err;
      }
      // Non-blocking fallback
    }
  }

  return {
    session: data.session,
    user: data.user,
    needsEmailConfirmation: Boolean(data.user && !data.session),
    registeredUser,
  };
}

const SERVER_API_TOKEN_STORAGE_KEY = 'barokah_server_api_token_v1';
let cachedServerApiToken = '';

export function getCachedServerApiToken(): string {
  if (cachedServerApiToken) return cachedServerApiToken;
  try {
    if (typeof sessionStorage !== 'undefined') {
      const saved = sessionStorage.getItem(SERVER_API_TOKEN_STORAGE_KEY) || '';
      if (saved) {
        cachedServerApiToken = saved;
        return saved;
      }
    }
  } catch {
    // Ignore storage errors
  }
  return '';
}

export function setCachedServerApiToken(token: string): void {
  cachedServerApiToken = token || '';
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (token) {
        sessionStorage.setItem(SERVER_API_TOKEN_STORAGE_KEY, token);
      } else {
        sessionStorage.removeItem(SERVER_API_TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export async function signOutSupabase(): Promise<void> {
  setCachedServerApiToken('');
  activeRealtimeChannels.clear();
  void supabase.removeAllChannels().catch(() => {});
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw new Error(translateSupabaseError(error));
  }
}

export async function sendSupabasePasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim();
  if (!cleanEmail) throw new Error('Email akun tidak tersedia.');
  const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail);
  if (error) {
    throw new Error(translateSupabaseError(error));
  }
}

export async function updateSupabaseAccount(params: {
  displayName?: string;
  username?: string;
  password?: string;
}): Promise<User | null> {
  const updatePayload: {
    password?: string;
    data?: Record<string, unknown>;
  } = {};

  if (params.password && params.password.length >= 6) {
    updatePayload.password = params.password;
  }

  const dataUpdates: Record<string, unknown> = {};
  if (params.displayName !== undefined) {
    dataUpdates.display_name = params.displayName.trim();
  }
  if (params.username !== undefined) {
    dataUpdates.username = params.username.trim();
  }
  if (Object.keys(dataUpdates).length > 0) {
    updatePayload.data = dataUpdates;
  }

  const { data, error } = await supabase.auth.updateUser(updatePayload);
  if (error) {
    throw new Error(translateSupabaseError(error));
  }
  return data.user;
}

export class AccountDeletedError extends Error {
  readonly accountDeleted = true;
  constructor(
    message = 'Akun Anda telah dihapus secara permanen oleh Super Admin dan tidak dapat digunakan untuk login kembali.'
  ) {
    super(message);
    this.name = 'AccountDeletedError';
  }
}

let inflightApiTokenExchange: Promise<string> | null = null;

export async function syncRbacSessionWithServer(
  session: Session,
  opts?: { recordLoginEvent?: boolean }
): Promise<{ user: AuthUser; effectiveWorkspaceOwnerId: string; apiToken: string }> {
  const fallbackUser = mapSupabaseUser(session.user);
  try {
    // Pass Supabase JWT inside POST JSON body instead of a potentially large Authorization header
    // so cloud proxies / HTTP parsers never reject oversized user_metadata JWT headers with HTTP 400.
    const res = await fetch('/api/rbac/session-sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        recordLoginEvent: Boolean(opts?.recordLoginEvent),
        accessToken: session.access_token,
      }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      user?: AuthUser;
      effectiveWorkspaceOwnerId?: string;
      apiToken?: string;
      accountDeleted?: boolean;
      error?: string;
    };
    if (res.status === 403 || json.accountDeleted) {
      setCachedServerApiToken('');
      await supabase.auth.signOut().catch(() => {});
      throw new AccountDeletedError(
        json.error ||
          'Akun Anda telah dihapus secara permanen oleh Super Admin dan tidak dapat digunakan untuk login kembali.'
      );
    }
    if (!res.ok || !json.ok || !json.user) {
      return {
        user: fallbackUser,
        effectiveWorkspaceOwnerId: fallbackUser.workspaceId,
        apiToken: getCachedServerApiToken(),
      };
    }

    const serverUser = json.user;
    const apiToken = typeof json.apiToken === 'string' && json.apiToken.trim()
      ? json.apiToken.trim()
      : getCachedServerApiToken();
    if (apiToken) {
      setCachedServerApiToken(apiToken);
    }

    // Mirror authoritative RBAC status & roles back into the user's Supabase user_metadata
    // so approved roles/status persist in Supabase across device switches & container restarts
    const meta = (session.user.user_metadata || {}) as Record<string, unknown>;
    const existingRbac =
      meta.rbac_profile && typeof meta.rbac_profile === 'object'
        ? (meta.rbac_profile as Record<string, unknown>)
        : {};
    const rolesChanged =
      JSON.stringify(existingRbac.roles || []) !== JSON.stringify(serverUser.roles || []);
    const statusChanged = existingRbac.status !== serverUser.status;
    const parentChanged =
      (existingRbac.parentAdminId || '') !== (serverUser.parentAdminId || '');
    const versionChanged =
      (Number(existingRbac.accessVersion) || 1) !== (serverUser.accessVersion || 1);

    if (rolesChanged || statusChanged || parentChanged || versionChanged) {
      void supabase.auth.updateUser({
        data: {
          display_name: serverUser.displayName,
          username: serverUser.username,
          whatsapp: serverUser.whatsapp || '',
          rbac_profile: {
            email: serverUser.email,
            displayName: serverUser.displayName,
            username: serverUser.username,
            whatsapp: serverUser.whatsapp || '',
            roles: serverUser.roles,
            status: serverUser.status,
            parentAdminId: serverUser.parentAdminId || '',
            parentAdminEmail: serverUser.parentAdminEmail || '',
            accessVersion: serverUser.accessVersion || 1,
            approvedAt: serverUser.approvedAt || '',
            updatedAt: new Date().toISOString(),
          },
        },
      });
    }

    // If Super Admin has a backed-up RBAC directory in Supabase user_metadata, restore any missing accounts on server
    const syncAuthToken = apiToken || (session.access_token.length <= 4000 ? session.access_token : '');
    if (
      syncAuthToken &&
      isSuperAdminUser(serverUser) &&
      Array.isArray(meta.rbac_directory) &&
      meta.rbac_directory.length > 0
    ) {
      void fetch('/api/rbac/sync-directory', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${syncAuthToken}`,
        },
        body: JSON.stringify({ entries: meta.rbac_directory }),
      }).catch(() => {});
    }

    return {
      user: serverUser,
      effectiveWorkspaceOwnerId: json.effectiveWorkspaceOwnerId || serverUser.workspaceId,
      apiToken,
    };
  } catch (err) {
    if (err instanceof AccountDeletedError) {
      throw err;
    }
    return {
      user: fallbackUser,
      effectiveWorkspaceOwnerId: fallbackUser.workspaceId,
      apiToken: getCachedServerApiToken(),
    };
  }
}

export async function ensureServerApiToken(forceRefresh = false): Promise<string> {
  const existing = getCachedServerApiToken();
  if (!forceRefresh && existing) {
    return existing;
  }
  if (!inflightApiTokenExchange) {
    inflightApiTokenExchange = (async () => {
      try {
        const session = await ensureFreshSupabaseSession(false);
        if (!session) return '';
        const synced = await syncRbacSessionWithServer(session, { recordLoginEvent: false });
        if (synced.apiToken) return synced.apiToken;
        return session.access_token.length <= 4000 ? session.access_token : '';
      } catch {
        return '';
      } finally {
        inflightApiTokenExchange = null;
      }
    })();
  }
  return inflightApiTokenExchange;
}

let lastMirroredDirectorySig = '';

export async function mirrorRbacDirectoryToSuperAdmin(users: AuthUser[]): Promise<void> {
  const compact = users.slice(0, 30).map((u) => ({
    id: u.id,
    email: u.email,
    username: u.username,
    displayName: u.displayName,
    whatsapp: u.whatsapp || '',
    roles: u.roles,
    status: u.status,
    parentAdminId: u.parentAdminId || '',
    parentAdminEmail: u.parentAdminEmail || '',
    accessVersion: u.accessVersion || 1,
    createdAt: u.createdAt,
    approvedAt: u.approvedAt || '',
  }));
  while (compact.length > 8 && JSON.stringify(compact).length > 3500) {
    compact.pop();
  }
  const sig = JSON.stringify(compact);
  if (sig === lastMirroredDirectorySig) return;
  const { error } = await supabase.auth.updateUser({
    data: { rbac_directory: compact },
  });
  if (!error) {
    lastMirroredDirectorySig = sig;
  }
}

export async function fetchRbacUsers(token: string): Promise<AuthUser[]> {
  const res = await fetch('/api/rbac/users', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = (await res.json()) as { ok?: boolean; users?: AuthUser[]; error?: string };
  if (!res.ok || !json.ok || !Array.isArray(json.users)) {
    throw new Error(json.error || 'Gagal memuat daftar pengguna.');
  }
  return json.users;
}

export async function approveRbacUser(token: string, userId: string): Promise<AuthUser> {
  const res = await fetch(`/api/rbac/users/${encodeURIComponent(userId)}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = (await res.json()) as { ok?: boolean; user?: AuthUser; error?: string };
  if (!res.ok || !json.ok || !json.user) {
    throw new Error(json.error || 'Gagal menyetujui akun.');
  }
  return json.user;
}

export async function rejectRbacUser(token: string, userId: string): Promise<AuthUser> {
  const res = await fetch(`/api/rbac/users/${encodeURIComponent(userId)}/reject`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = (await res.json()) as { ok?: boolean; user?: AuthUser; error?: string };
  if (!res.ok || !json.ok || !json.user) {
    throw new Error(json.error || 'Gagal menolak akun.');
  }
  return json.user;
}

export async function updateRbacUser(
  token: string,
  userId: string,
  payload: {
    displayName?: string;
    whatsapp?: string;
    roles?: AppRole[];
    status?: UserStatus;
    parentAdminEmail?: string;
  }
): Promise<AuthUser> {
  const res = await fetch(`/api/rbac/users/${encodeURIComponent(userId)}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as { ok?: boolean; user?: AuthUser; error?: string };
  if (!res.ok || !json.ok || !json.user) {
    throw new Error(json.error || 'Gagal memperbarui akun pengguna.');
  }
  return json.user;
}

export async function resetRbacUserAccess(
  token: string,
  userId: string,
  requireReapproval = false
): Promise<AuthUser> {
  const res = await fetch(`/api/rbac/users/${encodeURIComponent(userId)}/reset-access`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ requireReapproval }),
  });
  const json = (await res.json()) as { ok?: boolean; user?: AuthUser; error?: string };
  if (!res.ok || !json.ok || !json.user) {
    throw new Error(json.error || 'Gagal mereset akses akun.');
  }
  return json.user;
}

export async function deleteRbacUser(token: string, userId: string): Promise<void> {
  const res = await fetch(`/api/rbac/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !json.ok) {
    throw new Error(json.error || 'Gagal menghapus akun.');
  }
}

export async function fetchSuperAdminLoginActivities(
  token: string
): Promise<LoginAuditEntry[]> {
  const res = await fetch('/api/super-admin/login-activities', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = (await res.json()) as {
    ok?: boolean;
    activities?: LoginAuditEntry[];
    error?: string;
  };
  if (!res.ok || !json.ok || !Array.isArray(json.activities)) {
    throw new Error(json.error || 'Gagal memuat riwayat aktivitas login.');
  }
  return json.activities;
}

/* ==================== SUPABASE TABLE TYPES & SYNC ==================== */

interface SupabaseCustomerRow {
  id: string;
  user_id: string;
  name: string;
  address: string | null;
  phone: string | null;
  package_name: string | null;
  monthly_fee: number | string | null;
  status: string | null;
  first_billing_date?: string | null;
  created_at: string;
}

interface SupabaseInvoiceRow {
  id: string;
  user_id: string;
  customer_id: string;
  period: string;
  amount: number | string | null;
  status: string;
  due_date: string | null;
  paid_at: string | null;
  created_at: string;
}

interface SupabaseTransactionRow {
  id: string;
  user_id: string;
  customer_id: string | null;
  invoice_id: string | null;
  amount: number | string | null;
  payment_method: string | null;
  notes: string | null;
  created_at: string;
}

interface SupabaseActivityLogRow {
  id: string;
  user_id: string;
  action: string;
  details: string | null;
  created_at: string;
}

export interface CustomerExtraMeta {
  code?: string;
  firstBillingDate?: string;
  pppoeUsername?: string;
  pppoeProfile?: string;
  previousPppoeProfile?: string;
  localAddress?: string;
  remoteAddress?: string;
  routerId?: string;
  lastIpAddress?: string;
  offlineSinceAt?: string;
  lastOnlineAt?: string;
  lastOfflineAt?: string;
  offlineReason?: string;
  ontBrand?: string;
  ontProtocol?: 'http' | 'https';
  ontPort?: number;
}

export interface WorkspaceMetaPayload {
  profile?: Partial<BusinessProfile>;
  packages?: WifiPackage[];
  routers?: MikrotikRouter[];
  oltDevices?: OltDevice[];
  kasirDeposits?: CashierDeposit[];
  expenses?: ExpenseRecord[];
  tickets?: SupportTicket[];
  remoteDevices?: RemoteOntDevice[];
  customerExtras?: Record<string, CustomerExtraMeta>;
}

const LOCAL_MEDIA_KEY_PREFIX = 'barokah_media_';

function saveLocalMediaCache(userId: string, logoUrl?: string, qrisUrl?: string) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      `${LOCAL_MEDIA_KEY_PREFIX}${userId}`,
      JSON.stringify({ logoUrl: logoUrl || '', qrisUrl: qrisUrl || '' })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function loadLocalMediaCache(userId: string): { logoUrl?: string; qrisUrl?: string } {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(`${LOCAL_MEDIA_KEY_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { logoUrl?: string; qrisUrl?: string };
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function normalizePaymentMethod(raw?: string | null): PaymentMethod {
  if (raw === 'Transfer BRI' || raw === 'Transfer Dana' || raw === 'Tunai') {
    return raw;
  }
  const lower = String(raw || '').toLowerCase();
  if (lower.includes('bri')) return 'Transfer BRI';
  if (lower.includes('dana')) return 'Transfer Dana';
  return 'Tunai';
}

function normalizeCustomerStatus(raw?: string | null): MikrotikCustomerStatus {
  if (raw === 'Aktif' || raw === 'Non Aktif' || raw === 'Isolir') return raw;
  const lower = String(raw || '').toLowerCase();
  if (lower.includes('isolir')) return 'Isolir';
  if (lower.includes('non') || lower.includes('inactive')) return 'Non Aktif';
  return 'Aktif';
}

const VALID_CATEGORIES = new Set<ActivityCategory>([
  'auth',
  'customer',
  'payment',
  'mikrotik',
  'olt',
  'remote-ont',
  'settings',
]);

function parseTransactionPaymentMeta(notes?: string | null): {
  confirmedByName?: string;
  collectorRole?: 'admin' | 'kasir';
  depositStatus?: DepositStatus;
  depositId?: string;
} {
  const text = String(notes || '');
  const metaMatch = text.match(/\[([^[\]]+)\]\s*$/);
  const res: {
    confirmedByName?: string;
    collectorRole?: 'admin' | 'kasir';
    depositStatus?: DepositStatus;
    depositId?: string;
  } = {};
  if (metaMatch) {
    const parts = metaMatch[1].split('|').map((s) => s.trim());
    for (const part of parts) {
      const idx = part.indexOf(':');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k === 'oleh' && v) res.confirmedByName = v;
      else if (k === 'role' && (v === 'admin' || v === 'kasir')) res.collectorRole = v;
      else if (
        k === 'dep' &&
        (v === 'direct_admin' || v === 'held_kasir' || v === 'pending_deposit' || v === 'deposited')
      ) {
        res.depositStatus = v;
      } else if (k === 'depId' && v) {
        res.depositId = v;
      }
    }
  }
  return res;
}

function encodeActivityDetails(
  category: ActivityCategory,
  deviceLabel: string,
  detail: string
): string {
  return `[${category} | ${deviceLabel || 'Web'}] ${detail}`.slice(0, 1000);
}

function decodeActivityDetails(raw?: string | null): {
  category: ActivityCategory;
  deviceLabel: string;
  detail: string;
} {
  const str = String(raw || '');
  const match = str.match(/^\[([^|\]]+)\s*\|\s*([^\]]+)\]\s*(.*)$/s);
  if (match) {
    const catCandidate = match[1].trim() as ActivityCategory;
    return {
      category: VALID_CATEGORIES.has(catCandidate) ? catCandidate : 'settings',
      deviceLabel: match[2].trim() || 'Web',
      detail: match[3].trim(),
    };
  }
  return {
    category: 'settings',
    deviceLabel: 'Cloud',
    detail: str,
  };
}

export interface LoadedSupabaseData {
  customers: Customer[];
  payments: PaymentRecord[];
  transactions: TransactionEntry[];
  activities: ActivityLogEntry[];
  meta: WorkspaceMetaPayload;
}

function normalizeDateColumn(raw?: string | null): string | undefined {
  const clean = String(raw || '').trim();
  if (!clean) return undefined;
  const m = clean.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : undefined;
}

function isMissingFirstBillingColError(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = String(err.message || '').toLowerCase();
  const code = String(err.code || '').toLowerCase();
  return (
    msg.includes('first_billing_date') &&
    (msg.includes('column') || msg.includes('schema cache') || code === '42703' || code === 'pgrst204')
  );
}

async function fetchSupabaseCustomersQuery(userId: string) {
  const primary = await supabase
    .from('customers')
    .select('id,user_id,name,address,phone,package_name,monthly_fee,status,first_billing_date,created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (primary.error && isMissingFirstBillingColError(primary.error)) {
    return supabase
      .from('customers')
      .select('id,user_id,name,address,phone,package_name,monthly_fee,status,created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: true });
  }
  return primary;
}

async function fetchSupabaseWorkspaceTables(userId: string) {
  return Promise.all([
    fetchSupabaseCustomersQuery(userId),
    supabase
      .from('invoices')
      .select('id,user_id,customer_id,period,amount,status,due_date,paid_at,created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false }),
    supabase
      .from('transactions')
      .select('id,user_id,customer_id,invoice_id,amount,payment_method,notes,created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false }),
    supabase
      .from('activity_logs')
      .select('id,user_id,action,details,created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(200),
  ]);
}

export async function loadAllFromSupabase(
  user: User,
  opts?: { refreshUserMeta?: boolean }
): Promise<LoadedSupabaseData> {
  const freshSession = await ensureFreshSupabaseSession(false);
  if (!freshSession && typeof navigator !== 'undefined' && navigator.onLine) {
    throw new Error('Sesi login telah berakhir. Silakan masuk kembali.');
  }

  let effectiveUser = freshSession?.user || user;
  const shouldRefreshUser = opts?.refreshUserMeta !== false;
  if (shouldRefreshUser && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      const { data: liveUserData, error: liveUserErr } = await supabase.auth.getUser();
      if (!liveUserErr && liveUserData.user) {
        effectiveUser = liveUserData.user;
      } else if (liveUserErr && isJwtExpiredError(liveUserErr)) {
        const retried = await ensureFreshSupabaseSession(true);
        if (!retried) {
          throw new Error('Sesi login telah berakhir. Silakan masuk kembali.');
        }
        effectiveUser = retried.user;
        const { data: retriedUserData } = await supabase.auth.getUser();
        if (retriedUserData?.user) {
          effectiveUser = retriedUserData.user;
        }
      }
    } catch (err) {
      if (isJwtExpiredError(err)) {
        throw err;
      }
      // Fall back to freshSession.user on transient error
    }
  }

  let [custRes, invRes, txRes, logRes] = await fetchSupabaseWorkspaceTables(effectiveUser.id);

  const firstError = custRes.error || invRes.error || txRes.error || logRes.error;
  if (firstError && isJwtExpiredError(firstError)) {
    const retriedSession = await ensureFreshSupabaseSession(true);
    if (!retriedSession) {
      throw new Error('Sesi login telah berakhir. Silakan masuk kembali.');
    }
    effectiveUser = retriedSession.user;
    if (shouldRefreshUser) {
      const { data: retriedUserData } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
      if (retriedUserData?.user) {
        effectiveUser = retriedUserData.user;
      }
    }
    [custRes, invRes, txRes, logRes] = await fetchSupabaseWorkspaceTables(effectiveUser.id);
  }

  if (custRes.error) throw new Error(custRes.error.message);
  if (invRes.error) throw new Error(invRes.error.message);
  if (txRes.error) throw new Error(txRes.error.message);
  if (logRes.error) throw new Error(logRes.error.message);

  const userId = effectiveUser.id;
  const userMeta = (effectiveUser.user_metadata || {}) as Record<string, unknown>;
  const savedWorkspaceMeta = (
    userMeta.workspace_meta && typeof userMeta.workspace_meta === 'object'
      ? userMeta.workspace_meta
      : {}
  ) as WorkspaceMetaPayload;

  const localMedia = loadLocalMediaCache(userId);
  const mergedProfile: Partial<BusinessProfile> = {
    ...(savedWorkspaceMeta.profile || {}),
  };
  if (!mergedProfile.logoUrl && localMedia.logoUrl) {
    mergedProfile.logoUrl = localMedia.logoUrl;
  }
  if (!mergedProfile.qrisUrl && localMedia.qrisUrl) {
    mergedProfile.qrisUrl = localMedia.qrisUrl;
  }

  const extrasMap = savedWorkspaceMeta.customerExtras || {};
  const customerRows = (custRes.data || []) as SupabaseCustomerRow[];
  const uuidToCustomer = new Map<string, Customer>();

  const customers: Customer[] = customerRows.map((row, index) => {
    const extra = extrasMap[row.id] || {};
    const code = extra.code || `BRK-${String(index + 1).padStart(3, '0')}`;
    const c: Customer = {
      id: code,
      supabaseId: row.id,
      name: row.name || 'Pelanggan',
      address: row.address || '',
      whatsapp: row.phone || '',
      packageName: row.package_name || '',
      monthlyFee: Number(row.monthly_fee) || 0,
      mikrotikStatus: normalizeCustomerStatus(row.status),
      firstBillingDate: normalizeDateColumn(row.first_billing_date) || normalizeDateColumn(extra.firstBillingDate),
      pppoeUsername: extra.pppoeUsername,
      pppoeProfile: extra.pppoeProfile,
      previousPppoeProfile: extra.previousPppoeProfile,
      localAddress: extra.localAddress,
      remoteAddress: extra.remoteAddress,
      routerId: extra.routerId,
      lastIpAddress: extra.lastIpAddress,
      offlineSinceAt: extra.offlineSinceAt,
      lastOnlineAt: extra.lastOnlineAt,
      lastOfflineAt: extra.lastOfflineAt,
      offlineReason: extra.offlineReason,
      ontBrand: extra.ontBrand,
      ontProtocol: extra.ontProtocol,
      ontPort: extra.ontPort,
    };
    uuidToCustomer.set(row.id, c);
    return c;
  });

  const txRows = (txRes.data || []) as SupabaseTransactionRow[];
  const txByInvoiceId = new Map<string, SupabaseTransactionRow>();
  for (const tx of txRows) {
    if (tx.invoice_id && !txByInvoiceId.has(tx.invoice_id)) {
      txByInvoiceId.set(tx.invoice_id, tx);
    }
  }

  const transactions: TransactionEntry[] = txRows.map((tx) => {
    const matchedCust = tx.customer_id ? uuidToCustomer.get(tx.customer_id) : undefined;
    const txMeta = parseTransactionPaymentMeta(tx.notes);
    return {
      id: tx.id,
      customerId: tx.customer_id,
      customerName: matchedCust?.name,
      invoiceId: tx.invoice_id,
      amount: Number(tx.amount) || 0,
      paymentMethod: tx.payment_method || 'Tunai',
      notes: tx.notes || '',
      createdAt: tx.created_at,
      confirmedByName: txMeta.confirmedByName,
      collectorRole: txMeta.collectorRole,
      depositStatus: txMeta.depositStatus,
      depositId: txMeta.depositId,
    };
  });

  const invRows = (invRes.data || []) as SupabaseInvoiceRow[];
  const payments: PaymentRecord[] = [];
  const seenPaymentKeys = new Set<string>();

  for (const inv of invRows) {
    if (inv.status !== 'Lunas' && !inv.paid_at) continue;
    const cust = uuidToCustomer.get(inv.customer_id);
    if (!cust) continue;
    const parsedPeriod = parsePeriodKey(inv.period);
    if (!parsedPeriod) continue;
    const key = `${cust.id}:${parsedPeriod.year}-${parsedPeriod.month}`;
    if (seenPaymentKeys.has(key)) continue;
    seenPaymentKeys.add(key);

    const matchedTx = txByInvoiceId.get(inv.id);
    const txMeta = parseTransactionPaymentMeta(matchedTx?.notes);
    const paidDate = inv.paid_at
      ? inv.paid_at.slice(0, 10)
      : (matchedTx?.created_at || inv.created_at).slice(0, 10);

    payments.push({
      id: matchedTx?.id || inv.id,
      supabaseInvoiceId: inv.id,
      supabaseTransactionId: matchedTx?.id,
      customerId: cust.id,
      billingMonth: parsedPeriod.month,
      billingYear: parsedPeriod.year,
      amount: Number(inv.amount) || Number(matchedTx?.amount) || cust.monthlyFee || 0,
      method: normalizePaymentMethod(matchedTx?.payment_method),
      paidDate,
      confirmedByName: txMeta.confirmedByName,
      collectorRole: txMeta.collectorRole,
      depositStatus: txMeta.depositStatus,
      depositId: txMeta.depositId,
    });
  }

  const logRows = (logRes.data || []) as SupabaseActivityLogRow[];
  const authUser = mapSupabaseUser(effectiveUser);
  const canSeeLoginLogs = isSuperAdminUser(authUser);
  const activities: ActivityLogEntry[] = logRows
    .map((row) => {
      const parsed = decodeActivityDetails(row.details);
      return {
        id: row.id,
        username: authUser.username,
        action: row.action || 'Aktivitas',
        detail: parsed.detail,
        category: parsed.category,
        deviceLabel: parsed.deviceLabel,
        timestamp: row.created_at,
      };
    })
    .filter((entry) => canSeeLoginLogs || !isLoginActivityEntry(entry));

  return {
    customers,
    payments,
    transactions,
    activities,
    meta: {
      ...savedWorkspaceMeta,
      profile: mergedProfile,
    },
  };
}

export async function upsertCustomerToSupabase(
  userId: string,
  customer: Customer
): Promise<string> {
  const supabaseId = isUuid(customer.supabaseId)
    ? customer.supabaseId
    : isUuid(customer.id)
    ? customer.id
    : generateUuid();

  const baseRow = {
    id: supabaseId,
    user_id: userId,
    name: customer.name.trim(),
    address: customer.address.trim(),
    phone: customer.whatsapp.trim(),
    package_name: customer.packageName.trim(),
    monthly_fee: Number(customer.monthlyFee) || 0,
    status: customer.mikrotikStatus || 'Aktif',
  };
  const firstBillingDate = normalizeDateColumn(customer.firstBillingDate) ?? null;

  let { error } = await supabase
    .from('customers')
    .upsert({ ...baseRow, first_billing_date: firstBillingDate }, { onConflict: 'id' });

  if (error && isMissingFirstBillingColError(error)) {
    ({ error } = await supabase.from('customers').upsert(baseRow, { onConflict: 'id' }));
  }

  if (error) {
    throw new Error(error.message);
  }
  return supabaseId;
}

export async function batchUpsertCustomersToSupabase(
  userId: string,
  customers: Customer[]
): Promise<Customer[]> {
  if (!customers.length) return [];

  const withIds = customers.map((c) => ({
    ...c,
    supabaseId: isUuid(c.supabaseId)
      ? c.supabaseId
      : isUuid(c.id)
      ? c.id
      : generateUuid(),
  }));

  const baseRows = withIds.map((c) => ({
    id: c.supabaseId!,
    user_id: userId,
    name: c.name.trim(),
    address: c.address.trim(),
    phone: c.whatsapp.trim(),
    package_name: c.packageName.trim(),
    monthly_fee: Number(c.monthlyFee) || 0,
    status: c.mikrotikStatus || 'Aktif',
  }));
  const rowsWithDate = baseRows.map((row, i) => ({
    ...row,
    first_billing_date: normalizeDateColumn(withIds[i].firstBillingDate) ?? null,
  }));

  let { error } = await supabase.from('customers').upsert(rowsWithDate, { onConflict: 'id' });
  if (error && isMissingFirstBillingColError(error)) {
    ({ error } = await supabase.from('customers').upsert(baseRows, { onConflict: 'id' }));
  }
  if (error) {
    throw new Error(error.message);
  }
  return withIds;
}

export async function generateMonthlyInvoicesInSupabase(params: {
  userId: string;
  customers: Customer[];
  month: number;
  year: number;
  dueDay: number;
}): Promise<{ createdCount: number; skippedFutureCount: number; skippedExistingCount: number }> {
  const period = formatPeriodKey(params.month, params.year);
  const clampedDue = Math.min(28, Math.max(1, Number(params.dueDay) || 5));
  const dueDate = `${params.year}-${pad2(params.month)}-${pad2(clampedDue)}`;
  const targetOrd = params.year * 12 + params.month;

  const { data: existingRows, error: existingErr } = await supabase
    .from('invoices')
    .select('id,customer_id')
    .eq('user_id', params.userId)
    .eq('period', period);
  if (existingErr) {
    throw new Error(existingErr.message);
  }
  const existingCustIds = new Set(
    (existingRows || []).map((r) => String(r.customer_id || ''))
  );

  let skippedFutureCount = 0;
  let skippedExistingCount = 0;
  const rowsToInsert: Array<{
    id: string;
    user_id: string;
    customer_id: string;
    period: string;
    amount: number;
    status: string;
    due_date: string;
    paid_at: null;
  }> = [];

  for (const c of params.customers) {
    const startNorm = normalizeDateColumn(c.firstBillingDate);
    if (startNorm) {
      const m = startNorm.match(/^(\d{4})-(\d{2})/);
      if (m) {
        const startOrd = Number(m[1]) * 12 + Number(m[2]);
        if (targetOrd < startOrd) {
          skippedFutureCount++;
          continue;
        }
      }
    }
    const custUuid = isUuid(c.supabaseId)
      ? c.supabaseId
      : await upsertCustomerToSupabase(params.userId, c);
    if (existingCustIds.has(custUuid)) {
      skippedExistingCount++;
      continue;
    }
    existingCustIds.add(custUuid);
    rowsToInsert.push({
      id: generateUuid(),
      user_id: params.userId,
      customer_id: custUuid,
      period,
      amount: Number(c.monthlyFee) || 0,
      status: 'Belum Bayar',
      due_date: dueDate,
      paid_at: null,
    });
  }

  if (rowsToInsert.length > 0) {
    const { error: insErr } = await supabase.from('invoices').insert(rowsToInsert);
    if (insErr) {
      throw new Error(insErr.message);
    }
  }

  return {
    createdCount: rowsToInsert.length,
    skippedFutureCount,
    skippedExistingCount,
  };
}

export async function deleteCustomerFromSupabase(
  userId: string,
  customerUuid: string
): Promise<void> {
  if (!isUuid(customerUuid)) return;
  await supabase
    .from('transactions')
    .delete()
    .eq('user_id', userId)
    .eq('customer_id', customerUuid);
  await supabase
    .from('invoices')
    .delete()
    .eq('user_id', userId)
    .eq('customer_id', customerUuid);
  const { error } = await supabase
    .from('customers')
    .delete()
    .eq('user_id', userId)
    .eq('id', customerUuid);
  if (error) {
    throw new Error(error.message);
  }
}

export async function recordPaymentToSupabase(params: {
  userId: string;
  customer: Customer;
  month: number;
  year: number;
  dueDay: number;
  method: PaymentMethod;
  paidDate: string;
  existingInvoiceId?: string;
  confirmedByName?: string;
  collectorRole?: 'admin' | 'kasir';
  depositStatus?: DepositStatus;
}): Promise<{ invoiceId: string; transactionId: string; customerUuid: string }> {
  const customerUuid = isUuid(params.customer.supabaseId)
    ? params.customer.supabaseId
    : await upsertCustomerToSupabase(params.userId, params.customer);

  const period = formatPeriodKey(params.month, params.year);
  const clampedDue = Math.min(28, Math.max(1, Number(params.dueDay) || 5));
  const dueDate = `${params.year}-${pad2(params.month)}-${pad2(clampedDue)}`;
  const paidAtIso = `${params.paidDate}T12:00:00.000Z`;
  const amount = Number(params.customer.monthlyFee) || 0;

  let invoiceId = isUuid(params.existingInvoiceId) ? params.existingInvoiceId : '';
  if (!invoiceId) {
    const { data: existingInv } = await supabase
      .from('invoices')
      .select('id')
      .eq('user_id', params.userId)
      .eq('customer_id', customerUuid)
      .eq('period', period)
      .limit(1);
    if (existingInv && existingInv.length > 0 && isUuid(existingInv[0].id)) {
      invoiceId = existingInv[0].id;
    } else {
      invoiceId = generateUuid();
    }
  }

  const { error: invErr } = await supabase.from('invoices').upsert(
    {
      id: invoiceId,
      user_id: params.userId,
      customer_id: customerUuid,
      period,
      amount,
      status: 'Lunas',
      due_date: dueDate,
      paid_at: paidAtIso,
    },
    { onConflict: 'id' }
  );
  if (invErr) {
    throw new Error(invErr.message);
  }

  const transactionId = generateUuid();
  const safeBy = String(params.confirmedByName || 'Admin').replace(/[|\[\]]/g, '').trim();
  const safeRole = params.collectorRole || 'admin';
  const safeDep = params.depositStatus || (safeRole === 'kasir' ? 'held_kasir' : 'direct_admin');
  const notes = `Pembayaran WiFi ${params.customer.name} (${period}) · Tgl ${params.paidDate} [oleh:${safeBy}|role:${safeRole}|dep:${safeDep}]`;
  const { error: txErr } = await supabase.from('transactions').insert({
    id: transactionId,
    user_id: params.userId,
    customer_id: customerUuid,
    invoice_id: invoiceId,
    amount,
    payment_method: params.method,
    notes,
  });
  if (txErr) {
    throw new Error(txErr.message);
  }

  return { invoiceId, transactionId, customerUuid };
}

export async function cancelPaymentInSupabase(params: {
  userId: string;
  customerUuid?: string;
  month: number;
  year: number;
  invoiceId?: string;
  transactionId?: string;
}): Promise<void> {
  if (isUuid(params.transactionId)) {
    await supabase
      .from('transactions')
      .delete()
      .eq('user_id', params.userId)
      .eq('id', params.transactionId);
  }

  if (isUuid(params.invoiceId)) {
    await supabase
      .from('transactions')
      .delete()
      .eq('user_id', params.userId)
      .eq('invoice_id', params.invoiceId);
    const { error } = await supabase
      .from('invoices')
      .update({ status: 'Belum Bayar', paid_at: null })
      .eq('user_id', params.userId)
      .eq('id', params.invoiceId);
    if (error) throw new Error(error.message);
    return;
  }

  if (isUuid(params.customerUuid)) {
    const period = formatPeriodKey(params.month, params.year);
    const { data: invRows } = await supabase
      .from('invoices')
      .select('id')
      .eq('user_id', params.userId)
      .eq('customer_id', params.customerUuid)
      .eq('period', period);
    for (const row of invRows || []) {
      await supabase
        .from('transactions')
        .delete()
        .eq('user_id', params.userId)
        .eq('invoice_id', row.id);
    }
    const { error } = await supabase
      .from('invoices')
      .update({ status: 'Belum Bayar', paid_at: null })
      .eq('user_id', params.userId)
      .eq('customer_id', params.customerUuid)
      .eq('period', period);
    if (error) throw new Error(error.message);
  }
}

function rewriteTransactionDepositMetaNotes(
  rawNotes: string | null | undefined,
  depositStatus: DepositStatus,
  depositId?: string
): string {
  const text = String(rawNotes || '').trim();
  const match = text.match(/^(.*?)\s*\[([^[\]]+)\]\s*$/);
  let prefix = text;
  const kv = new Map<string, string>();
  if (match) {
    prefix = match[1].trim();
    const parts = match[2]
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of parts) {
      const idx = part.indexOf(':');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k && v) kv.set(k, v);
    }
  }
  kv.set('dep', depositStatus);
  if (depositId && depositStatus !== 'held_kasir' && depositStatus !== 'direct_admin') {
    kv.set('depId', depositId);
  } else {
    kv.delete('depId');
  }
  const metaStr = Array.from(kv.entries())
    .map(([k, v]) => `${k}:${v}`)
    .join('|');
  return prefix ? `${prefix} [${metaStr}]` : `[${metaStr}]`;
}

export async function updateTransactionsDepositStatusInSupabase(params: {
  userId: string;
  paymentIds?: string[];
  transactionIds?: string[];
  invoiceIds?: string[];
  depositStatus: DepositStatus;
  depositId?: string;
  matchDepositId?: string;
}): Promise<number> {
  const idSet = new Set(
    [
      ...(params.paymentIds || []),
      ...(params.transactionIds || []),
      ...(params.invoiceIds || []),
    ]
      .map((v) => String(v || '').trim())
      .filter(Boolean)
  );
  const matchDepId = String(params.matchDepositId || params.depositId || '').trim();
  if (idSet.size === 0 && !matchDepId) return 0;

  const { data: txRows, error: fetchErr } = await supabase
    .from('transactions')
    .select('id,invoice_id,notes')
    .eq('user_id', params.userId);
  if (fetchErr) {
    throw new Error(fetchErr.message);
  }

  let updatedCount = 0;
  for (const row of txRows || []) {
    const meta = parseTransactionPaymentMeta(row.notes);
    const isMatched =
      idSet.has(String(row.id || '')) ||
      (row.invoice_id && idSet.has(String(row.invoice_id))) ||
      (matchDepId && meta.depositId === matchDepId);
    if (!isMatched) continue;

    const nextNotes = rewriteTransactionDepositMetaNotes(
      row.notes,
      params.depositStatus,
      params.depositId
    );
    if (nextNotes === String(row.notes || '').trim()) continue;

    const { error: updErr } = await supabase
      .from('transactions')
      .update({ notes: nextNotes })
      .eq('user_id', params.userId)
      .eq('id', row.id);
    if (updErr) {
      throw new Error(updErr.message);
    }
    updatedCount++;
  }
  return updatedCount;
}

export async function insertActivityLogToSupabase(
  userId: string,
  entry: ActivityLogEntry
): Promise<void> {
  const id = isUuid(entry.id) ? entry.id : generateUuid();
  const { error } = await supabase.from('activity_logs').insert({
    id,
    user_id: userId,
    action: entry.action.slice(0, 140),
    details: encodeActivityDetails(entry.category, entry.deviceLabel, entry.detail),
    created_at: entry.timestamp || new Date().toISOString(),
  });
  if (error) {
    throw new Error(error.message);
  }
}

export async function saveUserWorkspaceMetaToSupabase(
  userId: string,
  payload: {
    profile: BusinessProfile;
    packages: WifiPackage[];
    routers: MikrotikRouter[];
    oltDevices?: OltDevice[];
    kasirDeposits?: CashierDeposit[];
    expenses: ExpenseRecord[];
    tickets: SupportTicket[];
    remoteDevices: RemoteOntDevice[];
    customers: Customer[];
  }
): Promise<void> {
  saveLocalMediaCache(userId, payload.profile.logoUrl, payload.profile.qrisUrl);

  const safeProfile: Partial<BusinessProfile> = {
    ...payload.profile,
    logoUrl:
      payload.profile.logoUrl && payload.profile.logoUrl.length > 1500
        ? ''
        : payload.profile.logoUrl,
    qrisUrl:
      payload.profile.qrisUrl && payload.profile.qrisUrl.length > 1500
        ? ''
        : payload.profile.qrisUrl,
  };

  const customerExtras: Record<string, CustomerExtraMeta> = {};
  for (const c of payload.customers.slice(0, 180)) {
    if (!isUuid(c.supabaseId)) continue;
    customerExtras[c.supabaseId] = {
      code: c.id,
      ...(c.firstBillingDate ? { firstBillingDate: c.firstBillingDate } : {}),
      ...(c.pppoeUsername ? { pppoeUsername: c.pppoeUsername } : {}),
      ...(c.pppoeProfile ? { pppoeProfile: c.pppoeProfile } : {}),
      ...(c.previousPppoeProfile ? { previousPppoeProfile: c.previousPppoeProfile } : {}),
      ...(c.localAddress ? { localAddress: c.localAddress } : {}),
      ...(c.remoteAddress ? { remoteAddress: c.remoteAddress } : {}),
      ...(c.routerId ? { routerId: c.routerId } : {}),
      ...(c.lastIpAddress ? { lastIpAddress: c.lastIpAddress } : {}),
      ...(c.offlineSinceAt ? { offlineSinceAt: c.offlineSinceAt } : {}),
      ...(c.lastOnlineAt ? { lastOnlineAt: c.lastOnlineAt } : {}),
      ...(c.lastOfflineAt ? { lastOfflineAt: c.lastOfflineAt } : {}),
      ...(c.offlineReason ? { offlineReason: c.offlineReason } : {}),
      ...(c.ontBrand ? { ontBrand: c.ontBrand } : {}),
      ...(c.ontProtocol ? { ontProtocol: c.ontProtocol } : {}),
      ...(c.ontPort ? { ontPort: c.ontPort } : {}),
    };
  }

  const safeRouters = payload.routers
    .filter((r) => !r.ephemeral)
    .slice(0, 15)
    .map((r) => ({
      id: r.id,
      name: r.name,
      host: r.host,
      port: r.port,
      mode: r.mode,
      ...(r.connectionLabel ? { connectionLabel: r.connectionLabel } : {}),
      username: r.username,
      password: r.keepPassword === false ? '' : r.password,
      isolirProfile: r.isolirProfile,
      keepPassword: r.keepPassword !== false,
      ...(r.routerIdentity ? { routerIdentity: r.routerIdentity } : {}),
      ...(r.boardName ? { boardName: r.boardName } : {}),
      ...(r.routerVersion ? { routerVersion: r.routerVersion } : {}),
      ...(r.ispInterfaceName ? { ispInterfaceName: r.ispInterfaceName } : {}),
    }));

  const safeOltDevices = (payload.oltDevices || []).slice(0, 10).map((o) => ({
    id: o.id,
    name: o.name,
    vendor: o.vendor,
    host: o.host,
    port: o.port,
    mode: o.mode,
    ...(o.accessType ? { accessType: o.accessType } : {}),
    ...(o.vpnType ? { vpnType: o.vpnType } : {}),
    ...(o.vpnRouterId ? { vpnRouterId: o.vpnRouterId } : {}),
    ...(o.localHost ? { localHost: o.localHost } : {}),
    ...(o.localPort ? { localPort: o.localPort } : {}),
    ...(o.wanForwardPort ? { wanForwardPort: o.wanForwardPort } : {}),
    ...(typeof o.autoSyncSeconds === 'number' ? { autoSyncSeconds: o.autoSyncSeconds } : {}),
    ...(o.notes ? { notes: o.notes.slice(0, 160) } : {}),
    username: o.username,
    password: o.keepPassword === false ? '' : o.password,
    keepPassword: o.keepPassword !== false,
  }));

  const safeRemoteDevices = payload.remoteDevices.slice(0, 25).map((d) => ({
    id: d.id,
    name: d.name,
    customerId: d.customerId,
    pppoeUsername: d.pppoeUsername,
    host: d.host,
    protocol: d.protocol,
    port: d.port,
    brand: d.brand,
    routerId: d.routerId,
    wanForwardPort: d.wanForwardPort,
  }));

  const meta: WorkspaceMetaPayload = {
    profile: safeProfile,
    packages: payload.packages.slice(0, 40),
    routers: safeRouters as MikrotikRouter[],
    oltDevices: safeOltDevices as OltDevice[],
    kasirDeposits: (payload.kasirDeposits || []).slice(0, 25),
    expenses: payload.expenses.slice(0, 40),
    tickets: payload.tickets.slice(0, 40),
    remoteDevices: safeRemoteDevices as RemoteOntDevice[],
    customerExtras,
  };

  // Ensure JWT user_metadata stays strictly within safe Supabase GoTrue limits (<= 7500 chars)
  if (JSON.stringify(meta).length > 7500) {
    meta.expenses = (meta.expenses || []).slice(0, 12);
    meta.tickets = (meta.tickets || []).slice(0, 12);
    meta.kasirDeposits = (meta.kasirDeposits || []).slice(0, 10);
    meta.remoteDevices = (meta.remoteDevices || []).slice(0, 10);
  }
  if (JSON.stringify(meta).length > 7500) {
    const compactExtras: Record<string, CustomerExtraMeta> = {};
    for (const [k, v] of Object.entries(customerExtras)) {
      const entry: CustomerExtraMeta = {};
      if (v.code) entry.code = v.code;
      if (v.firstBillingDate) entry.firstBillingDate = v.firstBillingDate;
      if (v.pppoeUsername) entry.pppoeUsername = v.pppoeUsername;
      if (v.pppoeProfile) entry.pppoeProfile = v.pppoeProfile;
      if (v.localAddress) entry.localAddress = v.localAddress;
      if (v.remoteAddress) entry.remoteAddress = v.remoteAddress;
      if (v.routerId) entry.routerId = v.routerId;
      compactExtras[k] = entry;
    }
    meta.customerExtras = compactExtras;
  }
  if (JSON.stringify(meta).length > 7500) {
    meta.expenses = (meta.expenses || []).slice(0, 6);
    meta.tickets = (meta.tickets || []).slice(0, 6);
    meta.kasirDeposits = (meta.kasirDeposits || []).slice(0, 6);
    meta.remoteDevices = (meta.remoteDevices || []).slice(0, 6);
  }
  if (JSON.stringify(meta).length > 8200) {
    const entries = Object.entries(meta.customerExtras || {});
    while (entries.length > 0 && JSON.stringify({ ...meta, customerExtras: Object.fromEntries(entries) }).length > 8200) {
      entries.pop();
    }
    meta.customerExtras = Object.fromEntries(entries);
  }

  const activeSession = await ensureFreshSupabaseSession(false);
  if (!activeSession) {
    throw new Error('Sesi login telah berakhir. Silakan masuk kembali.');
  }

  let { error } = await supabase.auth.updateUser({
    data: { workspace_meta: meta },
  });
  if (error && isJwtExpiredError(error)) {
    const refreshed = await ensureFreshSupabaseSession(true);
    if (refreshed) {
      ({ error } = await supabase.auth.updateUser({
        data: { workspace_meta: meta },
      }));
    }
  }
  if (error) {
    throw new Error(translateSupabaseError(error));
  }
}

export const REALTIME_CLIENT_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `client-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export type WorkspaceSyncKind =
  | 'customer'
  | 'payment'
  | 'deposit'
  | 'meta'
  | 'activity'
  | 'delete_all';

const activeRealtimeChannels = new Map<string, RealtimeChannel>();

export async function broadcastSupabaseWorkspaceChange(
  workspaceId: string,
  kind: WorkspaceSyncKind
): Promise<void> {
  if (!workspaceId) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const channel = activeRealtimeChannels.get(workspaceId);
  if (!channel) return;
  try {
    await channel.send({
      type: 'broadcast',
      event: 'workspace_changed',
      payload: {
        clientId: REALTIME_CLIENT_ID,
        workspaceId,
        kind,
        at: new Date().toISOString(),
      },
    });
  } catch {
    // Non-blocking realtime broadcast
  }
}

export function subscribeSupabaseRealtime(
  workspaceId: string,
  onRemoteChange: (kind?: WorkspaceSyncKind) => void,
  options?: { listenPostgresChanges?: boolean }
): () => void {
  const existing = activeRealtimeChannels.get(workspaceId);
  if (existing) {
    activeRealtimeChannels.delete(workspaceId);
    void supabase.removeChannel(existing).catch(() => {});
  }

  let channel: RealtimeChannel = supabase
    .channel(`barokah-sync-${workspaceId}`, {
      config: {
        broadcast: { self: false },
      },
    })
    .on('broadcast', { event: 'workspace_changed' }, (msg) => {
      const payload = (msg?.payload || {}) as {
        clientId?: string;
        workspaceId?: string;
        kind?: WorkspaceSyncKind;
      };
      if (payload.clientId === REALTIME_CLIENT_ID) return;
      onRemoteChange(payload.kind);
    });

  if (options?.listenPostgresChanges !== false) {
    channel = channel
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'customers',
          filter: `user_id=eq.${workspaceId}`,
        },
        () => onRemoteChange('customer')
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'invoices',
          filter: `user_id=eq.${workspaceId}`,
        },
        () => onRemoteChange('payment')
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'transactions',
          filter: `user_id=eq.${workspaceId}`,
        },
        () => onRemoteChange('payment')
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'activity_logs',
          filter: `user_id=eq.${workspaceId}`,
        },
        () => onRemoteChange('activity')
      );
  }

  activeRealtimeChannels.set(workspaceId, channel);
  channel.subscribe();

  return () => {
    if (activeRealtimeChannels.get(workspaceId) === channel) {
      activeRealtimeChannels.delete(workspaceId);
    }
    void supabase.removeChannel(channel).catch(() => {});
  };
}

/* ==================== SHARED ADMIN-TEAM WORKSPACE SYNC ==================== */

export interface PendingWorkspaceMutationItem {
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

export interface SharedWorkspaceSnapshot {
  id?: string;
  ownerUserId?: string;
  updatedAt?: string;
  customers?: Customer[];
  payments?: PaymentRecord[];
  transactions?: TransactionEntry[];
  kasirDeposits?: CashierDeposit[];
  expenses?: ExpenseRecord[];
  packages?: WifiPackage[];
  tickets?: SupportTicket[];
  profile?: Partial<BusinessProfile>;
  routers?: MikrotikRouter[];
  oltDevices?: OltDevice[];
  remoteDevices?: RemoteOntDevice[];
  activities?: ActivityLogEntry[];
}

export interface SharedWorkspaceResponse {
  workspaceId: string;
  isOwner: boolean;
  pendingMutations: PendingWorkspaceMutationItem[];
  workspace: SharedWorkspaceSnapshot;
}

export async function fetchSharedWorkspaceFromServer(
  token: string
): Promise<SharedWorkspaceResponse> {
  const res = await fetch('/api/rbac/workspace', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = (await res.json()) as {
    ok?: boolean;
    workspaceId?: string;
    isOwner?: boolean;
    pendingMutations?: PendingWorkspaceMutationItem[];
    workspace?: SharedWorkspaceSnapshot;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.workspace) {
    throw new Error(json.error || 'Gagal memuat workspace tim.');
  }
  return {
    workspaceId: json.workspaceId || '',
    isOwner: Boolean(json.isOwner),
    pendingMutations: Array.isArray(json.pendingMutations) ? json.pendingMutations : [],
    workspace: json.workspace,
  };
}

export async function pushOwnerWorkspaceToServer(
  token: string,
  workspace: SharedWorkspaceSnapshot
): Promise<void> {
  const res = await fetch('/api/rbac/workspace', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(workspace),
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error || 'Gagal menyinkronkan workspace ke tim.');
  }
}

export async function mutateSharedWorkspaceOnServer(
  token: string,
  type: PendingWorkspaceMutationItem['type'],
  payload: Record<string, unknown>
): Promise<void> {
  const res = await fetch('/api/rbac/workspace/mutate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ type, payload }),
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || !json.ok) {
    throw new Error(json.error || 'Gagal mengirim perubahan ke workspace Admin induk.');
  }
}

export async function ackSharedWorkspaceMutations(
  token: string,
  ids: string[]
): Promise<void> {
  if (!ids.length) return;
  await fetch('/api/rbac/workspace/ack-mutations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ ids }),
  });
}

export async function submitKasirDepositOnServer(
  token: string,
  payload: { paymentIds: string[]; transactionIds?: string[]; amount: number; note?: string }
): Promise<CashierDeposit> {
  const res = await fetch('/api/deposits/submit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    deposit?: CashierDeposit;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.deposit) {
    throw new Error(json.error || 'Gagal mengajukan setoran kasir.');
  }
  return json.deposit;
}

export async function confirmKasirDepositOnServer(
  token: string,
  depositId: string
): Promise<CashierDeposit> {
  const res = await fetch(`/api/deposits/${encodeURIComponent(depositId)}/confirm`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    deposit?: CashierDeposit;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.deposit) {
    throw new Error(json.error || 'Gagal mengonfirmasi penerimaan setoran.');
  }
  return json.deposit;
}

export async function rejectKasirDepositOnServer(
  token: string,
  depositId: string
): Promise<CashierDeposit> {
  const res = await fetch(`/api/deposits/${encodeURIComponent(depositId)}/reject`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    deposit?: CashierDeposit;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.deposit) {
    throw new Error(json.error || 'Gagal menolak setoran.');
  }
  return json.deposit;
}

export async function deleteAllAccountDataFromCloud(
  userId: string,
  accessToken: string
): Promise<void> {
  await supabase.from('transactions').delete().eq('user_id', userId);
  await supabase.from('invoices').delete().eq('user_id', userId);
  await supabase.from('customers').delete().eq('user_id', userId);
  await supabase.from('activity_logs').delete().eq('user_id', userId);

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`${LOCAL_MEDIA_KEY_PREFIX}${userId}`);
    }
  } catch {
    // ignore storage errors
  }

  const { error: metaErr } = await supabase.auth.updateUser({
    data: { workspace_meta: {} },
  });
  if (metaErr) {
    throw new Error(metaErr.message);
  }

  const res = await fetch('/api/account/delete-data', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error || 'Gagal menghapus data server.');
  }
}

export async function deleteAllCustomersFromCloud(
  userId: string,
  accessToken: string
): Promise<void> {
  const { error: txErr } = await supabase
    .from('transactions')
    .delete()
    .eq('user_id', userId);
  if (txErr) {
    throw new Error(txErr.message);
  }

  const { error: invErr } = await supabase
    .from('invoices')
    .delete()
    .eq('user_id', userId);
  if (invErr) {
    throw new Error(invErr.message);
  }

  const { error: custErr } = await supabase
    .from('customers')
    .delete()
    .eq('user_id', userId);
  if (custErr) {
    throw new Error(custErr.message);
  }

  const res = await fetch('/api/account/delete-customers', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error || 'Gagal menghapus seluruh data pelanggan dari server.');
  }
}


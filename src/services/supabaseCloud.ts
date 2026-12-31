import {
  createClient,
  type AuthChangeEvent,
  type RealtimeChannel,
  type Session,
  type User,
} from '@supabase/supabase-js';
import { sanitizeTenantBrandName, sanitizeTenantLogoUrl } from '../config/branding';
import supabaseConfig from '../config/supabaseConfig.json';
import type {
  ActivationStatus,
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
  ExtraBankAccount,
  LoginAuditEntry,
  MikrotikCustomerStatus,
  MikrotikRouter,
  NetworkTopology,
  OltDevice,
  PaymentMethod,
  PaymentRecord,
  RemoteOntDevice,
  SelectableRole,
  SubscriptionPlanType,
  SubscriptionSettings,
  SubscriptionStatus,
  SupportTicket,
  TopologyEdge,
  TopologyNode,
  TopologyNodeType,
  TopologyWaypoint,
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
import { compareCustomerCode, normalizeAutoSyncSeconds } from '../utils/billing';
import { normalizeExtraBankAccounts } from '../utils/officialReceipt';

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
  if (lower.includes('otp_expired') || lower.includes('email link is invalid or has expired')) {
    return 'Link reset password sudah kedaluwarsa atau tidak valid. Silakan minta link baru.';
  }
  if (lower.includes('same_password') || lower.includes('new password should be different')) {
    return 'Password baru harus berbeda dari password sebelumnya.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests') || lower.includes('for security purposes')) {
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
    typeof rbacMeta.parentAdminId === 'string' && rbacMeta.parentAdminId.trim()
      ? rbacMeta.parentAdminId.trim()
      : typeof meta.parent_admin_id === 'string' && meta.parent_admin_id.trim()
      ? meta.parent_admin_id.trim()
      : undefined;
  const parentAdminEmail =
    typeof rbacMeta.parentAdminEmail === 'string'
      ? rbacMeta.parentAdminEmail
      : typeof meta.parent_admin_email === 'string'
      ? meta.parent_admin_email
      : undefined;

  const rawSubPlan = String(rbacMeta.subscriptionPlan || meta.subscription_plan || '').toLowerCase();
  const subscriptionPlan: SubscriptionPlanType | undefined =
    rawSubPlan === 'free' || rawSubPlan === 'monthly' || rawSubPlan === 'yearly'
      ? rawSubPlan
      : undefined;
  const rawSubStatus = String(
    rbacMeta.subscriptionStatus || meta.subscription_status || ''
  ).toLowerCase();
  const subscriptionStatus: SubscriptionStatus | undefined =
    rawSubStatus === 'pending' || rawSubStatus === 'active' || rawSubStatus === 'expired'
      ? rawSubStatus
      : undefined;
  const subscriptionExpiresAt =
    typeof rbacMeta.subscriptionExpiresAt === 'string' && rbacMeta.subscriptionExpiresAt
      ? rbacMeta.subscriptionExpiresAt
      : typeof meta.subscription_expires_at === 'string' && meta.subscription_expires_at
      ? meta.subscription_expires_at
      : null;
  const subscriptionPermanent =
    typeof rbacMeta.subscriptionPermanent === 'boolean'
      ? rbacMeta.subscriptionPermanent
      : typeof meta.subscription_permanent === 'boolean'
      ? meta.subscription_permanent
      : undefined;
  const subscriptionPrice =
    typeof rbacMeta.subscriptionPrice === 'number' && Number.isFinite(rbacMeta.subscriptionPrice)
      ? rbacMeta.subscriptionPrice
      : typeof meta.subscription_price === 'number' && Number.isFinite(meta.subscription_price)
      ? meta.subscription_price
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
    subscriptionPlan,
    subscriptionStatus,
    subscriptionExpiresAt,
    subscriptionPermanent,
    subscriptionPrice,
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
  callback: (session: Session | null, event?: AuthChangeEvent) => void
): () => void {
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    callback(session, event);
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

export async function fetchApprovedAdmins(
  authToken?: string
): Promise<ApprovedAdminSummary[]> {
  try {
    const res = await fetch('/api/rbac/approved-admins', {
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      credentials: 'include',
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      admins?: ApprovedAdminSummary[];
    };
    return res.ok && json.ok && Array.isArray(json.admins) ? json.admins : [];
  } catch {
    return [];
  }
}

export async function verifyParentAdminEmail(
  email: string
): Promise<{ valid: boolean; admin?: ApprovedAdminSummary; error?: string }> {
  const clean = email.replace(/\s+/g, '').trim().toLowerCase();
  if (!clean) {
    return {
      valid: false,
      error: 'Email Admin Induk tidak ditemukan atau belum disetujui di cloud.',
    };
  }
  try {
    const res = await fetch('/api/rbac/verify-parent-admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: clean }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      valid?: boolean;
      admin?: ApprovedAdminSummary;
      error?: string;
    };
    const isValid = Boolean(res.ok && json.ok && json.valid && json.admin);
    return {
      valid: isValid,
      admin: isValid ? json.admin : undefined,
      error: isValid
        ? undefined
        : json.error || 'Email Admin Induk tidak ditemukan atau belum disetujui di cloud.',
    };
  } catch {
    return {
      valid: false,
      error: 'Email Admin Induk tidak ditemukan atau belum disetujui di cloud.',
    };
  }
}

export async function signUpWithSupabaseEmail(params: {
  email: string;
  password: string;
  displayName: string;
  whatsapp?: string;
  roles: SelectableRole[];
  parentAdminEmail?: string;
  parentAdminId?: string;
  subscriptionPlan?: SubscriptionPlanType;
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
  const cleanParent = needsParent
    ? (params.parentAdminEmail || '').replace(/\s+/g, '').trim().toLowerCase()
    : '';
  let resolvedParentId = needsParent ? String(params.parentAdminId || '').trim() : '';

  if (needsParent) {
    if (!cleanParent) {
      throw new Error('Email Admin Induk tidak ditemukan atau belum disetujui di cloud.');
    }
    const verify = await verifyParentAdminEmail(cleanParent);
    if (!verify.valid || !verify.admin) {
      throw new Error(
        verify.error || 'Email Admin Induk tidak ditemukan atau belum disetujui di cloud.'
      );
    }
    resolvedParentId = verify.admin.id || resolvedParentId;
  }

  const chosenSubPlan =
    !needsParent && !isOwner && params.subscriptionPlan ? params.subscriptionPlan : undefined;

  const rbacProfilePayload = {
    email: cleanEmail,
    displayName: cleanName,
    username: cleanUsername,
    whatsapp: params.whatsapp?.trim() || '',
    roles: isOwner ? ['super_admin', 'admin', 'teknisi', 'kasir'] : cleanRoles,
    status: isOwner ? 'approved' : 'pending',
    parentAdminId: resolvedParentId || undefined,
    parentAdminEmail: cleanParent,
    ...(chosenSubPlan ? { subscriptionPlan: chosenSubPlan } : {}),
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
        parent_admin_id: resolvedParentId,
        parent_admin_email: cleanParent,
        admin_induk_email: cleanParent,
        ...(chosenSubPlan ? { subscription_plan: chosenSubPlan } : {}),
        rbac_profile: rbacProfilePayload,
      },
    },
  });

  if (error) {
    throw new Error(translateSupabaseError(error));
  }

  let registeredUser: AuthUser | undefined;
  if (data.user?.id && data.session?.access_token) {
    try {
      const regRes = await fetch('/api/rbac/register-pending', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({
          supabaseUserId: data.user.id,
          email: cleanEmail,
          displayName: cleanName,
          whatsapp: params.whatsapp?.trim() || '',
          roles: cleanRoles,
          parentAdminId: resolvedParentId || undefined,
          parentAdminEmail: cleanParent || undefined,
          ...(chosenSubPlan ? { subscriptionPlan: chosenSubPlan } : {}),
        }),
      });
      const regJson = (await regRes.json().catch(() => ({}))) as {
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
      if (!regRes.ok && needsParent) {
        await supabase.auth.signOut().catch(() => {});
        throw new Error(
          regJson.error || 'Email Admin Induk tidak ditemukan atau belum disetujui di cloud.'
        );
      }
      if (regRes.ok && regJson.ok && regJson.user) {
        registeredUser = regJson.user;
      }
    } catch (err) {
      if (err instanceof AccountDeletedError) {
        throw err;
      }
      if (needsParent && err instanceof Error) {
        throw err;
      }
      // Non-blocking fallback for non-parent registrations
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

export const DEFAULT_PASSWORD_RESET_REDIRECT_ORIGIN = 'https://abrizam-bill.ai.studio';

const EMAIL_BASIC_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function getPasswordResetRedirectUrl(): string {
  if (typeof window !== 'undefined' && window.location) {
    const { origin, protocol, hostname } = window.location;
    const isHttp = protocol === 'https:' || protocol === 'http:';
    const cleanHost = (hostname || '').toLowerCase();
    const isLocalhost =
      cleanHost === 'localhost' ||
      cleanHost === '127.0.0.1' ||
      cleanHost === '0.0.0.0' ||
      cleanHost === '[::1]';
    if (isHttp && !isLocalhost && origin && origin !== 'null') {
      return origin.replace(/\/+$/, '');
    }
  }
  return DEFAULT_PASSWORD_RESET_REDIRECT_ORIGIN;
}

export interface PasswordRecoveryUrlDetection {
  status: 'none' | 'recovery' | 'expired';
  message?: string;
}

export function detectPasswordRecoveryFromUrl(): PasswordRecoveryUrlDetection {
  if (typeof window === 'undefined' || !window.location) {
    return { status: 'none' };
  }
  if (window.location.pathname.startsWith('/hotspot-portal')) {
    return { status: 'none' };
  }

  const searchParams = new URLSearchParams(window.location.search || '');
  const rawHash = (window.location.hash || '').replace(/^#/, '');
  const hashQuery = rawHash.includes('?') ? rawHash.slice(rawHash.indexOf('?') + 1) : rawHash;
  const hashParams = new URLSearchParams(hashQuery);

  const getParam = (key: string) =>
    (hashParams.get(key) || searchParams.get(key) || '').trim();

  const errorCode = getParam('error_code').toLowerCase();
  const errorParam = getParam('error').toLowerCase();
  const errorDesc = getParam('error_description');
  const typeParam = getParam('type').toLowerCase();
  const hasCode = Boolean(getParam('code'));
  const hasRecoveryToken = Boolean(getParam('access_token') && typeParam === 'recovery');

  if (errorCode || errorParam) {
    const combined = `${errorCode} ${errorParam} ${errorDesc}`.toLowerCase();
    if (
      combined.includes('otp_expired') ||
      combined.includes('expired') ||
      combined.includes('invalid') ||
      combined.includes('access_denied') ||
      typeParam === 'recovery'
    ) {
      return {
        status: 'expired',
        message:
          'Link reset password sudah kedaluwarsa atau tidak valid. Silakan minta link reset baru.',
      };
    }
  }

  if (typeParam === 'recovery' || hasRecoveryToken) {
    return { status: 'recovery' };
  }

  // PKCE recovery callbacks may arrive with ?code=... without type=recovery in some templates.
  if (hasCode) {
    return { status: 'recovery' };
  }

  return { status: 'none' };
}

export function clearAuthRecoveryUrlParams(): void {
  if (typeof window === 'undefined' || !window.history || !window.location) return;
  try {
    const url = new URL(window.location.href);
    const searchKeysToRemove = [
      'code',
      'type',
      'error',
      'error_code',
      'error_description',
      'token_hash',
      'token',
    ];
    let changed = false;
    for (const key of searchKeysToRemove) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }

    if (url.hash) {
      const rawHash = url.hash.replace(/^#/, '');
      if (
        rawHash.includes('access_token=') ||
        rawHash.includes('refresh_token=') ||
        rawHash.includes('type=recovery') ||
        rawHash.includes('error_code=') ||
        rawHash.includes('error=') ||
        rawHash.includes('error_description=') ||
        rawHash.includes('code=')
      ) {
        url.hash = '';
        changed = true;
      }
    }

    if (changed) {
      const cleanPath = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(null, document.title, cleanPath || '/');
    }
  } catch {
    // Ignore history API errors in restricted environments
  }
}

export async function sendSupabasePasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !EMAIL_BASIC_REGEX.test(cleanEmail)) {
    throw new Error('Masukkan alamat email yang valid.');
  }
  const redirectTo = getPasswordResetRedirectUrl();
  const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
    redirectTo,
  });
  if (error) {
    throw new Error(translateSupabaseError(error));
  }
}

export async function updateSupabaseRecoveryPassword(newPassword: string): Promise<User | null> {
  if (!newPassword || newPassword.length < 6) {
    throw new Error('Password baru minimal 6 karakter.');
  }
  const { data, error } = await supabase.auth.updateUser({
    password: newPassword,
  });
  if (error) {
    throw new Error(translateSupabaseError(error));
  }
  return data.user;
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
      console.warn(
        '[WorkspaceSync] POST /api/rbac/session-sync gagal:',
        res.status,
        json.error || 'Respons tidak valid'
      );
      return {
        user: fallbackUser,
        effectiveWorkspaceOwnerId: fallbackUser.workspaceId,
        apiToken: getCachedServerApiToken(),
      };
    }

    const rawServerUser = json.user;
    const apiToken = typeof json.apiToken === 'string' && json.apiToken.trim()
      ? json.apiToken.trim()
      : getCachedServerApiToken();
    if (apiToken) {
      setCachedServerApiToken(apiToken);
    }

    // Never allow a placeholder/empty server parentAdminId to overwrite a valid UUID already saved in Supabase metadata
    const meta = (session.user.user_metadata || {}) as Record<string, unknown>;
    const existingRbac =
      meta.rbac_profile && typeof meta.rbac_profile === 'object'
        ? (meta.rbac_profile as Record<string, unknown>)
        : {};
    const existingMetaParentId = String(
      existingRbac.parentAdminId || meta.parent_admin_id || ''
    ).trim();
    const preservedParentAdminId = isUuid(rawServerUser.parentAdminId)
      ? rawServerUser.parentAdminId
      : isUuid(existingMetaParentId)
      ? existingMetaParentId
      : rawServerUser.parentAdminId || existingMetaParentId || '';
    const isSubordinateRole =
      !isSuperAdminUser(rawServerUser) && !(rawServerUser.roles || []).includes('admin');
    const serverUser: AuthUser =
      isSubordinateRole && preservedParentAdminId
        ? {
            ...rawServerUser,
            parentAdminId: preservedParentAdminId,
            workspaceId: isUuid(preservedParentAdminId)
              ? preservedParentAdminId
              : rawServerUser.workspaceId,
          }
        : rawServerUser;

    // Mirror authoritative RBAC status & roles back into the user's Supabase user_metadata
    // so approved roles/status persist in Supabase across device switches & container restarts
    const topMetaRoles = Array.isArray(meta.roles) ? meta.roles : [];
    const topMetaRolesChanged =
      JSON.stringify(topMetaRoles) !== JSON.stringify(serverUser.roles || []);
    const rolesChanged =
      JSON.stringify(existingRbac.roles || []) !== JSON.stringify(serverUser.roles || []);
    const statusChanged = existingRbac.status !== serverUser.status;
    const parentChanged =
      (existingRbac.parentAdminId || '') !== (serverUser.parentAdminId || '') ||
      (meta.parent_admin_id || '') !== (serverUser.parentAdminId || '') ||
      (existingRbac.parentAdminEmail || '') !== (serverUser.parentAdminEmail || '');
    const versionChanged =
      (Number(existingRbac.accessVersion) || 1) !== (serverUser.accessVersion || 1);
    const nameChanged =
      (existingRbac.displayName || '') !== (serverUser.displayName || '') ||
      (meta.display_name || '') !== (serverUser.displayName || '');

    const syncMetaSig = `${serverUser.id}:${serverUser.accessVersion || 1}:${(serverUser.roles || []).join(',')}:${serverUser.status}:${serverUser.parentAdminId || ''}`;

    if (
      (topMetaRolesChanged || rolesChanged || statusChanged || parentChanged || versionChanged || nameChanged) &&
      lastSyncedRbacMetaSig !== syncMetaSig
    ) {
      lastSyncedRbacMetaSig = syncMetaSig;
      try {
        await supabase.auth.updateUser({
          data: {
            display_name: serverUser.displayName,
            username: serverUser.username,
            whatsapp: serverUser.whatsapp || '',
            roles: serverUser.roles,
            parent_admin_id: serverUser.parentAdminId || '',
            parent_admin_email: serverUser.parentAdminEmail || '',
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
              subscriptionPlan: serverUser.subscriptionPlan,
              subscriptionStatus: serverUser.subscriptionStatus,
              subscriptionExpiresAt: serverUser.subscriptionExpiresAt ?? null,
              subscriptionPermanent: serverUser.subscriptionPermanent,
              subscriptionPrice: serverUser.subscriptionPrice,
              updatedAt: new Date().toISOString(),
            },
          },
        });
      } catch {
        lastSyncedRbacMetaSig = '';
      }
    }

    // If Super Admin has a backed-up RBAC directory in Supabase user_metadata, restore/sync accounts on server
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
let lastSyncedRbacMetaSig = '';

export async function mirrorRbacDirectoryToSuperAdmin(
  users: AuthUser[],
  opts?: { force?: boolean; throwOnError?: boolean }
): Promise<void> {
  const compact = users.slice(0, 30).map((u) => {
    const entry: Record<string, unknown> = {
      id: u.id,
      email: u.email,
      username: u.username,
      displayName: u.displayName,
      roles: u.roles,
      status: u.status,
      accessVersion: u.accessVersion || 1,
    };
    if (u.whatsapp) entry.whatsapp = u.whatsapp;
    if (u.parentAdminId) entry.parentAdminId = u.parentAdminId;
    if (u.parentAdminEmail) entry.parentAdminEmail = u.parentAdminEmail;
    if (u.approvedAt) entry.approvedAt = u.approvedAt;
    if (u.subscriptionPlan) entry.subscriptionPlan = u.subscriptionPlan;
    if (u.subscriptionStatus) entry.subscriptionStatus = u.subscriptionStatus;
    if (u.subscriptionExpiresAt !== undefined && u.subscriptionExpiresAt !== null) {
      entry.subscriptionExpiresAt = u.subscriptionExpiresAt;
    }
    if (u.subscriptionPermanent !== undefined) {
      entry.subscriptionPermanent = u.subscriptionPermanent;
    }
    return entry;
  });
  while (compact.length > 8 && JSON.stringify(compact).length > 3500) {
    compact.pop();
  }
  const sig = JSON.stringify(compact);
  if (!opts?.force && sig === lastMirroredDirectorySig) return;

  const activeSession = await ensureFreshSupabaseSession(false);
  if (!activeSession) {
    if (opts?.throwOnError) {
      throw new Error('Sesi login Super Admin berakhir. Silakan masuk kembali.');
    }
    return;
  }

  let { error } = await supabase.auth.updateUser({
    data: { rbac_directory: compact },
  });
  if (error && isJwtExpiredError(error)) {
    const refreshed = await ensureFreshSupabaseSession(true);
    if (refreshed) {
      ({ error } = await supabase.auth.updateUser({
        data: { rbac_directory: compact },
      }));
    }
  }
  if (!error) {
    lastMirroredDirectorySig = sig;
    return;
  }
  if (opts?.throwOnError) {
    throw new Error(translateSupabaseError(error));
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

export interface DeviceSyncSummary {
  synced: number;
  skipped: number;
  conflict: number;
  errors: number;
}

export interface DeviceSyncStatusResponse {
  ok: boolean;
  configured: boolean;
  workspaceId?: string;
  minIntervalMinutes?: number;
  cooldownSeconds: number;
  cooldownRemainingSec: number;
  inFlight: boolean;
  lastSyncAt: string | null;
  lastStatus: 'idle' | 'synced' | 'skipped' | 'conflict' | 'partial' | 'unconfigured' | 'error';
  lastSummary: DeviceSyncSummary;
  lastError?: string | null;
}

export interface ManualDeviceSyncResult {
  ok: boolean;
  status: 'synced' | 'skipped' | 'conflict' | 'partial' | 'unconfigured' | 'error' | 'in_flight' | 'cooldown';
  lastSyncAt?: string;
  summary?: DeviceSyncSummary;
  cooldownSeconds: number;
  cooldownRemainingSec?: number;
  error?: string | null;
}

function clampDeviceSyncCooldownSec(raw: unknown, maxSec = 60): number {
  const n = Number(raw);
  // Abaikan nilai tidak valid atau menyerupai epoch timestamp agar tombol tidak pernah terkunci lama.
  if (!Number.isFinite(n) || n <= 0 || n > maxSec) return 0;
  return Math.ceil(n);
}

export async function fetchDeviceSyncStatus(token: string): Promise<DeviceSyncStatusResponse> {
  const res = await fetch('/api/admin/sync-devices-supabase/status', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = (await res.json()) as Partial<DeviceSyncStatusResponse> & { error?: string };
  if (!res.ok || !json.ok) {
    throw new Error(json.error || 'Gagal memuat status sinkronisasi perangkat.');
  }
  const cooldownMax = Math.max(25, Math.min(60, Number(json.cooldownSeconds) || 25));
  return {
    ok: true,
    configured: Boolean(json.configured),
    workspaceId: json.workspaceId,
    minIntervalMinutes: json.minIntervalMinutes ?? 5,
    cooldownSeconds: cooldownMax,
    cooldownRemainingSec: clampDeviceSyncCooldownSec(json.cooldownRemainingSec, cooldownMax),
    inFlight: Boolean(json.inFlight),
    lastSyncAt: json.lastSyncAt ?? null,
    lastStatus: json.lastStatus ?? 'idle',
    lastSummary: json.lastSummary ?? { synced: 0, skipped: 0, conflict: 0, errors: 0 },
    lastError: json.lastError ?? null,
  };
}

export async function triggerManualDeviceSync(token: string): Promise<ManualDeviceSyncResult> {
  const res = await fetch('/api/admin/sync-devices-supabase', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = (await res.json().catch(() => ({}))) as Partial<ManualDeviceSyncResult>;
  const cooldownMax = Math.max(25, Math.min(60, Number(json.cooldownSeconds) || 25));
  if (!res.ok || !json.ok) {
    const status: ManualDeviceSyncResult['status'] =
      res.status === 409
        ? 'in_flight'
        : res.status === 429
        ? 'cooldown'
        : res.status === 503
        ? 'unconfigured'
        : 'error';
    return {
      ok: false,
      status,
      cooldownSeconds: cooldownMax,
      cooldownRemainingSec:
        status === 'cooldown'
          ? clampDeviceSyncCooldownSec(json.cooldownRemainingSec, cooldownMax)
          : status === 'error'
          ? clampDeviceSyncCooldownSec(json.cooldownRemainingSec ?? 3, 5)
          : 0,
      error: json.error || 'Gagal menyinkronkan konfigurasi perangkat.',
    };
  }
  const resolvedStatus = (json.status as ManualDeviceSyncResult['status']) || 'synced';
  return {
    ok: true,
    status: resolvedStatus,
    lastSyncAt: json.lastSyncAt,
    summary: json.summary ?? { synced: 0, skipped: 0, conflict: 0, errors: 0 },
    cooldownSeconds: cooldownMax,
    cooldownRemainingSec:
      resolvedStatus === 'error'
        ? clampDeviceSyncCooldownSec(json.cooldownRemainingSec ?? 3, 5)
        : clampDeviceSyncCooldownSec(json.cooldownRemainingSec ?? cooldownMax, cooldownMax),
    error: json.error ?? null,
  };
}

export async function approveRbacUser(token: string, userId: string): Promise<AuthUser> {
  const activeSession = await ensureFreshSupabaseSession(false).catch(() => null);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (activeSession?.access_token) {
    headers['x-supabase-access-token'] = activeSession.access_token;
  }

  const res = await fetch(`/api/rbac/users/${encodeURIComponent(userId)}/approve`, {
    method: 'POST',
    headers,
  });
  const json = (await res.json()) as {
    ok?: boolean;
    user?: AuthUser;
    profileSync?: { ok?: boolean; message?: string };
    error?: string;
  };
  if (!res.ok || !json.ok || !json.user) {
    throw new Error(json.error || 'Gagal menyetujui akun.');
  }

  const approvedUser = json.user;
  const isSubordinate =
    !isSuperAdminUser(approvedUser) && !(approvedUser.roles || []).includes('admin');
  if (
    isSubordinate &&
    !json.profileSync?.ok &&
    isUuid(approvedUser.id) &&
    isUuid(approvedUser.parentAdminId)
  ) {
    // Fallback RLS-safe sync to public.profiles so trg_sync_profile_parent_admin can fire
    try {
      const { data: patched, error: patchErr } = await supabase
        .from('profiles')
        .update({
          parent_admin_id: approvedUser.parentAdminId,
          email: approvedUser.email || '',
          display_name: approvedUser.displayName || '',
        })
        .eq('id', approvedUser.id)
        .select('id');
      if (!patchErr && (!patched || patched.length === 0)) {
        await supabase.from('profiles').upsert(
          {
            id: approvedUser.id,
            email: approvedUser.email || '',
            display_name: approvedUser.displayName || '',
            parent_admin_id: approvedUser.parentAdminId,
          },
          { onConflict: 'id' }
        );
      }
    } catch {
      // Non-blocking fallback when RLS or table schema restricts cross-user profile writes
    }
  }

  return approvedUser;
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

export interface CreateStaffAccountResult {
  user: AuthUser;
  inviteStatus: 'created_supabase' | 'invited_supabase' | 'bound_local';
  message: string;
}

export async function createStaffAccountOnServer(
  token: string,
  payload: {
    displayName: string;
    email: string;
    password?: string;
    whatsapp?: string;
    staffTags: Array<'kasir' | 'penagih' | 'teknisi'>;
    assignedArea?: string;
    collectionFee?: number;
    collectionFeeType?: 'fixed' | 'percent';
    active?: boolean;
    parentAdminEmail?: string;
  }
): Promise<CreateStaffAccountResult> {
  const activeSession = await ensureFreshSupabaseSession(false).catch(() => null);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (activeSession?.access_token) {
    headers['x-supabase-access-token'] = activeSession.access_token;
  }

  const res = await fetch('/api/rbac/users/create-staff', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as {
    ok?: boolean;
    user?: AuthUser;
    inviteStatus?: CreateStaffAccountResult['inviteStatus'];
    message?: string;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.user) {
    throw new Error(json.error || 'Gagal menambahkan akun petugas.');
  }
  return {
    user: json.user,
    inviteStatus: json.inviteStatus || 'bound_local',
    message: json.message || 'Akun petugas berhasil ditambahkan.',
  };
}

export async function updateRbacUser(
  token: string,
  userId: string,
  payload: {
    displayName?: string;
    whatsapp?: string;
    roles?: AppRole[];
    staffTags?: Array<'kasir' | 'penagih' | 'teknisi'>;
    assignedArea?: string;
    collectionFee?: number;
    collectionFeeType?: 'fixed' | 'percent';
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
  const activeSession = await ensureFreshSupabaseSession(false).catch(() => null);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (activeSession?.access_token) {
    headers['x-supabase-access-token'] = activeSession.access_token;
  }

  const res = await fetch(`/api/rbac/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
    headers,
  });
  const json = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !json.ok) {
    throw new Error(json.error || 'Gagal menghapus akun.');
  }
}

export const DEFAULT_SUBSCRIPTION_SETTINGS_CLIENT: SubscriptionSettings = {
  monthlyPrice: 50000,
  yearlyPrice: 500000,
  allowFreeRegistration: true,
  freeTrialPermanent: false,
  freeTrialDays: 30,
  paymentWaNumber: '085230807992',
};

export async function fetchPublicSubscriptionSettings(): Promise<{
  settings: SubscriptionSettings;
  source: 'supabase' | 'server' | 'default';
}> {
  try {
    const res = await fetch('/api/subscription/settings', { cache: 'no-store' });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      settings?: SubscriptionSettings;
      source?: 'supabase' | 'server';
    };
    if (res.ok && json.ok && json.settings) {
      return { settings: json.settings, source: json.source || 'server' };
    }
  } catch {
    // Fallback to direct Supabase public read below
  }

  try {
    const { data, error } = await supabase
      .from('app_settings')
      .select('value, updated_at')
      .eq('key', 'subscription_plans')
      .maybeSingle();
    if (!error && data?.value && typeof data.value === 'object') {
      const val = data.value as Partial<SubscriptionSettings>;
      return {
        settings: {
          ...DEFAULT_SUBSCRIPTION_SETTINGS_CLIENT,
          ...val,
          updatedAt: data.updated_at || val.updatedAt,
        },
        source: 'supabase',
      };
    }
  } catch {
    // Table may not exist yet
  }

  return { settings: { ...DEFAULT_SUBSCRIPTION_SETTINGS_CLIENT }, source: 'default' };
}

export async function saveSubscriptionSettingsToCloud(
  token: string,
  payload: SubscriptionSettings
): Promise<{
  settings: SubscriptionSettings;
  savedToSupabase: boolean;
  supabaseNotice?: string;
}> {
  const res = await fetch('/api/super-admin/subscription-settings', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    settings?: SubscriptionSettings;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.settings) {
    throw new Error(json.error || 'Gagal menyimpan pengaturan langganan.');
  }

  const saved = json.settings;
  let savedToSupabase = false;
  let supabaseNotice: string | undefined;

  // Persist to Supabase app_settings (primary) and subscription_plans (structured table)
  try {
    const nowIso = new Date().toISOString();
    const { error: appSettingsErr } = await supabase.from('app_settings').upsert(
      {
        key: 'subscription_plans',
        value: {
          monthlyPrice: saved.monthlyPrice,
          yearlyPrice: saved.yearlyPrice,
          allowFreeRegistration: saved.allowFreeRegistration,
          freeTrialPermanent: saved.freeTrialPermanent,
          freeTrialDays: saved.freeTrialDays,
          paymentWaNumber: saved.paymentWaNumber,
          updatedBy: saved.updatedBy || '',
        },
        updated_at: nowIso,
      },
      { onConflict: 'key' }
    );
    if (!appSettingsErr) {
      savedToSupabase = true;
    } else {
      const msg = appSettingsErr.message || '';
      if (msg.toLowerCase().includes('relation') || msg.toLowerCase().includes('does not exist') || appSettingsErr.code === '42P01' || appSettingsErr.code === 'PGRST205') {
        supabaseNotice = 'Tersimpan di server. Jalankan skrip SQL Supabase agar tersinkron ke tabel app_settings & subscription_plans.';
      } else {
        supabaseNotice = `Tersimpan di server (Supabase app_settings: ${msg}).`;
      }
    }

    // Best-effort sync to normalized subscription_plans table
    const { error: plansErr } = await supabase.from('subscription_plans').upsert(
      [
        {
          code: 'monthly',
          name: 'Paket Bulanan',
          price: saved.monthlyPrice,
          duration_days: 30,
          is_active: true,
          is_free: false,
          is_permanent: false,
          payment_wa_number: saved.paymentWaNumber,
          updated_at: nowIso,
        },
        {
          code: 'yearly',
          name: 'Paket Tahunan',
          price: saved.yearlyPrice,
          duration_days: 365,
          is_active: true,
          is_free: false,
          is_permanent: false,
          payment_wa_number: saved.paymentWaNumber,
          updated_at: nowIso,
        },
        {
          code: 'free',
          name: saved.freeTrialPermanent ? 'Gratis Permanen' : 'Gratis / Trial',
          price: 0,
          duration_days: saved.freeTrialPermanent ? null : saved.freeTrialDays,
          is_active: saved.allowFreeRegistration,
          is_free: true,
          is_permanent: saved.freeTrialPermanent,
          payment_wa_number: saved.paymentWaNumber,
          updated_at: nowIso,
        },
      ],
      { onConflict: 'code' }
    );
    if (!plansErr) {
      savedToSupabase = true;
    }
  } catch {
    if (!supabaseNotice) {
      supabaseNotice = 'Tersimpan di server. Sinkron Supabase menunggu tabel app_settings / subscription_plans.';
    }
  }

  return { settings: saved, savedToSupabase, supabaseNotice };
}

export async function updateUserSubscriptionOnServer(
  token: string,
  userId: string,
  action: 'extend_30d' | 'extend_1y' | 'set_free_permanent'
): Promise<AuthUser> {
  const res = await fetch(
    `/api/super-admin/users/${encodeURIComponent(userId)}/subscription`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action }),
    }
  );
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    user?: AuthUser;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.user) {
    throw new Error(json.error || 'Gagal memperbarui masa aktif langganan Admin.');
  }

  // Sync to public.profiles via upsert so missing profile rows are created cleanly
  try {
    await supabase.from('profiles').upsert(
      {
        id: userId,
        email: json.user.email || '',
        display_name: json.user.displayName || '',
        subscription_plan: json.user.subscriptionPlan || 'free',
        subscription_status: json.user.subscriptionStatus || 'active',
        subscription_expires_at: json.user.subscriptionExpiresAt ?? null,
        subscription_permanent: Boolean(json.user.subscriptionPermanent),
        subscription_price: json.user.subscriptionPrice ?? 0,
      },
      { onConflict: 'id' }
    );
  } catch {
    // Optional mirror if profiles table does not exist yet
  }

  return json.user;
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
  installation_date?: string | null;
  installation_fee?: number | string | null;
  activation_status?: string | null;
  previous_profile?: string | null;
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
  installationDate?: string;
  installationFee?: number;
  activationStatus?: ActivationStatus;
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
  connectedDevicesCount?: number | null;
  connectedDevicesUpdatedAt?: string;
}

export type DbActivationStatus = 'pending' | 'active' | 'waived';

export function normalizeActivationStatus(raw?: unknown): DbActivationStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'active' || s === 'aktif') return 'active';
  if (s === 'waived' || s === 'gratis' || s === 'free') return 'waived';
  return 'pending';
}

export function formatActivationStatusLabel(raw?: unknown): ActivationStatus {
  const norm = normalizeActivationStatus(raw);
  if (norm === 'active') return 'Aktif';
  if (norm === 'waived') return 'Gratis';
  return 'Menunggu';
}

export function normalizeInstallationFee(raw?: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

function decodeCustomerExtraMeta(raw: unknown): CustomerExtraMeta {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const str = (a: unknown, b?: unknown): string | undefined => {
    const val = typeof a === 'string' && a ? a : typeof b === 'string' && b ? b : undefined;
    return val;
  };
  const num = (a: unknown, b?: unknown): number | undefined => {
    const rawNum = typeof a === 'number' ? a : typeof b === 'number' ? b : undefined;
    return typeof rawNum === 'number' && !Number.isNaN(rawNum) && rawNum > 0 ? rawNum : undefined;
  };
  const nonNegInt = (a: unknown, b?: unknown): number | null | undefined => {
    const candidate = a !== undefined ? a : b;
    if (candidate === null) return null;
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0) {
      return Math.floor(candidate);
    }
    return undefined;
  };
  const protoRaw = str(r.ontProtocol, r.op);
  const ontProtocol = protoRaw === 'http' || protoRaw === 'https' ? protoRaw : undefined;
  const actRaw = str(r.activationStatus, r.ast);
  const activationStatus = actRaw ? formatActivationStatusLabel(actRaw) : undefined;
  const feeRaw = nonNegInt(r.installationFee, r.ife);
  return {
    code: str(r.code, r.c),
    firstBillingDate: str(r.firstBillingDate, r.fb),
    installationDate: str(r.installationDate, r.id2),
    installationFee: typeof feeRaw === 'number' ? feeRaw : undefined,
    activationStatus,
    pppoeUsername: str(r.pppoeUsername, r.u),
    pppoeProfile: str(r.pppoeProfile, r.p),
    previousPppoeProfile: str(r.previousPppoeProfile, r.pp),
    localAddress: str(r.localAddress, r.la),
    remoteAddress: str(r.remoteAddress, r.ra),
    routerId: str(r.routerId, r.ri),
    lastIpAddress: str(r.lastIpAddress, r.ip),
    offlineSinceAt: str(r.offlineSinceAt, r.os),
    lastOnlineAt: str(r.lastOnlineAt, r.lo),
    lastOfflineAt: str(r.lastOfflineAt, r.lf),
    offlineReason: str(r.offlineReason, r.or),
    ontBrand: str(r.ontBrand, r.ob),
    ontProtocol,
    ontPort: num(r.ontPort, r.ot),
    connectedDevicesCount: nonNegInt(r.connectedDevicesCount, r.dc),
    connectedDevicesUpdatedAt: str(r.connectedDevicesUpdatedAt, r.du),
  };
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
  topology?: NetworkTopology;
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
  'hotspot',
  'olt',
  'topology',
  'remote-ont',
  'settings',
]);

const VALID_TOPOLOGY_NODE_TYPES = new Set<TopologyNodeType>([
  'isp',
  'mikrotik',
  'olt',
  'htb',
  'joint_box',
  'splitter',
  'odp',
  'ont',
]);

function normalizeWaypoints(raw?: unknown): TopologyWaypoint[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list: TopologyWaypoint[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const rawX = Number(p.x);
    const rawY = Number(p.y);
    const lat = p.lat !== null && p.lat !== undefined ? Number(p.lat) : NaN;
    const lng = p.lng !== null && p.lng !== undefined ? Number(p.lng) : NaN;
    const hasGeo =
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      !(lat === 0 && lng === 0) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180;
    const hasCanvas = Number.isFinite(rawX) && Number.isFinite(rawY);
    if (!hasGeo && !hasCanvas) continue;
    list.push({
      x: hasCanvas ? Math.round(rawX) : Math.round(lng * 100000),
      y: hasCanvas ? Math.round(rawY) : Math.round(lat * 100000),
      ...(hasGeo ? { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) } : {}),
    });
  }
  return list.length > 0 ? list : undefined;
}

export function normalizeNetworkTopology(raw?: unknown): NetworkTopology | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];

  const nodes: TopologyNode[] = [];
  const seenNodeIds = new Set<string>();
  for (const item of rawNodes) {
    if (!item || typeof item !== 'object') continue;
    const n = item as Record<string, unknown>;
    const id = String(n.id || '').trim();
    const type = String(n.type || '').trim() as TopologyNodeType;
    if (!id || seenNodeIds.has(id) || !VALID_TOPOLOGY_NODE_TYPES.has(type)) continue;
    seenNodeIds.add(id);
    const manualRaw = String(n.manualStatus || '').trim();
    const manualStatus: TopologyNode['manualStatus'] =
      manualRaw === 'online' || manualRaw === 'offline' || manualRaw === 'los'
        ? manualRaw
        : undefined;
    const latNum = n.lat !== null && n.lat !== undefined ? Number(n.lat) : NaN;
    const lngNum = n.lng !== null && n.lng !== undefined ? Number(n.lng) : NaN;
    const hasValidGps =
      Number.isFinite(latNum) &&
      Number.isFinite(lngNum) &&
      !(latNum === 0 && lngNum === 0) &&
      latNum >= -90 &&
      latNum <= 90 &&
      lngNum >= -180 &&
      lngNum <= 180;

    nodes.push({
      id,
      type,
      label: String(n.label || type.toUpperCase()).trim() || type.toUpperCase(),
      ...(typeof n.subtitle === 'string' && n.subtitle.trim() ? { subtitle: n.subtitle.trim() } : {}),
      x: Number.isFinite(Number(n.x)) ? Math.round(Number(n.x)) : 0,
      y: Number.isFinite(Number(n.y)) ? Math.round(Number(n.y)) : 0,
      ...(hasValidGps ? { lat: latNum, lng: lngNum } : {}),
      ...(typeof n.linkedRouterId === 'string' && n.linkedRouterId.trim()
        ? { linkedRouterId: n.linkedRouterId.trim() }
        : {}),
      ...(typeof n.linkedOltId === 'string' && n.linkedOltId.trim()
        ? { linkedOltId: n.linkedOltId.trim() }
        : {}),
      ...(typeof n.linkedCustomerId === 'string' && n.linkedCustomerId.trim()
        ? { linkedCustomerId: n.linkedCustomerId.trim() }
        : {}),
      ...(typeof n.linkedOntId === 'string' && n.linkedOntId.trim()
        ? { linkedOntId: n.linkedOntId.trim() }
        : {}),
      ...(typeof n.pppoeUsername === 'string' && n.pppoeUsername.trim()
        ? { pppoeUsername: n.pppoeUsername.trim() }
        : {}),
      ...(typeof n.ipAddress === 'string' && n.ipAddress.trim()
        ? { ipAddress: n.ipAddress.trim() }
        : {}),
      ...(typeof n.ponPort === 'string' && n.ponPort.trim() ? { ponPort: n.ponPort.trim() } : {}),
      ...(typeof n.splitterPorts === 'number' && n.splitterPorts > 0
        ? { splitterPorts: Math.round(n.splitterPorts) }
        : {}),
      ...(typeof n.attenuationDbm === 'number' && !Number.isNaN(n.attenuationDbm)
        ? { attenuationDbm: Number(n.attenuationDbm) }
        : {}),
      ...(typeof n.uplinkInfo === 'string' && n.uplinkInfo.trim()
        ? { uplinkInfo: n.uplinkInfo.trim() }
        : {}),
      ...(manualStatus ? { manualStatus } : {}),
      ...(typeof n.notes === 'string' && n.notes.trim() ? { notes: n.notes.trim() } : {}),
    });
  }

  const edges: TopologyEdge[] = [];
  const seenEdgeIds = new Set<string>();
  for (const item of rawEdges) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    const id = String(e.id || '').trim();
    const sourceId = String(e.sourceId || '').trim();
    const targetId = String(e.targetId || '').trim();
    if (!id || !sourceId || !targetId || sourceId === targetId) continue;
    if (!seenNodeIds.has(sourceId) || !seenNodeIds.has(targetId) || seenEdgeIds.has(id)) continue;
    seenEdgeIds.add(id);
    const waypoints = normalizeWaypoints(e.waypoints);
    edges.push({
      id,
      sourceId,
      targetId,
      ...(typeof e.label === 'string' && e.label.trim() ? { label: e.label.trim() } : {}),
      ...(typeof e.sourcePort === 'number' && e.sourcePort > 0
        ? { sourcePort: Math.round(e.sourcePort) }
        : {}),
      ...(typeof e.attenuationDbm === 'number' && !Number.isNaN(e.attenuationDbm)
        ? { attenuationDbm: Number(e.attenuationDbm) }
        : {}),
      ...(typeof e.cableType === 'string' && e.cableType.trim()
        ? { cableType: e.cableType.trim() }
        : {}),
      ...(waypoints ? { waypoints } : {}),
    });
  }

  const orientation = obj.orientation === 'vertical' ? 'vertical' : 'horizontal';
  return {
    nodes,
    edges,
    orientation,
    ...(typeof obj.updatedAt === 'string' && obj.updatedAt ? { updatedAt: obj.updatedAt } : {}),
  };
}

function compactTopologyForMeta(
  topology?: NetworkTopology,
  stripNotes = false
): NetworkTopology | undefined {
  if (!topology) return undefined;
  const normalized = normalizeNetworkTopology(topology);
  if (!normalized) return undefined;
  return {
    nodes: normalized.nodes.slice(0, 120).map((n) => ({
      id: n.id,
      type: n.type,
      label: n.label.slice(0, stripNotes ? 36 : 60),
      ...(!stripNotes && n.subtitle ? { subtitle: n.subtitle.slice(0, 60) } : {}),
      x: Math.round(n.x),
      y: Math.round(n.y),
      ...(typeof n.lat === 'number' && typeof n.lng === 'number'
        ? { lat: Number(n.lat.toFixed(6)), lng: Number(n.lng.toFixed(6)) }
        : {}),
      ...(n.linkedRouterId ? { linkedRouterId: n.linkedRouterId } : {}),
      ...(n.linkedOltId ? { linkedOltId: n.linkedOltId } : {}),
      ...(n.linkedCustomerId ? { linkedCustomerId: n.linkedCustomerId } : {}),
      ...(n.linkedOntId ? { linkedOntId: n.linkedOntId } : {}),
      ...(n.pppoeUsername ? { pppoeUsername: n.pppoeUsername.slice(0, 48) } : {}),
      ...(n.ipAddress ? { ipAddress: n.ipAddress.slice(0, 40) } : {}),
      ...(n.ponPort ? { ponPort: n.ponPort } : {}),
      ...(typeof n.splitterPorts === 'number' && n.splitterPorts > 0
        ? { splitterPorts: n.splitterPorts }
        : {}),
      ...(typeof n.attenuationDbm === 'number' && !Number.isNaN(n.attenuationDbm)
        ? { attenuationDbm: Number(n.attenuationDbm.toFixed(2)) }
        : {}),
      ...(!stripNotes && n.uplinkInfo ? { uplinkInfo: n.uplinkInfo.slice(0, 80) } : {}),
      ...(n.manualStatus && n.manualStatus !== 'auto' ? { manualStatus: n.manualStatus } : {}),
      ...(!stripNotes && n.notes ? { notes: n.notes.slice(0, 120) } : {}),
    })),
    edges: normalized.edges.slice(0, 160).map((e) => ({
      id: e.id,
      sourceId: e.sourceId,
      targetId: e.targetId,
      ...(!stripNotes && e.label ? { label: e.label.slice(0, 40) } : {}),
      ...(typeof e.sourcePort === 'number' && e.sourcePort > 0
        ? { sourcePort: e.sourcePort }
        : {}),
      ...(typeof e.attenuationDbm === 'number' && !Number.isNaN(e.attenuationDbm)
        ? { attenuationDbm: Number(e.attenuationDbm.toFixed(2)) }
        : {}),
      ...(!stripNotes && e.cableType ? { cableType: e.cableType.slice(0, 32) } : {}),
      ...(!stripNotes && e.waypoints?.length ? { waypoints: e.waypoints.slice(0, 12) } : {}),
    })),
    orientation: normalized.orientation || 'horizontal',
    ...(normalized.updatedAt ? { updatedAt: normalized.updatedAt } : {}),
  };
}

const LOCAL_TOPOLOGY_KEY_PREFIX = 'barokah_topology_v1_';
const LOCAL_TOPOLOGY_PENDING_PREFIX = 'barokah_topology_pending_v1_';

export function writeLocalTopologyCache(workspaceKey?: string, topology?: NetworkTopology): void {
  if (!workspaceKey || typeof localStorage === 'undefined') return;
  try {
    if (!topology) {
      localStorage.removeItem(`${LOCAL_TOPOLOGY_KEY_PREFIX}${workspaceKey}`);
      return;
    }
    localStorage.setItem(`${LOCAL_TOPOLOGY_KEY_PREFIX}${workspaceKey}`, JSON.stringify(topology));
  } catch {
    // Ignore storage quota errors
  }
}

export function readLocalTopologyCache(workspaceKey?: string): NetworkTopology | undefined {
  if (!workspaceKey || typeof localStorage === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(`${LOCAL_TOPOLOGY_KEY_PREFIX}${workspaceKey}`);
    if (!raw) return undefined;
    return normalizeNetworkTopology(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export function writeTopologyPendingSyncFlag(workspaceKey: string | undefined, pending: boolean): void {
  if (!workspaceKey || typeof localStorage === 'undefined') return;
  try {
    const key = `${LOCAL_TOPOLOGY_PENDING_PREFIX}${workspaceKey}`;
    if (pending) {
      localStorage.setItem(key, new Date().toISOString());
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

export function hasTopologyPendingSyncFlag(workspaceKey?: string): boolean {
  if (!workspaceKey || typeof localStorage === 'undefined') return false;
  try {
    return Boolean(localStorage.getItem(`${LOCAL_TOPOLOGY_PENDING_PREFIX}${workspaceKey}`));
  } catch {
    return false;
  }
}

/* ==================== SUPABASE RELATIONAL TOPOLOGY TABLES ==================== */

interface SupabaseTopologyNodeRow {
  id: string;
  user_id?: string | null;
  node_type: string;
  name: string;
  lat: number | null;
  lng: number | null;
  parent_id: string | null;
  port_label: string | null;
  rx_power: number | null;
  status: string | null;
  notes: string | null;
  customer_id: string | null;
  pppoe_username: string | null;
  ip_address: string | null;
  created_at?: string;
  updated_at?: string;
}

interface SupabaseTopologyRouteRow {
  id: string;
  user_id?: string | null;
  from_node_id: string;
  to_node_id: string;
  waypoints: unknown;
  status: string | null;
  cable_type: string | null;
  created_at?: string;
  updated_at?: string;
}

function deterministicUuidFromSeed(seed: string): string {
  const clean = seed.trim();
  if (isUuid(clean)) return clean;
  const hash32 = (input: string, init: number) => {
    let h = init >>> 0;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };
  const h1 = hash32(clean, 0x811c9dc5);
  const h2 = hash32(`${clean}:b`, 0x9e3779b1);
  const h3 = hash32(`${clean}:c`, 0x85ebca6b);
  const h4 = hash32(`${clean}:d`, 0xc2b2ae35);
  const hex = `${h1}${h2}${h3}${h4}`.slice(0, 32);
  const part3 = `4${hex.slice(13, 16)}`;
  const variantNibble = ['8', '9', 'a', 'b'][parseInt(hex[16], 16) % 4];
  const part4 = `${variantNibble}${hex.slice(17, 20)}`;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${part3}-${part4}-${hex.slice(20, 32)}`;
}

export function ensureTopologyUuids(topology: NetworkTopology): NetworkTopology {
  const nodeIdMap = new Map<string, string>();
  const nodes: TopologyNode[] = topology.nodes.map((n) => {
    const nextId = isUuid(n.id) ? n.id : deterministicUuidFromSeed(`node:${n.id}`);
    nodeIdMap.set(n.id, nextId);
    return { ...n, id: nextId };
  });
  const edges: TopologyEdge[] = topology.edges
    .map((e) => {
      const nextSource = nodeIdMap.get(e.sourceId) || e.sourceId;
      const nextTarget = nodeIdMap.get(e.targetId) || e.targetId;
      if (!nextSource || !nextTarget || nextSource === nextTarget) return null;
      return {
        ...e,
        id: isUuid(e.id) ? e.id : deterministicUuidFromSeed(`edge:${e.id}`),
        sourceId: nextSource,
        targetId: nextTarget,
      };
    })
    .filter((e): e is TopologyEdge => Boolean(e));

  return {
    ...topology,
    nodes,
    edges,
  };
}

interface EncodedTopoNodeMeta {
  nt?: TopologyNodeType;
  x?: number;
  y?: number;
  lat?: number;
  lng?: number;
  sub?: string;
  rid?: string;
  oid?: string;
  cid?: string;
  ont?: string;
  pon?: string;
  spl?: number;
  man?: 'online' | 'offline' | 'los';
  up?: string;
  ori?: 'horizontal' | 'vertical';
  ws?: string;
}

function formatSupabaseTopoError(
  scope: string,
  err?: { code?: string; message?: string; details?: string; hint?: string } | null
): string {
  if (!err) return `${scope}: kesalahan tidak diketahui`;
  const parts = [
    err.code ? `[${err.code}]` : '',
    err.message || 'Gagal sinkronisasi ke Supabase',
    err.details ? `(${err.details})` : '',
  ].filter(Boolean);
  return `${scope}: ${parts.join(' ')}`;
}

function isMissingUserIdColumnError(
  err?: { code?: string; message?: string; details?: string } | null
): boolean {
  if (!err) return false;
  const msg = `${err.message || ''} ${err.details || ''}`.toLowerCase();
  return (
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    (msg.includes('user_id') &&
      (msg.includes('does not exist') ||
        msg.includes('schema cache') ||
        msg.includes('could not find')))
  );
}

function encodeTopologyNodeNotes(
  node: TopologyNode,
  orientation?: 'horizontal' | 'vertical',
  ownerUserId?: string
): string {
  const cleanUserNotes = String(node.notes || '')
    .replace(/\s*\[topo:\{.*?\}\]\s*$/s, '')
    .trim();
  const hasGps =
    typeof node.lat === 'number' &&
    typeof node.lng === 'number' &&
    Number.isFinite(node.lat) &&
    Number.isFinite(node.lng) &&
    !(node.lat === 0 && node.lng === 0);
  const meta: EncodedTopoNodeMeta = {
    nt: node.type,
    x: Math.round(node.x),
    y: Math.round(node.y),
    ...(hasGps ? { lat: Number(node.lat!.toFixed(6)), lng: Number(node.lng!.toFixed(6)) } : {}),
    ...(node.subtitle ? { sub: node.subtitle } : {}),
    ...(node.linkedRouterId ? { rid: node.linkedRouterId } : {}),
    ...(node.linkedOltId ? { oid: node.linkedOltId } : {}),
    ...(node.linkedCustomerId ? { cid: node.linkedCustomerId } : {}),
    ...(node.linkedOntId ? { ont: node.linkedOntId } : {}),
    ...(node.ponPort ? { pon: node.ponPort } : {}),
    ...(typeof node.splitterPorts === 'number' && node.splitterPorts > 0
      ? { spl: node.splitterPorts }
      : {}),
    ...(node.manualStatus && node.manualStatus !== 'auto' ? { man: node.manualStatus } : {}),
    ...(node.uplinkInfo ? { up: node.uplinkInfo } : {}),
    ...(orientation ? { ori: orientation } : {}),
    ...(ownerUserId && isUuid(ownerUserId) ? { ws: ownerUserId } : {}),
  };
  const tag = `[topo:${JSON.stringify(meta)}]`;
  return cleanUserNotes ? `${cleanUserNotes} ${tag}` : tag;
}

function decodeTopologyNodeNotes(raw?: string | null): {
  notes?: string;
  meta: EncodedTopoNodeMeta;
} {
  const text = String(raw || '').trim();
  const match = text.match(/^(.*?)\s*\[topo:(\{.*?\})\]\s*$/s);
  if (!match) {
    return {
      ...(text ? { notes: text } : {}),
      meta: {},
    };
  }
  const cleanNotes = match[1].trim();
  let meta: EncodedTopoNodeMeta = {};
  try {
    const parsed = JSON.parse(match[2]) as EncodedTopoNodeMeta;
    if (parsed && typeof parsed === 'object') meta = parsed;
  } catch {
    meta = {};
  }
  return {
    ...(cleanNotes ? { notes: cleanNotes } : {}),
    meta,
  };
}

interface EncodedRouteMeta {
  lbl?: string;
  sp?: number;
  att?: number;
  ws?: string;
}

function encodeRouteCableType(edge: TopologyEdge, ownerUserId?: string): string {
  const base = (edge.cableType || 'FO Drop').replace(/\s*\[r:\{.*?\}\]\s*$/s, '').trim();
  const meta: EncodedRouteMeta = {
    ...(edge.label ? { lbl: edge.label } : {}),
    ...(typeof edge.sourcePort === 'number' && edge.sourcePort > 0
      ? { sp: Math.round(edge.sourcePort) }
      : {}),
    ...(typeof edge.attenuationDbm === 'number' && !Number.isNaN(edge.attenuationDbm)
      ? { att: Number(edge.attenuationDbm.toFixed(2)) }
      : {}),
    ...(ownerUserId && isUuid(ownerUserId) ? { ws: ownerUserId } : {}),
  };
  if (!meta.lbl && !meta.sp && meta.att === undefined && !meta.ws) return base;
  return `${base} [r:${JSON.stringify(meta)}]`;
}

function decodeRouteCableType(raw?: string | null): {
  cableType?: string;
  meta: EncodedRouteMeta;
} {
  const text = String(raw || '').trim();
  const match = text.match(/^(.*?)\s*\[r:(\{.*?\})\]\s*$/s);
  if (!match) {
    return {
      ...(text ? { cableType: text } : {}),
      meta: {},
    };
  }
  const cableType = match[1].trim();
  let meta: EncodedRouteMeta = {};
  try {
    const parsed = JSON.parse(match[2]) as EncodedRouteMeta;
    if (parsed && typeof parsed === 'object') meta = parsed;
  } catch {
    meta = {};
  }
  return {
    ...(cableType ? { cableType } : {}),
    meta,
  };
}

function isGpsRangeCoord(lat?: number | null, lng?: number | null): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat === 0 && lng === 0) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export async function fetchTopologyFromSupabaseTables(
  customers: Customer[] = [],
  ownerUserId?: string
): Promise<NetworkTopology | null> {
  const scopedOwnerId = String(ownerUserId || '').trim();
  // Strictly refuse unscoped reads so nodes from other workspaces can never leak
  if (!isUuid(scopedOwnerId)) {
    return null;
  }

  let usedUserIdColumn = true;
  let [nodesRes, routesRes] = await Promise.all([
    supabase
      .from('topology_nodes')
      .select('*')
      .eq('user_id', scopedOwnerId)
      .order('created_at', { ascending: true }),
    supabase
      .from('topology_routes')
      .select('*')
      .eq('user_id', scopedOwnerId)
      .order('created_at', { ascending: true }),
  ]);

  if (
    isMissingUserIdColumnError(nodesRes.error) ||
    isMissingUserIdColumnError(routesRes.error)
  ) {
    usedUserIdColumn = false;
    [nodesRes, routesRes] = await Promise.all([
      supabase.from('topology_nodes').select('*').order('created_at', { ascending: true }),
      supabase.from('topology_routes').select('*').order('created_at', { ascending: true }),
    ]);
  }

  if (nodesRes.error) {
    throw new Error(nodesRes.error.message);
  }
  if (routesRes.error) {
    throw new Error(routesRes.error.message);
  }

  const rawNodeRows = (nodesRes.data || []) as SupabaseTopologyNodeRow[];
  const rawRouteRows = (routesRes.data || []) as SupabaseTopologyRouteRow[];
  // Enforce workspace ownership in JS as defense-in-depth (and mandatory when user_id column is absent)
  const nodeRows = rawNodeRows.filter((row) => {
    if (row.user_id && row.user_id !== scopedOwnerId) return false;
    const { meta } = decodeTopologyNodeNotes(row.notes);
    if (usedUserIdColumn) {
      return !meta.ws || meta.ws === scopedOwnerId;
    }
    return meta.ws === scopedOwnerId;
  });
  const routeRows = rawRouteRows.filter((row) => {
    if (row.user_id && row.user_id !== scopedOwnerId) return false;
    const { meta } = decodeRouteCableType(row.cable_type);
    if (usedUserIdColumn) {
      return !meta.ws || meta.ws === scopedOwnerId;
    }
    return meta.ws === scopedOwnerId;
  });
  if (nodeRows.length === 0) {
    return null;
  }

  const custByUuid = new Map<string, Customer>();
  for (const c of customers) {
    if (c.supabaseId) custByUuid.set(c.supabaseId, c);
  }

  let detectedOrientation: 'horizontal' | 'vertical' = 'horizontal';
  let latestUpdatedAt = '';
  const nodes: TopologyNode[] = [];
  const nodeIdSet = new Set<string>();
  const childPortLabelByNodeId = new Map<string, string>();
  const fallbackParentByNodeId = new Map<string, string>();

  for (const row of nodeRows) {
    const rawType = String(row.node_type || '').trim() as TopologyNodeType;
    const { notes, meta } = decodeTopologyNodeNotes(row.notes);
    const type: TopologyNodeType =
      meta.nt && VALID_TOPOLOGY_NODE_TYPES.has(meta.nt)
        ? meta.nt
        : VALID_TOPOLOGY_NODE_TYPES.has(rawType)
        ? rawType
        : 'ont';
    if (meta.ori === 'vertical' || meta.ori === 'horizontal') {
      detectedOrientation = meta.ori;
    }
    if (row.updated_at && row.updated_at > latestUpdatedAt) {
      latestUpdatedAt = row.updated_at;
    }

    const rowLat = typeof row.lat === 'number' && Number.isFinite(row.lat) ? row.lat : null;
    const rowLng = typeof row.lng === 'number' && Number.isFinite(row.lng) ? row.lng : null;

    const gpsLat =
      typeof meta.lat === 'number' && Number.isFinite(meta.lat)
        ? meta.lat
        : isGpsRangeCoord(rowLat, rowLng) && meta.x === undefined
        ? rowLat
        : undefined;
    const gpsLng =
      typeof meta.lng === 'number' && Number.isFinite(meta.lng)
        ? meta.lng
        : isGpsRangeCoord(rowLat, rowLng) && meta.y === undefined
        ? rowLng
        : undefined;

    const x =
      typeof meta.x === 'number' && Number.isFinite(meta.x)
        ? Math.round(meta.x)
        : rowLng !== null && !isGpsRangeCoord(rowLat, rowLng)
        ? Math.round(rowLng)
        : 120;
    const y =
      typeof meta.y === 'number' && Number.isFinite(meta.y)
        ? Math.round(meta.y)
        : rowLat !== null && !isGpsRangeCoord(rowLat, rowLng)
        ? Math.round(rowLat)
        : 120;

    const matchedCust = row.customer_id ? custByUuid.get(row.customer_id) : undefined;
    const linkedCustomerId = meta.cid || matchedCust?.id || row.customer_id || undefined;
    const manualStatus: TopologyNode['manualStatus'] =
      meta.man === 'online' || meta.man === 'offline' || meta.man === 'los'
        ? meta.man
        : row.status === 'manual_online'
        ? 'online'
        : row.status === 'manual_offline'
        ? 'offline'
        : row.status === 'manual_los'
        ? 'los'
        : undefined;

    nodeIdSet.add(row.id);
    if (row.port_label) childPortLabelByNodeId.set(row.id, row.port_label);
    if (row.parent_id) fallbackParentByNodeId.set(row.id, row.parent_id);

    nodes.push({
      id: row.id,
      type,
      label: row.name || type.toUpperCase(),
      ...(meta.sub ? { subtitle: meta.sub } : {}),
      x,
      y,
      ...(typeof gpsLat === 'number' && typeof gpsLng === 'number'
        ? { lat: gpsLat, lng: gpsLng }
        : {}),
      ...(meta.rid ? { linkedRouterId: meta.rid } : {}),
      ...(meta.oid ? { linkedOltId: meta.oid } : {}),
      ...(linkedCustomerId ? { linkedCustomerId } : {}),
      ...(meta.ont ? { linkedOntId: meta.ont } : {}),
      ...(row.pppoe_username ? { pppoeUsername: row.pppoe_username } : {}),
      ...(row.ip_address ? { ipAddress: row.ip_address } : {}),
      ...(meta.pon ? { ponPort: meta.pon } : {}),
      ...(typeof meta.spl === 'number' && meta.spl > 0 ? { splitterPorts: meta.spl } : {}),
      ...(typeof row.rx_power === 'number' && Number.isFinite(row.rx_power)
        ? { attenuationDbm: Number(row.rx_power) }
        : {}),
      ...(meta.up ? { uplinkInfo: meta.up } : {}),
      ...(manualStatus ? { manualStatus } : {}),
      ...(notes ? { notes } : {}),
    });
  }

  const edges: TopologyEdge[] = [];
  const edgePairSet = new Set<string>();
  for (const r of routeRows) {
    if (!nodeIdSet.has(r.from_node_id) || !nodeIdSet.has(r.to_node_id)) continue;
    if (r.from_node_id === r.to_node_id) continue;
    if (r.updated_at && r.updated_at > latestUpdatedAt) {
      latestUpdatedAt = r.updated_at;
    }
    const { cableType, meta } = decodeRouteCableType(r.cable_type);
    const waypoints = normalizeWaypoints(r.waypoints);
    const childLabel = childPortLabelByNodeId.get(r.to_node_id);
    const label = meta.lbl || childLabel || undefined;
    edgePairSet.add(`${r.from_node_id}->${r.to_node_id}`);
    edges.push({
      id: r.id,
      sourceId: r.from_node_id,
      targetId: r.to_node_id,
      ...(label ? { label } : {}),
      ...(typeof meta.sp === 'number' && meta.sp > 0 ? { sourcePort: meta.sp } : {}),
      ...(typeof meta.att === 'number' ? { attenuationDbm: meta.att } : {}),
      ...(cableType ? { cableType } : {}),
      ...(waypoints ? { waypoints } : {}),
    });
  }

  // Synthesize missing edge if parent_id exists without an explicit topology_routes row
  for (const [childId, parentId] of fallbackParentByNodeId.entries()) {
    if (!nodeIdSet.has(parentId) || parentId === childId) continue;
    if (edgePairSet.has(`${parentId}->${childId}`)) continue;
    const childLabel = childPortLabelByNodeId.get(childId);
    edges.push({
      id: deterministicUuidFromSeed(`edge:${parentId}:${childId}`),
      sourceId: parentId,
      targetId: childId,
      ...(childLabel ? { label: childLabel } : {}),
    });
  }

  return normalizeNetworkTopology({
    nodes,
    edges,
    orientation: detectedOrientation,
    updatedAt: latestUpdatedAt || new Date().toISOString(),
  }) || null;
}

export async function saveTopologyToSupabaseTables(
  topology: NetworkTopology,
  opts?: {
    ownerUserId?: string;
    customers?: Customer[];
    nodeStatuses?: Record<string, { status: string; rxPowerDbm?: number | null }>;
    allowEmptyClear?: boolean;
  }
): Promise<NetworkTopology> {
  const scopedOwnerId = String(opts?.ownerUserId || '').trim();
  if (!isUuid(scopedOwnerId)) {
    throw new Error(
      'ID workspace aktif belum valid (UUID diperlukan). Penyimpanan/reset topologi dibatalkan demi keamanan data lintas akun.'
    );
  }

  const normalizedInput = normalizeNetworkTopology(topology) || {
    nodes: [],
    edges: [],
    orientation: 'horizontal',
  };
  const canonical = ensureTopologyUuids(normalizedInput);

  if (canonical.nodes.length === 0 && !opts?.allowEmptyClear) {
    return canonical;
  }

  const customerUuidByAnyId = new Map<string, string>();
  const customerByAnyId = new Map<string, Customer>();
  for (const c of opts?.customers || []) {
    customerByAnyId.set(c.id, c);
    if (c.supabaseId) {
      customerByAnyId.set(c.supabaseId, c);
      if (isUuid(c.supabaseId)) {
        customerUuidByAnyId.set(c.id, c.supabaseId);
        customerUuidByAnyId.set(c.supabaseId, c.supabaseId);
      }
    } else if (isUuid(c.id)) {
      customerUuidByAnyId.set(c.id, c.id);
    }
  }

  const incomingEdgeByTarget = new Map<string, TopologyEdge>();
  for (const e of canonical.edges) {
    if (!incomingEdgeByTarget.has(e.targetId)) {
      incomingEdgeByTarget.set(e.targetId, e);
    }
  }

  const nowIso = new Date().toISOString();

  const normalizeDbStatus = (rawStatus: string, strictBasic: boolean): string => {
    const clean = rawStatus.replace(/^manual_/, '').toLowerCase();
    if (!strictBasic) return rawStatus;
    if (clean === 'online' || clean === 'warning') return clean === 'warning' ? 'online' : 'online';
    return 'offline';
  };

  // Detect whether tables support user_id column and fetch ONLY this workspace's existing IDs
  let hasUserIdColumn = true;
  let [existingNodesRes, existingRoutesRes] = await Promise.all([
    supabase.from('topology_nodes').select('id, notes').eq('user_id', scopedOwnerId),
    supabase.from('topology_routes').select('id, cable_type').eq('user_id', scopedOwnerId),
  ]);

  if (
    isMissingUserIdColumnError(existingNodesRes.error) ||
    isMissingUserIdColumnError(existingRoutesRes.error)
  ) {
    hasUserIdColumn = false;
    [existingNodesRes, existingRoutesRes] = await Promise.all([
      supabase.from('topology_nodes').select('id, notes'),
      supabase.from('topology_routes').select('id, cable_type'),
    ]);
  }
  if (existingNodesRes.error) {
    throw new Error(formatSupabaseTopoError('Baca topology_nodes', existingNodesRes.error));
  }
  if (existingRoutesRes.error) {
    throw new Error(formatSupabaseTopoError('Baca topology_routes', existingRoutesRes.error));
  }

  // Strictly identify ONLY rows belonging to this workspace (never delete other tenants' rows on Reset / Auto Map)
  const ownedExistingNodeIds = new Set<string>();
  for (const r of (existingNodesRes.data || []) as Array<{ id: string; notes?: string | null }>) {
    const { meta } = decodeTopologyNodeNotes(r.notes);
    if (hasUserIdColumn) {
      if (!meta.ws || meta.ws === scopedOwnerId) ownedExistingNodeIds.add(r.id);
    } else if (meta.ws === scopedOwnerId) {
      ownedExistingNodeIds.add(r.id);
    }
  }
  const ownedExistingRouteIds = new Set<string>();
  for (const r of (existingRoutesRes.data || []) as Array<{ id: string; cable_type?: string | null }>) {
    const { meta } = decodeRouteCableType(r.cable_type);
    if (hasUserIdColumn) {
      if (!meta.ws || meta.ws === scopedOwnerId) ownedExistingRouteIds.add(r.id);
    } else if (meta.ws === scopedOwnerId) {
      ownedExistingRouteIds.add(r.id);
    }
  }

  const nextNodeIdSet = new Set(canonical.nodes.map((n) => n.id));
  const nextRouteIdSet = new Set(canonical.edges.map((e) => e.id));
  const deletedRouteIds = Array.from(ownedExistingRouteIds).filter((id) => !nextRouteIdSet.has(id));
  const deletedNodeIds = Array.from(ownedExistingNodeIds).filter((id) => !nextNodeIdSet.has(id));

  // Step 1: Delete removed routes owned by THIS workspace first (and any routes referencing deleted owned nodes) for FK safety
  if (deletedRouteIds.length > 0) {
    let q = supabase.from('topology_routes').delete().in('id', deletedRouteIds);
    if (hasUserIdColumn) q = q.eq('user_id', scopedOwnerId);
    const { error: delRouteErr } = await q;
    if (delRouteErr) {
      throw new Error(formatSupabaseTopoError('Hapus topology_routes', delRouteErr));
    }
  }
  if (deletedNodeIds.length > 0) {
    let qFrom = supabase.from('topology_routes').delete().in('from_node_id', deletedNodeIds);
    if (hasUserIdColumn) qFrom = qFrom.eq('user_id', scopedOwnerId);
    const { error: delFromErr } = await qFrom;
    if (delFromErr) {
      throw new Error(formatSupabaseTopoError('Hapus jalur asal node', delFromErr));
    }
    let qTo = supabase.from('topology_routes').delete().in('to_node_id', deletedNodeIds);
    if (hasUserIdColumn) qTo = qTo.eq('user_id', scopedOwnerId);
    const { error: delToErr } = await qTo;
    if (delToErr) {
      throw new Error(formatSupabaseTopoError('Hapus jalur tujuan node', delToErr));
    }
  }

  const buildNodeRows = (options: {
    zeroLatLng: boolean;
    dropCustomerId: boolean;
    fallbackTypeAndStatus: boolean;
    includeUserId: boolean;
  }): Array<Record<string, unknown>> =>
    canonical.nodes.map((n, index) => {
      const incoming = incomingEdgeByTarget.get(n.id);
      const linkedCust = n.linkedCustomerId
        ? customerByAnyId.get(n.linkedCustomerId)
        : undefined;
      const resolvedCustUuid = options.dropCustomerId
        ? null
        : n.linkedCustomerId
        ? customerUuidByAnyId.get(n.linkedCustomerId) ||
          (isUuid(n.linkedCustomerId) ? n.linkedCustomerId : null)
        : null;
      const resolvedStat = opts?.nodeStatuses?.[n.id];
      const hasGps = isGpsRangeCoord(n.lat, n.lng);
      const latVal = hasGps ? Number(n.lat!.toFixed(6)) : options.zeroLatLng ? 0 : null;
      const lngVal = hasGps ? Number(n.lng!.toFixed(6)) : options.zeroLatLng ? 0 : null;

      const rawStatusStr =
        n.manualStatus && n.manualStatus !== 'auto'
          ? `manual_${n.manualStatus}`
          : resolvedStat?.status || 'online';

      const statusStr = normalizeDbStatus(rawStatusStr, options.fallbackTypeAndStatus);

      const safeNodeType =
        options.fallbackTypeAndStatus && n.type === 'joint_box' ? 'odp' : n.type;

      const rawRx =
        typeof resolvedStat?.rxPowerDbm === 'number' && !Number.isNaN(resolvedStat.rxPowerDbm)
          ? Number(resolvedStat.rxPowerDbm.toFixed(2))
          : typeof n.attenuationDbm === 'number' && !Number.isNaN(n.attenuationDbm)
          ? Number(n.attenuationDbm.toFixed(2))
          : null;
      const rxPowerVal =
        rawRx !== null && Number.isFinite(rawRx)
          ? Math.max(-99.99, Math.min(99.99, rawRx))
          : null;

      return {
        id: n.id,
        ...(options.includeUserId ? { user_id: scopedOwnerId } : {}),
        node_type: safeNodeType,
        name: (n.label || safeNodeType.toUpperCase()).slice(0, 180),
        lat: latVal,
        lng: lngVal,
        parent_id: incoming?.sourceId || null,
        port_label:
          incoming?.label ||
          (incoming?.sourcePort ? `Port ${incoming.sourcePort}` : n.ponPort || null),
        rx_power: rxPowerVal,
        status: statusStr,
        notes: encodeTopologyNodeNotes(
          n,
          index === 0 ? canonical.orientation || 'horizontal' : undefined,
          scopedOwnerId
        ),
        customer_id: resolvedCustUuid,
        pppoe_username: n.pppoeUsername || linkedCust?.pppoeUsername || null,
        ip_address: n.ipAddress || linkedCust?.lastIpAddress || linkedCust?.remoteAddress || null,
        updated_at: nowIso,
      };
    });

  // Step 2: Upsert nodes with progressive schema fallback (NOT NULL, FK customer_id, CHECK node_type/status, optional user_id)
  const buildOpts = {
    zeroLatLng: false,
    dropCustomerId: false,
    fallbackTypeAndStatus: false,
    includeUserId: hasUserIdColumn,
  };
  let rowsToUpsert = buildNodeRows(buildOpts);

  if (rowsToUpsert.length > 0) {
    let upNodeErr: { code?: string; message?: string; details?: string; hint?: string } | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      rowsToUpsert = buildNodeRows(buildOpts);
      const basePass = rowsToUpsert.map((row) => ({ ...row, parent_id: null }));
      const res = await supabase
        .from('topology_nodes')
        .upsert(basePass, { onConflict: 'id' });
      upNodeErr = res.error;
      if (!upNodeErr) break;

      const msgLower = `${upNodeErr.message || ''} ${upNodeErr.details || ''}`.toLowerCase();
      let adjusted = false;
      if (isMissingUserIdColumnError(upNodeErr) && buildOpts.includeUserId) {
        buildOpts.includeUserId = false;
        hasUserIdColumn = false;
        adjusted = true;
      }
      if (
        (upNodeErr.code === '23502' || msgLower.includes('null value')) &&
        (msgLower.includes('lat') || msgLower.includes('lng')) &&
        !buildOpts.zeroLatLng
      ) {
        buildOpts.zeroLatLng = true;
        adjusted = true;
      }
      if (
        (upNodeErr.code === '23503' || msgLower.includes('foreign key')) &&
        msgLower.includes('customer') &&
        !buildOpts.dropCustomerId
      ) {
        buildOpts.dropCustomerId = true;
        adjusted = true;
      }
      if (
        (upNodeErr.code === '23514' ||
          upNodeErr.code === '22003' ||
          msgLower.includes('check constraint') ||
          msgLower.includes('overflow')) &&
        !buildOpts.fallbackTypeAndStatus
      ) {
        buildOpts.fallbackTypeAndStatus = true;
        adjusted = true;
      } else if (
        (upNodeErr.code === '23514' || msgLower.includes('check constraint')) &&
        !buildOpts.zeroLatLng
      ) {
        buildOpts.zeroLatLng = true;
        adjusted = true;
      }
      if (!adjusted) break;
    }

    if (upNodeErr) {
      throw new Error(formatSupabaseTopoError('Simpan topology_nodes', upNodeErr));
    }

    // Apply parent_id links now that all active nodes exist in DB
    const parentRows = rowsToUpsert.filter((r) => r.parent_id !== null);
    if (parentRows.length > 0) {
      const { error: parentErr } = await supabase
        .from('topology_nodes')
        .upsert(parentRows, { onConflict: 'id' });
      if (parentErr) {
        throw new Error(formatSupabaseTopoError('Simpan relasi parent_id', parentErr));
      }
    }
  }

  // Step 3: Upsert routes with waypoints (with fallback status if check constraint rejects 'fault'/'active')
  if (canonical.edges.length > 0) {
    const buildRouteRows = (basicStatus: boolean, includeUserId: boolean) =>
      canonical.edges.map((e) => {
        const dstHealth = opts?.nodeStatuses?.[e.targetId]?.status;
        const srcHealth = opts?.nodeStatuses?.[e.sourceId]?.status;
        const isFault =
          dstHealth === 'offline' ||
          dstHealth === 'los' ||
          dstHealth === 'isolir' ||
          srcHealth === 'offline' ||
          srcHealth === 'los';
        const isWarn = dstHealth === 'warning' || srcHealth === 'warning';
        const routeStatus = basicStatus
          ? isFault
            ? 'offline'
            : 'online'
          : isFault
          ? 'fault'
          : isWarn
          ? 'warning'
          : 'active';
        return {
          id: e.id,
          ...(includeUserId ? { user_id: scopedOwnerId } : {}),
          from_node_id: e.sourceId,
          to_node_id: e.targetId,
          waypoints: (e.waypoints || []).map((wp) => ({
            x: Math.round(wp.x),
            y: Math.round(wp.y),
            ...(typeof wp.lat === 'number' && typeof wp.lng === 'number'
              ? { lat: Number(wp.lat.toFixed(6)), lng: Number(wp.lng.toFixed(6)) }
              : {}),
          })),
          status: routeStatus,
          cable_type: encodeRouteCableType(e, scopedOwnerId),
          updated_at: nowIso,
        };
      });

    let routeIncludeUserId = hasUserIdColumn;
    let routeBasicStatus = false;
    let { error: upRouteErr } = await supabase
      .from('topology_routes')
      .upsert(buildRouteRows(routeBasicStatus, routeIncludeUserId), { onConflict: 'id' });
    if (upRouteErr && isMissingUserIdColumnError(upRouteErr) && routeIncludeUserId) {
      routeIncludeUserId = false;
      ({ error: upRouteErr } = await supabase
        .from('topology_routes')
        .upsert(buildRouteRows(routeBasicStatus, routeIncludeUserId), { onConflict: 'id' }));
    }
    if (
      upRouteErr &&
      (upRouteErr.code === '23514' ||
        (upRouteErr.message || '').toLowerCase().includes('check constraint'))
    ) {
      routeBasicStatus = true;
      ({ error: upRouteErr } = await supabase
        .from('topology_routes')
        .upsert(buildRouteRows(routeBasicStatus, routeIncludeUserId), { onConflict: 'id' }));
    }
    if (upRouteErr) {
      throw new Error(formatSupabaseTopoError('Simpan topology_routes', upRouteErr));
    }
  }

  // Step 4: Clear self-referencing parent_id on deleted owned nodes & remaining references BEFORE deleting nodes
  if (deletedNodeIds.length > 0) {
    let qClearSelf = supabase
      .from('topology_nodes')
      .update({ parent_id: null })
      .in('id', deletedNodeIds);
    if (hasUserIdColumn) qClearSelf = qClearSelf.eq('user_id', scopedOwnerId);
    const { error: clearSelfParentErr } = await qClearSelf;
    if (clearSelfParentErr) {
      throw new Error(formatSupabaseTopoError('Lepas parent_id node dihapus', clearSelfParentErr));
    }

    let qClearRef = supabase
      .from('topology_nodes')
      .update({ parent_id: null })
      .in('parent_id', deletedNodeIds);
    if (hasUserIdColumn) qClearRef = qClearRef.eq('user_id', scopedOwnerId);
    const { error: clearRefParentErr } = await qClearRef;
    if (clearRefParentErr) {
      throw new Error(formatSupabaseTopoError('Lepas referensi parent_id', clearRefParentErr));
    }

    let qDelNodes = supabase
      .from('topology_nodes')
      .delete()
      .in('id', deletedNodeIds);
    if (hasUserIdColumn) qDelNodes = qDelNodes.eq('user_id', scopedOwnerId);
    const { error: delNodeErr } = await qDelNodes;
    if (delNodeErr) {
      throw new Error(formatSupabaseTopoError('Hapus topology_nodes', delNodeErr));
    }
  }

  return canonical;
}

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
  missingCodeIds?: string[];
}

const FROZEN_CODES_STORAGE_PREFIX = 'barokah_frozen_customer_codes_v1_';

export function parseBrkCodeNumber(code?: string | null): number {
  const m = String(code || '').trim().match(/^BRK-(\d+)$/i);
  if (!m) return 0;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function parseMaxBrkCodeNumber(codes: Iterable<string | undefined | null>): number {
  let maxNum = 0;
  for (const code of codes) {
    const n = parseBrkCodeNumber(code);
    if (n > maxNum) maxNum = n;
  }
  return maxNum;
}

export function readFrozenCustomerCodes(workspaceId?: string | null): Record<string, string> {
  if (!workspaceId || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${FROZEN_CODES_STORAGE_PREFIX}${workspaceId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (k && typeof v === 'string' && v.trim()) {
        out[k] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveFrozenCustomerCodes(
  workspaceId: string | null | undefined,
  codes: Record<string, string>
): void {
  if (!workspaceId || typeof window === 'undefined') return;
  try {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(codes)) {
      if (k && typeof v === 'string' && v.trim()) {
        clean[k] = v.trim();
      }
    }
    window.localStorage.setItem(`${FROZEN_CODES_STORAGE_PREFIX}${workspaceId}`, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}

export function rememberFrozenCustomerCode(
  workspaceId: string | null | undefined,
  supabaseId: string | null | undefined,
  code: string | null | undefined
): void {
  const cleanCode = String(code || '').trim();
  if (!workspaceId || !supabaseId || !cleanCode) return;
  const current = readFrozenCustomerCodes(workspaceId);
  if (current[supabaseId] === cleanCode) return;
  current[supabaseId] = cleanCode;
  saveFrozenCustomerCodes(workspaceId, current);
}

function normalizeDateColumn(raw?: string | null): string | undefined {
  const clean = String(raw || '').trim();
  if (!clean) return undefined;
  const m = clean.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : undefined;
}

const OPTIONAL_CUSTOMER_COLS = [
  'first_billing_date',
  'installation_date',
  'installation_fee',
  'activation_status',
  'previous_profile',
] as const;

function getMissingOptionalCustomerCol(
  err: { message?: string; code?: string } | null | undefined
): (typeof OPTIONAL_CUSTOMER_COLS)[number] | null {
  if (!err) return null;
  const msg = String(err.message || '').toLowerCase();
  const code = String(err.code || '').toLowerCase();
  const isMissingSchemaErr =
    msg.includes('column') || msg.includes('schema cache') || code === '42703' || code === 'pgrst204';
  if (!isMissingSchemaErr) return null;
  for (const col of OPTIONAL_CUSTOMER_COLS) {
    if (msg.includes(col)) return col;
  }
  return null;
}

async function fetchSupabaseCustomersQuery(userId: string) {
  let activeCols: string[] = [...OPTIONAL_CUSTOMER_COLS];
  for (let attempt = 0; attempt <= OPTIONAL_CUSTOMER_COLS.length; attempt += 1) {
    const selectStr = ['id', 'user_id', 'name', 'address', 'phone', 'package_name', 'monthly_fee', 'status', ...activeCols, 'created_at'].join(',');
    const res = await supabase
      .from('customers')
      .select(selectStr)
      .eq('user_id', userId)
      .order('created_at', { ascending: true });
    if (!res.error) return res;
    const missingCol = getMissingOptionalCustomerCol(res.error);
    if (!missingCol || !activeCols.includes(missingCol)) {
      // Fallback: if generic schema mismatch occurs on optional cols, try bare core columns once
      if (attempt === 0 && activeCols.length > 0 && (String(res.error.code || '') === '42703' || String(res.error.code || '') === 'PGRST204')) {
        activeCols = [];
        continue;
      }
      return res;
    }
    activeCols = activeCols.filter((c) => c !== missingCol);
  }
  return supabase
    .from('customers')
    .select('id,user_id,name,address,phone,package_name,monthly_fee,status,created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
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
  opts?: {
    refreshUserMeta?: boolean;
    protectedCodes?: Record<string, string>;
    targetOwnerUserId?: string;
    isSubordinateRead?: boolean;
    subordinateRoleUser?: AuthUser;
  }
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

  const isSubordinateRead = Boolean(opts?.isSubordinateRead);
  const queryOwnerUserId =
    opts?.targetOwnerUserId && isUuid(opts.targetOwnerUserId)
      ? opts.targetOwnerUserId.trim()
      : effectiveUser.id;

  let [custRes, invRes, txRes, logRes] = await fetchSupabaseWorkspaceTables(queryOwnerUserId);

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
    const retryOwnerId =
      opts?.targetOwnerUserId && isUuid(opts.targetOwnerUserId)
        ? opts.targetOwnerUserId.trim()
        : effectiveUser.id;
    [custRes, invRes, txRes, logRes] = await fetchSupabaseWorkspaceTables(retryOwnerId);
  }

  if (custRes.error) throw new Error(custRes.error.message);
  if (invRes.error) throw new Error(invRes.error.message);
  if (txRes.error) throw new Error(txRes.error.message);
  if (logRes.error) throw new Error(logRes.error.message);

  const userId = queryOwnerUserId;
  const userMeta = isSubordinateRead
    ? {}
    : ((effectiveUser.user_metadata || {}) as Record<string, unknown>);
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
  mergedProfile.logoUrl = sanitizeTenantLogoUrl(mergedProfile.logoUrl);
  if (mergedProfile.businessName !== undefined) {
    mergedProfile.businessName = sanitizeTenantBrandName(mergedProfile.businessName);
  }
  if (mergedProfile.waBrandName !== undefined) {
    mergedProfile.waBrandName = sanitizeTenantBrandName(mergedProfile.waBrandName);
  }
  if (
    !mergedProfile.qrisUrl &&
    localMedia.qrisUrl &&
    /^https?:\/\//i.test(localMedia.qrisUrl.trim())
  ) {
    mergedProfile.qrisUrl = localMedia.qrisUrl.trim();
  }

  const extrasMap = (savedWorkspaceMeta.customerExtras || {}) as Record<string, unknown>;
  const customerRows = (custRes.data || []) as SupabaseCustomerRow[];
  const frozenMap = readFrozenCustomerCodes(userId);
  const nextFrozenFromExplicit: Record<string, string> = { ...frozenMap };
  const uuidToCustomer = new Map<string, Customer>();

  // Preserve explicit stored customer codes verbatim (extra.code first, then local frozen snapshot).
  // Never auto-generate BRK-xxx or re-number existing/duplicate codes during load/refresh/Realtime.
  const resolvedCodeByUuid = new Map<string, string>();
  const missingCodeIds: string[] = [];

  const protectedCodes = opts?.protectedCodes || {};
  for (const row of customerRows) {
    const protectedCode = protectedCodes[row.id]?.trim();
    const extra = decodeCustomerExtraMeta(extrasMap[row.id]);
    const explicitCode = extra.code?.trim();
    const frozenCode = frozenMap[row.id]?.trim();
    if (protectedCode && protectedCode !== row.id) {
      resolvedCodeByUuid.set(row.id, protectedCode);
      nextFrozenFromExplicit[row.id] = protectedCode;
    } else if (explicitCode) {
      resolvedCodeByUuid.set(row.id, explicitCode);
      nextFrozenFromExplicit[row.id] = explicitCode;
    } else if (frozenCode && frozenCode !== row.id) {
      resolvedCodeByUuid.set(row.id, frozenCode);
      missingCodeIds.push(row.id);
    } else {
      resolvedCodeByUuid.set(row.id, row.id);
      missingCodeIds.push(row.id);
    }
  }
  saveFrozenCustomerCodes(userId, nextFrozenFromExplicit);

  const customers: Customer[] = customerRows.map((row) => {
    const extra = decodeCustomerExtraMeta(extrasMap[row.id]);
    const code = resolvedCodeByUuid.get(row.id) || row.id;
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
      installationDate: normalizeDateColumn(row.installation_date) || normalizeDateColumn(extra.installationDate),
      installationFee:
        row.installation_fee !== undefined && row.installation_fee !== null
          ? normalizeInstallationFee(row.installation_fee)
          : extra.installationFee !== undefined
          ? normalizeInstallationFee(extra.installationFee)
          : 0,
      activationStatus: row.activation_status
        ? formatActivationStatusLabel(row.activation_status)
        : extra.activationStatus
        ? formatActivationStatusLabel(extra.activationStatus)
        : 'Menunggu',
      pppoeUsername: extra.pppoeUsername,
      pppoeProfile: extra.pppoeProfile,
      previousPppoeProfile: (row.previous_profile || '').trim() || extra.previousPppoeProfile,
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
      connectedDevicesCount: extra.connectedDevicesCount,
      connectedDevicesUpdatedAt: extra.connectedDevicesUpdatedAt,
    };
    uuidToCustomer.set(row.id, c);
    return c;
  });
  customers.sort(compareCustomerCode);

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
  const authUser = opts?.subordinateRoleUser || mapSupabaseUser(effectiveUser);
  const canSeeLoginLogs = !isSubordinateRead && isSuperAdminUser(authUser);
  const activities: ActivityLogEntry[] = logRows
    .map((row) => {
      const parsed = decodeActivityDetails(row.details);
      return {
        id: row.id,
        username: isSubordinateRead ? 'Admin' : authUser.username,
        action: row.action || 'Aktivitas',
        detail: parsed.detail,
        category: parsed.category,
        deviceLabel: parsed.deviceLabel,
        timestamp: row.created_at,
      };
    })
    .filter((entry) => canSeeLoginLogs || (!isLoginActivityEntry(entry) && entry.category !== 'auth'));

  let tableTopology: NetworkTopology | null = null;
  try {
    tableTopology = await fetchTopologyFromSupabaseTables(customers, userId);
  } catch {
    // Non-blocking fallback to workspace_meta.topology if table read is unavailable
    tableTopology = null;
  }

  return {
    customers,
    payments,
    transactions,
    activities,
    meta: {
      ...savedWorkspaceMeta,
      topology: tableTopology || normalizeNetworkTopology(savedWorkspaceMeta.topology),
      profile: mergedProfile,
    },
    missingCodeIds,
  };
}

export async function upsertCustomerToSupabase(
  userId: string,
  customer: Customer,
  opts?: { isEdit?: boolean }
): Promise<string> {
  const existingUuid = isUuid(customer.supabaseId)
    ? customer.supabaseId
    : isUuid(customer.id)
    ? customer.id
    : undefined;

  if (opts?.isEdit && !existingUuid) {
    throw new Error(
      `ID database pelanggan "${customer.name}" tidak ditemukan. Muat ulang data lalu coba Edit lagi.`
    );
  }

  const supabaseId = existingUuid || generateUuid();

  const updateFields: Record<string, unknown> = {
    name: customer.name.trim(),
    address: customer.address.trim(),
    phone: customer.whatsapp.trim(),
    package_name: customer.packageName.trim(),
    monthly_fee: Number(customer.monthlyFee) || 0,
    status: customer.mikrotikStatus || 'Aktif',
    first_billing_date: normalizeDateColumn(customer.firstBillingDate) ?? null,
    installation_date: normalizeDateColumn(customer.installationDate) ?? null,
    installation_fee: normalizeInstallationFee(customer.installationFee),
    activation_status: normalizeActivationStatus(customer.activationStatus),
    previous_profile: (customer.previousPppoeProfile || '').trim() || null,
  };

  const droppedCols = new Set<string>();
  const buildFilteredFields = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(updateFields)) {
      if (!droppedCols.has(k)) out[k] = v;
    }
    return out;
  };

  if (opts?.isEdit && existingUuid) {
    for (let attempt = 0; attempt <= OPTIONAL_CUSTOMER_COLS.length; attempt += 1) {
      const { data, error } = await supabase
        .from('customers')
        .update(buildFilteredFields())
        .eq('id', existingUuid)
        .eq('user_id', userId)
        .select('id');
      if (!error) {
        if (!data || data.length === 0) {
          throw new Error(
            'Baris pelanggan tidak ditemukan di Supabase untuk diperbarui. Muat ulang halaman lalu coba lagi.'
          );
        }
        return existingUuid;
      }
      const missingCol = getMissingOptionalCustomerCol(error);
      if (!missingCol || droppedCols.has(missingCol)) {
        throw new Error(error.message);
      }
      droppedCols.add(missingCol);
    }
    return existingUuid;
  }

  for (let attempt = 0; attempt <= OPTIONAL_CUSTOMER_COLS.length; attempt += 1) {
    const row = {
      id: supabaseId,
      user_id: userId,
      ...buildFilteredFields(),
    };
    const { error } = await supabase.from('customers').upsert(row, { onConflict: 'id' });
    if (!error) {
      return supabaseId;
    }
    const missingCol = getMissingOptionalCustomerCol(error);
    if (!missingCol || droppedCols.has(missingCol)) {
      throw new Error(error.message);
    }
    droppedCols.add(missingCol);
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

  const droppedCols = new Set<string>();
  const buildRows = () =>
    withIds.map((c) => {
      const row: Record<string, unknown> = {
        id: c.supabaseId!,
        user_id: userId,
        name: c.name.trim(),
        address: c.address.trim(),
        phone: c.whatsapp.trim(),
        package_name: c.packageName.trim(),
        monthly_fee: Number(c.monthlyFee) || 0,
        status: c.mikrotikStatus || 'Aktif',
        first_billing_date: normalizeDateColumn(c.firstBillingDate) ?? null,
        installation_date: normalizeDateColumn(c.installationDate) ?? null,
        installation_fee: normalizeInstallationFee(c.installationFee),
        activation_status: normalizeActivationStatus(c.activationStatus),
        previous_profile: (c.previousPppoeProfile || '').trim() || null,
      };
      for (const col of droppedCols) {
        delete row[col];
      }
      return row;
    });

  for (let attempt = 0; attempt <= OPTIONAL_CUSTOMER_COLS.length; attempt += 1) {
    const { error } = await supabase.from('customers').upsert(buildRows(), { onConflict: 'id' });
    if (!error) return withIds;
    const missingCol = getMissingOptionalCustomerCol(error);
    if (!missingCol || droppedCols.has(missingCol)) {
      throw new Error(error.message);
    }
    droppedCols.add(missingCol);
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

const inFlightRecordPayments = new Map<
  string,
  Promise<{ invoiceId: string; transactionId: string; customerUuid: string }>
>();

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
  const period = formatPeriodKey(params.month, params.year);
  const custKey = (params.customer.supabaseId || params.customer.id || '').trim().toLowerCase();
  const inflightKey = `${params.userId}::${custKey}::${period}`;
  const existingInflight = inFlightRecordPayments.get(inflightKey);
  if (existingInflight) {
    return existingInflight;
  }

  const run = async (): Promise<{
    invoiceId: string;
    transactionId: string;
    customerUuid: string;
  }> => {
    const customerUuid = isUuid(params.customer.supabaseId)
      ? params.customer.supabaseId
      : await upsertCustomerToSupabase(params.userId, params.customer);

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

    const safeBy = String(params.confirmedByName || 'Admin').replace(/[|\[\]]/g, '').trim();
    const safeRole = params.collectorRole || 'admin';
    const safeDep = params.depositStatus || (safeRole === 'kasir' ? 'held_kasir' : 'direct_admin');
    const notes = `Pembayaran WiFi ${params.customer.name} (${period}) · Tgl ${params.paidDate} [oleh:${safeBy}|role:${safeRole}|dep:${safeDep}]`;

    // Idempotency: check if a transaction already exists for this invoice and update it instead of inserting a duplicate
    const { data: existingTxRows } = await supabase
      .from('transactions')
      .select('id')
      .eq('user_id', params.userId)
      .eq('invoice_id', invoiceId)
      .order('created_at', { ascending: false })
      .limit(1);

    let transactionId = '';
    if (existingTxRows && existingTxRows.length > 0 && isUuid(existingTxRows[0].id)) {
      transactionId = existingTxRows[0].id;
      const { error: txUpdErr } = await supabase
        .from('transactions')
        .update({
          amount,
          payment_method: params.method,
          notes,
        })
        .eq('user_id', params.userId)
        .eq('id', transactionId);
      if (txUpdErr) {
        throw new Error(txUpdErr.message);
      }
    } else {
      transactionId = generateUuid();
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
    }

    return { invoiceId, transactionId, customerUuid };
  };

  const promise = run().finally(() => {
    inFlightRecordPayments.delete(inflightKey);
  });
  inFlightRecordPayments.set(inflightKey, promise);
  return promise;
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
    topology?: NetworkTopology;
    customers: Customer[];
  }
): Promise<{ savedProfile: Partial<BusinessProfile> }> {
  saveLocalMediaCache(userId, payload.profile.logoUrl, payload.profile.qrisUrl);

  const isHttpImageUrl = (v?: string): boolean =>
    Boolean(v && /^https?:\/\/.+/i.test(v.trim()) && v.trim().length <= 2048);

  const safeProfile: Partial<BusinessProfile> = {
    ...payload.profile,
    logoUrl: isHttpImageUrl(payload.profile.logoUrl)
      ? payload.profile.logoUrl!.trim()
      : payload.profile.logoUrl && payload.profile.logoUrl.length > 1500
      ? ''
      : payload.profile.logoUrl,
    qrisUrl: isHttpImageUrl(payload.profile.qrisUrl)
      ? payload.profile.qrisUrl!.trim()
      : payload.profile.qrisUrl && payload.profile.qrisUrl.length > 1500
      ? ''
      : payload.profile.qrisUrl,
  };

  const customerExtras: Record<string, CustomerExtraMeta> = {};
  for (const c of payload.customers) {
    if (!isUuid(c.supabaseId)) continue;
    customerExtras[c.supabaseId] = {
      code: c.id,
      ...(c.firstBillingDate ? { firstBillingDate: c.firstBillingDate } : {}),
      ...(c.installationDate ? { installationDate: c.installationDate } : {}),
      ...(typeof c.installationFee === 'number' && c.installationFee > 0
        ? { installationFee: normalizeInstallationFee(c.installationFee) }
        : {}),
      ...(c.activationStatus && normalizeActivationStatus(c.activationStatus) !== 'pending'
        ? { activationStatus: formatActivationStatusLabel(c.activationStatus) }
        : {}),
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
      ...(typeof c.connectedDevicesCount === 'number' && c.connectedDevicesCount >= 0
        ? { connectedDevicesCount: Math.floor(c.connectedDevicesCount) }
        : {}),
      ...(c.connectedDevicesUpdatedAt ? { connectedDevicesUpdatedAt: c.connectedDevicesUpdatedAt } : {}),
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
    autoSyncSeconds: normalizeAutoSyncSeconds(o.autoSyncSeconds),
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

  const compactedTopology = compactTopologyForMeta(payload.topology, false);

  const meta: WorkspaceMetaPayload = {
    profile: safeProfile,
    packages: payload.packages.slice(0, 40),
    routers: safeRouters as MikrotikRouter[],
    oltDevices: safeOltDevices as OltDevice[],
    kasirDeposits: (payload.kasirDeposits || []).slice(0, 25),
    expenses: payload.expenses.slice(0, 40),
    tickets: payload.tickets.slice(0, 40),
    remoteDevices: safeRemoteDevices as RemoteOntDevice[],
    ...(compactedTopology ? { topology: compactedTopology } : {}),
    customerExtras,
  };

  // Ensure JWT user_metadata stays strictly within safe Supabase GoTrue limits (<= 7500 chars)
  // while NEVER dropping customer master fields (code, pppoeUsername) or offlineSinceAt before trimming secondary logs.
  if (JSON.stringify(meta).length > 7500) {
    meta.expenses = (meta.expenses || []).slice(0, 12);
    meta.tickets = (meta.tickets || []).slice(0, 12);
    meta.kasirDeposits = (meta.kasirDeposits || []).slice(0, 10);
    meta.remoteDevices = (meta.remoteDevices || []).slice(0, 10);
  }
  if (JSON.stringify(meta).length > 7500) {
    const compactExtras: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(customerExtras)) {
      const entry: Record<string, unknown> = {};
      if (v.code) entry.c = v.code;
      if (v.firstBillingDate) entry.fb = v.firstBillingDate;
      if (v.installationDate) entry.id2 = v.installationDate;
      if (typeof v.installationFee === 'number' && v.installationFee > 0) entry.ife = v.installationFee;
      if (v.activationStatus && v.activationStatus !== 'Menunggu') entry.ast = v.activationStatus;
      if (v.pppoeUsername) entry.u = v.pppoeUsername;
      if (v.pppoeProfile) entry.p = v.pppoeProfile;
      if (v.previousPppoeProfile) entry.pp = v.previousPppoeProfile;
      if (v.localAddress) entry.la = v.localAddress;
      if (v.remoteAddress) entry.ra = v.remoteAddress;
      if (v.routerId) entry.ri = v.routerId;
      if (v.offlineSinceAt) entry.os = v.offlineSinceAt;
      if (v.offlineReason) entry.or = v.offlineReason;
      if (v.lastOnlineAt) entry.lo = v.lastOnlineAt;
      if (v.lastOfflineAt) entry.lf = v.lastOfflineAt;
      if (typeof v.connectedDevicesCount === 'number' && v.connectedDevicesCount >= 0) {
        entry.dc = Math.floor(v.connectedDevicesCount);
      }
      if (v.connectedDevicesUpdatedAt) entry.du = v.connectedDevicesUpdatedAt;
      compactExtras[k] = entry;
    }
    meta.customerExtras = compactExtras as unknown as Record<string, CustomerExtraMeta>;
  }
  if (JSON.stringify(meta).length > 7500) {
    meta.expenses = (meta.expenses || []).slice(0, 4);
    meta.tickets = (meta.tickets || []).slice(0, 4);
    meta.kasirDeposits = (meta.kasirDeposits || []).slice(0, 4);
    meta.remoteDevices = (meta.remoteDevices || []).slice(0, 4);
    if (payload.topology) {
      meta.topology = compactTopologyForMeta(payload.topology, true);
    }
  }
  if (JSON.stringify(meta).length > 7800) {
    // Secondary operational arrays are already stored in /api/rbac/workspace and localStorage;
    // shed them from JWT user_metadata before ever truncating customer identities.
    meta.expenses = [];
    meta.tickets = [];
    meta.kasirDeposits = [];
    meta.remoteDevices = [];
    if (meta.topology && meta.topology.nodes.length > 0) {
      delete meta.topology;
    }
  }
  if (JSON.stringify(meta).length > 8000) {
    const minimalExtras: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(customerExtras)) {
      const entry: Record<string, unknown> = {};
      if (v.code) entry.c = v.code;
      if (v.pppoeUsername) entry.u = v.pppoeUsername;
      if (v.offlineSinceAt) entry.os = v.offlineSinceAt;
      if (v.pppoeProfile) entry.p = v.pppoeProfile;
      if (v.previousPppoeProfile) entry.pp = v.previousPppoeProfile;
      if (v.routerId) entry.ri = v.routerId;
      if (v.remoteAddress) entry.ra = v.remoteAddress;
      if (v.firstBillingDate) entry.fb = v.firstBillingDate;
      if (v.installationDate) entry.id2 = v.installationDate;
      if (typeof v.installationFee === 'number' && v.installationFee > 0) entry.ife = v.installationFee;
      if (v.activationStatus && v.activationStatus !== 'Menunggu') entry.ast = v.activationStatus;
      if (typeof v.connectedDevicesCount === 'number' && v.connectedDevicesCount >= 0) {
        entry.dc = Math.floor(v.connectedDevicesCount);
      }
      if (v.connectedDevicesUpdatedAt) entry.du = v.connectedDevicesUpdatedAt;
      minimalExtras[k] = entry;
    }
    meta.customerExtras = minimalExtras as unknown as Record<string, CustomerExtraMeta>;
  }
  if (JSON.stringify(meta).length > 8000) {
    // Preserve frozen customer code (c) and PPPoE username (u) for ALL customers before trimming anything further.
    const identityExtras: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(customerExtras)) {
      const entry: Record<string, unknown> = {};
      if (v.code) entry.c = v.code;
      if (v.pppoeUsername) entry.u = v.pppoeUsername;
      identityExtras[k] = entry;
    }
    meta.customerExtras = identityExtras as unknown as Record<string, CustomerExtraMeta>;
  }
  if (JSON.stringify(meta).length > 8100) {
    // Last-resort ultra-compact tier: keep customer registration code (c) only so BRK-xxx codes never vanish.
    const codeOnlyExtras: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(customerExtras)) {
      if (v.code) {
        codeOnlyExtras[k] = { c: v.code };
      }
    }
    meta.customerExtras = codeOnlyExtras as unknown as Record<string, CustomerExtraMeta>;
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

  let { data, error } = await supabase.auth.updateUser({
    data: { workspace_meta: meta },
  });
  if (error && isJwtExpiredError(error)) {
    const refreshed = await ensureFreshSupabaseSession(true);
    if (refreshed) {
      ({ data, error } = await supabase.auth.updateUser({
        data: { workspace_meta: meta },
      }));
    }
  }
  if (error) {
    throw new Error(translateSupabaseError(error));
  }
  const confirmedMeta = (
    data?.user?.user_metadata &&
    typeof data.user.user_metadata === 'object' &&
    data.user.user_metadata.workspace_meta &&
    typeof data.user.user_metadata.workspace_meta === 'object'
      ? (data.user.user_metadata.workspace_meta as WorkspaceMetaPayload)
      : undefined
  );
  return {
    savedProfile:
      confirmedMeta?.profile && typeof confirmedMeta.profile === 'object'
        ? confirmedMeta.profile
        : safeProfile,
  };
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
  | 'topology'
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
  options?: {
    listenPostgresChanges?: boolean;
    onActivityInsert?: (entry: ActivityLogEntry) => void;
  }
): () => void {
  const existing = activeRealtimeChannels.get(workspaceId);
  if (existing) {
    activeRealtimeChannels.delete(workspaceId);
    void supabase.removeChannel(existing).catch(() => {});
  }

  let disposed = false;
  let channel: RealtimeChannel = supabase
    .channel(`barokah-sync-${workspaceId}`, {
      config: {
        broadcast: { self: false },
      },
    })
    .on('broadcast', { event: 'workspace_changed' }, (msg) => {
      if (disposed) return;
      const payload = (msg?.payload || {}) as {
        clientId?: string;
        workspaceId?: string;
        kind?: WorkspaceSyncKind;
      };
      if (payload.clientId === REALTIME_CLIENT_ID) return;
      if (payload.workspaceId && payload.workspaceId !== workspaceId) return;
      onRemoteChange(payload.kind);
    });

  if (options?.listenPostgresChanges !== false && isUuid(workspaceId)) {
    const matchesWorkspaceOwner = (payload: { new?: unknown; old?: unknown }) => {
      const nextUid = (payload.new as { user_id?: string | null } | null)?.user_id;
      const oldUid = (payload.old as { user_id?: string | null } | null)?.user_id;
      if (nextUid && nextUid !== workspaceId) return false;
      if (!nextUid && oldUid && oldUid !== workspaceId) return false;
      return true;
    };

    channel = channel
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'topology_nodes',
          filter: `user_id=eq.${workspaceId}`,
        },
        (payload) => {
          if (!disposed && matchesWorkspaceOwner(payload)) onRemoteChange('topology');
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'topology_routes',
          filter: `user_id=eq.${workspaceId}`,
        },
        (payload) => {
          if (!disposed && matchesWorkspaceOwner(payload)) onRemoteChange('topology');
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'customers',
          filter: `user_id=eq.${workspaceId}`,
        },
        () => {
          if (!disposed) onRemoteChange('customer');
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'invoices',
          filter: `user_id=eq.${workspaceId}`,
        },
        () => {
          if (!disposed) onRemoteChange('payment');
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'transactions',
          filter: `user_id=eq.${workspaceId}`,
        },
        () => {
          if (!disposed) onRemoteChange('payment');
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'activity_logs',
          filter: `user_id=eq.${workspaceId}`,
        },
        (payload) => {
          if (disposed) return;
          if (payload.eventType === 'INSERT' && options?.onActivityInsert && payload.new) {
            const row = payload.new as Partial<SupabaseActivityLogRow>;
            if (row.id) {
              const parsed = decodeActivityDetails(row.details);
              options.onActivityInsert({
                id: String(row.id),
                username: 'Cloud',
                action: String(row.action || 'Aktivitas'),
                detail: parsed.detail,
                category: parsed.category,
                deviceLabel: parsed.deviceLabel,
                timestamp: String(row.created_at || new Date().toISOString()),
              });
            }
          }
          onRemoteChange('activity');
        }
      );
  }

  activeRealtimeChannels.set(workspaceId, channel);
  channel.subscribe();

  return () => {
    disposed = true;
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
  version?: number;
  expectedVersion?: number;
  expectedUpdatedAt?: string;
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
  topology?: NetworkTopology;
  activities?: ActivityLogEntry[];
}

export interface SharedWorkspaceResponse {
  workspaceId: string;
  ownerUserId?: string;
  ownerUuidValid?: boolean;
  parentAdminEmail?: string;
  version?: number;
  workspaceEmpty?: boolean;
  emptyReason?: string;
  hydratedFromSupabase?: boolean;
  supabaseCustomerRowCount?: number;
  supabaseCheckError?: string;
  isOwner: boolean;
  pendingMutations: PendingWorkspaceMutationItem[];
  workspace: SharedWorkspaceSnapshot;
}

export class WorkspaceConflictError extends Error {
  readonly status = 409;
  readonly currentVersion?: number;
  readonly currentUpdatedAt?: string;
  constructor(message: string, currentVersion?: number, currentUpdatedAt?: string) {
    super(message);
    this.name = 'WorkspaceConflictError';
    this.currentVersion = currentVersion;
    this.currentUpdatedAt = currentUpdatedAt;
  }
}

let activeTrackedWorkspaceMeta: {
  workspaceId: string;
  version: number;
  updatedAt?: string;
} | null = null;

export function clearTrackedWorkspaceVersion(): void {
  activeTrackedWorkspaceMeta = null;
}

function recordTrackedWorkspaceVersion(
  workspaceId: string | undefined,
  version: unknown,
  updatedAt?: unknown
): void {
  const num = Number(version);
  if (!Number.isInteger(num) || num < 1) return;
  const cleanId = String(workspaceId || activeTrackedWorkspaceMeta?.workspaceId || '').trim();
  activeTrackedWorkspaceMeta = {
    workspaceId: cleanId,
    version: num,
    updatedAt: typeof updatedAt === 'string' && updatedAt.trim() ? updatedAt.trim() : undefined,
  };
}

export async function fetchSharedWorkspaceFromServer(
  token: string,
  opts?: { supabaseAccessToken?: string }
): Promise<SharedWorkspaceResponse> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (
    opts?.supabaseAccessToken &&
    opts.supabaseAccessToken.length <= 4000 &&
    opts.supabaseAccessToken.split('.').length === 3
  ) {
    headers['X-Supabase-Access-Token'] = opts.supabaseAccessToken;
  }
  let res: Response;
  try {
    res = await fetch('/api/rbac/workspace', { headers });
  } catch (netErr) {
    const reason = netErr instanceof Error ? netErr.message : 'Koneksi jaringan terputus';
    throw new Error(`Koneksi jaringan ke server /api/rbac/workspace gagal: ${reason}`);
  }
  const rawText = await res.text().catch(() => '');
  let json: {
    ok?: boolean;
    workspaceId?: string;
    ownerUserId?: string;
    ownerUuidValid?: boolean;
    parentAdminEmail?: string;
    version?: number;
    workspaceEmpty?: boolean;
    emptyReason?: string;
    hydratedFromSupabase?: boolean;
    supabaseCustomerRowCount?: number;
    supabaseCheckError?: string;
    isOwner?: boolean;
    pendingMutations?: PendingWorkspaceMutationItem[];
    workspace?: SharedWorkspaceSnapshot;
    error?: string;
  } = {};
  if (rawText) {
    try {
      json = JSON.parse(rawText);
    } catch {
      throw new Error(
        `Respons server /api/rbac/workspace bukan JSON valid (HTTP ${res.status}): ${rawText.slice(0, 140)}`
      );
    }
  }
  if (!res.ok || !json.ok || !json.workspace) {
    throw new Error(json.error || `Server menolak /api/rbac/workspace (HTTP ${res.status}).`);
  }
  const resolvedVersion =
    typeof json.version === 'number'
      ? json.version
      : typeof json.workspace.version === 'number'
      ? json.workspace.version
      : undefined;
  if (resolvedVersion !== undefined) {
    recordTrackedWorkspaceVersion(json.workspaceId, resolvedVersion, json.workspace.updatedAt);
  }
  return {
    workspaceId: json.workspaceId || '',
    ownerUserId: json.ownerUserId,
    ownerUuidValid: typeof json.ownerUuidValid === 'boolean' ? json.ownerUuidValid : undefined,
    parentAdminEmail: json.parentAdminEmail,
    version: resolvedVersion,
    workspaceEmpty: typeof json.workspaceEmpty === 'boolean' ? json.workspaceEmpty : undefined,
    emptyReason: json.emptyReason,
    hydratedFromSupabase: Boolean(json.hydratedFromSupabase),
    supabaseCustomerRowCount:
      typeof json.supabaseCustomerRowCount === 'number' ? json.supabaseCustomerRowCount : undefined,
    supabaseCheckError: json.supabaseCheckError,
    isOwner: Boolean(json.isOwner),
    pendingMutations: Array.isArray(json.pendingMutations) ? json.pendingMutations : [],
    workspace: json.workspace,
  };
}

export async function pushOwnerWorkspaceToServer(
  token: string,
  workspace: SharedWorkspaceSnapshot
): Promise<{ version?: number; updatedAt?: string }> {
  const expectedVersion =
    typeof workspace.expectedVersion === 'number' && Number.isInteger(workspace.expectedVersion)
      ? workspace.expectedVersion
      : typeof workspace.version === 'number' && Number.isInteger(workspace.version)
      ? workspace.version
      : activeTrackedWorkspaceMeta &&
        (!workspace.id ||
          !activeTrackedWorkspaceMeta.workspaceId ||
          workspace.id === activeTrackedWorkspaceMeta.workspaceId)
      ? activeTrackedWorkspaceMeta.version
      : undefined;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (typeof expectedVersion === 'number' && expectedVersion >= 1) {
    headers['X-Workspace-Version'] = String(expectedVersion);
  }
  const bodyPayload: SharedWorkspaceSnapshot =
    typeof expectedVersion === 'number' && expectedVersion >= 1
      ? { ...workspace, expectedVersion }
      : workspace;

  const res = await fetch('/api/rbac/workspace', {
    method: 'PUT',
    headers,
    body: JSON.stringify(bodyPayload),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    workspaceId?: string;
    version?: number;
    updatedAt?: string;
    currentVersion?: number;
    currentUpdatedAt?: string;
    error?: string;
  };
  if (res.status === 409) {
    throw new WorkspaceConflictError(
      json.error ||
        'Data workspace telah berubah dari perangkat lain. Muat ulang data sebelum menyimpan.',
      json.currentVersion,
      json.currentUpdatedAt
    );
  }
  if (!res.ok) {
    throw new Error(json.error || 'Gagal menyinkronkan workspace ke tim.');
  }
  if (typeof json.version === 'number') {
    recordTrackedWorkspaceVersion(json.workspaceId || workspace.id, json.version, json.updatedAt);
  }
  return { version: json.version, updatedAt: json.updatedAt };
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
    workspaceId?: string;
    workspaceVersion?: number;
    updatedAt?: string;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.deposit) {
    throw new Error(json.error || 'Gagal mengajukan setoran kasir.');
  }
  if (
    typeof json.workspaceVersion === 'number' &&
    (!activeTrackedWorkspaceMeta ||
      !json.workspaceId ||
      !activeTrackedWorkspaceMeta.workspaceId ||
      activeTrackedWorkspaceMeta.workspaceId === json.workspaceId)
  ) {
    recordTrackedWorkspaceVersion(json.workspaceId, json.workspaceVersion, json.updatedAt);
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
    workspaceId?: string;
    workspaceVersion?: number;
    updatedAt?: string;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.deposit) {
    throw new Error(json.error || 'Gagal mengonfirmasi penerimaan setoran.');
  }
  if (
    typeof json.workspaceVersion === 'number' &&
    (!activeTrackedWorkspaceMeta ||
      !json.workspaceId ||
      !activeTrackedWorkspaceMeta.workspaceId ||
      activeTrackedWorkspaceMeta.workspaceId === json.workspaceId)
  ) {
    recordTrackedWorkspaceVersion(json.workspaceId, json.workspaceVersion, json.updatedAt);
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
    workspaceId?: string;
    workspaceVersion?: number;
    updatedAt?: string;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.deposit) {
    throw new Error(json.error || 'Gagal menolak setoran.');
  }
  if (
    typeof json.workspaceVersion === 'number' &&
    (!activeTrackedWorkspaceMeta ||
      !json.workspaceId ||
      !activeTrackedWorkspaceMeta.workspaceId ||
      activeTrackedWorkspaceMeta.workspaceId === json.workspaceId)
  ) {
    recordTrackedWorkspaceVersion(json.workspaceId, json.workspaceVersion, json.updatedAt);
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
    await supabase.from('topology_routes').delete().eq('user_id', userId);
    await supabase.from('topology_nodes').delete().eq('user_id', userId);
  } catch {
    // Non-blocking if topology tables do not exist or lack user_id column
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`${LOCAL_MEDIA_KEY_PREFIX}${userId}`);
      localStorage.removeItem(`${LOCAL_TOPOLOGY_KEY_PREFIX}${userId}`);
      localStorage.removeItem(`${LOCAL_TOPOLOGY_PENDING_PREFIX}${userId}`);
      localStorage.removeItem(`barokahnet_olt_cache_${userId}`);
      localStorage.removeItem(`barokahnet_cust_offline_${userId}`);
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

export async function deleteRemovedCustomersFromSupabase(
  userId: string,
  removedCustomerUuids: string[]
): Promise<void> {
  const validUuids = Array.from(new Set(removedCustomerUuids.filter((id) => isUuid(id))));
  if (!validUuids.length) return;

  const chunkSize = 100;
  for (let i = 0; i < validUuids.length; i += chunkSize) {
    const chunk = validUuids.slice(i, i + chunkSize);
    const { error: txErr } = await supabase
      .from('transactions')
      .delete()
      .eq('user_id', userId)
      .in('customer_id', chunk);
    if (txErr) throw new Error(txErr.message);

    const { error: invErr } = await supabase
      .from('invoices')
      .delete()
      .eq('user_id', userId)
      .in('customer_id', chunk);
    if (invErr) throw new Error(invErr.message);

    const { error: custErr } = await supabase
      .from('customers')
      .delete()
      .eq('user_id', userId)
      .in('id', chunk);
    if (custErr) throw new Error(custErr.message);
  }
}

export const QRIS_STORAGE_BUCKET = 'receipt-assets';

export function isCloudImageUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return /^https?:\/\/.+/i.test(trimmed) && trimmed.length <= 2048;
}

type SupabaseErrorLike = {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
};

export function formatSupabaseErrorDetail(err: SupabaseErrorLike | null | undefined): string {
  if (!err) return 'Error Supabase tidak diketahui.';
  const code = String(err.code || '').trim();
  const message = String(err.message || '').trim() || 'Permintaan ditolak atau gagal.';
  const details = String(err.details || '').trim();
  const hint = String(err.hint || '').trim();
  const parts = [code ? `[${code}] ${message}` : message];
  if (details && details !== 'null') parts.push(details);
  if (hint && hint !== 'null') parts.push(`Hint: ${hint}`);
  return parts.join(' · ');
}

function isMissingReceiptSettingsTableError(err: SupabaseErrorLike | null): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('receipt_settings') &&
      (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('not found')))
  );
}

function isMissingColumnError(
  err: SupabaseErrorLike | null,
  columnName: string
): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    (code === '42703' || code === 'PGRST204' || msg.includes('column') || msg.includes('schema cache')) &&
    msg.includes(columnName.toLowerCase())
  );
}

function formatStorageUploadError(rawMessage: string): string {
  const lower = rawMessage.toLowerCase();
  if (lower.includes('bucket not found') || lower.includes('does not exist')) {
    return `Bucket Supabase Storage "${QRIS_STORAGE_BUCKET}" belum dibuat. Buat bucket "${QRIS_STORAGE_BUCKET}" (Public atau dengan policy SELECT/INSERT/UPDATE untuk user login) di Dashboard Supabase > Storage.`;
  }
  if (
    lower.includes('row-level security') ||
    lower.includes('policy') ||
    lower.includes('unauthorized') ||
    lower.includes('forbidden') ||
    lower.includes('permission')
  ) {
    return `Izin upload ke bucket "${QRIS_STORAGE_BUCKET}" ditolak (RLS policy). Tambahkan policy INSERT/UPDATE/SELECT pada storage.objects untuk bucket "${QRIS_STORAGE_BUCKET}".`;
  }
  if (lower.includes('payload') || lower.includes('size') || lower.includes('too large')) {
    return 'Ukuran file QRIS melebihi batas Supabase Storage. Gunakan gambar JPG/PNG/WEBP di bawah 2 MB.';
  }
  return `Gagal mengupload QRIS ke Supabase Storage: ${rawMessage}`;
}

export async function resolveQrisDisplayUrl(
  urlOrPath?: string | null,
  storagePath?: string | null
): Promise<string> {
  const rawUrl = String(urlOrPath || '').trim();
  const rawPath = String(storagePath || '').trim();

  if (isCloudImageUrl(rawUrl)) {
    return rawUrl;
  }

  const candidatePath =
    rawPath ||
    (rawUrl && !/^data:/i.test(rawUrl) && !/^blob:/i.test(rawUrl) ? rawUrl : '');

  if (candidatePath) {
    try {
      const { data: pubData } = supabase.storage
        .from(QRIS_STORAGE_BUCKET)
        .getPublicUrl(candidatePath);
      const pubUrl = pubData?.publicUrl || '';
      if (pubUrl && isCloudImageUrl(pubUrl)) {
        return pubUrl;
      }
    } catch {
      // Fallback to signed URL below
    }

    try {
      const { data: signedData, error: signedErr } = await supabase.storage
        .from(QRIS_STORAGE_BUCKET)
        .createSignedUrl(candidatePath, 60 * 60 * 24 * 7);
      if (!signedErr && signedData?.signedUrl) {
        return signedData.signedUrl;
      }
    } catch {
      // Ignore signed URL failure
    }
  }

  const dataMatch = rawUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (dataMatch) {
    const mime = dataMatch[1].toLowerCase() === 'jpg' ? 'jpeg' : dataMatch[1].toLowerCase();
    const cleanB64 = dataMatch[2].replace(/\s+/g, '');
    if (cleanB64) return `data:image/${mime};base64,${cleanB64}`;
  }

  if (
    rawUrl.startsWith('/') &&
    !rawUrl.startsWith('//') &&
    rawUrl.length <= 512 &&
    !rawUrl.includes('\\') &&
    !rawUrl.includes('..') &&
    !/\s/.test(rawUrl)
  ) {
    return rawUrl;
  }

  return '';
}

export async function uploadQrisToSupabaseStorage(
  userId: string,
  fileOrBlob: File | Blob,
  contentType: string,
  previousPath?: string
): Promise<
  | { ok: true; url: string; path: string; isSigned: boolean }
  | { ok: false; error: string }
> {
  if (!userId) {
    return { ok: false, error: 'Sesi pengguna tidak valid. Silakan login ulang.' };
  }
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'admin';
  const ext =
    contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
  const path = `qris/${safeUid}/qris-${Date.now()}.${ext}`;

  try {
    const { error: uploadError } = await supabase.storage
      .from(QRIS_STORAGE_BUCKET)
      .upload(path, fileOrBlob, {
        upsert: true,
        contentType: contentType || 'image/png',
        cacheControl: '3600',
      });

    if (uploadError) {
      return {
        ok: false,
        error: formatStorageUploadError(uploadError.message || 'Upload ditolak.'),
      };
    }

    // Prefer public URL if bucket is publicly readable; otherwise create a long-lived signed URL
    let resolvedUrl = '';
    let isSigned = false;
    const { data: pubData } = supabase.storage.from(QRIS_STORAGE_BUCKET).getPublicUrl(path);
    const candidatePublic = pubData?.publicUrl || '';

    if (candidatePublic && isCloudImageUrl(candidatePublic)) {
      let publicAccessible = true;
      try {
        const probe = await fetch(candidatePublic, { method: 'HEAD' });
        if (probe.status === 400 || probe.status === 401 || probe.status === 403 || probe.status === 404) {
          publicAccessible = false;
        }
      } catch {
        // Network/CORS probe inconclusive -> keep public URL unless signed URL succeeds below
      }
      if (publicAccessible) {
        resolvedUrl = candidatePublic;
      }
    }

    if (!resolvedUrl) {
      const { data: signedData, error: signedErr } = await supabase.storage
        .from(QRIS_STORAGE_BUCKET)
        .createSignedUrl(path, 60 * 60 * 24 * 365);
      if (signedErr || !signedData?.signedUrl) {
        return {
          ok: false,
          error:
            signedErr?.message
              ? `File terupload, namun URL akses gagal dibuat: ${signedErr.message}`
              : 'File terupload, namun URL publik/signed QRIS gagal dibuat.',
        };
      }
      resolvedUrl = signedData.signedUrl;
      isSigned = true;
    }

    // Best-effort cleanup of replaced file so Storage stays tidy
    if (previousPath && previousPath.trim() && previousPath.trim() !== path) {
      void supabase.storage
        .from(QRIS_STORAGE_BUCKET)
        .remove([previousPath.trim()])
        .catch(() => {});
    }

    return { ok: true, url: resolvedUrl, path, isSigned };
  } catch (err) {
    return {
      ok: false,
      error: formatStorageUploadError(
        err instanceof Error ? err.message : 'Koneksi ke Supabase Storage gagal.'
      ),
    };
  }
}

export async function deleteQrisFromSupabaseStorage(path?: string | null): Promise<void> {
  const clean = String(path || '').trim();
  if (!clean) return;
  try {
    await supabase.storage.from(QRIS_STORAGE_BUCKET).remove([clean]);
  } catch {
    // Best-effort cleanup
  }
}

export async function loadPublicQrisFromReceiptSettings(
  workspaceId?: string | null
): Promise<{
  qrisUrl: string;
  qrisPath?: string;
  extraBanks?: ExtraBankAccount[];
  extraBanksError?: string;
} | null> {
  const cleanId = String(workspaceId || '').trim();
  if (!isUuid(cleanId)) return null;
  try {
    let extraBanksError: string | undefined;
    const attempt = await supabase
      .from('receipt_settings')
      .select('qris_url, qris_path, extra_banks')
      .eq('user_id', cleanId)
      .maybeSingle();

    let data: unknown = attempt.data;
    let error = attempt.error;

    if (error) {
      const missPath = isMissingColumnError(error, 'qris_path');
      const missExtra = isMissingColumnError(error, 'extra_banks');
      if (missExtra) {
        extraBanksError = formatSupabaseErrorDetail(error);
      }
      if (missPath || missExtra) {
        const cols = ['qris_url'];
        if (!missPath) cols.push('qris_path');
        if (!missExtra) cols.push('extra_banks');
        const retry = await supabase
          .from('receipt_settings')
          .select(cols.join(', '))
          .eq('user_id', cleanId)
          .maybeSingle();
        if (retry.error) {
          if (isMissingColumnError(retry.error, 'extra_banks') && !extraBanksError) {
            extraBanksError = formatSupabaseErrorDetail(retry.error);
          }
          // Final safe fallback for QRIS only
          const finalTry = await supabase
            .from('receipt_settings')
            .select('qris_url')
            .eq('user_id', cleanId)
            .maybeSingle();
          if (finalTry.error || !finalTry.data) return null;
          data = finalTry.data;
          error = null;
        } else {
          data = retry.data;
          error = null;
        }
      } else {
        return null;
      }
    }

    if (!data || typeof data !== 'object') return null;
    const row = data as Record<string, unknown>;
    const rawUrl = typeof row.qris_url === 'string' ? row.qris_url.trim() : '';
    const rawPath = typeof row.qris_path === 'string' ? row.qris_path.trim() : '';
    const resolved = await resolveQrisDisplayUrl(rawUrl, rawPath);
    const hasExtraBanks = Object.prototype.hasOwnProperty.call(row, 'extra_banks');
    return {
      qrisUrl: resolved,
      ...(rawPath ? { qrisPath: rawPath } : {}),
      ...(hasExtraBanks ? { extraBanks: normalizeExtraBankAccounts(row.extra_banks) } : {}),
      ...(extraBanksError ? { extraBanksError } : {}),
    };
  } catch {
    return null;
  }
}

export type ReceiptSettingsLoadResult =
  | {
      status: 'ok';
      settings: Partial<import('../types/billing').ReceiptSettings>;
      extraBanksMissing?: boolean;
    }
  | { status: 'empty'; settings: null }
  | {
      status: 'error';
      settings: null;
      errorCode?: string;
      error: string;
      tableMissing?: boolean;
    };

export async function loadReceiptSettingsWithDiagnostics(
  userId: string
): Promise<ReceiptSettingsLoadResult> {
  const cleanId = String(userId || '').trim();
  if (!isUuid(cleanId)) {
    return {
      status: 'error',
      settings: null,
      error: 'User ID Supabase tidak valid. Silakan login ulang.',
    };
  }
  try {
    const { data, error } = await supabase
      .from('receipt_settings')
      .select('*')
      .eq('user_id', cleanId)
      .maybeSingle();

    if (error) {
      return {
        status: 'error',
        settings: null,
        errorCode: error.code || undefined,
        error: formatSupabaseErrorDetail(error),
        tableMissing: isMissingReceiptSettingsTableError(error),
      };
    }
    if (!data || typeof data !== 'object') {
      return { status: 'empty', settings: null };
    }

    const row = data as Record<string, unknown>;
    const rawQrisUrl = typeof row.qris_url === 'string' ? row.qris_url.trim() : undefined;
    const rawQrisPath = typeof row.qris_path === 'string' ? row.qris_path.trim() : undefined;
    const resolvedQris =
      rawQrisUrl !== undefined || rawQrisPath !== undefined
        ? await resolveQrisDisplayUrl(rawQrisUrl, rawQrisPath)
        : undefined;
    const hasExtraBanksCol = Object.prototype.hasOwnProperty.call(row, 'extra_banks');

    return {
      status: 'ok',
      extraBanksMissing: !hasExtraBanksCol,
      settings: {
        businessName: typeof row.business_name === 'string' ? row.business_name : undefined,
        tagline: typeof row.tagline === 'string' ? row.tagline : undefined,
        accentColor: typeof row.accent_color === 'string' ? row.accent_color : undefined,
        logoUrl: typeof row.logo_url === 'string' ? row.logo_url : undefined,
        address: typeof row.address === 'string' ? row.address : undefined,
        whatsapp: typeof row.whatsapp === 'string' ? row.whatsapp : undefined,
        email: typeof row.email === 'string' ? row.email : undefined,
        receiptPrefix: typeof row.receipt_prefix === 'string' ? row.receipt_prefix : undefined,
        signerName: typeof row.signer_name === 'string' ? row.signer_name : undefined,
        signatureUrl: typeof row.signature_url === 'string' ? row.signature_url : undefined,
        footerNote: typeof row.footer_note === 'string' ? row.footer_note : undefined,
        showPaidStamp: typeof row.show_paid_stamp === 'boolean' ? row.show_paid_stamp : undefined,
        showTerbilang: typeof row.show_terbilang === 'boolean' ? row.show_terbilang : undefined,
        ...(resolvedQris !== undefined ? { qrisUrl: resolvedQris } : {}),
        ...(rawQrisPath !== undefined ? { qrisPath: rawQrisPath } : {}),
        ...(hasExtraBanksCol ? { extraBanks: normalizeExtraBankAccounts(row.extra_banks) } : {}),
        updatedAt: typeof row.updated_at === 'string' ? row.updated_at : undefined,
      },
    };
  } catch (err) {
    return {
      status: 'error',
      settings: null,
      error: err instanceof Error ? err.message : 'Gagal menghubungi Supabase untuk receipt_settings.',
    };
  }
}

export async function loadReceiptSettingsFromSupabase(
  userId: string
): Promise<Partial<import('../types/billing').ReceiptSettings> | null> {
  const res = await loadReceiptSettingsWithDiagnostics(userId);
  return res.status === 'ok' ? res.settings : null;
}

export async function saveReceiptSettingsToSupabase(
  userId: string,
  settings: import('../types/billing').ReceiptSettings
): Promise<{
  savedToSupabase: boolean;
  tableMissing?: boolean;
  missingColumn?: string;
  errorCode?: string;
  error?: string;
}> {
  if (!userId) return { savedToSupabase: false, error: 'User ID kosong.' };
  const nowIso = new Date().toISOString();
  const basePayload: Record<string, unknown> = {
    user_id: userId,
    business_name: settings.businessName,
    tagline: settings.tagline,
    accent_color: settings.accentColor,
    logo_url: settings.logoUrl,
    address: settings.address,
    whatsapp: settings.whatsapp,
    email: settings.email,
    receipt_prefix: settings.receiptPrefix,
    signer_name: settings.signerName,
    signature_url: settings.signatureUrl,
    footer_note: settings.footerNote,
    show_paid_stamp: settings.showPaidStamp,
    show_terbilang: settings.showTerbilang,
    qris_url: settings.qrisUrl || '',
    qris_path: settings.qrisPath || '',
    ...(settings.extraBanks !== undefined
      ? { extra_banks: normalizeExtraBankAccounts(settings.extraBanks) }
      : {}),
    updated_at: nowIso,
  };

  const isTrackedColErr = (err: SupabaseErrorLike | null) =>
    isMissingColumnError(err, 'qris_path') ||
    isMissingColumnError(err, 'qris_url') ||
    isMissingColumnError(err, 'extra_banks');

  const tryPersist = async (payload: Record<string, unknown>) => {
    const { error } = await supabase
      .from('receipt_settings')
      .upsert(payload, { onConflict: 'user_id' });
    if (!error) return { ok: true as const };

    if (isMissingReceiptSettingsTableError(error)) {
      return { ok: false as const, tableMissing: true, error };
    }
    if (isTrackedColErr(error)) {
      return { ok: false as const, columnError: true, error };
    }

    // Fallback: update existing row by user_id to avoid creating duplicates
    const { data: existing, error: selErr } = await supabase
      .from('receipt_settings')
      .select('id')
      .eq('user_id', userId)
      .limit(1)
      .maybeSingle();

    if (selErr && isMissingReceiptSettingsTableError(selErr)) {
      return { ok: false as const, tableMissing: true, error: selErr };
    }

    if (existing && (existing as { id?: string }).id) {
      const { error: updErr } = await supabase
        .from('receipt_settings')
        .update(payload)
        .eq('id', (existing as { id: string }).id);
      if (!updErr) return { ok: true as const };
      if (isMissingReceiptSettingsTableError(updErr)) {
        return { ok: false as const, tableMissing: true, error: updErr };
      }
      if (isTrackedColErr(updErr)) {
        return { ok: false as const, columnError: true, error: updErr };
      }
      return { ok: false as const, error: updErr };
    }

    const { error: insErr } = await supabase.from('receipt_settings').insert(payload);
    if (!insErr) return { ok: true as const };
    if (isMissingReceiptSettingsTableError(insErr)) {
      return { ok: false as const, tableMissing: true, error: insErr };
    }
    if (isTrackedColErr(insErr)) {
      return { ok: false as const, columnError: true, error: insErr };
    }
    return { ok: false as const, error: insErr };
  };

  try {
    const first = await tryPersist(basePayload);
    if (first.ok) return { savedToSupabase: true };
    if ('tableMissing' in first && first.tableMissing) {
      return {
        savedToSupabase: false,
        tableMissing: true,
        errorCode: first.error?.code || undefined,
        error: formatSupabaseErrorDetail(first.error),
      };
    }

    if ('columnError' in first && first.columnError) {
      if (isMissingColumnError(first.error, 'extra_banks')) {
        return {
          savedToSupabase: false,
          missingColumn: 'extra_banks',
          errorCode: first.error?.code || undefined,
          error: formatSupabaseErrorDetail(first.error),
        };
      }
      if (isMissingColumnError(first.error, 'qris_path')) {
        const withoutPath = { ...basePayload };
        delete withoutPath.qris_path;
        const second = await tryPersist(withoutPath);
        if (second.ok) return { savedToSupabase: true };
        if ('tableMissing' in second && second.tableMissing) {
          return {
            savedToSupabase: false,
            tableMissing: true,
            errorCode: second.error?.code || undefined,
            error: formatSupabaseErrorDetail(second.error),
          };
        }
        if ('columnError' in second && second.columnError) {
          if (isMissingColumnError(second.error, 'extra_banks')) {
            return {
              savedToSupabase: false,
              missingColumn: 'extra_banks',
              errorCode: second.error?.code || undefined,
              error: formatSupabaseErrorDetail(second.error),
            };
          }
          if (isMissingColumnError(second.error, 'qris_url')) {
            return {
              savedToSupabase: false,
              missingColumn: 'qris_url',
              errorCode: second.error?.code || undefined,
              error: formatSupabaseErrorDetail(second.error),
            };
          }
        }
        return {
          savedToSupabase: false,
          errorCode: second.error?.code || first.error?.code || undefined,
          error: formatSupabaseErrorDetail(second.error || first.error),
        };
      }
      if (isMissingColumnError(first.error, 'qris_url')) {
        return {
          savedToSupabase: false,
          missingColumn: 'qris_url',
          errorCode: first.error?.code || undefined,
          error: formatSupabaseErrorDetail(first.error),
        };
      }
    }

    return {
      savedToSupabase: false,
      errorCode: first.error?.code || undefined,
      error: formatSupabaseErrorDetail(first.error),
    };
  } catch (err) {
    return {
      savedToSupabase: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan ke Supabase.',
    };
  }
}

export async function recordHotspotSaleInSupabase(params: {
  userId: string;
  saleId?: string;
  batchLabel: string;
  profile: string;
  durationLabel: string;
  count: number;
  unitPrice: number;
  totalAmount: number;
  paymentMethod: string;
  soldByName: string;
  soldAt: string;
  deviceLabel?: string;
}): Promise<{ syncedToTransaction: boolean; syncedToActivityLog: boolean; error?: string }> {
  let syncedToTransaction = false;
  let syncedToActivityLog = false;
  let lastError: string | undefined;

  const safeBy = String(params.soldByName || 'Admin').replace(/[|\[\]]/g, '').trim();
  const txNotes = `Voucher Hotspot ${params.batchLabel} (${params.count}x ${params.profile} · ${params.durationLabel}) [hotspot|oleh:${safeBy}]`;

  try {
    const txId = isUuid(params.saleId) ? params.saleId : generateUuid();
    const { error } = await supabase.from('transactions').insert({
      id: txId,
      user_id: params.userId,
      customer_id: null,
      invoice_id: null,
      amount: Math.max(0, Math.round(Number(params.totalAmount) || 0)),
      payment_method: params.paymentMethod || 'Tunai',
      notes: txNotes,
    });
    if (error) {
      lastError = error.message;
    } else {
      syncedToTransaction = true;
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Gagal menyimpan transaksi hotspot';
  }

  try {
    const actId = generateUuid();
    const { error } = await supabase.from('activity_logs').insert({
      id: actId,
      user_id: params.userId,
      action: `Jual Voucher Hotspot (${params.count}x)`.slice(0, 140),
      details: encodeActivityDetails(
        'hotspot',
        params.deviceLabel || 'Web App',
        `${params.batchLabel} · ${params.profile} · Total Rp ${Math.round(params.totalAmount).toLocaleString('id-ID')} (${params.paymentMethod || 'Tunai'}) oleh ${safeBy}`
      ),
      created_at: params.soldAt || new Date().toISOString(),
    });
    if (!error) {
      syncedToActivityLog = true;
    } else if (!lastError) {
      lastError = error.message;
    }
  } catch (err) {
    if (!lastError) {
      lastError = err instanceof Error ? err.message : 'Gagal menyimpan log hotspot';
    }
  }

  return { syncedToTransaction, syncedToActivityLog, error: lastError };
}


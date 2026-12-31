/**
 * Fase A / B+ — Lapisan helper server-only untuk migrasi bertahap dari data/app-store.json ke Supabase.
 *
 * CATATAN KEAMANAN & HEMAT KUOTA:
 * - File ini HANYA boleh dipakai di sisi server (Node.js / server.ts). Jangan pernah di-import dari src/.
 * - Membaca SUPABASE_URL (fallback: VITE_SUPABASE_URL) dan SUPABASE_SERVICE_ROLE_KEY dari process.env.
 * - Jika kredensial belum diisi atau koneksi gagal, semua helper mengembalikan status aman ({ ok: false })
 *   tanpa melempar exception sehingga server & alur app-store.json saat ini tetap berjalan normal.
 * - Tidak pernah memakai select('*'): semua query memilih kolom eksplisit dan menerapkan limit.
 * - Operasi tulis mengembalikan kolom konfirmasi minimal (id, version/config_hash, updated_at) untuk menekan egress.
 *
 * Skema tabel SQL yang diharapkan:
 *
 *   CREATE TABLE IF NOT EXISTS public.workspaces (
 *     id text PRIMARY KEY,
 *     owner_user_id text NOT NULL,
 *     profile jsonb NOT NULL DEFAULT '{}'::jsonb,
 *     packages jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     customers jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     payments jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     transactions jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     expenses jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     tickets jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     olt_devices jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     remote_devices jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     topology jsonb NOT NULL DEFAULT '{}'::jsonb,
 *     activities jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     hotspot_vouchers jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     hotspot_profiles jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     version integer NOT NULL DEFAULT 1,
 *     created_at timestamptz NOT NULL DEFAULT now(),
 *     updated_at timestamptz NOT NULL DEFAULT now()
 *   );
 *
 *   CREATE TABLE IF NOT EXISTS public.workspace_users (
 *     id text PRIMARY KEY,
 *     workspace_id text NOT NULL,
 *     username text NOT NULL,
 *     email text,
 *     display_name text NOT NULL,
 *     role text NOT NULL,
 *     roles jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     staff_tags jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     status text NOT NULL DEFAULT 'pending',
 *     parent_admin_id text,
 *     parent_admin_email text,
 *     whatsapp text,
 *     assigned_area text,
 *     collection_fee numeric NOT NULL DEFAULT 0,
 *     collection_fee_type text NOT NULL DEFAULT 'fixed',
 *     token_version integer NOT NULL DEFAULT 1,
 *     access_version integer NOT NULL DEFAULT 1,
 *     metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
 *     created_at timestamptz NOT NULL DEFAULT now(),
 *     updated_at timestamptz NOT NULL DEFAULT now()
 *   );
 *   CREATE INDEX IF NOT EXISTS idx_workspace_users_workspace_id ON public.workspace_users (workspace_id);
 *
 *   CREATE TABLE IF NOT EXISTS public.router_configs (
 *     id text PRIMARY KEY,
 *     workspace_id text NOT NULL,
 *     name text NOT NULL,
 *     host text NOT NULL,
 *     port integer NOT NULL DEFAULT 8728,
 *     username text NOT NULL,
 *     password text NOT NULL DEFAULT '',
 *     use_tls boolean NOT NULL DEFAULT false,
 *     isolir_profile text NOT NULL DEFAULT 'isolir',
 *     is_active boolean NOT NULL DEFAULT true,
 *     config_hash text,
 *     metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
 *     last_sync_at timestamptz,
 *     created_at timestamptz NOT NULL DEFAULT now(),
 *     updated_at timestamptz NOT NULL DEFAULT now()
 *   );
 *   -- Migrasi idempotent kolom opsional router_configs:
 *   ALTER TABLE public.router_configs ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
 *   ALTER TABLE public.router_configs ADD COLUMN IF NOT EXISTS last_sync_at timestamptz;
 *   ALTER TABLE public.router_configs ADD COLUMN IF NOT EXISTS config_hash text;
 *   NOTIFY pgrst, 'reload schema';
 *   CREATE INDEX IF NOT EXISTS idx_router_configs_workspace_id ON public.router_configs (workspace_id);
 *
 *   CREATE TABLE IF NOT EXISTS public.kasir_deposits (
 *     id text PRIMARY KEY,
 *     workspace_id text NOT NULL,
 *     kasir_user_id text NOT NULL,
 *     kasir_name text NOT NULL DEFAULT '',
 *     amount numeric NOT NULL DEFAULT 0,
 *     payment_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     transaction_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
 *     note text NOT NULL DEFAULT '',
 *     status text NOT NULL DEFAULT 'pending',
 *     approved_by text,
 *     approved_at timestamptz,
 *     created_at timestamptz NOT NULL DEFAULT now(),
 *     updated_at timestamptz NOT NULL DEFAULT now()
 *   );
 *   CREATE INDEX IF NOT EXISTS idx_kasir_deposits_workspace_id ON public.kasir_deposits (workspace_id);
 *
 *   CREATE TABLE IF NOT EXISTS public.app_settings (
 *     key text PRIMARY KEY,
 *     value jsonb NOT NULL DEFAULT '{}'::jsonb,
 *     updated_at timestamptz NOT NULL DEFAULT now()
 *   );
 *
 * KEAMANAN RLS (WAJIB AKTIF di Supabase SQL Editor):
 *   -- Kunci semua tabel internal agar hanya SUPABASE_SERVICE_ROLE_KEY (server) yang bisa membaca/menulis.
 *   -- Penting karena workspace_users.metadata menyimpan passwordHash (scrypt) akun lokal untuk recovery.
 *   ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
 *   ALTER TABLE public.workspace_users ENABLE ROW LEVEL SECURITY;
 *   ALTER TABLE public.router_configs ENABLE ROW LEVEL SECURITY;
 *   ALTER TABLE public.kasir_deposits ENABLE ROW LEVEL SECURITY;
 *   REVOKE ALL ON TABLE public.workspaces FROM anon, authenticated;
 *   REVOKE ALL ON TABLE public.workspace_users FROM anon, authenticated;
 *   REVOKE ALL ON TABLE public.router_configs FROM anon, authenticated;
 *   REVOKE ALL ON TABLE public.kasir_deposits FROM anon, authenticated;
 */

export type StoreErrorStatus = 'unconfigured' | 'conflict' | 'not_found' | 'invalid_input' | 'error';

export type StoreResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      status: StoreErrorStatus;
      error: string;
      httpStatus?: number;
      currentVersion?: number;
    };

export interface SupabaseStoreConfigStatus {
  configured: boolean;
  urlConfigured: boolean;
  serviceRoleConfigured: boolean;
}

export interface WorkspaceRow {
  id: string;
  owner_user_id: string;
  profile?: Record<string, unknown>;
  packages?: unknown[];
  customers?: unknown[];
  payments?: unknown[];
  transactions?: unknown[];
  expenses?: unknown[];
  tickets?: unknown[];
  olt_devices?: unknown[];
  remote_devices?: unknown[];
  topology?: Record<string, unknown>;
  activities?: unknown[];
  hotspot_vouchers?: unknown[];
  hotspot_profiles?: unknown[];
  /** Optimistic locking counter — dinaikkan +1 setiap update sukses. */
  version: number;
  created_at?: string;
  updated_at?: string;
}

export interface WorkspaceMetaRow {
  id: string;
  owner_user_id: string;
  version: number;
  created_at?: string;
  updated_at?: string;
}

export interface WorkspaceWriteAck {
  id: string;
  version: number;
  updated_at?: string;
}

export type WorkspaceUpdatePatch = Omit<Partial<WorkspaceRow>, 'id' | 'version' | 'created_at'>;

export interface WorkspaceUserRow {
  id: string;
  workspace_id: string;
  username: string;
  email?: string | null;
  display_name: string;
  role: string;
  roles?: string[];
  staff_tags?: string[];
  status: string;
  parent_admin_id?: string | null;
  parent_admin_email?: string | null;
  whatsapp?: string | null;
  assigned_area?: string | null;
  collection_fee?: number;
  collection_fee_type?: 'fixed' | 'percent';
  token_version?: number;
  access_version?: number;
  metadata?: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
}

export interface RouterConfigRow {
  id: string;
  workspace_id: string;
  name: string;
  host: string;
  port?: number;
  username: string;
  password?: string;
  use_tls?: boolean;
  isolir_profile?: string;
  is_active?: boolean;
  /** SHA-256 pendek (16 hex) dari field konfigurasi statis inti (tanpa password/secret/telemetri). */
  config_hash?: string | null;
  metadata?: Record<string, unknown>;
  last_sync_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface RouterConfigMetaRow {
  id: string;
  workspace_id: string;
  config_hash?: string | null;
  last_sync_at?: string | null;
  updated_at?: string;
}

export interface KasirDepositRow {
  id: string;
  workspace_id: string;
  kasir_user_id: string;
  kasir_name?: string;
  amount: number;
  payment_ids?: string[];
  transaction_ids?: string[];
  note?: string;
  status: string;
  approved_by?: string | null;
  approved_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

const REQUEST_TIMEOUT_MS = 8_000;
const MAX_LIST_LIMIT = 500;
const DEFAULT_USER_LIMIT = 200;
const DEFAULT_ROUTER_LIMIT = 100;
const DEFAULT_DEPOSIT_LIMIT = 100;

/* ---------- Kolom Eksplisit (tanpa select('*') untuk menghemat egress) ---------- */
const WORKSPACE_META_COLS = 'id,owner_user_id,version,created_at,updated_at';
const WORKSPACE_FULL_COLS =
  'id,owner_user_id,profile,packages,customers,payments,transactions,expenses,tickets,olt_devices,remote_devices,topology,activities,hotspot_vouchers,hotspot_profiles,version,created_at,updated_at';
const WORKSPACE_WRITE_RETURN_COLS = 'id,version,updated_at';

const WORKSPACE_USER_COLS =
  'id,workspace_id,username,email,display_name,role,roles,staff_tags,status,parent_admin_id,parent_admin_email,whatsapp,assigned_area,collection_fee,collection_fee_type,token_version,access_version,metadata,created_at,updated_at';
const WORKSPACE_USER_RETURN_COLS = 'id,workspace_id,updated_at';

const ROUTER_CONFIG_META_COLS = 'id,workspace_id,config_hash,last_sync_at,updated_at';
const ROUTER_CONFIG_LIST_COLS =
  'id,workspace_id,name,host,port,username,use_tls,isolir_profile,is_active,config_hash,metadata,last_sync_at,created_at,updated_at';
// Kolom eksplisit khusus pemulihan sisi server saat data/app-store.json hilang/rusak (tidak boleh dikirim ke client non-admin/log).
const ROUTER_CONFIG_RECOVERY_COLS =
  'id,workspace_id,name,host,port,username,password,use_tls,isolir_profile,is_active,config_hash,metadata,last_sync_at,created_at,updated_at';
const ROUTER_CONFIG_RETURN_COLS = 'id,workspace_id,config_hash,updated_at';

const KASIR_DEPOSIT_COLS =
  'id,workspace_id,kasir_user_id,kasir_name,amount,payment_ids,transaction_ids,note,status,approved_by,approved_at,created_at,updated_at';
const KASIR_DEPOSIT_RETURN_COLS = 'id,workspace_id,status,updated_at';

const ALLOWED_TABLES = new Set([
  'workspaces',
  'workspace_users',
  'router_configs',
  'kasir_deposits',
  'app_settings',
]);

export interface AppSettingRow {
  key: string;
  value: Record<string, unknown>;
  updated_at?: string;
}

export interface PaginatedFetchResult<T> {
  rows: T[];
  pagesFetched: number;
  truncated: boolean;
}

function clampLimit(raw: number | undefined, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.max(1, Math.min(MAX_LIST_LIMIT, Math.floor(raw)));
}

const OPTIONAL_ROUTER_CONFIG_COLS = ['config_hash', 'last_sync_at', 'is_active'] as const;
type OptionalRouterConfigCol = (typeof OPTIONAL_ROUTER_CONFIG_COLS)[number];
const MISSING_ROUTER_COL_CACHE_TTL_MS = 10 * 60_000;
const missingRouterConfigCols = new Map<OptionalRouterConfigCol, number>();

function getCurrentlyOmittedRouterCols(): Set<OptionalRouterConfigCol> {
  const now = Date.now();
  const omitted = new Set<OptionalRouterConfigCol>();
  for (const [col, expiresAt] of missingRouterConfigCols.entries()) {
    if (now >= expiresAt) {
      missingRouterConfigCols.delete(col);
    } else {
      omitted.add(col);
    }
  }
  return omitted;
}

function rememberMissingRouterCols(cols: OptionalRouterConfigCol[]): void {
  const expiresAt = Date.now() + MISSING_ROUTER_COL_CACHE_TTL_MS;
  for (const col of cols) {
    missingRouterConfigCols.set(col, expiresAt);
  }
}

function detectMissingRouterConfigOptionalCols(errorMsg: string): OptionalRouterConfigCol[] {
  const lower = String(errorMsg || '').toLowerCase();
  const looksMissingColumn =
    lower.includes('does not exist') ||
    lower.includes('schema cache') ||
    lower.includes('could not find') ||
    lower.includes('pgrst204') ||
    lower.includes('undefined column');
  if (!looksMissingColumn) return [];

  const matched: OptionalRouterConfigCol[] = [];
  for (const col of OPTIONAL_ROUTER_CONFIG_COLS) {
    if (lower.includes(col)) {
      matched.push(col);
    }
  }
  return matched;
}

function stripSelectCols(selectCols: string, omitted: Set<string>): string {
  if (omitted.size === 0) return selectCols;
  return selectCols
    .split(',')
    .map((c) => c.trim())
    .filter((c) => c && !omitted.has(c))
    .join(',');
}

function stripPayloadCols(
  payload: Record<string, unknown>,
  omitted: Set<string>
): Record<string, unknown> {
  if (omitted.size === 0) return payload;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (!omitted.has(k)) {
      out[k] = v;
    }
  }
  return out;
}

async function runRouterConfigRequestWithOptionalFallback<T>(
  baseSelectCols: string,
  exec: (selectCols: string, omittedCols: Set<OptionalRouterConfigCol>) => Promise<StoreResult<T>>,
  extraOmitted?: Set<OptionalRouterConfigCol>
): Promise<StoreResult<T>> {
  const omitted = getCurrentlyOmittedRouterCols();
  if (extraOmitted) {
    for (const c of extraOmitted) omitted.add(c);
  }
  for (let attempt = 0; attempt <= OPTIONAL_ROUTER_CONFIG_COLS.length; attempt += 1) {
    const safeSelect = stripSelectCols(baseSelectCols, omitted);
    const res = await exec(safeSelect, omitted);
    if (res.ok) return res;
    const missing = detectMissingRouterConfigOptionalCols(res.error);
    const newlyFound = missing.filter((col) => !omitted.has(col));
    if (newlyFound.length === 0) {
      return res;
    }
    rememberMissingRouterCols(newlyFound);
    for (const col of newlyFound) {
      omitted.add(col);
    }
  }
  return exec(stripSelectCols(baseSelectCols, omitted), omitted);
}

function readServerSupabaseConfig(): { url: string; serviceRoleKey: string } {
  const rawUrl = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const url =
    rawUrl && rawUrl !== 'MY_SUPABASE_URL' ? rawUrl.replace(/\/+$/, '') : '';
  const rawKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const serviceRoleKey =
    rawKey && rawKey !== 'MY_SUPABASE_SERVICE_ROLE_KEY' ? rawKey : '';
  return { url, serviceRoleKey };
}

export function getSupabaseStoreStatus(): SupabaseStoreConfigStatus {
  const { url, serviceRoleKey } = readServerSupabaseConfig();
  return {
    configured: Boolean(url && serviceRoleKey),
    urlConfigured: Boolean(url),
    serviceRoleConfigured: Boolean(serviceRoleKey),
  };
}

function isNonEmptyId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function safeErrorText(raw: string, fallback: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return fallback;
  return trimmed.length > 300 ? `${trimmed.slice(0, 300)}...` : trimmed;
}

async function supabaseRestRequest<T>(
  table: string,
  options: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    query?: string;
    body?: unknown;
    prefer?: string;
  }
): Promise<StoreResult<T>> {
  if (!ALLOWED_TABLES.has(table)) {
    return {
      ok: false,
      status: 'invalid_input',
      error: `Tabel tidak diizinkan: ${table}`,
    };
  }

  const { url, serviceRoleKey } = readServerSupabaseConfig();
  if (!url || !serviceRoleKey) {
    return {
      ok: false,
      status: 'unconfigured',
      error:
        'SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server. Menggunakan penyimpanan lokal app-store.json.',
    };
  }

  const queryPart = options.query ? `?${options.query}` : '';
  const endpoint = `${url}/rest/v1/${table}${queryPart}`;
  const headers: Record<string, string> = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    Accept: 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.prefer) {
    headers.Prefer = options.prefer;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(endpoint, {
      method: options.method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    if (!res.ok) {
      let detail = '';
      try {
        const errJson = (await res.json()) as { message?: string; error?: string; hint?: string };
        detail = errJson.message || errJson.error || errJson.hint || '';
      } catch {
        detail = await res.text().catch(() => '');
      }
      return {
        ok: false,
        status: res.status === 404 ? 'not_found' : res.status === 409 ? 'conflict' : 'error',
        httpStatus: res.status,
        error: safeErrorText(detail, `Permintaan Supabase gagal (HTTP ${res.status}).`),
      };
    }

    if (res.status === 204) {
      return { ok: true, data: undefined as T };
    }

    const text = await res.text();
    if (!text) {
      return { ok: true, data: undefined as T };
    }
    const parsed = JSON.parse(text) as T;
    return { ok: true, data: parsed };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Koneksi ke Supabase melebihi batas waktu.'
          : err.message
        : 'Koneksi ke Supabase gagal.';
    return {
      ok: false,
      status: 'error',
      error: safeErrorText(msg, 'Koneksi ke Supabase gagal.'),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkSupabaseStoreConnection(): Promise<
  StoreResult<{ reachable: boolean }>
> {
  const res = await supabaseRestRequest<Array<{ id: string }>>('workspaces', {
    method: 'GET',
    query: 'select=id&limit=1',
  });
  if (!res.ok) return res;
  return { ok: true, data: { reachable: true } };
}

/* =========================== WORKSPACES (OPTIMISTIC LOCK) =========================== */

/**
 * Query ringan hanya untuk mengecek keberadaan, version, dan updated_at workspace
 * tanpa mengunduh seluruh kolom JSONB (hemat egress).
 */
export async function getWorkspaceMetaFromStore(
  workspaceId: string
): Promise<StoreResult<WorkspaceMetaRow | null>> {
  if (!isNonEmptyId(workspaceId)) {
    return { ok: false, status: 'invalid_input', error: 'workspaceId wajib diisi.' };
  }
  const res = await supabaseRestRequest<WorkspaceMetaRow[]>('workspaces', {
    method: 'GET',
    query: `id=eq.${encodeURIComponent(workspaceId.trim())}&select=${WORKSPACE_META_COLS}&limit=1`,
  });
  if (!res.ok) return res;
  return { ok: true, data: Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null };
}

export async function getWorkspaceFromStore(
  workspaceId: string
): Promise<StoreResult<WorkspaceRow | null>> {
  if (!isNonEmptyId(workspaceId)) {
    return { ok: false, status: 'invalid_input', error: 'workspaceId wajib diisi.' };
  }
  const res = await supabaseRestRequest<WorkspaceRow[]>('workspaces', {
    method: 'GET',
    query: `id=eq.${encodeURIComponent(workspaceId.trim())}&select=${WORKSPACE_FULL_COLS}&limit=1`,
  });
  if (!res.ok) return res;
  return { ok: true, data: Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null };
}

export async function upsertWorkspaceInStore(
  row: Omit<WorkspaceRow, 'version'> & { version?: number }
): Promise<StoreResult<WorkspaceWriteAck>> {
  if (!isNonEmptyId(row?.id) || !isNonEmptyId(row?.owner_user_id)) {
    return {
      ok: false,
      status: 'invalid_input',
      error: 'id dan owner_user_id workspace wajib diisi.',
    };
  }
  const safeVersion =
    typeof row.version === 'number' && Number.isInteger(row.version) && row.version >= 1
      ? row.version
      : 1;
  const payload = {
    ...row,
    id: row.id.trim(),
    owner_user_id: row.owner_user_id.trim(),
    version: safeVersion,
    updated_at: new Date().toISOString(),
  };
  const res = await supabaseRestRequest<WorkspaceWriteAck[]>('workspaces', {
    method: 'POST',
    query: `on_conflict=id&select=${WORKSPACE_WRITE_RETURN_COLS}`,
    body: payload,
    prefer: 'resolution=merge-duplicates,return=representation',
  });
  if (!res.ok) return res;
  const saved = Array.isArray(res.data) ? res.data[0] : undefined;
  if (!saved) {
    return { ok: false, status: 'error', error: 'Supabase tidak mengembalikan baris workspace.' };
  }
  return { ok: true, data: saved };
}

/**
 * Update workspace dengan optimistic locking berbasis kolom `version`.
 * Jika versi di database sudah berubah (mis. di-update oleh perangkat lain),
 * fungsi ini mengembalikan `{ ok: false, status: 'conflict', currentVersion }` tanpa menimpa data.
 */
export async function updateWorkspaceWithVersion(
  workspaceId: string,
  expectedVersion: number,
  patch: WorkspaceUpdatePatch
): Promise<StoreResult<WorkspaceWriteAck>> {
  if (!isNonEmptyId(workspaceId)) {
    return { ok: false, status: 'invalid_input', error: 'workspaceId wajib diisi.' };
  }
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    return {
      ok: false,
      status: 'invalid_input',
      error: 'expectedVersion harus berupa bilangan bulat >= 1.',
    };
  }

  const cleanId = workspaceId.trim();
  const nextPatch = {
    ...patch,
    version: expectedVersion + 1,
    updated_at: new Date().toISOString(),
  };

  const res = await supabaseRestRequest<WorkspaceWriteAck[]>('workspaces', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(cleanId)}&version=eq.${expectedVersion}&select=${WORKSPACE_WRITE_RETURN_COLS}`,
    body: nextPatch,
    prefer: 'return=representation',
  });
  if (!res.ok) return res;

  if (Array.isArray(res.data) && res.data.length > 0) {
    return { ok: true, data: res.data[0] };
  }

  // Tidak ada baris yang ter-update: bedakan antara tidak ditemukan vs konflik versi.
  const check = await supabaseRestRequest<Array<{ id: string; version: number }>>('workspaces', {
    method: 'GET',
    query: `id=eq.${encodeURIComponent(cleanId)}&select=id,version&limit=1`,
  });
  if (!check.ok) return check;
  const current = Array.isArray(check.data) ? check.data[0] : undefined;
  if (!current) {
    return {
      ok: false,
      status: 'not_found',
      error: `Workspace ${cleanId} tidak ditemukan di Supabase.`,
    };
  }
  return {
    ok: false,
    status: 'conflict',
    httpStatus: 409,
    currentVersion: current.version,
    error: `Konflik versi workspace (diharapkan v${expectedVersion}, di server v${current.version}). Muat ulang data sebelum menyimpan.`,
  };
}

/* ================================ WORKSPACE USERS ================================ */

export async function listWorkspaceUsersFromStore(
  workspaceId: string,
  limit?: number
): Promise<StoreResult<WorkspaceUserRow[]>> {
  if (!isNonEmptyId(workspaceId)) {
    return { ok: false, status: 'invalid_input', error: 'workspaceId wajib diisi.' };
  }
  const safeLimit = clampLimit(limit, DEFAULT_USER_LIMIT);
  return supabaseRestRequest<WorkspaceUserRow[]>('workspace_users', {
    method: 'GET',
    query: `workspace_id=eq.${encodeURIComponent(workspaceId.trim())}&select=${WORKSPACE_USER_COLS}&order=created_at.asc&limit=${safeLimit}`,
  });
}

export async function getWorkspaceUserByIdFromStore(
  userId: string
): Promise<StoreResult<WorkspaceUserRow | null>> {
  if (!isNonEmptyId(userId)) {
    return { ok: false, status: 'invalid_input', error: 'userId wajib diisi.' };
  }
  const res = await supabaseRestRequest<WorkspaceUserRow[]>('workspace_users', {
    method: 'GET',
    query: `id=eq.${encodeURIComponent(userId.trim())}&select=${WORKSPACE_USER_COLS}&limit=1`,
  });
  if (!res.ok) return res;
  return { ok: true, data: Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null };
}

export async function upsertWorkspaceUserInStore(
  row: WorkspaceUserRow
): Promise<StoreResult<{ id: string; workspace_id: string; updated_at?: string }>> {
  if (!isNonEmptyId(row?.id) || !isNonEmptyId(row?.workspace_id)) {
    return {
      ok: false,
      status: 'invalid_input',
      error: 'id dan workspace_id pengguna wajib diisi.',
    };
  }
  const payload = {
    ...row,
    id: row.id.trim(),
    workspace_id: row.workspace_id.trim(),
    updated_at: new Date().toISOString(),
  };
  const res = await supabaseRestRequest<
    Array<{ id: string; workspace_id: string; updated_at?: string }>
  >('workspace_users', {
    method: 'POST',
    query: `on_conflict=id&select=${WORKSPACE_USER_RETURN_COLS}`,
    body: payload,
    prefer: 'resolution=merge-duplicates,return=representation',
  });
  if (!res.ok) return res;
  const saved = Array.isArray(res.data) ? res.data[0] : undefined;
  if (!saved) {
    return { ok: false, status: 'error', error: 'Supabase tidak mengembalikan baris pengguna.' };
  }
  return { ok: true, data: saved };
}

export async function deleteWorkspaceUserFromStore(
  userId: string,
  workspaceId: string
): Promise<StoreResult<{ deleted: boolean }>> {
  if (!isNonEmptyId(userId) || !isNonEmptyId(workspaceId)) {
    return {
      ok: false,
      status: 'invalid_input',
      error: 'userId dan workspaceId wajib diisi.',
    };
  }
  const res = await supabaseRestRequest<undefined>('workspace_users', {
    method: 'DELETE',
    query: `id=eq.${encodeURIComponent(userId.trim())}&workspace_id=eq.${encodeURIComponent(
      workspaceId.trim()
    )}`,
  });
  if (!res.ok) return res;
  return { ok: true, data: { deleted: true } };
}

/* ================================= ROUTER CONFIGS ================================= */

/**
 * Query super ringan untuk deduplikasi config_hash dan pengecekan timestamp saat cold-start
 * tanpa mengunduh password maupun metadata perangkat (hemat egress).
 */
export async function getRouterConfigMetaMapFromStore(
  workspaceId: string,
  limit?: number
): Promise<StoreResult<Map<string, RouterConfigMetaRow>>> {
  if (!isNonEmptyId(workspaceId)) {
    return { ok: false, status: 'invalid_input', error: 'workspaceId wajib diisi.' };
  }
  const safeLimit = clampLimit(limit, DEFAULT_ROUTER_LIMIT);
  const wsParam = encodeURIComponent(workspaceId.trim());
  const res = await runRouterConfigRequestWithOptionalFallback<RouterConfigMetaRow[]>(
    ROUTER_CONFIG_META_COLS,
    (selectCols) =>
      supabaseRestRequest<RouterConfigMetaRow[]>('router_configs', {
        method: 'GET',
        query: `workspace_id=eq.${wsParam}&select=${selectCols}&limit=${safeLimit}`,
      })
  );
  if (!res.ok) return res;
  const map = new Map<string, RouterConfigMetaRow>();
  if (Array.isArray(res.data)) {
    for (const item of res.data) {
      if (item && item.id) {
        map.set(item.id, item);
      }
    }
  }
  return { ok: true, data: map };
}

export async function listRouterConfigsFromStore(
  workspaceId: string,
  limit?: number
): Promise<StoreResult<RouterConfigRow[]>> {
  if (!isNonEmptyId(workspaceId)) {
    return { ok: false, status: 'invalid_input', error: 'workspaceId wajib diisi.' };
  }
  const safeLimit = clampLimit(limit, DEFAULT_ROUTER_LIMIT);
  const wsParam = encodeURIComponent(workspaceId.trim());
  return runRouterConfigRequestWithOptionalFallback<RouterConfigRow[]>(
    ROUTER_CONFIG_LIST_COLS,
    (selectCols) =>
      supabaseRestRequest<RouterConfigRow[]>('router_configs', {
        method: 'GET',
        query: `workspace_id=eq.${wsParam}&select=${selectCols}&order=created_at.asc&limit=${safeLimit}`,
      })
  );
}

export async function upsertRouterConfigInStore(
  row: RouterConfigRow
): Promise<StoreResult<{ id: string; workspace_id: string; config_hash?: string | null; updated_at?: string }>> {
  if (!isNonEmptyId(row?.id) || !isNonEmptyId(row?.workspace_id) || !isNonEmptyId(row?.host)) {
    return {
      ok: false,
      status: 'invalid_input',
      error: 'id, workspace_id, dan host router wajib diisi.',
    };
  }
  const payload: Record<string, unknown> = {
    ...row,
    id: row.id.trim(),
    workspace_id: row.workspace_id.trim(),
    host: row.host.trim(),
    updated_at: new Date().toISOString(),
  };
  const res = await runRouterConfigRequestWithOptionalFallback<
    Array<{ id: string; workspace_id: string; config_hash?: string | null; updated_at?: string }>
  >(ROUTER_CONFIG_RETURN_COLS, (selectCols, omittedCols) =>
    supabaseRestRequest<
      Array<{ id: string; workspace_id: string; config_hash?: string | null; updated_at?: string }>
    >('router_configs', {
      method: 'POST',
      query: `on_conflict=id&select=${selectCols}`,
      body: stripPayloadCols(payload, omittedCols),
      prefer: 'resolution=merge-duplicates,return=representation',
    })
  );
  if (!res.ok) return res;
  const saved = Array.isArray(res.data) ? res.data[0] : undefined;
  if (!saved) {
    return { ok: false, status: 'error', error: 'Supabase tidak mengembalikan baris router.' };
  }
  return { ok: true, data: saved };
}

export async function deleteRouterConfigFromStore(
  routerId: string,
  workspaceId: string
): Promise<StoreResult<{ deleted: boolean }>> {
  if (!isNonEmptyId(routerId) || !isNonEmptyId(workspaceId)) {
    return {
      ok: false,
      status: 'invalid_input',
      error: 'routerId dan workspaceId wajib diisi.',
    };
  }
  const res = await supabaseRestRequest<undefined>('router_configs', {
    method: 'DELETE',
    query: `id=eq.${encodeURIComponent(routerId.trim())}&workspace_id=eq.${encodeURIComponent(
      workspaceId.trim()
    )}`,
  });
  if (!res.ok) return res;
  return { ok: true, data: { deleted: true } };
}

/* ================================= KASIR DEPOSITS ================================= */

export async function listKasirDepositsFromStore(
  workspaceId: string,
  limit?: number
): Promise<StoreResult<KasirDepositRow[]>> {
  if (!isNonEmptyId(workspaceId)) {
    return { ok: false, status: 'invalid_input', error: 'workspaceId wajib diisi.' };
  }
  const safeLimit = clampLimit(limit, DEFAULT_DEPOSIT_LIMIT);
  return supabaseRestRequest<KasirDepositRow[]>('kasir_deposits', {
    method: 'GET',
    query: `workspace_id=eq.${encodeURIComponent(workspaceId.trim())}&select=${KASIR_DEPOSIT_COLS}&order=created_at.desc&limit=${safeLimit}`,
  });
}

export async function upsertKasirDepositInStore(
  row: KasirDepositRow
): Promise<StoreResult<{ id: string; workspace_id: string; status: string; updated_at?: string }>> {
  if (
    !isNonEmptyId(row?.id) ||
    !isNonEmptyId(row?.workspace_id) ||
    !isNonEmptyId(row?.kasir_user_id)
  ) {
    return {
      ok: false,
      status: 'invalid_input',
      error: 'id, workspace_id, dan kasir_user_id setoran wajib diisi.',
    };
  }
  if (!Number.isFinite(row.amount) || row.amount < 0) {
    return {
      ok: false,
      status: 'invalid_input',
      error: 'Nominal setoran harus berupa angka >= 0.',
    };
  }
  const payload = {
    ...row,
    id: row.id.trim(),
    workspace_id: row.workspace_id.trim(),
    kasir_user_id: row.kasir_user_id.trim(),
    updated_at: new Date().toISOString(),
  };
  const res = await supabaseRestRequest<
    Array<{ id: string; workspace_id: string; status: string; updated_at?: string }>
  >('kasir_deposits', {
    method: 'POST',
    query: `on_conflict=id&select=${KASIR_DEPOSIT_RETURN_COLS}`,
    body: payload,
    prefer: 'resolution=merge-duplicates,return=representation',
  });
  if (!res.ok) return res;
  const saved = Array.isArray(res.data) ? res.data[0] : undefined;
  if (!saved) {
    return { ok: false, status: 'error', error: 'Supabase tidak mengembalikan baris setoran.' };
  }
  return { ok: true, data: saved };
}

export async function updateKasirDepositStatusInStore(
  depositId: string,
  workspaceId: string,
  patch: {
    status: string;
    approved_by?: string | null;
    approved_at?: string | null;
    note?: string;
  }
): Promise<StoreResult<{ id: string; workspace_id: string; status: string; updated_at?: string }>> {
  if (!isNonEmptyId(depositId) || !isNonEmptyId(workspaceId) || !isNonEmptyId(patch?.status)) {
    return {
      ok: false,
      status: 'invalid_input',
      error: 'depositId, workspaceId, dan status wajib diisi.',
    };
  }
  const body: Record<string, unknown> = {
    status: patch.status.trim(),
    updated_at: new Date().toISOString(),
  };
  if (patch.approved_by !== undefined) body.approved_by = patch.approved_by;
  if (patch.approved_at !== undefined) body.approved_at = patch.approved_at;
  if (patch.note !== undefined) body.note = patch.note;

  const res = await supabaseRestRequest<
    Array<{ id: string; workspace_id: string; status: string; updated_at?: string }>
  >('kasir_deposits', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(depositId.trim())}&workspace_id=eq.${encodeURIComponent(
      workspaceId.trim()
    )}&select=${KASIR_DEPOSIT_RETURN_COLS}`,
    body,
    prefer: 'return=representation',
  });
  if (!res.ok) return res;
  const updated = Array.isArray(res.data) ? res.data[0] : undefined;
  if (!updated) {
    return {
      ok: false,
      status: 'not_found',
      error: `Setoran ${depositId} tidak ditemukan di workspace ${workspaceId}.`,
    };
  }
  return { ok: true, data: updated };
}

export async function deleteKasirDepositFromStore(
  depositId: string,
  workspaceId: string
): Promise<StoreResult<{ deleted: boolean }>> {
  if (!isNonEmptyId(depositId) || !isNonEmptyId(workspaceId)) {
    return {
      ok: false,
      status: 'invalid_input',
      error: 'depositId dan workspaceId wajib diisi.',
    };
  }
  const res = await supabaseRestRequest<undefined>('kasir_deposits', {
    method: 'DELETE',
    query: `id=eq.${encodeURIComponent(depositId.trim())}&workspace_id=eq.${encodeURIComponent(
      workspaceId.trim()
    )}`,
  });
  if (!res.ok) return res;
  return { ok: true, data: { deleted: true } };
}

/* ================================== APP SETTINGS ================================== */

const APP_SETTING_COLS = 'key,value,updated_at';

export async function getAppSettingFromStore(
  key: string
): Promise<StoreResult<AppSettingRow | null>> {
  if (!isNonEmptyId(key)) {
    return { ok: false, status: 'invalid_input', error: 'key app_settings wajib diisi.' };
  }
  const res = await supabaseRestRequest<AppSettingRow[]>('app_settings', {
    method: 'GET',
    query: `key=eq.${encodeURIComponent(key.trim())}&select=${APP_SETTING_COLS}&limit=1`,
  });
  if (!res.ok) return res;
  return { ok: true, data: Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null };
}

export async function upsertAppSettingInStore(
  key: string,
  value: Record<string, unknown>
): Promise<StoreResult<{ key: string; updated_at?: string }>> {
  if (!isNonEmptyId(key) || !value || typeof value !== 'object') {
    return { ok: false, status: 'invalid_input', error: 'key dan value objek wajib diisi.' };
  }
  const payload = {
    key: key.trim(),
    value,
    updated_at: new Date().toISOString(),
  };
  const res = await supabaseRestRequest<Array<{ key: string; updated_at?: string }>>('app_settings', {
    method: 'POST',
    query: 'on_conflict=key&select=key,updated_at',
    body: payload,
    prefer: 'resolution=merge-duplicates,return=representation',
  });
  if (!res.ok) return res;
  const saved = Array.isArray(res.data) ? res.data[0] : undefined;
  if (!saved) {
    return { ok: false, status: 'error', error: 'Supabase tidak mengembalikan baris app_settings.' };
  }
  return { ok: true, data: saved };
}

/* ==================== STARTUP RECOVERY HELPERS (SERVER-ONLY, PAGINATED) ==================== */

async function paginateTableRows<T>(options: {
  pageSize: number;
  maxRows: number;
  fetchPage: (limit: number, offset: number) => Promise<StoreResult<T[]>>;
}): Promise<StoreResult<PaginatedFetchResult<T>>> {
  const safePageSize = clampLimit(options.pageSize, 100);
  const safeMaxRows = Math.max(safePageSize, Math.min(100_000, Math.floor(options.maxRows)));
  const rows: T[] = [];
  let offset = 0;
  let pagesFetched = 0;
  let truncated = false;

  while (true) {
    const remaining = safeMaxRows - rows.length;
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    const requestLimit = Math.min(safePageSize, remaining);
    const pageRes = await options.fetchPage(requestLimit, offset);
    if (!pageRes.ok) return pageRes;
    const pageRows = Array.isArray(pageRes.data) ? pageRes.data : [];
    pagesFetched += 1;
    rows.push(...pageRows);
    if (pageRows.length < requestLimit) {
      break;
    }
    offset += pageRows.length;
    if (rows.length >= safeMaxRows) {
      // Cek satu baris ekstra untuk memastikan apakah masih ada data tersisa.
      const probe = await options.fetchPage(1, offset);
      if (probe.ok && Array.isArray(probe.data) && probe.data.length > 0) {
        truncated = true;
      }
      break;
    }
  }

  return { ok: true, data: { rows, pagesFetched, truncated } };
}

export async function fetchAllWorkspacesPaginated(
  pageSize = 100,
  maxRows = 10_000
): Promise<StoreResult<PaginatedFetchResult<WorkspaceRow>>> {
  return paginateTableRows<WorkspaceRow>({
    pageSize,
    maxRows,
    fetchPage: (limit, offset) =>
      supabaseRestRequest<WorkspaceRow[]>('workspaces', {
        method: 'GET',
        query: `select=${WORKSPACE_FULL_COLS}&order=updated_at.desc,id.asc&limit=${limit}&offset=${offset}`,
      }),
  });
}

export async function fetchAllWorkspaceUsersPaginated(
  pageSize = 500,
  maxRows = 50_000
): Promise<StoreResult<PaginatedFetchResult<WorkspaceUserRow>>> {
  return paginateTableRows<WorkspaceUserRow>({
    pageSize,
    maxRows,
    fetchPage: (limit, offset) =>
      supabaseRestRequest<WorkspaceUserRow[]>('workspace_users', {
        method: 'GET',
        query: `select=${WORKSPACE_USER_COLS}&order=created_at.asc,id.asc&limit=${limit}&offset=${offset}`,
      }),
  });
}

export async function fetchAllRouterConfigsForRecoveryPaginated(
  pageSize = 200,
  maxRows = 20_000
): Promise<StoreResult<PaginatedFetchResult<RouterConfigRow>>> {
  return paginateTableRows<RouterConfigRow>({
    pageSize,
    maxRows,
    fetchPage: (limit, offset) =>
      runRouterConfigRequestWithOptionalFallback<RouterConfigRow[]>(
        ROUTER_CONFIG_RECOVERY_COLS,
        (selectCols) =>
          supabaseRestRequest<RouterConfigRow[]>('router_configs', {
            method: 'GET',
            query: `select=${selectCols}&order=created_at.asc,id.asc&limit=${limit}&offset=${offset}`,
          })
      ),
  });
}

export async function fetchAllKasirDepositsPaginated(
  pageSize = 500,
  maxRows = 50_000
): Promise<StoreResult<PaginatedFetchResult<KasirDepositRow>>> {
  return paginateTableRows<KasirDepositRow>({
    pageSize,
    maxRows,
    fetchPage: (limit, offset) =>
      supabaseRestRequest<KasirDepositRow[]>('kasir_deposits', {
        method: 'GET',
        query: `select=${KASIR_DEPOSIT_COLS}&order=created_at.desc,id.asc&limit=${limit}&offset=${offset}`,
      }),
  });
}

export async function listAllWorkspacesFromStore(
  limit = 100
): Promise<StoreResult<WorkspaceRow[]>> {
  const safeLimit = clampLimit(limit, 100);
  return supabaseRestRequest<WorkspaceRow[]>('workspaces', {
    method: 'GET',
    query: `select=${WORKSPACE_FULL_COLS}&order=updated_at.desc,id.asc&limit=${safeLimit}`,
  });
}

export async function listAllWorkspaceUsersFromStore(
  limit = 500
): Promise<StoreResult<WorkspaceUserRow[]>> {
  const safeLimit = clampLimit(limit, 500);
  return supabaseRestRequest<WorkspaceUserRow[]>('workspace_users', {
    method: 'GET',
    query: `select=${WORKSPACE_USER_COLS}&order=created_at.asc,id.asc&limit=${safeLimit}`,
  });
}

export async function listAllRouterConfigsForRecoveryFromStore(
  limit = 200
): Promise<StoreResult<RouterConfigRow[]>> {
  const safeLimit = clampLimit(limit, 200);
  return runRouterConfigRequestWithOptionalFallback<RouterConfigRow[]>(
    ROUTER_CONFIG_RECOVERY_COLS,
    (selectCols) =>
      supabaseRestRequest<RouterConfigRow[]>('router_configs', {
        method: 'GET',
        query: `select=${selectCols}&order=created_at.asc,id.asc&limit=${safeLimit}`,
      })
  );
}

export async function listAllKasirDepositsFromStore(
  limit = 500
): Promise<StoreResult<KasirDepositRow[]>> {
  const safeLimit = clampLimit(limit, 500);
  return supabaseRestRequest<KasirDepositRow[]>('kasir_deposits', {
    method: 'GET',
    query: `select=${KASIR_DEPOSIT_COLS}&order=created_at.desc,id.asc&limit=${safeLimit}`,
  });
}


import type { RealtimeChannel } from '@supabase/supabase-js';
import type {
  ActivityCategory,
  ActivityLogEntry,
  Customer,
  MikrotikCustomerStatus,
  PaymentMethodSlot,
  PaymentRecord,
} from '../types/billing';
import { supabase } from './supabaseClient';

export type CloudSyncStatus = 'synced' | 'syncing' | 'offline' | 'error';

export interface CloudSyncCounts {
  customers: number;
  invoices: number;
  transactions: number;
  activityLogs: number;
}

export interface CloudSyncState {
  status: CloudSyncStatus;
  lastSyncedAt: string | null;
  errorMessage: string | null;
  counts: CloudSyncCounts;
}

export interface SupabaseCustomerRow {
  id: string;
  user_id: string;
  name: string;
  address: string | null;
  phone: string | null;
  package_name: string | null;
  monthly_fee: number | null;
  status: string | null;
  created_at: string | null;
}

export interface SupabaseInvoiceRow {
  id: string;
  user_id: string;
  customer_id: string;
  amount: number | null;
  due_date: string | null;
  status: string | null;
  paid_at: string | null;
  period: string | null;
  created_at: string | null;
}

export interface SupabaseTransactionRow {
  id: string;
  user_id: string;
  invoice_id: string | null;
  customer_id: string;
  amount: number | null;
  payment_method: string | null;
  notes: string | null;
  created_at: string | null;
}

export interface SupabaseActivityRow {
  id: string;
  user_id: string;
  action: string;
  details: string | null;
  created_at: string | null;
}

export interface LoadedSupabaseWorkspace {
  customers: Customer[];
  payments: PaymentRecord[];
  invoices: SupabaseInvoiceRow[];
  transactions: SupabaseTransactionRow[];
  activities: ActivityLogEntry[];
  counts: CloudSyncCounts;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(val: string): boolean {
  return UUID_REGEX.test(String(val || '').trim());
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

function fnv1a32(input: string, seedOffset: number): number {
  let hash = (0x811c9dc5 ^ seedOffset) >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function deterministicUuid(seed: string): string {
  const h1 = fnv1a32(`s1:${seed}`, 0x13579bdf).toString(16).padStart(8, '0');
  const h2 = fnv1a32(`s2:${seed}`, 0x2468ace0).toString(16).padStart(8, '0');
  const h3 = fnv1a32(`s3:${seed}`, 0x9e3779b9).toString(16).padStart(8, '0');
  const h4 = fnv1a32(`s4:${seed}`, 0x85ebca6b).toString(16).padStart(8, '0');
  const raw = `${h1}${h2}${h3}${h4}`;
  const part3 = `4${raw.slice(13, 16)}`;
  const variantNibble = ((parseInt(raw[16], 16) & 0x3) | 0x8).toString(16);
  const part4 = `${variantNibble}${raw.slice(17, 20)}`;
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${part3}-${part4}-${raw.slice(20, 32)}`;
}

export function ensureCustomerUuid(userId: string, candidateId?: string): string {
  const clean = String(candidateId || '').trim();
  if (isValidUuid(clean)) return clean.toLowerCase();
  if (clean) return deterministicUuid(`cust:${userId}:${clean.toLowerCase()}`);
  return generateUuid();
}

export function getInvoiceUuid(
  userId: string,
  customerId: string,
  month: number,
  year: number
): string {
  const period = formatPeriodKey(month, year);
  return deterministicUuid(`inv:${userId}:${customerId}:${period}`);
}

export function formatPeriodKey(month: number, year: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function buildDueDateIso(year: number, month: number, dueDay: number): string {
  const maxDay = new Date(year, month, 0).getDate();
  const safeDay = Math.min(maxDay, Math.max(1, Number(dueDay) || 5));
  return `${year}-${String(month).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

function parsePeriodFromRow(
  period?: string | null,
  fallbackIso?: string | null
): { month: number; year: number } {
  const clean = String(period || '').trim();
  const match = clean.match(/^(\d{4})-(\d{1,2})$/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (year >= 2000 && month >= 1 && month <= 12) {
      return { month, year };
    }
  }
  const isoMatch = String(fallbackIso || '').match(/^(\d{4})-(\d{1,2})/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    if (year >= 2000 && month >= 1 && month <= 12) {
      return { month, year };
    }
  }
  const now = new Date();
  return { month: now.getMonth() + 1, year: now.getFullYear() };
}

function inferMethodSlot(method: string, notes?: string | null): PaymentMethodSlot {
  const slotMatch = String(notes || '').match(/\[slot:(bank|ewallet|cash)\]/i);
  if (slotMatch) {
    return slotMatch[1].toLowerCase() as PaymentMethodSlot;
  }
  const m = String(method || '').toLowerCase();
  if (
    m.includes('dana') ||
    m.includes('ovo') ||
    m.includes('gopay') ||
    m.includes('shopeepay') ||
    m.includes('qris') ||
    m.includes('ewallet')
  ) {
    return 'ewallet';
  }
  if (m.includes('tunai') || m.includes('cash')) {
    return 'cash';
  }
  return 'bank';
}

function parseCollectorFromNotes(
  notes?: string | null,
  fallbackName?: string,
  fallbackUsername?: string
): { name: string; username: string } {
  const nameMatch = String(notes || '').match(/\[by:([^\]]+)\]/i);
  const userMatch = String(notes || '').match(/\[user:([^\]]+)\]/i);
  return {
    name: nameMatch?.[1]?.trim() || fallbackName || '',
    username: userMatch?.[1]?.trim() || fallbackUsername || '',
  };
}

function encodeTransactionNotes(params: {
  period: string;
  slot: PaymentMethodSlot;
  collectorName: string;
  collectorUsername: string;
  extraNote?: string;
}): string {
  const parts = [
    `[period:${params.period}]`,
    `[slot:${params.slot}]`,
    params.collectorName ? `[by:${params.collectorName.slice(0, 60)}]` : '',
    params.collectorUsername ? `[user:${params.collectorUsername.slice(0, 60)}]` : '',
    params.extraNote || `Pembayaran periode ${params.period}`,
  ].filter(Boolean);
  return parts.join(' ');
}

function encodeActivityDetails(entry: ActivityLogEntry): string {
  const cat = entry.category || 'settings';
  const dev = (entry.deviceLabel || 'Web').replace(/[\[\]]/g, '').slice(0, 80);
  const detail = (entry.detail || '').trim();
  return `[cat:${cat}][dev:${dev}] ${detail}`.trim();
}

function decodeActivityRow(
  row: SupabaseActivityRow,
  fallbackUsername: string
): ActivityLogEntry {
  const raw = String(row.details || '');
  const catMatch = raw.match(/\[cat:([a-z-]+)\]/i);
  const devMatch = raw.match(/\[dev:([^\]]+)\]/i);
  const cleanedDetail = raw
    .replace(/\[cat:[a-z-]+\]/gi, '')
    .replace(/\[dev:[^\]]+\]/gi, '')
    .trim();

  const allowedCats = new Set<ActivityCategory>([
    'auth',
    'customer',
    'payment',
    'mikrotik',
    'remote-ont',
    'settings',
  ]);
  const rawCat = (catMatch?.[1] || 'settings').toLowerCase() as ActivityCategory;
  const category: ActivityCategory = allowedCats.has(rawCat) ? rawCat : 'settings';

  return {
    id: row.id,
    username: fallbackUsername,
    action: row.action,
    detail: cleanedDetail,
    category,
    deviceLabel: devMatch?.[1]?.trim() || 'Supabase Cloud',
    timestamp: row.created_at || new Date().toISOString(),
  };
}

function normalizeStatus(raw?: string | null): MikrotikCustomerStatus {
  if (raw === 'Non Aktif' || raw === 'Isolir') return raw;
  return 'Aktif';
}

export async function fetchAllSupabaseWorkspace(
  userId: string,
  userDisplayName: string,
  userEmail: string
): Promise<LoadedSupabaseWorkspace> {
  const [custRes, invRes, txRes, actRes] = await Promise.all([
    supabase
      .from('customers')
      .select('id, user_id, name, address, phone, package_name, monthly_fee, status, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: true }),
    supabase
      .from('invoices')
      .select('id, user_id, customer_id, amount, due_date, status, paid_at, period, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false }),
    supabase
      .from('transactions')
      .select(
        'id, user_id, invoice_id, customer_id, amount, payment_method, notes, created_at'
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false }),
    supabase
      .from('activity_logs')
      .select('id, user_id, action, details, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(150),
  ]);

  const firstErr = custRes.error || invRes.error || txRes.error || actRes.error;
  if (firstErr) {
    throw new Error(firstErr.message || 'Gagal membaca data dari Supabase');
  }

  const custRows = (custRes.data || []) as SupabaseCustomerRow[];
  const invRows = (invRes.data || []) as SupabaseInvoiceRow[];
  const txRows = (txRes.data || []) as SupabaseTransactionRow[];
  const actRows = (actRes.data || []) as SupabaseActivityRow[];

  const customers: Customer[] = custRows.map((row) => ({
    id: row.id,
    name: row.name,
    address: row.address || '',
    whatsapp: row.phone || '',
    packageName: row.package_name || '',
    monthlyFee: Number(row.monthly_fee) || 0,
    mikrotikStatus: normalizeStatus(row.status),
  }));

  const txByInvoiceId = new Map<string, SupabaseTransactionRow>();
  for (const tx of txRows) {
    if (tx.invoice_id && !txByInvoiceId.has(tx.invoice_id)) {
      txByInvoiceId.set(tx.invoice_id, tx);
    }
  }

  const paymentsMap = new Map<string, PaymentRecord>();

  for (const inv of invRows) {
    const isPaid = inv.status === 'Lunas' || Boolean(inv.paid_at);
    if (!isPaid) continue;

    const { month, year } = parsePeriodFromRow(inv.period, inv.paid_at || inv.due_date);
    const linkedTx = txByInvoiceId.get(inv.id);
    const method = linkedTx?.payment_method || 'Transfer BRI';
    const methodSlot = inferMethodSlot(method, linkedTx?.notes);
    const paidIso = inv.paid_at || linkedTx?.created_at || inv.created_at || new Date().toISOString();
    const paidDate = String(paidIso).slice(0, 10);
    const collector = parseCollectorFromNotes(
      linkedTx?.notes,
      userDisplayName,
      userEmail
    );

    const dedupeKey = `${inv.customer_id}:${year}-${month}`;
    paymentsMap.set(dedupeKey, {
      id: linkedTx?.id || inv.id,
      customerId: inv.customer_id,
      billingMonth: month,
      billingYear: year,
      amount: Number(linkedTx?.amount ?? inv.amount) || 0,
      method,
      methodSlot,
      paidDate,
      collectedByName: collector.name,
      collectedByUsername: collector.username,
      collectedByIsAdmin: true,
      settledToAdmin: true,
    });
  }

  for (const tx of txRows) {
    const periodMatch = String(tx.notes || '').match(/\[period:(\d{4}-\d{1,2})\]/i);
    const { month, year } = parsePeriodFromRow(periodMatch?.[1], tx.created_at);
    const dedupeKey = `${tx.customer_id}:${year}-${month}`;
    if (paymentsMap.has(dedupeKey)) continue;

    const method = tx.payment_method || 'Transfer BRI';
    const methodSlot = inferMethodSlot(method, tx.notes);
    const paidDate = String(tx.created_at || new Date().toISOString()).slice(0, 10);
    const collector = parseCollectorFromNotes(tx.notes, userDisplayName, userEmail);

    paymentsMap.set(dedupeKey, {
      id: tx.id,
      customerId: tx.customer_id,
      billingMonth: month,
      billingYear: year,
      amount: Number(tx.amount) || 0,
      method,
      methodSlot,
      paidDate,
      collectedByName: collector.name,
      collectedByUsername: collector.username,
      collectedByIsAdmin: true,
      settledToAdmin: true,
    });
  }

  const activities = actRows.map((row) => decodeActivityRow(row, userEmail));

  return {
    customers,
    payments: Array.from(paymentsMap.values()),
    invoices: invRows,
    transactions: txRows,
    activities,
    counts: {
      customers: custRows.length,
      invoices: invRows.length,
      transactions: txRows.length,
      activityLogs: actRows.length,
    },
  };
}

export async function upsertCustomerInSupabase(
  userId: string,
  customer: Customer,
  billingMonth: number,
  billingYear: number,
  dueDay: number
): Promise<Customer> {
  const uuid = ensureCustomerUuid(userId, customer.id);
  const normalizedCustomer: Customer = { ...customer, id: uuid };

  const { error } = await supabase.from('customers').upsert(
    {
      id: uuid,
      user_id: userId,
      name: normalizedCustomer.name.trim(),
      address: normalizedCustomer.address.trim(),
      phone: normalizedCustomer.whatsapp.trim(),
      package_name: normalizedCustomer.packageName.trim(),
      monthly_fee: Number(normalizedCustomer.monthlyFee) || 0,
      status: normalizedCustomer.mikrotikStatus ?? 'Aktif',
    },
    { onConflict: 'id' }
  );

  if (error) {
    throw new Error(error.message || 'Gagal menyimpan pelanggan ke Supabase');
  }

  const invoiceId = getInvoiceUuid(userId, uuid, billingMonth, billingYear);
  const period = formatPeriodKey(billingMonth, billingYear);
  const dueDate = buildDueDateIso(billingYear, billingMonth, dueDay);

  await supabase
    .from('invoices')
    .upsert(
      {
        id: invoiceId,
        user_id: userId,
        customer_id: uuid,
        amount: Number(normalizedCustomer.monthlyFee) || 0,
        due_date: dueDate,
        status: 'Belum Bayar',
        paid_at: null,
        period,
      },
      { onConflict: 'id', ignoreDuplicates: true }
    );

  return normalizedCustomer;
}

export async function upsertCustomersBatchInSupabase(
  userId: string,
  list: Customer[],
  billingMonth: number,
  billingYear: number,
  dueDay: number
): Promise<Customer[]> {
  if (list.length === 0) return [];
  const normalized = list.map((c) => ({
    ...c,
    id: ensureCustomerUuid(userId, c.id),
  }));

  const rows = normalized.map((c) => ({
    id: c.id,
    user_id: userId,
    name: c.name.trim(),
    address: c.address.trim(),
    phone: c.whatsapp.trim(),
    package_name: c.packageName.trim(),
    monthly_fee: Number(c.monthlyFee) || 0,
    status: c.mikrotikStatus ?? 'Aktif',
  }));

  const { error } = await supabase.from('customers').upsert(rows, { onConflict: 'id' });
  if (error) {
    throw new Error(error.message || 'Gagal mengimpor data pelanggan ke Supabase');
  }

  const period = formatPeriodKey(billingMonth, billingYear);
  const dueDate = buildDueDateIso(billingYear, billingMonth, dueDay);
  const invoiceRows = normalized.map((c) => ({
    id: getInvoiceUuid(userId, c.id, billingMonth, billingYear),
    user_id: userId,
    customer_id: c.id,
    amount: Number(c.monthlyFee) || 0,
    due_date: dueDate,
    status: 'Belum Bayar',
    paid_at: null,
    period,
  }));

  await supabase
    .from('invoices')
    .upsert(invoiceRows, { onConflict: 'id', ignoreDuplicates: true });

  return normalized;
}

export async function deleteCustomerInSupabase(
  userId: string,
  customerId: string
): Promise<void> {
  if (!isValidUuid(customerId)) return;

  await supabase
    .from('transactions')
    .delete()
    .eq('user_id', userId)
    .eq('customer_id', customerId);

  await supabase
    .from('invoices')
    .delete()
    .eq('user_id', userId)
    .eq('customer_id', customerId);

  const { error } = await supabase
    .from('customers')
    .delete()
    .eq('user_id', userId)
    .eq('id', customerId);

  if (error) {
    throw new Error(error.message || 'Gagal menghapus pelanggan di Supabase');
  }
}

export async function updateCustomerStatusInSupabase(
  userId: string,
  customerId: string,
  status: MikrotikCustomerStatus
): Promise<void> {
  if (!isValidUuid(customerId)) return;
  const { error } = await supabase
    .from('customers')
    .update({ status })
    .eq('user_id', userId)
    .eq('id', customerId);

  if (error) {
    throw new Error(error.message || 'Gagal memperbarui status pelanggan di Supabase');
  }
}

export async function recordPaymentInSupabase(params: {
  userId: string;
  customer: Customer;
  billingMonth: number;
  billingYear: number;
  dueDay: number;
  amount: number;
  method: string;
  methodSlot: PaymentMethodSlot;
  paidDate: string;
  collectorName: string;
  collectorUsername: string;
}): Promise<{ invoiceId: string; transactionId: string }> {
  const customerId = ensureCustomerUuid(params.userId, params.customer.id);
  const period = formatPeriodKey(params.billingMonth, params.billingYear);
  const invoiceId = getInvoiceUuid(
    params.userId,
    customerId,
    params.billingMonth,
    params.billingYear
  );
  const dueDate = buildDueDateIso(params.billingYear, params.billingMonth, params.dueDay);
  const paidAtIso = params.paidDate.includes('T')
    ? params.paidDate
    : `${params.paidDate}T12:00:00.000Z`;

  const { error: invErr } = await supabase.from('invoices').upsert(
    {
      id: invoiceId,
      user_id: params.userId,
      customer_id: customerId,
      amount: Number(params.amount) || 0,
      due_date: dueDate,
      status: 'Lunas',
      paid_at: paidAtIso,
      period,
    },
    { onConflict: 'id' }
  );

  if (invErr) {
    throw new Error(invErr.message || 'Gagal mencatat invoice Lunas di Supabase');
  }

  await supabase
    .from('transactions')
    .delete()
    .eq('user_id', params.userId)
    .eq('invoice_id', invoiceId);

  const transactionId = generateUuid();
  const { error: txErr } = await supabase.from('transactions').insert({
    id: transactionId,
    user_id: params.userId,
    invoice_id: invoiceId,
    customer_id: customerId,
    amount: Number(params.amount) || 0,
    payment_method: params.method,
    notes: encodeTransactionNotes({
      period,
      slot: params.methodSlot,
      collectorName: params.collectorName,
      collectorUsername: params.collectorUsername,
    }),
  });

  if (txErr) {
    throw new Error(txErr.message || 'Gagal mencatat riwayat transaksi di Supabase');
  }

  if (params.customer.mikrotikStatus === 'Isolir') {
    await supabase
      .from('customers')
      .update({ status: 'Aktif' })
      .eq('user_id', params.userId)
      .eq('id', customerId);
  }

  return { invoiceId, transactionId };
}

export async function cancelPaymentInSupabase(
  userId: string,
  customerId: string,
  billingMonth: number,
  billingYear: number
): Promise<void> {
  if (!isValidUuid(customerId)) return;
  const invoiceId = getInvoiceUuid(userId, customerId, billingMonth, billingYear);

  const { error: txErr } = await supabase
    .from('transactions')
    .delete()
    .eq('user_id', userId)
    .eq('invoice_id', invoiceId);

  if (txErr) {
    throw new Error(txErr.message || 'Gagal menghapus transaksi di Supabase');
  }

  const { error: invErr } = await supabase
    .from('invoices')
    .update({ status: 'Belum Bayar', paid_at: null })
    .eq('user_id', userId)
    .eq('id', invoiceId);

  if (invErr) {
    throw new Error(invErr.message || 'Gagal membatalkan status tagihan di Supabase');
  }
}

export async function insertActivityLogToSupabase(
  userId: string,
  entry: ActivityLogEntry
): Promise<void> {
  const id = isValidUuid(entry.id) ? entry.id : generateUuid();
  const { error } = await supabase.from('activity_logs').insert({
    id,
    user_id: userId,
    action: entry.action.slice(0, 140),
    details: encodeActivityDetails(entry).slice(0, 1000),
  });

  if (error) {
    throw new Error(error.message || 'Gagal menulis log aktivitas ke Supabase');
  }
}

export function subscribeSupabaseTableChanges(
  userId: string,
  onTableChange: () => void
): () => void {
  const channel: RealtimeChannel = supabase
    .channel(`barokah-sync-${userId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'customers',
        filter: `user_id=eq.${userId}`,
      },
      onTableChange
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'invoices',
        filter: `user_id=eq.${userId}`,
      },
      onTableChange
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'transactions',
        filter: `user_id=eq.${userId}`,
      },
      onTableChange
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'activity_logs',
        filter: `user_id=eq.${userId}`,
      },
      onTableChange
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}

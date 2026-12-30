import type {
  ActivationStatus,
  ActivityLogEntry,
  BillingRecord,
  Customer,
  MikrotikCustomerStatus,
  MikrotikRouter,
  PaymentRecord,
  TransactionEntry,
  WifiPackage,
} from '../types/billing';

export type CustomerImportMode = 'merge' | 'replace';

export interface ParsedCustomerImportRow {
  id: string;
  name: string;
  address: string;
  whatsapp: string;
  packageName: string;
  monthlyFee: number;
  firstBillingDate: string;
  installationDate?: string;
  installationFee?: number;
  activationStatus?: ActivationStatus;
  pppoeUsername?: string;
  pppoePassword?: string;
  routerId?: string;
  routerLabel?: string;
  pppoeProfile?: string;
  localAddress?: string;
  remoteAddress?: string;
  mikrotikStatus?: MikrotikCustomerStatus;
}

export interface CustomerImportPreview {
  nextCustomers: Customer[];
  removedCustomers: Customer[];
  addedCount: number;
  updatedCount: number;
  removedCount: number;
  duplicateInFileCount: number;
  matchedExistingCount: number;
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickRowValue(row: Record<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    const val = row[alias];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return val;
    }
  }
  return '';
}

function normalizeRupiahNumber(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  const cleaned = String(raw ?? '').replace(/[^0-9-]/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

function normalizeDateCell(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    // Excel serial date (epoch 1899-12-30)
    const ms = Math.round((raw - 25569) * 86400 * 1000);
    const dt = new Date(ms);
    if (!Number.isNaN(dt.getTime())) {
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  const s = String(raw).trim();
  if (!s || s === '-') return '';
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }
  return s;
}

function normalizeActivationStatus(raw: unknown): ActivationStatus | undefined {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s || s === '-') return undefined;
  if (s.includes('gratis') || s.includes('free')) return 'Gratis';
  if (s.includes('aktif') || s.includes('lunas') || s.includes('selesai')) return 'Aktif';
  if (s.includes('menunggu') || s.includes('pending') || s.includes('tunggu')) return 'Menunggu';
  return undefined;
}

function normalizeMikrotikStatus(raw: unknown): MikrotikCustomerStatus | undefined {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s || s === '-') return undefined;
  if (s.includes('isolir') || s.includes('suspend')) return 'Isolir';
  if (s.includes('non') || s.includes('disable') || s.includes('putus') || s.includes('off')) {
    return 'Non Aktif';
  }
  if (s.includes('aktif') || s.includes('online') || s.includes('enable') || s.includes('active')) {
    return 'Aktif';
  }
  return undefined;
}

function cleanOptionalCell(raw: unknown): string | undefined {
  const s = String(raw ?? '').trim();
  if (!s || s === '-') return undefined;
  return s;
}

function getRouterDisplayName(routerId: string | undefined, routers: MikrotikRouter[]): string {
  if (!routerId) return '';
  const match = routers.find((r) => r.id === routerId);
  return match ? match.name || match.host || match.id : routerId;
}

function resolveRouterIdFromLabel(
  label: string | undefined,
  routers: MikrotikRouter[]
): string | undefined {
  if (!label) return undefined;
  const clean = label.trim().toLowerCase();
  if (!clean || clean === '-') return undefined;
  const match = routers.find(
    (r) =>
      r.id.trim().toLowerCase() === clean ||
      (r.name || '').trim().toLowerCase() === clean ||
      (r.host || '').trim().toLowerCase() === clean
  );
  return match ? match.id : undefined;
}

function parseMaxBrkSeq(ids: string[]): number {
  let max = 0;
  for (const id of ids) {
    const m = String(id || '').match(/(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > max && n < 1_000_000) {
        max = n;
      }
    }
  }
  return max;
}

function generateNextCustomerCode(existingIds: Set<string>): string {
  let seq = parseMaxBrkSeq(Array.from(existingIds)) + 1;
  let candidate = `BRK-${String(seq).padStart(3, '0')}`;
  while (existingIds.has(candidate.toUpperCase())) {
    seq += 1;
    candidate = `BRK-${String(seq).padStart(3, '0')}`;
  }
  existingIds.add(candidate.toUpperCase());
  return candidate;
}

function getDateStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildCustomerExportRows(
  customers: Customer[],
  routers: MikrotikRouter[] = [],
  opts?: { includePppoePassword?: boolean }
): Array<Record<string, string | number>> {
  const includePassword = Boolean(opts?.includePppoePassword);
  return customers.map((c) => {
    const row: Record<string, string | number> = {
      'No. Registrasi / ID': c.id,
      'Nama Pelanggan': c.name,
      Alamat: c.address || '',
      'Nomor WhatsApp / HP': c.whatsapp || '',
      'Paket / Kecepatan WiFi': c.packageName || '',
      'Tagihan Bulanan (Rp)': Number(c.monthlyFee) || 0,
      'Tanggal/Periode Tagihan Pertama': c.firstBillingDate || '',
      'Tanggal Pasang': c.installationDate || '',
      'Biaya Awal (Rp)': Number(c.installationFee ?? 0) || 0,
      'Status Aktivasi': c.activationStatus || 'Menunggu',
      'Username PPPoE': c.pppoeUsername || '',
      'Router MikroTik': getRouterDisplayName(c.routerId, routers),
      'Profil PPPoE MikroTik': c.pppoeProfile || '',
      'Local Address PPPoE': c.localAddress || '',
      'Remote Address PPPoE': c.remoteAddress || '',
      'Status MikroTik Saat Ini': c.mikrotikStatus ?? 'Aktif',
    };
    if (includePassword) {
      row['Password PPPoE'] = c.pppoePassword || '';
    }
    return row;
  });
}

export function buildCustomerTemplateRows(
  routers: MikrotikRouter[] = []
): Array<Record<string, string | number>> {
  const sampleRouter = routers[0]?.name || 'Router Utama';
  return [
    {
      'No. Registrasi / ID': 'BRK-001',
      'Nama Pelanggan': 'Khoirimah',
      Alamat: 'Jl. Merdeka No. 10',
      'Nomor WhatsApp / HP': '085233334444',
      'Paket / Kecepatan WiFi': '10 Mbps',
      'Tagihan Bulanan (Rp)': 150000,
      'Tanggal/Periode Tagihan Pertama': getDateStamp(),
      'Tanggal Pasang': getDateStamp(),
      'Biaya Awal (Rp)': 150000,
      'Status Aktivasi': 'Aktif',
      'Username PPPoE': 'khoirimah',
      'Router MikroTik': sampleRouter,
      'Profil PPPoE MikroTik': '10Mbps',
      'Local Address PPPoE': '10.10.10.1',
      'Remote Address PPPoE': '10.10.10.11',
      'Status MikroTik Saat Ini': 'Aktif',
    },
  ];
}

export async function exportCustomersToXlsx(
  customers: Customer[],
  routers: MikrotikRouter[] = [],
  opts?: { includePppoePassword?: boolean; filename?: string }
): Promise<void> {
  const XLSX = await import('xlsx');
  const rows = buildCustomerExportRows(customers, routers, {
    includePppoePassword: opts?.includePppoePassword,
  });
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Pelanggan');
  XLSX.writeFile(wb, opts?.filename || `Pelanggan_AbrizamBilling_${getDateStamp()}.xlsx`);
}

export async function exportCustomersToCsv(
  customers: Customer[],
  routers: MikrotikRouter[] = [],
  opts?: { includePppoePassword?: boolean; filename?: string }
): Promise<void> {
  const XLSX = await import('xlsx');
  const rows = buildCustomerExportRows(customers, routers, {
    includePppoePassword: opts?.includePppoePassword,
  });
  const ws = XLSX.utils.json_to_sheet(rows);
  const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = opts?.filename || `Pelanggan_AbrizamBilling_${getDateStamp()}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export async function exportCustomerTemplateXlsx(
  routers: MikrotikRouter[] = []
): Promise<void> {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.json_to_sheet(buildCustomerTemplateRows(routers));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template_Pelanggan');
  XLSX.writeFile(wb, 'Template_Import_Pelanggan_AbrizamBilling.xlsx');
}

export async function parseCustomersFromFile(
  file: File,
  routers: MikrotikRouter[],
  fallbackFirstBillingDate: string
): Promise<ParsedCustomerImportRow[]> {
  const buffer = await file.arrayBuffer();
  const XLSX = await import('xlsx');
  const data = new Uint8Array(buffer);
  const workbook = XLSX.read(data, { type: 'array', cellDates: true });
  const preferredSheetName =
    workbook.SheetNames.find((n) => /pelanggan|customer/i.test(n)) || workbook.SheetNames[0];
  const sheet = workbook.Sheets[preferredSheetName];
  if (!sheet) return [];

  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
  });
  if (!rawRows.length) return [];

  const parsed: ParsedCustomerImportRow[] = [];
  for (const rawRow of rawRows) {
    const row: Record<string, unknown> = {};
    Object.keys(rawRow).forEach((key) => {
      row[normalizeHeaderKey(key)] = rawRow[key];
    });

    const name = String(
      pickRowValue(row, ['nama pelanggan', 'nama', 'pelanggan', 'name', 'customer name'])
    ).trim();
    if (!name) continue;

    const id = String(
      pickRowValue(row, [
        'no. registrasi / id',
        'no registrasi / id',
        'no. registrasi',
        'no registrasi',
        'no_registrasi',
        'id pelanggan',
        'id',
        'kode',
        'kode pelanggan',
      ])
    ).trim();

    const address = String(pickRowValue(row, ['alamat', 'address'])).trim();
    const whatsapp = String(
      pickRowValue(row, [
        'nomor whatsapp / hp',
        'nomor whatsapp',
        'no whatsapp',
        'no wa',
        'no. wa',
        'no hp',
        'whatsapp',
        'no_wa',
        'telepon',
        'hp',
        'phone',
      ])
    ).trim();

    const packageName = String(
      pickRowValue(row, [
        'paket / kecepatan wifi',
        'paket/kecepatan wifi',
        'paket wifi',
        'paket',
        'kecepatan',
        'package_name',
        'package',
      ])
    ).trim();

    const monthlyFee = normalizeRupiahNumber(
      pickRowValue(row, [
        'tagihan bulanan (rp)',
        'tagihan bulanan',
        'tagihan',
        'nominal',
        'harga',
        'monthly_fee',
        'biaya bulanan',
      ])
    );

    const firstBillingDate =
      normalizeDateCell(
        pickRowValue(row, [
          'tanggal/periode tagihan pertama',
          'tanggal / periode tagihan pertama',
          'periode tagihan pertama',
          'tanggal tagihan pertama',
          'tagihan pertama',
          'first_billing_date',
        ])
      ) || fallbackFirstBillingDate;

    const installationDate =
      normalizeDateCell(
        pickRowValue(row, ['tanggal pasang', 'tgl pasang', 'installation_date'])
      ) || undefined;

    const rawInstallFee = pickRowValue(row, [
      'biaya awal (rp)',
      'biaya awal',
      'biaya pasang',
      'installation_fee',
    ]);
    const installationFee =
      rawInstallFee !== '' ? normalizeRupiahNumber(rawInstallFee) : undefined;

    const activationStatus = normalizeActivationStatus(
      pickRowValue(row, ['status aktivasi', 'aktivasi', 'activation_status'])
    );

    const pppoeUsername = cleanOptionalCell(
      pickRowValue(row, ['username pppoe', 'pppoe username', 'pppoe_username', 'pppoe'])
    );
    const pppoePassword = cleanOptionalCell(
      pickRowValue(row, ['password pppoe', 'pppoe password', 'pppoe_password'])
    );
    const routerLabel = cleanOptionalCell(
      pickRowValue(row, ['router mikrotik', 'router', 'router_id', 'nama router'])
    );
    const routerId = resolveRouterIdFromLabel(routerLabel, routers);
    const pppoeProfile = cleanOptionalCell(
      pickRowValue(row, [
        'profil pppoe mikrotik',
        'profil pppoe',
        'pppoe profile',
        'pppoe_profile',
        'profile',
      ])
    );
    const localAddress = cleanOptionalCell(
      pickRowValue(row, ['local address pppoe', 'local address', 'local_address'])
    );
    const remoteAddress = cleanOptionalCell(
      pickRowValue(row, ['remote address pppoe', 'remote address', 'remote_address'])
    );
    const mikrotikStatus = normalizeMikrotikStatus(
      pickRowValue(row, [
        'status mikrotik saat ini',
        'status mikrotik',
        'mikrotik status',
        'status',
      ])
    );

    parsed.push({
      id,
      name,
      address,
      whatsapp,
      packageName,
      monthlyFee,
      firstBillingDate,
      installationDate,
      installationFee,
      activationStatus,
      pppoeUsername,
      pppoePassword,
      routerId,
      routerLabel,
      pppoeProfile,
      localAddress,
      remoteAddress,
      mikrotikStatus,
    });
  }

  return parsed;
}

export function buildCustomerImportPreview(
  existingCustomers: Customer[],
  parsedRows: ParsedCustomerImportRow[],
  mode: CustomerImportMode
): CustomerImportPreview {
  const nowIso = new Date().toISOString();

  // Deduplicate incoming rows within the same uploaded file by registration ID or PPPoE username
  const dedupedRows: ParsedCustomerImportRow[] = [];
  const seenFileIds = new Set<string>();
  const seenFilePppoe = new Set<string>();
  let duplicateInFileCount = 0;

  for (const row of parsedRows) {
    const idKey = row.id ? row.id.trim().toLowerCase() : '';
    const pppoeKey = row.pppoeUsername ? row.pppoeUsername.trim().toLowerCase() : '';

    if ((idKey && seenFileIds.has(idKey)) || (pppoeKey && seenFilePppoe.has(pppoeKey))) {
      duplicateInFileCount += 1;
      continue;
    }
    if (idKey) seenFileIds.add(idKey);
    if (pppoeKey) seenFilePppoe.add(pppoeKey);
    dedupedRows.push(row);
  }

  const findExistingMatch = (list: Customer[], row: ParsedCustomerImportRow): number => {
    const idKey = row.id ? row.id.trim().toLowerCase() : '';
    const pppoeKey = row.pppoeUsername ? row.pppoeUsername.trim().toLowerCase() : '';
    if (idKey) {
      const idxById = list.findIndex((c) => c.id.trim().toLowerCase() === idKey);
      if (idxById >= 0) return idxById;
    }
    if (pppoeKey) {
      const idxByPppoe = list.findIndex(
        (c) => c.pppoeUsername && c.pppoeUsername.trim().toLowerCase() === pppoeKey
      );
      if (idxByPppoe >= 0) return idxByPppoe;
    }
    return -1;
  };

  if (mode === 'merge') {
    const nextCustomers = [...existingCustomers];
    const usedCodesUpper = new Set(nextCustomers.map((c) => c.id.trim().toUpperCase()));
    let addedCount = 0;
    let updatedCount = 0;

    for (const row of dedupedRows) {
      const matchedIdx = findExistingMatch(nextCustomers, row);
      if (matchedIdx >= 0) {
        const existing = nextCustomers[matchedIdx];
        nextCustomers[matchedIdx] = {
          ...existing,
          id: existing.id,
          supabaseId: existing.supabaseId,
          name: row.name,
          address: row.address || existing.address,
          whatsapp: row.whatsapp || existing.whatsapp,
          packageName: row.packageName || existing.packageName,
          monthlyFee: row.monthlyFee > 0 ? row.monthlyFee : existing.monthlyFee,
          firstBillingDate: row.firstBillingDate || existing.firstBillingDate,
          installationDate: row.installationDate ?? existing.installationDate,
          installationFee:
            row.installationFee !== undefined ? row.installationFee : existing.installationFee,
          activationStatus: row.activationStatus ?? existing.activationStatus,
          pppoeUsername: row.pppoeUsername ?? existing.pppoeUsername,
          pppoePassword: row.pppoePassword ?? existing.pppoePassword,
          routerId: row.routerId ?? existing.routerId,
          pppoeProfile: row.pppoeProfile ?? existing.pppoeProfile,
          localAddress: row.localAddress ?? existing.localAddress,
          remoteAddress: row.remoteAddress ?? existing.remoteAddress,
          mikrotikStatus: row.mikrotikStatus ?? existing.mikrotikStatus ?? 'Aktif',
          lastStatusAt: nowIso,
        };
        updatedCount += 1;
      } else {
        const assignedId = row.id || generateNextCustomerCode(usedCodesUpper);
        usedCodesUpper.add(assignedId.toUpperCase());
        nextCustomers.push({
          id: assignedId,
          name: row.name,
          address: row.address,
          whatsapp: row.whatsapp,
          packageName: row.packageName,
          monthlyFee: row.monthlyFee,
          firstBillingDate: row.firstBillingDate,
          installationDate: row.installationDate,
          installationFee: row.installationFee ?? 0,
          activationStatus: row.activationStatus ?? 'Menunggu',
          pppoeUsername: row.pppoeUsername,
          pppoePassword: row.pppoePassword,
          routerId: row.routerId,
          pppoeProfile: row.pppoeProfile,
          localAddress: row.localAddress,
          remoteAddress: row.remoteAddress,
          mikrotikStatus: row.mikrotikStatus ?? 'Aktif',
          lastStatusAt: nowIso,
        });
        addedCount += 1;
      }
    }

    return {
      nextCustomers,
      removedCustomers: [],
      addedCount,
      updatedCount,
      removedCount: 0,
      duplicateInFileCount,
      matchedExistingCount: updatedCount,
    };
  }

  // REPLACE ALL mode: output contains ONLY unique rows from uploaded file.
  // Existing supabaseId is retained for matched rows so billing history stays intact
  // while obsolete old rows are cleanly removed.
  const usedCodesUpper = new Set<string>();
  const matchedExistingIndices = new Set<number>();
  const nextCustomers: Customer[] = [];
  let addedCount = 0;
  let updatedCount = 0;

  for (const row of dedupedRows) {
    const matchedIdx = findExistingMatch(existingCustomers, row);
    if (matchedIdx >= 0 && !matchedExistingIndices.has(matchedIdx)) {
      matchedExistingIndices.add(matchedIdx);
      const existing = existingCustomers[matchedIdx];
      const finalId = row.id || existing.id;
      usedCodesUpper.add(finalId.toUpperCase());
      nextCustomers.push({
        ...existing,
        id: finalId,
        supabaseId: existing.supabaseId,
        name: row.name,
        address: row.address,
        whatsapp: row.whatsapp,
        packageName: row.packageName,
        monthlyFee: row.monthlyFee,
        firstBillingDate: row.firstBillingDate,
        installationDate: row.installationDate,
        installationFee: row.installationFee ?? 0,
        activationStatus: row.activationStatus ?? existing.activationStatus ?? 'Menunggu',
        pppoeUsername: row.pppoeUsername,
        pppoePassword: row.pppoePassword ?? existing.pppoePassword,
        routerId: row.routerId,
        pppoeProfile: row.pppoeProfile,
        localAddress: row.localAddress,
        remoteAddress: row.remoteAddress,
        mikrotikStatus: row.mikrotikStatus ?? 'Aktif',
        lastStatusAt: nowIso,
      });
      updatedCount += 1;
    } else {
      const assignedId = row.id || generateNextCustomerCode(usedCodesUpper);
      usedCodesUpper.add(assignedId.toUpperCase());
      nextCustomers.push({
        id: assignedId,
        name: row.name,
        address: row.address,
        whatsapp: row.whatsapp,
        packageName: row.packageName,
        monthlyFee: row.monthlyFee,
        firstBillingDate: row.firstBillingDate,
        installationDate: row.installationDate,
        installationFee: row.installationFee ?? 0,
        activationStatus: row.activationStatus ?? 'Menunggu',
        pppoeUsername: row.pppoeUsername,
        pppoePassword: row.pppoePassword,
        routerId: row.routerId,
        pppoeProfile: row.pppoeProfile,
        localAddress: row.localAddress,
        remoteAddress: row.remoteAddress,
        mikrotikStatus: row.mikrotikStatus ?? 'Aktif',
        lastStatusAt: nowIso,
      });
      addedCount += 1;
    }
  }

  const removedCustomers = existingCustomers.filter((_, idx) => !matchedExistingIndices.has(idx));

  return {
    nextCustomers,
    removedCustomers,
    addedCount,
    updatedCount,
    removedCount: removedCustomers.length,
    duplicateInFileCount,
    matchedExistingCount: updatedCount,
  };
}

export async function exportFullWorkspaceBackupXlsx(params: {
  customers: Customer[];
  billingRecords: BillingRecord[];
  payments: PaymentRecord[];
  transactions: TransactionEntry[];
  packages: WifiPackage[];
  activities: ActivityLogEntry[];
  routers: MikrotikRouter[];
  selectedMonth: number;
  selectedYear: number;
  businessName?: string;
  includePppoePassword?: boolean;
}): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();

  // Sheet 1: Pelanggan
  const customerRows = buildCustomerExportRows(params.customers, params.routers, {
    includePppoePassword: params.includePppoePassword,
  });
  const wsCustomers = XLSX.utils.json_to_sheet(
    customerRows.length ? customerRows : [{ Info: 'Tidak ada data pelanggan' }]
  );
  XLSX.utils.book_append_sheet(wb, wsCustomers, 'Pelanggan');

  // Sheet 2: Tagihan (all recorded payments across periods + current period unpaid bills)
  const customerById = new Map(params.customers.map((c) => [c.id, c]));
  const paidKeys = new Set<string>();
  const billRows: Array<Record<string, string | number>> = [];

  for (const p of params.payments) {
    const cust = customerById.get(p.customerId);
    const periodKey = `${p.billingYear}-${String(p.billingMonth).padStart(2, '0')}`;
    paidKeys.add(`${p.customerId}::${periodKey}`);
    billRows.push({
      'No. Registrasi / ID': p.customerId,
      'Nama Pelanggan': cust?.name || p.customerId,
      'Paket WiFi': cust?.packageName || '-',
      'Periode Tagihan': periodKey,
      'Nominal (Rp)': Number(p.amount) || 0,
      Status: 'Lunas',
      'Metode Pembayaran': p.method || '-',
      'Tanggal Bayar': p.paidDate || '-',
      'Penerima / Role': p.confirmedByName
        ? `${p.confirmedByName}${p.collectorRole ? ` (${p.collectorRole})` : ''}`
        : p.collectorRole || '-',
      'Status Setoran': p.depositStatus || '-',
    });
  }

  for (const rec of params.billingRecords) {
    if (rec.status === 'Lunas') continue;
    const periodKey = `${params.selectedYear}-${String(params.selectedMonth).padStart(2, '0')}`;
    if (paidKeys.has(`${rec.customer.id}::${periodKey}`)) continue;
    billRows.push({
      'No. Registrasi / ID': rec.customer.id,
      'Nama Pelanggan': rec.customer.name,
      'Paket WiFi': rec.customer.packageName || '-',
      'Periode Tagihan': periodKey,
      'Nominal (Rp)': Number(rec.customer.monthlyFee) || 0,
      Status: rec.status,
      'Metode Pembayaran': '-',
      'Tanggal Bayar': '-',
      'Penerima / Role': '-',
      'Status Setoran': '-',
    });
  }

  const wsBills = XLSX.utils.json_to_sheet(
    billRows.length ? billRows : [{ Info: 'Tidak ada data tagihan' }]
  );
  XLSX.utils.book_append_sheet(wb, wsBills, 'Tagihan');

  // Sheet 3: Transaksi
  const txRows = params.transactions.map((tx) => ({
    'ID Transaksi': tx.id,
    Tanggal: tx.createdAt || '',
    Pelanggan: tx.customerName || tx.customerId || '-',
    'ID Invoice': tx.invoiceId || '-',
    'Nominal (Rp)': Number(tx.amount) || 0,
    'Metode Pembayaran': tx.paymentMethod || '-',
    Catatan: tx.notes || '',
    Penerima: tx.confirmedByName || '-',
    Role: tx.collectorRole || '-',
    'Status Setoran': tx.depositStatus || '-',
  }));
  const wsTx = XLSX.utils.json_to_sheet(
    txRows.length ? txRows : [{ Info: 'Tidak ada data transaksi' }]
  );
  XLSX.utils.book_append_sheet(wb, wsTx, 'Transaksi');

  // Sheet 4: Paket
  const pkgRows = params.packages.map((pkg) => ({
    'ID Paket': pkg.id,
    'Nama Paket': pkg.name,
    Kecepatan: pkg.speed || '-',
    'Harga Bulanan (Rp)': Number(pkg.price) || 0,
    'Profil PPPoE': pkg.pppoeProfile || '-',
    Deskripsi: pkg.description || '',
  }));
  const wsPackages = XLSX.utils.json_to_sheet(
    pkgRows.length ? pkgRows : [{ Info: 'Tidak ada data paket' }]
  );
  XLSX.utils.book_append_sheet(wb, wsPackages, 'Paket');

  // Sheet 5: Log Aktivitas
  const logRows = params.activities.map((act) => ({
    Waktu: act.timestamp || '',
    Pengguna: act.username || '-',
    Kategori: act.category || '-',
    Aksi: act.action || '',
    Detail: act.detail || '',
    Perangkat: act.deviceLabel || '-',
  }));
  const wsLogs = XLSX.utils.json_to_sheet(
    logRows.length ? logRows : [{ Info: 'Tidak ada log aktivitas' }]
  );
  XLSX.utils.book_append_sheet(wb, wsLogs, 'Log Aktivitas');

  const safeBrand = (params.businessName || 'AbrizamBilling')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'AbrizamBilling';
  XLSX.writeFile(wb, `Backup_Lengkap_${safeBrand}_${getDateStamp()}.xlsx`);
}

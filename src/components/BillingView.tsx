import { useState } from 'react';
import {
  CalendarCheck2,
  CheckCircle2,
  Coins,
  FileImage,
  History,
  MessageCircle,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Send,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type {
  AuthUser,
  BillingRecord,
  CashierDeposit,
  Customer,
  DepositStatus,
  PaymentMethodLabels,
  ReceiptExtraFeeItem,
  ReceiptSettings,
  StatusFilter,
  TransactionEntry,
  WifiPackage,
} from '../types/billing';
import {
  buildReceiptWALink,
  buildReminderWALink,
  formatDateTimeIndo,
  formatRupiah,
  formatTanggalLengkap,
  getMonthYearLabel,
  getPaymentMethodLabel,
  getUsagePeriod,
} from '../utils/billing';
import { isAdminUser, isKasirUser } from '../utils/rbac';
import { BulkLateWaModal } from './BulkLateWaModal';
import { ExportMenuButton } from './ExportMenuButton';
import { OfficialReceiptModal } from './OfficialReceiptModal';
import { StatusBadge } from './StatusBadge';
import { ThermalReceiptModal } from './ThermalReceiptModal';
import { createDefaultReceiptSettings } from '../utils/officialReceipt';

interface BillingViewProps {
  currentUser?: AuthUser | null;
  records: BillingRecord[];
  periodRecords?: BillingRecord[];
  transactions?: TransactionEntry[];
  kasirDeposits?: CashierDeposit[];
  packages?: WifiPackage[];
  totalCustomerCount: number;
  deferredCustomerCount?: number;
  statusFilter: StatusFilter;
  onStatusFilterChange: (filter: StatusFilter) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  selectedMonth: number;
  selectedYear: number;
  businessName?: string;
  brandName: string;
  logoUrl?: string;
  dueDay?: number;
  receiptFooter?: string;
  receiptSettings?: ReceiptSettings;
  workspaceId?: string;
  paymentMethodLabels?: PaymentMethodLabels;
  onSaveExtraFees?: (
    customerId: string,
    billingYear: number,
    billingMonth: number,
    extraFees: ReceiptExtraFeeItem[]
  ) => void;
  totals: {
    totalBRI: number;
    totalDana: number;
    totalTunai: number;
    briCount?: number;
    danaCount?: number;
    tunaiCount?: number;
    totalIncome: number;
    adminMainBalance?: number;
    kasirHeldBalance?: number;
    kasirPendingDepositBalance?: number;
  };
  onOpenPayModal: (customer: Customer) => void;
  onCancelPayment: (customer: Customer) => void;
  onGenerateMonthlyInvoices?: () => Promise<void>;
  onSubmitKasirDeposit?: (payload: {
    paymentIds: string[];
    transactionIds: string[];
    totalAmount: number;
    note: string;
  }) => Promise<void>;
  onConfirmKasirDeposit?: (depositId: string) => Promise<void>;
  onRejectKasirDeposit?: (depositId: string) => Promise<void>;
  onGoToCustomers: () => void;
  onExportExcel: () => void;
  onExportCSV: () => void;
  onShowToast?: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

const FILTER_OPTIONS: StatusFilter[] = [
  'Semua',
  'Lunas',
  'Belum Bayar',
  'Tunggakan/Terlambat',
];

function getDepositBadge(status?: DepositStatus) {
  if (status === 'held_kasir') {
    return {
      label: 'Tertahan di Kasir',
      cls: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (status === 'pending_deposit') {
    return {
      label: 'Menunggu Konfirmasi Setoran',
      cls: 'bg-blue-50 text-blue-800 border-blue-200',
    };
  }
  if (status === 'deposited') {
    return {
      label: 'Sudah Disetor ke Admin',
      cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    };
  }
  return {
    label: 'Masuk Saldo Admin',
    cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  };
}

export function BillingView({
  currentUser,
  records,
  periodRecords,
  transactions = [],
  kasirDeposits = [],
  packages = [],
  totalCustomerCount,
  deferredCustomerCount = 0,
  statusFilter,
  onStatusFilterChange,
  searchQuery,
  onSearchChange,
  selectedMonth,
  selectedYear,
  businessName,
  brandName,
  logoUrl,
  dueDay = 5,
  receiptFooter = 'Layanan Anda tetap aktif. Sampai jumpa bulan depan!',
  receiptSettings,
  workspaceId,
  paymentMethodLabels,
  onSaveExtraFees,
  totals,
  onOpenPayModal,
  onCancelPayment,
  onGenerateMonthlyInvoices,
  onSubmitKasirDeposit,
  onConfirmKasirDeposit,
  onRejectKasirDeposit,
  onGoToCustomers,
  onExportExcel,
  onExportCSV,
  onShowToast,
}: BillingViewProps) {
  const usagePeriod = getUsagePeriod(selectedMonth, selectedYear);
  const usageLabel = getMonthYearLabel(usagePeriod.month, usagePeriod.year);
  const isAdmin = isAdminUser(currentUser);
  const isKasir = isKasirUser(currentUser);

  const [depositNote, setDepositNote] = useState('');
  const [depositBusy, setDepositBusy] = useState(false);
  const [generatingInvoices, setGeneratingInvoices] = useState(false);
  const [bulkWaOpen, setBulkWaOpen] = useState(false);
  const [receiptTarget, setReceiptTarget] = useState<BillingRecord | null>(null);
  const [officialReceiptTarget, setOfficialReceiptTarget] = useState<BillingRecord | null>(null);

  const resolvedReceiptSettings =
    receiptSettings ||
    createDefaultReceiptSettings({
      businessName,
      waBrandName: brandName,
      logoUrl,
      receiptFooter,
    });

  const briLabel = getPaymentMethodLabel('Transfer BRI', paymentMethodLabels);
  const danaLabel = getPaymentMethodLabel('Transfer Dana', paymentMethodLabels);
  const tunaiLabel = getPaymentMethodLabel('Tunai', paymentMethodLabels);
  const totalMethodCount =
    (totals.briCount ?? 0) + (totals.danaCount ?? 0) + (totals.tunaiCount ?? 0);

  // Use the exact same period-scoped, deduplicated billing records used by dashboardStats
  // so Total Pendapatan Pembayaran Siap Setor and Saldo yang Akan Disetor are always identical.
  const allPeriodRecords = periodRecords ?? records;
  const lateRecords = allPeriodRecords.filter((r) => r.status === 'Tunggakan/Terlambat');
  const heldPaymentRecords = allPeriodRecords.filter(
    (r) => r.status === 'Lunas' && r.payment?.depositStatus === 'held_kasir'
  );
  const heldAmount = heldPaymentRecords.reduce(
    (sum, r) => sum + (Number(r.payment?.amount) || 0),
    0
  );
  const pendingDepositAmount = totals.kasirPendingDepositBalance ?? 0;
  const pendingDeposits = kasirDeposits.filter((d) => d.status === 'pending');

  const handleSubmitDeposit = async () => {
    if (!onSubmitKasirDeposit || heldPaymentRecords.length === 0) return;
    setDepositBusy(true);
    try {
      const paymentIds: string[] = [];
      const relatedIdSet = new Set<string>();
      for (const rec of heldPaymentRecords) {
        const p = rec.payment;
        if (!p) continue;
        paymentIds.push(p.id);
        relatedIdSet.add(p.id);
        if (p.supabaseInvoiceId) relatedIdSet.add(p.supabaseInvoiceId);
        if (p.supabaseTransactionId) relatedIdSet.add(p.supabaseTransactionId);
      }
      const txIds = transactions
        .filter(
          (t) =>
            relatedIdSet.has(t.id) || (t.invoiceId ? relatedIdSet.has(t.invoiceId) : false)
        )
        .map((t) => t.id);
      await onSubmitKasirDeposit({
        paymentIds,
        transactionIds: Array.from(new Set([...Array.from(relatedIdSet), ...txIds])),
        totalAmount: heldAmount,
        note: depositNote.trim(),
      });
      setDepositNote('');
    } finally {
      setDepositBusy(false);
    }
  };

  return (
    <div className="space-y-2.5 sm:space-y-3">
      {/* RINGKASAN METODE BAYAR & SALDO SETORAN */}
      <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-200 space-y-1.5 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs">
          <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1 sm:gap-1.5">
            <span className="px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-md bg-blue-50 text-blue-800 border border-blue-200 font-semibold truncate text-[10.5px] sm:text-xs">
              {briLabel}: {totals.briCount ?? 0} ({formatRupiah(totals.totalBRI)})
            </span>
            <span className="px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-md bg-sky-50 text-sky-800 border border-sky-200 font-semibold truncate text-[10.5px] sm:text-xs">
              {danaLabel}: {totals.danaCount ?? 0} ({formatRupiah(totals.totalDana)})
            </span>
            <span className="px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold truncate text-[10.5px] sm:text-xs">
              {tunaiLabel}: {totals.tunaiCount ?? 0} ({formatRupiah(totals.totalTunai)})
            </span>
          </div>
          <span className="font-bold text-slate-900 font-mono text-[11px] sm:text-xs">
            Total: {totalMethodCount} · {formatRupiah(totals.totalIncome)}
          </span>
        </div>

        {(typeof totals.adminMainBalance === 'number' ||
          typeof totals.kasirHeldBalance === 'number') && (
          <div
            className={`grid grid-cols-2 ${
              pendingDepositAmount > 0 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
            } gap-1.5 pt-1.5 border-t border-slate-100 text-[10.5px] sm:text-xs`}
          >
            <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 px-2 py-1 flex items-center justify-between gap-1">
              <span className="text-emerald-900 font-semibold truncate">Saldo Admin</span>
              <span className="font-mono font-bold text-emerald-800 shrink-0">
                {formatRupiah(totals.adminMainBalance ?? totals.totalIncome)}
              </span>
            </div>
            <div className="rounded-lg bg-amber-50/70 border border-amber-200 px-2 py-1 flex items-center justify-between gap-1">
              <span className="text-amber-900 font-semibold truncate">Tertahan Kasir</span>
              <span className="font-mono font-bold text-amber-800 shrink-0">
                {formatRupiah(heldAmount)}
              </span>
            </div>
            {pendingDepositAmount > 0 && (
              <div className="col-span-2 sm:col-span-1 rounded-lg bg-blue-50/70 border border-blue-200 px-2 py-1 flex items-center justify-between gap-1">
                <span className="text-blue-900 font-semibold truncate">Menunggu ACC</span>
                <span className="font-mono font-bold text-blue-800 shrink-0">
                  {formatRupiah(pendingDepositAmount)}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* PANEL SETORAN KASIR KE ADMIN */}
      {(isKasir || isAdmin) &&
        (heldPaymentRecords.length > 0 || kasirDeposits.length > 0 || pendingDepositAmount > 0) && (
          <section className="bg-white rounded-xl p-2.5 sm:p-3 border border-amber-200 space-y-2 no-print">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Coins className="w-4 h-4 text-amber-600 shrink-0" />
                <div>
                  <h3 className="font-bold text-xs sm:text-sm text-slate-900">
                    Setoran Kasir ke Admin
                  </h3>
                  <p className="hidden sm:block text-[11px] text-slate-500">
                    Pembayaran yang dikonfirmasi Kasir berstatus Lunas di semua akun, namun nominal masuk ke saldo utama Admin setelah dikonfirmasi di sini.
                  </p>
                </div>
              </div>
              {pendingDeposits.length > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[11px] font-bold font-mono">
                  {pendingDeposits.length} menunggu konfirmasi
                </span>
              )}
            </div>

            {/* Kasir Held Balance Submission */}
            {!isAdmin && heldPaymentRecords.length > 0 && onSubmitKasirDeposit && (
              <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-amber-950">
                    Saldo yang Akan Disetor ({heldPaymentRecords.length} transaksi siap setor)
                  </span>
                  <span className="font-mono font-extrabold text-sm text-amber-900">
                    {formatRupiah(heldAmount)}
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={depositNote}
                    onChange={(e) => setDepositNote(e.target.value)}
                    placeholder="Catatan setoran (mis: Setoran tunai/transfer ke Admin)"
                    className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl border border-amber-200 bg-white text-xs outline-none focus:border-emerald-700"
                  />
                  <button
                    type="button"
                    disabled={depositBusy}
                    onClick={() => void handleSubmitDeposit()}
                    className="min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Coins className="w-3.5 h-3.5" />
                    {depositBusy ? 'Mengajukan...' : 'Ajukan Setoran ke Admin'}
                  </button>
                </div>
              </div>
            )}

            {/* Deposit Requests & Confirmation */}
            {kasirDeposits.length > 0 && (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {kasirDeposits.slice(0, 10).map((dep) => (
                  <div
                    key={dep.id}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-white"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-900">
                          {dep.kasirName} ({dep.kasirEmail})
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                            dep.status === 'confirmed'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : dep.status === 'rejected'
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {dep.status === 'confirmed'
                            ? `Diterima Admin${dep.reviewedByName ? ` (${dep.reviewedByName})` : ''}`
                            : dep.status === 'rejected'
                            ? 'Ditolak'
                            : 'Menunggu Konfirmasi Admin'}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-slate-500">
                        {dep.paymentIds.length} transaksi · {formatDateTimeIndo(dep.submittedAt)}
                        {dep.note ? ` · ${dep.note}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-bold text-sm text-emerald-800">
                        {formatRupiah(dep.amount)}
                      </span>
                      {isAdmin && dep.status === 'pending' && (
                        <>
                          {onConfirmKasirDeposit && (
                            <button
                              type="button"
                              onClick={() => void onConfirmKasirDeposit(dep.id)}
                              className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Konfirmasi Terima
                            </button>
                          )}
                          {onRejectKasirDeposit && (
                            <button
                              type="button"
                              onClick={() => void onRejectKasirDeposit(dep.id)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[11px] font-semibold cursor-pointer"
                            >
                              Tolak
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

      {/* SEARCH, FILTER & EXPORT/CETAK */}
      <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-200 space-y-2 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
          <div className="relative w-full lg:flex-1 lg:max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Cari nama, ID, alamat, atau nomor WA..."
              className="w-full min-h-[38px] pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:bg-white focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 transition"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onGenerateMonthlyInvoices && isAdmin && (
              <button
                type="button"
                disabled={generatingInvoices}
                onClick={() => {
                  setGeneratingInvoices(true);
                  void onGenerateMonthlyInvoices().finally(() => setGeneratingInvoices(false));
                }}
                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {generatingInvoices ? (
                  <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin text-emerald-700" />
                ) : (
                  <CalendarCheck2 className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
                )}
                {generatingInvoices ? 'Membuat...' : 'Generate'}
              </button>
            )}
            {lateRecords.length > 0 && (
              <button
                type="button"
                onClick={() => setBulkWaOpen(true)}
                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                WA Telat ({lateRecords.length})
              </button>
            )}
            <ExportMenuButton
              onExportExcel={onExportExcel}
              onExportCSV={onExportCSV}
              compact
              className="shrink-0"
            />
          </div>
        </div>

        {deferredCustomerCount > 0 && (
          <div className="rounded-lg bg-blue-50/70 border border-blue-200 px-2.5 py-1 text-[11px] text-blue-900">
            <strong>{deferredCustomerCount} pelanggan</strong> tagihan pertama di bulan berikutnya (belum masuk periode{' '}
            <strong>{getMonthYearLabel(selectedMonth, selectedYear)}</strong>).
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {FILTER_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => onStatusFilterChange(option)}
              className={`min-h-[30px] px-2.5 py-0.5 rounded-md text-[11px] sm:text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                statusFilter === option
                  ? 'theme-btn-primary text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      {/* PRINT-ONLY TABLE VIEW */}
      <div className="hidden print-only">
        <div className="mb-4 pb-3 border-b border-slate-300">
          <h1 className="text-lg font-bold text-slate-900">
            LAPORAN TAGIHAN WIFI — {brandName}
          </h1>
          <p className="text-xs text-slate-700 mt-1">
            Periode Bayar: {getMonthYearLabel(selectedMonth, selectedYear)} | Pemakaian
            Bulan: {usageLabel} | Status: {statusFilter}
          </p>
          <p className="text-xs font-semibold text-slate-900 mt-1.5">
            {briLabel}: {totals.briCount ?? 0} ({formatRupiah(totals.totalBRI)}) | {danaLabel}:{' '}
            {totals.danaCount ?? 0} ({formatRupiah(totals.totalDana)}) | {tunaiLabel}:{' '}
            {totals.tunaiCount ?? 0} ({formatRupiah(totals.totalTunai)}) | Total:{' '}
            {totalMethodCount} pelanggan ({formatRupiah(totals.totalIncome)})
          </p>
        </div>

        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Nama</th>
              <th>Paket</th>
              <th>Tagihan</th>
              <th>Status</th>
              <th>Metode, Konfirmator &amp; Tanggal</th>
            </tr>
          </thead>
          <tbody>
            {records.map(({ customer, payment, status }) => (
              <tr key={customer.supabaseId ? `${customer.id}::${customer.supabaseId}` : customer.id}>
                <td>{customer.id}</td>
                <td>{customer.name}</td>
                <td>{customer.packageName || '-'}</td>
                <td>{formatRupiah(customer.monthlyFee)}</td>
                <td>{status}</td>
                <td>
                  {payment
                    ? `${getPaymentMethodLabel(payment.method, paymentMethodLabels)} (${formatTanggalLengkap(
                        payment.paidDate
                      )})${payment.confirmedByName ? ` · Oleh ${payment.confirmedByName}` : ''}`
                    : '-'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* INTERACTIVE BILLING CARDS */}
      <div className="no-print">
        {records.length === 0 ? (
          <div className="bg-white rounded-2xl p-10 text-center border border-slate-200">
            {totalCustomerCount === 0 ? (
              <div className="space-y-3 max-w-sm mx-auto">
                <p className="text-sm text-slate-600">
                  Data pelanggan masih kosong. Tambahkan pelanggan terlebih dahulu untuk mencatat tagihan bulanan.
                </p>
                <button
                  type="button"
                  onClick={onGoToCustomers}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold transition cursor-pointer"
                >
                  Buka Menu Pelanggan
                </button>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                Tidak ada tagihan yang sesuai dengan filter pencarian.
              </p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
            {records.map(({ customer, payment, status }) => {
              const depBadge = payment ? getDepositBadge(payment.depositStatus) : null;
              return (
                <article
                  key={customer.supabaseId ? `${customer.id}::${customer.supabaseId}` : customer.id}
                  className="bg-white rounded-xl p-3 sm:p-3.5 border border-slate-200 flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-bold text-sm sm:text-base text-slate-900 truncate leading-snug">
                          {customer.name}
                        </h3>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] sm:text-xs text-slate-500">
                          <span className="font-mono font-medium text-slate-700">
                            {customer.id}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{customer.packageName || 'Paket WiFi'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{usageLabel}</span>
                        </div>
                      </div>
                      <StatusBadge status={status} />
                    </div>

                    <div className="flex items-baseline justify-between pt-1.5 border-t border-slate-100">
                      <span className="text-[11px] sm:text-xs text-slate-500">Tagihan Bulanan</span>
                      <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900">
                        {formatRupiah(customer.monthlyFee)}
                      </span>
                    </div>

                    {payment && (
                      <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-lg px-2.5 py-1.5 text-[11px] sm:text-xs text-emerald-950 space-y-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span>
                            Metode:{' '}
                            <strong className="font-semibold">
                              {getPaymentMethodLabel(payment.method, paymentMethodLabels)}
                            </strong>
                          </span>
                          <span className="font-mono text-[10.5px] sm:text-xs">
                            {formatTanggalLengkap(payment.paidDate)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px]">
                          {payment.confirmedByName && (
                            <span className="inline-flex items-center gap-1 text-emerald-800 font-medium">
                              <UserCheck className="w-3 h-3" />
                              Oleh: {payment.confirmedByName}
                            </span>
                          )}
                          {depBadge && (
                            <span
                              className={`px-1.5 py-0.5 rounded border font-semibold ${depBadge.cls}`}
                            >
                              {depBadge.label}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* ACTION BUTTONS */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {!payment ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenPayModal(customer)}
                          className="flex-1 min-h-[36px] bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold py-1.5 px-3 rounded-lg inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          Tandai Lunas
                        </button>
                        <a
                          href={buildReminderWALink(
                            customer,
                            status,
                            selectedMonth,
                            selectedYear,
                            brandName,
                            dueDay
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 min-h-[36px] bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-semibold py-1.5 px-3 rounded-lg inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap"
                        >
                          <Send className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                          Pengingat
                        </a>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setOfficialReceiptTarget({ customer, payment, status })}
                          className="flex-1 min-h-[36px] bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold py-1.5 px-2.5 rounded-lg inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap cursor-pointer"
                        >
                          <FileImage className="w-3.5 h-3.5 shrink-0" />
                          Kuitansi JPG
                        </button>
                        <a
                          href={buildReceiptWALink(
                            customer,
                            {
                              ...payment,
                              method: getPaymentMethodLabel(
                                payment.method,
                                paymentMethodLabels
                              ) as typeof payment.method,
                            },
                            selectedMonth,
                            selectedYear,
                            brandName,
                            receiptFooter
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 min-h-[36px] bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold py-1.5 px-2.5 rounded-lg inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap"
                        >
                          <Receipt className="w-3.5 h-3.5 shrink-0" />
                          Teks WA
                        </a>
                        <button
                          type="button"
                          onClick={() => setReceiptTarget({ customer, payment, status })}
                          className="flex-1 min-h-[36px] bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold py-1.5 px-2.5 rounded-lg inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5 shrink-0" />
                          Thermal
                        </button>
                        <button
                          type="button"
                          onClick={() => onCancelPayment(customer)}
                          className="min-h-[36px] px-2.5 py-1.5 bg-white hover:bg-red-50 text-red-700 border border-red-200 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                          Batal Lunas
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* RIWAYAT TRANSAKSI (SUPABASE TRANSACTIONS) */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden no-print">
        <div className="px-3.5 sm:px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-emerald-700" />
            <h3 className="font-bold text-xs sm:text-sm text-slate-900">
              Riwayat Transaksi Cloud
            </h3>
          </div>
          <span className="text-[11px] font-mono text-slate-500">
            {transactions.length} transaksi
          </span>
        </div>

        {transactions.length === 0 ? (
          <p className="p-4 text-center text-xs text-slate-500">
            Belum ada riwayat transaksi tersimpan. Tandai tagihan sebagai Lunas untuk mencatat transaksi.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
            {transactions.slice(0, 50).map((tx) => {
              const depBadge = getDepositBadge(tx.depositStatus);
              return (
                <div
                  key={tx.id}
                  className="px-3.5 sm:px-4 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-xs sm:text-sm text-slate-900 truncate">
                        {tx.customerName || 'Pembayaran WiFi'}
                      </span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
                        {getPaymentMethodLabel(tx.paymentMethod, paymentMethodLabels)}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${depBadge.cls}`}
                      >
                        {depBadge.label}
                      </span>
                    </div>
                    {tx.confirmedByName && (
                      <p className="text-[11px] font-semibold text-emerald-800 mt-0.5">
                        Dikonfirmasi oleh: {tx.confirmedByName}
                      </p>
                    )}
                    {tx.notes && (
                      <p className="text-xs text-slate-500 mt-0.5 truncate">{tx.notes}</p>
                    )}
                  </div>
                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0">
                    <span className="font-mono tabular-nums font-bold text-xs sm:text-sm text-emerald-800">
                      +{formatRupiah(tx.amount)}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">
                      {formatDateTimeIndo(tx.createdAt)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <BulkLateWaModal
        isOpen={bulkWaOpen}
        records={lateRecords}
        selectedMonth={selectedMonth}
        selectedYear={selectedYear}
        waBrandName={brandName}
        dueDay={dueDay}
        onClose={() => setBulkWaOpen(false)}
        onShowToast={onShowToast}
      />

      <ThermalReceiptModal
        isOpen={Boolean(receiptTarget)}
        record={receiptTarget}
        businessName={businessName}
        brandName={brandName}
        logoUrl={logoUrl}
        packages={packages}
        selectedMonth={selectedMonth}
        selectedYear={selectedYear}
        paymentMethodLabels={paymentMethodLabels}
        receiptFooter={receiptFooter}
        fallbackCollectorName={currentUser?.displayName || 'Admin'}
        onClose={() => setReceiptTarget(null)}
        onShowToast={onShowToast}
      />

      <OfficialReceiptModal
        isOpen={Boolean(officialReceiptTarget)}
        record={officialReceiptTarget}
        workspaceId={workspaceId}
        settings={resolvedReceiptSettings}
        fallbackLogoUrl={logoUrl}
        packages={packages}
        selectedMonth={selectedMonth}
        selectedYear={selectedYear}
        paymentMethodLabels={paymentMethodLabels}
        onSaveExtraFees={onSaveExtraFees}
        onClose={() => setOfficialReceiptTarget(null)}
        onShowToast={onShowToast}
      />
    </div>
  );
}

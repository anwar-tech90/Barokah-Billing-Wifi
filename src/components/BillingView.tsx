import {
  CheckCircle2,
  Printer,
  Receipt,
  Search,
  Send,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type { BillingRecord, Customer, StatusFilter } from '../types/billing';
import {
  buildReceiptWALink,
  buildReminderWALink,
  formatRupiah,
  formatShortCustomerId,
  formatTanggalLengkap,
  getMonthYearLabel,
  getUsagePeriod,
} from '../utils/billing';
import { ExportMenuButton } from './ExportMenuButton';
import { StatusBadge } from './StatusBadge';

interface BillingViewProps {
  records: BillingRecord[];
  totalCustomerCount: number;
  statusFilter: StatusFilter;
  onStatusFilterChange: (filter: StatusFilter) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  selectedMonth: number;
  selectedYear: number;
  brandName: string;
  dueDay?: number;
  receiptFooter?: string;
  totals: {
    totalBRI: number;
    totalDana: number;
    totalTunai: number;
    totalIncome: number;
  };
  methodLabels?: {
    bankLabel: string;
    ewalletLabel: string;
    cashLabel: string;
  };
  onOpenPayModal: (customer: Customer) => void;
  onCancelPayment: (customer: Customer) => void;
  onGoToCustomers: () => void;
  onExportExcel: () => void;
  onExportCSV: () => void;
  onPrint: () => void;
}

const FILTER_OPTIONS: StatusFilter[] = [
  'Semua',
  'Lunas',
  'Belum Bayar',
  'Tunggakan/Terlambat',
];

export function BillingView({
  records,
  totalCustomerCount,
  statusFilter,
  onStatusFilterChange,
  searchQuery,
  onSearchChange,
  selectedMonth,
  selectedYear,
  brandName,
  dueDay = 5,
  receiptFooter = 'Layanan Anda tetap aktif. Sampai jumpa bulan depan!',
  totals,
  methodLabels,
  onOpenPayModal,
  onCancelPayment,
  onGoToCustomers,
  onExportExcel,
  onExportCSV,
  onPrint,
}: BillingViewProps) {
  const usagePeriod = getUsagePeriod(selectedMonth, selectedYear);
  const usageLabel = getMonthYearLabel(usagePeriod.month, usagePeriod.year);
  const bankLabel = methodLabels?.bankLabel || 'Transfer BRI';
  const ewalletLabel = methodLabels?.ewalletLabel || 'Transfer Dana';
  const cashLabel = methodLabels?.cashLabel || 'Tunai';

  return (
    <div className="space-y-4">
      {/* SEARCH, FILTER & EXPORT/CETAK */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Cari nama, ID, alamat, atau nomor WA..."
              className="w-full min-h-[44px] pl-10 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:bg-white focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 transition"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ExportMenuButton onExportExcel={onExportExcel} onExportCSV={onExportCSV} />
            <button
              type="button"
              onClick={onPrint}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-4 h-4 shrink-0" />
              Cetak
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
          {FILTER_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => onStatusFilterChange(option)}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                statusFilter === option
                  ? 'bg-emerald-800 text-white shadow-xs'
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
            {bankLabel}: {formatRupiah(totals.totalBRI)} | {ewalletLabel}:{' '}
            {formatRupiah(totals.totalDana)} | {cashLabel}: {formatRupiah(totals.totalTunai)} |
            Total Akumulasi: {formatRupiah(totals.totalIncome)}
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
              <th>Metode & Tanggal</th>
              <th>Petugas</th>
            </tr>
          </thead>
          <tbody>
            {records.map(({ customer, payment, status }) => (
              <tr key={customer.id}>
                <td>{formatShortCustomerId(customer.id)}</td>
                <td>{customer.name}</td>
                <td>{customer.packageName || '-'}</td>
                <td>{formatRupiah(customer.monthlyFee)}</td>
                <td>{status}</td>
                <td>
                  {payment
                    ? `${payment.method} (${formatTanggalLengkap(payment.paidDate)})`
                    : '-'}
                </td>
                <td>
                  {payment
                    ? `${payment.collectedByName || payment.collectedByUsername || '-'}${
                        payment.collectedByIsAdmin === false
                          ? payment.settledToAdmin
                            ? ' (Disetor ke Admin)'
                            : ' (Tertahan di Kasir)'
                          : ''
                      }`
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
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {records.map(({ customer, payment, status }) => (
              <article
                key={customer.id}
                className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-bold text-base text-slate-900 truncate">
                        {customer.name}
                      </h3>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                        <span className="font-mono font-medium text-slate-700">
                          {formatShortCustomerId(customer.id)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{customer.packageName || 'Paket WiFi'}</span>
                        <span aria-hidden="true">·</span>
                        <span>Pemakaian {usageLabel}</span>
                      </div>
                    </div>
                    <StatusBadge status={status} />
                  </div>

                  <div className="flex items-baseline justify-between pt-2 border-t border-slate-100">
                    <span className="text-xs text-slate-500">Tagihan Bulanan</span>
                    <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                      {formatRupiah(customer.monthlyFee)}
                    </span>
                  </div>

                  {payment && (
                    <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-xl px-3.5 py-2.5 text-xs text-emerald-950 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          Metode: <strong className="font-semibold">{payment.method}</strong>
                        </span>
                        <span className="font-mono text-[11px] sm:text-xs">
                          {formatTanggalLengkap(payment.paidDate)}
                        </span>
                      </div>
                      {(payment.collectedByName || payment.collectedByUsername) && (
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-emerald-800 pt-0.5 border-t border-emerald-200/60">
                          <span className="inline-flex items-center gap-1.5">
                            <UserCheck className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Transaksi oleh:{' '}
                              <strong className="font-semibold">
                                {payment.collectedByName || payment.collectedByUsername}
                              </strong>
                              {payment.collectedByUsername ? (
                                <span className="font-mono text-emerald-700">
                                  {' '}
                                  (@{payment.collectedByUsername})
                                </span>
                              ) : null}
                            </span>
                          </span>
                          {payment.collectedByIsAdmin === false && (
                            <span
                              className={`px-1.5 py-0.5 rounded font-semibold ${
                                payment.settledToAdmin
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : payment.depositId
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {payment.settledToAdmin
                                ? 'Disetor ke Admin'
                                : payment.depositId
                                ? 'Menunggu Setoran'
                                : 'Tertahan di Kasir'}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* ACTION BUTTONS */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {!payment ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onOpenPayModal(customer)}
                        className="flex-1 min-h-[44px] bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold py-2.5 px-4 rounded-xl inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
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
                        className="flex-1 min-h-[44px] bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-semibold py-2.5 px-4 rounded-xl inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap"
                      >
                        <Send className="w-4 h-4 shrink-0 text-amber-700" />
                        Pengingat
                      </a>
                    </>
                  ) : (
                    <>
                      <a
                        href={buildReceiptWALink(
                          customer,
                          payment,
                          selectedMonth,
                          selectedYear,
                          brandName,
                          receiptFooter
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 min-h-[44px] bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold py-2.5 px-4 rounded-xl inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap"
                      >
                        <Receipt className="w-4 h-4 shrink-0" />
                        Kuitansi
                      </a>
                      <button
                        type="button"
                        onClick={() => onCancelPayment(customer)}
                        className="min-h-[44px] px-3.5 py-2.5 bg-white hover:bg-red-50 text-red-700 border border-red-200 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap cursor-pointer"
                      >
                        <XCircle className="w-4 h-4 shrink-0" />
                        Batal Lunas
                      </button>
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

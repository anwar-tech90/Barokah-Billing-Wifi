import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  BookOpen,
  CalendarRange,
  Clock,
  Cloud,
  Coins,
  CreditCard,
  Edit2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Globe,
  Plus,
  Router,
  Send,
  ShieldAlert,
  Ticket,
  UserPlus,
  Users,
  Wallet,
  Wifi,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  BillingRecord,
  Customer,
  PaymentRecord,
  StatusNotificationEvent,
} from '../types/billing';
import {
  buildReminderWALink,
  BULAN_INDO,
  formatDateTimeIndo,
  formatRupiah,
  formatTanggalRingkas,
  getMonthYearLabel,
  getUsagePeriod,
} from '../utils/billing';

interface DashboardStats {
  totalCustomers: number;
  lunasCount: number;
  belumBayarCount: number;
  terlambatCount: number;
  totalBRI: number;
  totalDana: number;
  totalTunai: number;
  countBRI: number;
  countDana: number;
  countTunai: number;
  totalIncome: number;
  estimatedTotalIncome?: number;
  totalMasukAdmin?: number;
  totalKasirTertahan?: number;
  totalExpenses: number;
  netIncome: number;
  mikrotikAktif: number;
  mikrotikNonAktif: number;
  mikrotikIsolir: number;
  mikrotikTotalPppoe: number;
  hasConnectedMikrotik: boolean;
  lateList: BillingRecord[];
}

interface DashboardViewProps {
  stats: DashboardStats;
  payments: PaymentRecord[];
  recentNotifications: StatusNotificationEvent[];
  selectedMonth: number;
  selectedYear: number;
  waBrandName: string;
  dueStartDay?: number;
  dueDay: number;
  paymentMethods?: {
    bankLabel: string;
    ewalletLabel: string;
    cashLabel: string;
  };
  isAdmin?: boolean;
  canAccessMikrotik?: boolean;
  canAccessRemoteOnt?: boolean;
  canFullManageCustomers?: boolean;
  pendingDepositCount?: number;
  onEditPaymentMethods?: () => void;
  onOpenPayModal: (customer: Customer) => void;
  onOpenQuickPay: () => void;
  onOpenAddCustomer: () => void;
  onOpenNotifications: () => void;
  onNavigateTab: (
    tab:
      | 'customers'
      | 'packages'
      | 'billing'
      | 'deposits'
      | 'mikrotik'
      | 'remote-ont'
      | 'account'
  ) => void;
  onOpenAccountSection: (section: 'packages' | 'expenses' | 'tickets') => void;
  onOpenCloudModal?: () => void;
}

interface MonthlyChartPoint {
  shortLabel: string;
  fullLabel: string;
  total: number;
  isCurrent: boolean;
}

function formatCompactYAxis(value: number): string {
  if (value === 0) return '0';
  if (value >= 1_000_000) {
    const jt = value / 1_000_000;
    return `${Number.isInteger(jt) ? jt : jt.toFixed(1).replace('.', ',')}jt`;
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)}rb`;
  }
  return String(value);
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: MonthlyChartPoint }>;
}

function RevenueTooltip({ active, payload }: ChartTooltipProps) {
  if (!active || !payload || !payload.length) return null;
  const item = payload[0].payload;

  return (
    <div className="bg-emerald-950 text-white px-3 py-2 rounded-lg shadow-lg border border-emerald-800 text-xs">
      <p className="font-semibold text-emerald-200">
        {item.fullLabel}
        {item.isCurrent ? ' (Aktif)' : ''}
      </p>
      <p className="mt-0.5 font-mono tabular-nums font-bold text-sm text-white">
        {formatRupiah(item.total)}
      </p>
    </div>
  );
}

export function DashboardView({
  stats,
  payments,
  recentNotifications,
  selectedMonth,
  selectedYear,
  waBrandName,
  dueStartDay = 1,
  dueDay,
  paymentMethods,
  isAdmin = false,
  canAccessMikrotik = true,
  canAccessRemoteOnt = canAccessMikrotik,
  canFullManageCustomers = true,
  pendingDepositCount = 0,
  onEditPaymentMethods,
  onOpenPayModal,
  onOpenQuickPay,
  onOpenAddCustomer,
  onOpenNotifications,
  onNavigateTab,
  onOpenAccountSection,
  onOpenCloudModal,
}: DashboardViewProps) {
  const [hideBookkeeping, setHideBookkeeping] = useState(false);
  const usagePeriod = getUsagePeriod(selectedMonth, selectedYear);
  const unpaidTotal = stats.belumBayarCount + stats.terlambatCount;
  const estimatedTotalIncome = stats.estimatedTotalIncome ?? stats.totalIncome;
  const remainingReceivable = Math.max(0, estimatedTotalIncome - stats.totalIncome);
  const totalKasirTertahan = stats.totalKasirTertahan ?? 0;
  const totalMasukAdmin = stats.totalMasukAdmin ?? stats.totalIncome;
  const bankLabel = paymentMethods?.bankLabel || 'Transfer BRI';
  const ewalletLabel = paymentMethods?.ewalletLabel || 'Transfer Dana';
  const cashLabel = paymentMethods?.cashLabel || 'Tunai';

  const monthlyComparisonData = useMemo<MonthlyChartPoint[]>(() => {
    const baseTotalMonths = selectedYear * 12 + (selectedMonth - 1);
    const points: MonthlyChartPoint[] = [];

    for (let offset = 5; offset >= 0; offset--) {
      const target = baseTotalMonths - offset;
      const year = Math.floor(target / 12);
      const month = (target % 12) + 1;

      const total = payments.reduce((sum, p) => {
        if (p.billingMonth === month && p.billingYear === year) {
          return sum + (Number(p.amount) || 0);
        }
        return sum;
      }, 0);

      points.push({
        shortLabel: `${BULAN_INDO[month - 1].slice(0, 3)} ${String(year).slice(-2)}`,
        fullLabel: getMonthYearLabel(month, year),
        total,
        isCurrent: offset === 0,
      });
    }

    return points;
  }, [payments, selectedMonth, selectedYear]);

  const quickMenu = [
    {
      label: 'Bayar Cepat',
      icon: Zap,
      bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      onClick: onOpenQuickPay,
      visible: true,
    },
    {
      label: 'Pelanggan',
      icon: Users,
      bg: 'bg-green-50 text-emerald-700 border-emerald-200',
      onClick: () => onNavigateTab('customers'),
      visible: true,
    },
    {
      label: 'Tambah',
      icon: UserPlus,
      bg: 'bg-teal-50 text-teal-700 border-teal-200',
      onClick: onOpenAddCustomer,
      visible: canFullManageCustomers,
    },
    {
      label: 'Pembukuan',
      icon: BookOpen,
      bg: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      onClick: () => onOpenAccountSection('expenses'),
      visible: true,
    },
    {
      label: 'Paket WiFi',
      icon: Wifi,
      bg: 'bg-green-50 text-green-700 border-green-200',
      onClick: () => onNavigateTab('packages'),
      visible: isAdmin,
    },
    {
      label: 'Isolir',
      icon: ShieldAlert,
      bg: 'bg-red-50 text-red-700 border-red-200',
      onClick: () => onNavigateTab('mikrotik'),
      visible: canAccessMikrotik,
    },
    {
      label: 'MikroTik',
      icon: Router,
      bg: 'bg-blue-50 text-blue-700 border-blue-200',
      onClick: () => onNavigateTab('mikrotik'),
      visible: canAccessMikrotik,
    },
    {
      label: pendingDepositCount > 0 ? `Setoran (${pendingDepositCount})` : 'Setoran',
      icon: Coins,
      bg: 'bg-amber-50 text-amber-700 border-amber-200',
      onClick: () => onNavigateTab('deposits'),
      visible: true,
    },
    {
      label: 'Laporan',
      icon: FileSpreadsheet,
      bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      onClick: () => onNavigateTab('billing'),
      visible: true,
    },
    {
      label: 'Remote ONT',
      icon: Globe,
      bg: 'bg-cyan-50 text-cyan-700 border-cyan-200',
      onClick: () => onNavigateTab('remote-ont'),
      visible: canAccessRemoteOnt,
    },
    {
      label: 'Cloud Saya',
      icon: Cloud,
      bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      onClick: () => (onOpenCloudModal ? onOpenCloudModal() : onNavigateTab('account')),
      visible: true,
    },
    {
      label: 'Tiket',
      icon: Ticket,
      bg: 'bg-slate-100 text-slate-700 border-slate-200',
      onClick: () => onOpenAccountSection('tickets'),
      visible: true,
    },
  ].filter((item) => item.visible);

  return (
    <div className="space-y-3.5">
      {/* RINGKASAN HARI INI (COMPACT 4-KOLOM KPI) */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <BarChart3 className="w-4 h-4 text-emerald-700" />
            <h2 className="text-sm font-bold text-slate-900">Ringkasan Hari Ini</h2>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1 text-slate-600 font-semibold">
              <CalendarRange className="w-3.5 h-3.5 text-emerald-700" />
              <span>
                Tgl {dueStartDay}–{dueDay}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-slate-600">{formatTanggalRingkas()}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="bg-white rounded-xl p-3 border border-slate-200">
            <div className="flex items-center justify-between text-[11px] font-semibold text-blue-700">
              <span>Pelanggan Total</span>
              <Users className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            </div>
            <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 leading-tight">
              {stats.totalCustomers}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              {stats.lunasCount} Lunas · {unpaidTotal} Belum
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab('mikrotik')}
            className="bg-white hover:bg-emerald-50/40 rounded-xl p-3 border border-emerald-200 text-left transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-700">
              <span className="truncate">
                {stats.hasConnectedMikrotik ? 'Aktif PPPoE' : 'Aktif MikroTik'}
              </span>
              <Wifi className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            </div>
            <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-700 leading-tight">
              {stats.mikrotikAktif}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              {stats.mikrotikNonAktif} Non Aktif · {stats.mikrotikIsolir} Isolir
            </p>
          </button>

          <div className="bg-white rounded-xl p-3 border border-amber-200">
            <div className="flex items-center justify-between text-[11px] font-semibold text-amber-700">
              <span>Belum Bayar</span>
              <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            </div>
            <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-amber-700 leading-tight">
              {unpaidTotal}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              {stats.terlambatCount} Terlambat (&gt;Tgl {dueDay})
            </p>
          </div>

          <div className="bg-white rounded-xl p-3 border border-emerald-200">
            <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-800">
              <span>Pendapatan</span>
              <Coins className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            </div>
            <p className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 truncate leading-tight">
              {formatRupiah(stats.totalIncome)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              Est: <span className="font-mono font-semibold text-emerald-700">{formatRupiah(estimatedTotalIncome)}</span>
            </p>
          </div>
        </div>
      </section>

      {/* PEMASUKAN PER METODE & PEMBUKUAN BULAN INI (RINGKAS) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
        <section className="lg:col-span-7 bg-gradient-to-br from-emerald-950 via-emerald-900 to-emerald-800 rounded-xl p-3.5 sm:p-4 text-white">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold tracking-tight text-white">
                Pemasukan Bulan Ini
              </h2>
              <p className="text-[11px] text-emerald-200">
                {getMonthYearLabel(selectedMonth, selectedYear)} · Pemakaian{' '}
                {getMonthYearLabel(usagePeriod.month, usagePeriod.year)}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {isAdmin && onEditPaymentMethods && (
                <button
                  type="button"
                  onClick={onEditPaymentMethods}
                  className="min-h-[28px] px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <Edit2 className="w-3 h-3" />
                  <span>Edit Metode</span>
                </button>
              )}
              <Wallet className="w-4 h-4 text-emerald-300 shrink-0" />
            </div>
          </div>

          <div className="mt-2.5 divide-y divide-white/15 text-xs sm:text-sm">
            <div className="py-1.5 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-emerald-100 min-w-0">
                <CreditCard className="w-3.5 h-3.5 text-blue-300 shrink-0" />
                <span className="truncate">
                  {bankLabel} :{' '}
                  <strong className="font-mono text-white">{stats.countBRI}</strong>
                </span>
              </span>
              <span className="font-mono tabular-nums font-semibold shrink-0">
                = {formatRupiah(stats.totalBRI)}
              </span>
            </div>

            <div className="py-1.5 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-emerald-100 min-w-0">
                <Wallet className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <span className="truncate">
                  {ewalletLabel} :{' '}
                  <strong className="font-mono text-white">{stats.countDana}</strong>
                </span>
              </span>
              <span className="font-mono tabular-nums font-semibold shrink-0">
                = {formatRupiah(stats.totalDana)}
              </span>
            </div>

            <div className="py-1.5 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-emerald-100 min-w-0">
                <Banknote className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span className="truncate">
                  {cashLabel} :{' '}
                  <strong className="font-mono text-white">{stats.countTunai}</strong>
                </span>
              </span>
              <span className="font-mono tabular-nums font-semibold shrink-0">
                = {formatRupiah(stats.totalTunai)}
              </span>
            </div>

            <div className="pt-2 mt-0.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-xs font-bold text-emerald-300 block">
                    Jumlah : {stats.lunasCount} pelanggan
                  </span>
                  <span className="text-[10px] text-emerald-200/80">
                    Total Terbayar Bulan Ini
                  </span>
                </div>
                <span className="text-base font-bold font-mono tabular-nums text-white shrink-0">
                  {formatRupiah(stats.totalIncome)}
                </span>
              </div>

              <div className="rounded-lg bg-white/10 px-2.5 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
                <span className="text-emerald-100">
                  Estimasi Semua Bayar ({stats.totalCustomers} Plg):{' '}
                  <strong className="font-mono text-white">
                    {formatRupiah(estimatedTotalIncome)}
                  </strong>
                </span>
                <span className="text-amber-200 font-mono">
                  Sisa: {formatRupiah(remainingReceivable)}
                </span>
              </div>

              {totalKasirTertahan > 0 && (
                <div className="rounded-lg bg-amber-500/20 border border-amber-300/30 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-emerald-100">
                    Kas Admin: <strong className="font-mono text-white">{formatRupiah(totalMasukAdmin)}</strong> · Tertahan Kasir:{' '}
                    <strong className="font-mono text-amber-200">{formatRupiah(totalKasirTertahan)}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('deposits')}
                    className="text-amber-200 hover:text-white font-bold underline cursor-pointer"
                  >
                    Setoran
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white rounded-xl p-3.5 sm:p-4 border border-slate-200 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="font-bold text-sm text-slate-900">Pembukuan Bulan Ini</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setHideBookkeeping((v) => !v)}
                  aria-label="Sembunyikan/Tampilkan nominal"
                  className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  {hideBookkeeping ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAccountSection('expenses')}
                  className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                >
                  Buka
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <p className="text-[11px] text-slate-500">Pemasukan</p>
                <p className="mt-0.5 text-xs sm:text-sm font-bold font-mono tabular-nums text-emerald-700 truncate">
                  {hideBookkeeping ? 'Rp •••••' : formatRupiah(stats.totalIncome)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Pengeluaran</p>
                <p className="mt-0.5 text-xs sm:text-sm font-bold font-mono tabular-nums text-red-600 truncate">
                  {hideBookkeeping ? 'Rp •••••' : formatRupiah(stats.totalExpenses)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Bersih</p>
                <p className="mt-0.5 text-xs sm:text-sm font-bold font-mono tabular-nums text-slate-900 truncate">
                  {hideBookkeeping ? 'Rp •••••' : formatRupiah(stats.netIncome)}
                </p>
              </div>
            </div>
          </div>

          <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-600">
            <span>
              <strong className="font-mono text-emerald-700">{stats.lunasCount}</strong> Lunas
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span>
              <strong className="font-mono text-amber-700">{stats.belumBayarCount}</strong> Belum
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span>
              <strong className="font-mono text-red-700">{stats.terlambatCount}</strong> Terlambat
            </span>
          </div>
        </section>
      </div>

      {/* MENU UTAMA (RINGKAS) */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5">
          <Zap className="w-4 h-4 text-amber-500" />
          <h2 className="text-sm font-bold text-slate-900">Menu Utama</h2>
        </div>

        <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
          {quickMenu.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                className="bg-white hover:bg-emerald-50/50 border border-slate-200 rounded-xl p-2 flex flex-col items-center justify-center gap-1.5 text-center transition cursor-pointer min-h-[66px]"
              >
                <div
                  className={`w-8 h-8 rounded-lg border flex items-center justify-center ${item.bg}`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <span className="text-[11px] font-semibold text-slate-800 leading-tight truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* PERBANDINGAN PENDAPATAN BULANAN (DI BAWAH MENU UTAMA & RINGKAS) */}
      <section className="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-200">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 mb-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <BarChart3 className="w-4 h-4 text-emerald-700 shrink-0" />
            <h2 className="font-bold text-sm text-slate-900 truncate">
              Perbandingan Pendapatan Bulanan
            </h2>
            <span className="hidden sm:inline text-xs text-slate-400">·</span>
            <span className="hidden sm:inline text-xs text-slate-500 truncate">
              {getMonthYearLabel(selectedMonth, selectedYear)} vs 5 bulan lalu
            </span>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-slate-600 shrink-0">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-xs bg-emerald-300 inline-block" />
              5 Bulan Lalu
            </span>
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
              <span className="w-2 h-2 rounded-xs bg-emerald-800 inline-block" />
              Bulan Berjalan
            </span>
          </div>
        </div>

        <div className="w-full h-[155px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={monthlyComparisonData}
              margin={{ top: 4, right: 6, left: -14, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis
                dataKey="shortLabel"
                axisLine={false}
                tickLine={false}
                tick={{ fill: '#475569', fontSize: 11, fontWeight: 500 }}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tickFormatter={formatCompactYAxis}
                tick={{ fill: '#64748b', fontSize: 10 }}
                width={48}
              />
              <Tooltip cursor={{ fill: '#f1f5f9' }} content={<RevenueTooltip />} />
              <Bar dataKey="total" radius={[6, 6, 0, 0]} maxBarSize={36}>
                {monthlyComparisonData.map((entry) => (
                  <Cell
                    key={entry.fullLabel}
                    fill={entry.isCurrent ? '#065f46' : '#6ee7b7'}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* NOTIFIKASI MIKROTIK TERBARU + WARNING LIST TERLAMBAT */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        <section className="lg:col-span-5 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Router className="w-4 h-4 text-emerald-700" />
              <h3 className="font-bold text-xs sm:text-sm text-slate-900">
                Aktivitas Status MikroTik
              </h3>
            </div>
            <button
              type="button"
              onClick={onOpenNotifications}
              className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
            >
              Semua Log
            </button>
          </div>

          {recentNotifications.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500">
              Belum ada notifikasi perubahan status (Aktif / Non Aktif / Isolir).
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentNotifications.slice(0, 4).map((ev) => (
                <div key={ev.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {ev.customerName}
                    </p>
                    <p className="text-[11px] font-mono text-slate-400">
                      {formatDateTimeIndo(ev.timestamp)}
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border shrink-0 ${
                      ev.newStatus === 'Aktif'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : ev.newStatus === 'Isolir'
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {ev.newStatus}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-7 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-red-50/60">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <div className="min-w-0">
                <h3 className="font-bold text-xs sm:text-sm text-slate-900 truncate">
                  Warning List Pelanggan Terlambat
                </h3>
                <p className="text-[11px] text-slate-500 truncate">
                  Belum bayar &gt; Tgl {dueDay} {getMonthYearLabel(selectedMonth, selectedYear)}
                </p>
              </div>
            </div>
            <span className="font-mono tabular-nums text-xs font-bold text-red-700 shrink-0">
              {stats.lateList.length} pelanggan
            </span>
          </div>

          {stats.lateList.length === 0 ? (
            <div className="p-4 text-center">
              {stats.totalCustomers === 0 ? (
                <div className="space-y-2.5">
                  <p className="text-xs text-slate-500">
                    Data pelanggan masih kosong. Tambahkan pelanggan untuk mulai mencatat tagihan.
                  </p>
                  {canFullManageCustomers && (
                    <button
                      type="button"
                      onClick={onOpenAddCustomer}
                      className="inline-flex items-center justify-center min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold gap-1.5 transition cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Tambah Pelanggan Pertama
                    </button>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Tidak ada pelanggan yang terlambat pada periode ini.
                </p>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {stats.lateList.map(({ customer, status }) => (
                <div
                  key={customer.id}
                  className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/70 transition"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs sm:text-sm">
                      <span className="font-bold text-slate-900 truncate">
                        {customer.name}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 shrink-0">
                        {customer.id}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                      <span>{customer.packageName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums font-semibold text-red-700">
                        {formatRupiah(customer.monthlyFee)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={buildReminderWALink(
                        customer,
                        status,
                        selectedMonth,
                        selectedYear,
                        waBrandName,
                        dueDay
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-semibold inline-flex items-center gap-1 transition whitespace-nowrap"
                    >
                      <Send className="w-3 h-3 text-amber-700" />
                      Pengingat
                    </a>
                    <button
                      type="button"
                      onClick={() => onOpenPayModal(customer)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold transition whitespace-nowrap cursor-pointer"
                    >
                      Tandai Lunas
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

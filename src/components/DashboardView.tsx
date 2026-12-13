import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  BookOpen,
  CalendarRange,
  CheckCircle2,
  Clock,
  Coins,
  CreditCard,
  Eye,
  EyeOff,
  Globe,
  MessageCircle,
  Power,
  Router,
  Search,
  Send,
  Server,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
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
  BusinessProfile,
  Customer,
  ExpenseRecord,
  MikrotikCustomerStatus,
  MikrotikRouter,
  NavTab,
  PaymentMethodLabels,
  PaymentRecord,
  StatusNotificationEvent,
  SupportTicket,
} from '../types/billing';
import {
  buildReminderWALink,
  BULAN_INDO,
  formatDateTimeIndo,
  formatOfflineDuration,
  formatRupiah,
  formatTanggalRingkas,
  formatTimeOnlyIndo,
  getMonthYearLabel,
  getPaymentMethodLabel,
  getTodayISO,
  getUsagePeriod,
  resolveOfflineReasonLabel,
} from '../utils/billing';
import { BulkLateWaModal } from './BulkLateWaModal';

export interface DashboardStats {
  totalCustomers: number;
  activeCustomerCount: number;
  estimatedTotalIncome: number;
  lunasCount: number;
  belumBayarCount: number;
  terlambatCount: number;
  totalBRI: number;
  totalDana: number;
  totalTunai: number;
  briCount: number;
  danaCount: number;
  tunaiCount: number;
  totalIncome: number;
  adminMainBalance: number;
  kasirHeldBalance: number;
  kasirPendingDepositBalance?: number;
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
  customers: Customer[];
  billingRecords: BillingRecord[];
  payments: PaymentRecord[];
  routers: MikrotikRouter[];
  profile: BusinessProfile;
  expenses: ExpenseRecord[];
  tickets: SupportTicket[];
  recentNotifications: StatusNotificationEvent[];
  selectedMonth: number;
  selectedYear: number;
  waBrandName: string;
  dueDay: number;
  paymentMethodLabels?: PaymentMethodLabels;
  canAccessOlt?: boolean;
  canAccessRemoteOnt?: boolean;
  canManageBookkeeping?: boolean;
  canManageTickets?: boolean;
  canManageIsolir?: boolean;
  canEditBillingPeriod?: boolean;
  onOpenPayModal: (customer: Customer) => void;
  onOpenQuickPay: () => void;
  onOpenNotifications: () => void;
  onNavigateTab: (tab: NavTab) => void;
  onUpdateProfile: (next: BusinessProfile) => void;
  onChangeBillingPeriod: (month: number, year: number) => void;
  onAddExpense: (exp: ExpenseRecord) => void;
  onDeleteExpense: (id: string) => void;
  onAddTicket: (t: SupportTicket) => void;
  onToggleTicketStatus: (id: string) => void;
  onDeleteTicket: (id: string) => void;
  onChangeCustomerStatus: (customer: Customer, status: MikrotikCustomerStatus) => void;
  onShowToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

interface MonthlyChartPoint {
  shortLabel: string;
  fullLabel: string;
  total: number;
  isCurrent: boolean;
}

type KpiModalType = null | 'total' | 'active' | 'inactive' | 'isolir' | 'unpaid' | 'paid';
type DashboardModalType = null | 'isolir' | 'expenses' | 'tickets';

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
  customers,
  billingRecords,
  payments,
  routers,
  profile,
  expenses,
  tickets,
  recentNotifications,
  selectedMonth,
  selectedYear,
  waBrandName,
  dueDay,
  paymentMethodLabels,
  canAccessOlt = true,
  canAccessRemoteOnt = true,
  canManageBookkeeping = true,
  canManageTickets = true,
  canManageIsolir = true,
  canEditBillingPeriod = true,
  onOpenPayModal,
  onOpenQuickPay,
  onOpenNotifications,
  onNavigateTab,
  onUpdateProfile,
  onChangeBillingPeriod,
  onAddExpense,
  onDeleteExpense,
  onAddTicket,
  onToggleTicketStatus,
  onDeleteTicket,
  onChangeCustomerStatus,
  onShowToast,
}: DashboardViewProps) {
  const [hideBookkeeping, setHideBookkeeping] = useState(false);
  const [activeKpiModal, setActiveKpiModal] = useState<KpiModalType>(null);
  const [kpiSearch, setKpiSearch] = useState('');
  const [activeModal, setActiveModal] = useState<DashboardModalType>(null);
  const [bulkWaOpen, setBulkWaOpen] = useState(false);

  // Isolir + Billing Period modal state
  const [isolirTab, setIsolirTab] = useState<'list' | 'period'>('list');
  const [isolirSearch, setIsolirSearch] = useState('');
  const [periodMonth, setPeriodMonth] = useState(selectedMonth);
  const [periodYear, setPeriodYear] = useState(selectedYear);
  const [periodStartDay, setPeriodStartDay] = useState(profile.dueStartDay ?? 1);
  const [periodDueDay, setPeriodDueDay] = useState(profile.dueDay);
  const [periodToleranceDays, setPeriodToleranceDays] = useState(profile.toleranceDays ?? 0);
  const [periodAutoIsolir, setPeriodAutoIsolir] = useState(Boolean(profile.autoIsolirEnabled));

  // Bookkeeping modal state
  const [expType, setExpType] = useState<'expense' | 'income'>('expense');
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState('Bandwidth / ISP');
  const [expCustomCategory, setExpCustomCategory] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(getTodayISO());

  // Ticket modal state
  const [ticketCustomer, setTicketCustomer] = useState('');
  const [ticketIssue, setTicketIssue] = useState('');

  const usagePeriod = getUsagePeriod(selectedMonth, selectedYear);
  const unpaidTotal = stats.belumBayarCount + stats.terlambatCount;
  const openTicketsCount = tickets.filter((t) => t.status !== 'Selesai').length;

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

  // Connected MikroTik active PPPoE & isolated secret snapshots
  const connectedRouters = useMemo(
    () => routers.filter((r) => r.lastSyncStatus === 'connected' && Array.isArray(r.syncedSecrets)),
    [routers]
  );

  const activeSecretsFromRouters = useMemo(() => {
    const list: Array<{
      key: string;
      routerName: string;
      username: string;
      profile: string;
      address: string;
      uptime: string;
      customer?: Customer;
    }> = [];
    for (const r of connectedRouters) {
      for (const s of r.syncedSecrets || []) {
        if (!s.isIsolir && s.online && !s.disabled) {
          const matched = customers.find(
            (c) =>
              c.pppoeUsername &&
              c.pppoeUsername.trim().toLowerCase() === s.name.trim().toLowerCase()
          );
          list.push({
            key: `${r.id}:${s.id || s.name}`,
            routerName: r.name,
            username: s.name,
            profile: s.profile || '-',
            address: s.address || s.remoteAddress || '-',
            uptime: s.uptime || '-',
            customer: matched,
          });
        }
      }
    }
    return list;
  }, [connectedRouters, customers]);

  const activeCustomersFallback = useMemo(
    () => customers.filter((c) => (c.mikrotikStatus ?? 'Aktif') === 'Aktif'),
    [customers]
  );

  const nonActiveSecretsFromRouters = useMemo(() => {
    const list: Array<{
      key: string;
      routerName: string;
      username: string;
      profile: string;
      address: string;
      disabled: boolean;
      customer?: Customer;
    }> = [];
    for (const r of connectedRouters) {
      for (const s of r.syncedSecrets || []) {
        if (!s.isIsolir && (s.disabled || !s.online)) {
          const matched = customers.find(
            (c) =>
              c.pppoeUsername &&
              c.pppoeUsername.trim().toLowerCase() === s.name.trim().toLowerCase()
          );
          list.push({
            key: `${r.id}:non:${s.id || s.name}`,
            routerName: r.name,
            username: s.name,
            profile: s.profile || '-',
            address: s.address || s.remoteAddress || '-',
            disabled: Boolean(s.disabled),
            customer: matched,
          });
        }
      }
    }
    return list;
  }, [connectedRouters, customers]);

  const nonActiveCustomersFallback = useMemo(
    () => customers.filter((c) => c.mikrotikStatus === 'Non Aktif'),
    [customers]
  );

  const unpaidRecords = useMemo(
    () => billingRecords.filter((rec) => rec.status !== 'Lunas'),
    [billingRecords]
  );

  const paidRecords = useMemo(
    () => billingRecords.filter((rec) => rec.status === 'Lunas'),
    [billingRecords]
  );

  const isolatedCustomers = useMemo(
    () => customers.filter((c) => c.mikrotikStatus === 'Isolir'),
    [customers]
  );

  const isolatedSecretsFromRouters = useMemo(() => {
    const list: Array<{
      key: string;
      routerName: string;
      username: string;
      profile: string;
      address: string;
      customer?: Customer;
    }> = [];
    for (const r of connectedRouters) {
      for (const s of r.syncedSecrets || []) {
        if (s.isIsolir) {
          const matched = customers.find(
            (c) =>
              c.pppoeUsername &&
              c.pppoeUsername.trim().toLowerCase() === s.name.trim().toLowerCase()
          );
          list.push({
            key: `${r.id}:iso:${s.id || s.name}`,
            routerName: r.name,
            username: s.name,
            profile: s.profile || 'isolir',
            address: s.address || s.remoteAddress || '-',
            customer: matched,
          });
        }
      }
    }
    return list;
  }, [connectedRouters, customers]);

  const overdueNotIsolated = useMemo(
    () => stats.lateList.filter((rec) => rec.customer.mikrotikStatus !== 'Isolir'),
    [stats.lateList]
  );

  const openKpiModal = (kind: Exclude<KpiModalType, null>) => {
    setKpiSearch('');
    setActiveKpiModal(kind);
  };

  const openIsolirModal = () => {
    setPeriodMonth(selectedMonth);
    setPeriodYear(selectedYear);
    setPeriodStartDay(profile.dueStartDay ?? 1);
    setPeriodDueDay(profile.dueDay);
    setPeriodToleranceDays(profile.toleranceDays ?? 0);
    setPeriodAutoIsolir(Boolean(profile.autoIsolirEnabled));
    setIsolirSearch('');
    setIsolirTab('list');
    setActiveModal('isolir');
  };

  const handleSavePeriod = (e: React.FormEvent) => {
    e.preventDefault();
    const startDay = Math.min(28, Math.max(1, Number(periodStartDay) || 1));
    const endDay = Math.min(28, Math.max(startDay, Number(periodDueDay) || 5));
    const tolDays = Math.min(30, Math.max(0, Math.round(Number(periodToleranceDays) || 0)));
    onChangeBillingPeriod(periodMonth, periodYear);
    onUpdateProfile({
      ...profile,
      dueStartDay: startDay,
      dueDay: endDay,
      toleranceDays: tolDays,
      autoIsolirEnabled: periodAutoIsolir,
    });
    setIsolirTab('list');
  };

  const handleCreateExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const finalCategory =
      expCategory === 'Lainnya' ? expCustomCategory.trim() : expCategory.trim();
    const parsedAmount = Number(expAmount) || 0;
    if (!expTitle.trim() || !finalCategory || parsedAmount <= 0) {
      onShowToast('Keterangan, kategori pembukuan, dan nominal (> Rp 0) wajib diisi.', 'error');
      return;
    }
    onAddExpense({
      id: `EXP-${Date.now()}`,
      title: expTitle.trim(),
      category: finalCategory,
      type: expType,
      amount: parsedAmount,
      date: expDate,
    });
    setExpTitle('');
    setExpAmount('');
    if (expCategory === 'Lainnya') {
      setExpCustomCategory('');
    }
  };

  const handleCreateTicket = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketCustomer.trim() || !ticketIssue.trim()) return;
    onAddTicket({
      id: `TKT-${Date.now()}`,
      customerName: ticketCustomer.trim(),
      issue: ticketIssue.trim(),
      status: 'Terbuka',
      createdAt: new Date().toISOString(),
    });
    setTicketCustomer('');
    setTicketIssue('');
  };

  const quickMenu = [
    {
      label: 'Bayar Cepat',
      icon: Zap,
      bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      badge: 0,
      onClick: onOpenQuickPay,
    },
    {
      label: 'Pelanggan',
      icon: Users,
      bg: 'bg-green-50 text-emerald-700 border-emerald-200',
      badge: 0,
      onClick: () => onNavigateTab('customers'),
    },
    ...(canManageBookkeeping
      ? [
          {
            label: 'Pembukuan',
            icon: BookOpen,
            bg: 'bg-emerald-50 text-emerald-800 border-emerald-200',
            badge: 0,
            onClick: () => setActiveModal('expenses'),
          },
        ]
      : []),
    {
      label: 'Paket WiFi',
      icon: Wifi,
      bg: 'bg-green-50 text-green-700 border-green-200',
      badge: 0,
      onClick: () => onNavigateTab('packages'),
    },
    ...(canManageTickets
      ? [
          {
            label: 'Tiket Gangguan',
            icon: Ticket,
            bg: 'bg-slate-100 text-slate-700 border-slate-200',
            badge: openTicketsCount,
            onClick: () => setActiveModal('tickets'),
          },
        ]
      : []),
    {
      label: 'Isolir',
      icon: ShieldAlert,
      bg: 'bg-red-50 text-red-700 border-red-200',
      badge: stats.mikrotikIsolir,
      onClick: openIsolirModal,
    },
    ...(canAccessOlt
      ? [
          {
            label: 'OLT',
            icon: Server,
            bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            badge: 0,
            onClick: () => onNavigateTab('olt'),
          },
        ]
      : []),
    {
      label: 'Setoran',
      icon: Coins,
      bg: 'bg-amber-50 text-amber-700 border-amber-200',
      badge: 0,
      onClick: () => onNavigateTab('billing'),
    },
    ...(canAccessRemoteOnt
      ? [
          {
            label: 'Remote ONT',
            icon: Globe,
            bg: 'bg-cyan-50 text-cyan-700 border-cyan-200',
            badge: 0,
            onClick: () => onNavigateTab('remote-ont'),
          },
        ]
      : []),
  ];

  const briLabel = getPaymentMethodLabel('Transfer BRI', paymentMethodLabels);
  const danaLabel = getPaymentMethodLabel('Transfer Dana', paymentMethodLabels);
  const tunaiLabel = getPaymentMethodLabel('Tunai', paymentMethodLabels);
  const totalMethodPaidCount = stats.briCount + stats.danaCount + stats.tunaiCount;

  const kpiSearchLower = kpiSearch.trim().toLowerCase();

  return (
    <div className="space-y-3.5">
      {/* RINGKASAN HARI INI */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <BarChart3 className="w-4 h-4 text-emerald-700" />
            <h2 className="text-sm font-bold text-slate-900">Ringkasan Hari Ini</h2>
          </div>
          <span className="text-xs font-medium text-slate-600">{formatTanggalRingkas()}</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <button
            type="button"
            onClick={() => openKpiModal('total')}
            className="bg-white hover:bg-blue-50/50 rounded-xl p-3 border border-slate-200 hover:border-blue-300 text-left transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-blue-700">
              <span className="truncate">Pelanggan Total</span>
              <Users className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            </div>
            <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 leading-tight">
              {stats.totalCustomers}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              Semua data · Klik lihat
            </p>
          </button>

          <button
            type="button"
            onClick={() => openKpiModal('active')}
            className="bg-white hover:bg-emerald-50/50 rounded-xl p-3 border border-emerald-200 hover:border-emerald-400 text-left transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-700">
              <span className="truncate">Aktif PPPoE</span>
              <Wifi className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            </div>
            <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-700 leading-tight">
              {stats.mikrotikAktif}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              {stats.hasConnectedMikrotik ? 'Online PPPoE · Klik' : 'Status aktif · Klik'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => openKpiModal('inactive')}
            className="bg-white hover:bg-slate-100/70 rounded-xl p-3 border border-slate-200 hover:border-slate-400 text-left transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
              <span className="truncate">Non Aktif</span>
              <WifiOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            </div>
            <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-800 leading-tight">
              {stats.mikrotikNonAktif}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              Offline / putus · Klik
            </p>
          </button>

          <button
            type="button"
            onClick={() => openKpiModal('isolir')}
            className="bg-white hover:bg-red-50/50 rounded-xl p-3 border border-red-200 hover:border-red-400 text-left transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-red-700">
              <span className="truncate">Isolir</span>
              <ShieldAlert className="w-3.5 h-3.5 text-red-600 shrink-0" />
            </div>
            <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-red-700 leading-tight">
              {stats.mikrotikIsolir}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              Terisolir · Klik lihat
            </p>
          </button>

          <button
            type="button"
            onClick={() => openKpiModal('unpaid')}
            className="bg-white hover:bg-amber-50/50 rounded-xl p-3 border border-amber-200 hover:border-amber-400 text-left transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-amber-700">
              <span className="truncate">Belum Bayar</span>
              <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            </div>
            <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-amber-700 leading-tight">
              {unpaidTotal}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              {stats.terlambatCount} terlambat · Klik
            </p>
          </button>

          <button
            type="button"
            onClick={() => openKpiModal('paid')}
            className="bg-white hover:bg-emerald-50/50 rounded-xl p-3 border border-emerald-200 hover:border-emerald-400 text-left transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-800">
              <span className="truncate">Sudah Bayar</span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            </div>
            <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-800 leading-tight">
              {stats.lunasCount}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              Lunas bln ini · Klik
            </p>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="bg-white rounded-xl p-3 border border-emerald-200 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="text-[11px] font-semibold text-emerald-800 block">
                Pendapatan Masuk ({getMonthYearLabel(selectedMonth, selectedYear)})
              </span>
              <p className="mt-0.5 text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 truncate leading-tight">
                {formatRupiah(stats.totalIncome)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                Saldo Admin: {formatRupiah(stats.adminMainBalance)}
              </p>
            </div>
            <Coins className="w-5 h-5 text-emerald-700 shrink-0" />
          </div>

          <div className="bg-gradient-to-br from-emerald-50 to-white rounded-xl p-3 border border-emerald-300 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="text-[11px] font-semibold text-emerald-900 block">
                Estimasi Total Pendapatan
              </span>
              <p className="mt-0.5 text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-900 truncate leading-tight">
                {formatRupiah(stats.estimatedTotalIncome)}
              </p>
              <p className="mt-0.5 text-[11px] text-emerald-700 truncate">
                Jika {stats.activeCustomerCount} pelanggan aktif lunas
              </p>
            </div>
            <TrendingUp className="w-5 h-5 text-emerald-700 shrink-0" />
          </div>
        </div>
      </section>

      {/* PEMASUKAN PER METODE & PEMBUKUAN BULAN INI */}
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
            <Wallet className="w-4 h-4 text-emerald-300 shrink-0" />
          </div>

          <div className="mt-2.5 divide-y divide-white/15 text-xs sm:text-sm">
            <div className="py-1.5 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-emerald-100">
                <CreditCard className="w-3.5 h-3.5 text-blue-300 shrink-0" />
                <span>
                  {briLabel}: <strong className="font-mono text-white">{stats.briCount}</strong>{' '}
                  <span className="text-[11px] text-emerald-200">pelanggan</span>
                </span>
              </span>
              <span className="font-mono tabular-nums font-semibold">
                {formatRupiah(stats.totalBRI)}
              </span>
            </div>

            <div className="py-1.5 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-emerald-100">
                <Wallet className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <span>
                  {danaLabel}: <strong className="font-mono text-white">{stats.danaCount}</strong>{' '}
                  <span className="text-[11px] text-emerald-200">pelanggan</span>
                </span>
              </span>
              <span className="font-mono tabular-nums font-semibold">
                {formatRupiah(stats.totalDana)}
              </span>
            </div>

            <div className="py-1.5 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-emerald-100">
                <Banknote className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span>
                  {tunaiLabel}: <strong className="font-mono text-white">{stats.tunaiCount}</strong>{' '}
                  <span className="text-[11px] text-emerald-200">pelanggan</span>
                </span>
              </span>
              <span className="font-mono tabular-nums font-semibold">
                {formatRupiah(stats.totalTunai)}
              </span>
            </div>

            <div className="pt-2 mt-0.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-emerald-300">
                Total: {totalMethodPaidCount} pelanggan
              </span>
              <span className="text-base font-bold font-mono tabular-nums text-white">
                {formatRupiah(stats.totalIncome)}
              </span>
            </div>

            <div className="pt-2 mt-1 grid grid-cols-2 gap-2 text-[11px]">
              <div className="bg-white/10 rounded-lg px-2.5 py-1.5">
                <span className="text-emerald-200 block">Saldo Utama Admin</span>
                <span className="font-mono font-bold text-white text-xs sm:text-sm">
                  {formatRupiah(stats.adminMainBalance)}
                </span>
              </div>
              <div className="bg-amber-500/20 border border-amber-300/30 rounded-lg px-2.5 py-1.5">
                <span className="text-amber-200 block">Saldo Tertahan Kasir</span>
                <span className="font-mono font-bold text-amber-100 text-xs sm:text-sm">
                  {formatRupiah(stats.kasirHeldBalance)}
                </span>
                {(stats.kasirPendingDepositBalance ?? 0) > 0 && (
                  <span className="block text-[10px] text-blue-200 font-mono mt-0.5">
                    +{formatRupiah(stats.kasirPendingDepositBalance ?? 0)} menunggu ACC
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white rounded-xl p-3.5 sm:p-4 border border-slate-200 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="font-bold text-sm text-slate-900">Pembukuan Bulan Ini</h3>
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

      {/* MENU UTAMA */}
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
                className="relative bg-white hover:bg-emerald-50/50 border border-slate-200 rounded-xl p-2 flex flex-col items-center justify-center gap-1.5 text-center transition cursor-pointer min-h-[68px]"
              >
                {item.badge > 0 && (
                  <span className="absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold font-mono flex items-center justify-center">
                    {item.badge}
                  </span>
                )}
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

      {/* PERBANDINGAN PENDAPATAN BULANAN */}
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
          <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-red-50/60">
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
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono tabular-nums text-xs font-bold text-red-700">
                {stats.lateList.length} pelanggan
              </span>
              {stats.lateList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBulkWaOpen(true)}
                  className="min-h-[30px] px-2.5 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <MessageCircle className="w-3 h-3" />
                  Kirim WA Semua
                </button>
              )}
            </div>
          </div>

          {stats.lateList.length === 0 ? (
            <div className="p-4 text-center">
              {stats.totalCustomers === 0 ? (
                <div className="space-y-2.5">
                  <p className="text-xs text-slate-500">
                    Data pelanggan masih kosong. Buka menu Pelanggan untuk menambahkan pelanggan dan mencatat tagihan.
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('customers')}
                    className="inline-flex items-center justify-center min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold gap-1.5 transition cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5" />
                    Buka Menu Pelanggan
                  </button>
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

      {/* MODAL DETAIL KPI: TOTAL PELANGGAN / AKTIF MIKROTIK / BELUM BAYAR */}
      {activeKpiModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="font-bold text-base text-slate-900">
                  {activeKpiModal === 'total'
                    ? `Daftar Pelanggan Total (${stats.totalCustomers})`
                    : activeKpiModal === 'active'
                    ? `Pelanggan Aktif PPPoE (${stats.mikrotikAktif})`
                    : activeKpiModal === 'inactive'
                    ? `Pelanggan Non Aktif (${stats.mikrotikNonAktif})`
                    : activeKpiModal === 'isolir'
                    ? `Pelanggan Terisolir (${stats.mikrotikIsolir})`
                    : activeKpiModal === 'paid'
                    ? `Pelanggan Sudah Bayar (${stats.lunasCount})`
                    : `Pelanggan Belum Bayar (${unpaidTotal})`}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {activeKpiModal === 'total'
                    ? `${stats.lunasCount} Lunas · ${unpaidTotal} Belum Bayar pada ${getMonthYearLabel(
                        selectedMonth,
                        selectedYear
                      )}`
                    : activeKpiModal === 'active'
                    ? stats.hasConnectedMikrotik
                      ? 'Sesi PPPoE online dari router MikroTik terhubung'
                      : 'Daftar pelanggan berstatus Aktif di database aplikasi'
                    : activeKpiModal === 'inactive'
                    ? stats.hasConnectedMikrotik
                      ? 'Secret PPPoE offline atau disabled di router MikroTik terhubung'
                      : 'Daftar pelanggan berstatus Non Aktif di database aplikasi'
                    : activeKpiModal === 'isolir'
                    ? 'Daftar pelanggan yang sedang terisolir (MikroTik / Aplikasi)'
                    : activeKpiModal === 'paid'
                    ? `Pelanggan lunas periode ${getMonthYearLabel(selectedMonth, selectedYear)}`
                    : `${stats.belumBayarCount} Belum Bayar · ${stats.terlambatCount} Terlambat (> Tgl ${dueDay})`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveKpiModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative mb-3">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={kpiSearch}
                onChange={(e) => setKpiSearch(e.target.value)}
                placeholder="Cari nama, ID, alamat, atau username PPPoE..."
                className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs outline-none focus:bg-white focus:border-emerald-700"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white">
              {activeKpiModal === 'total' && (() => {
                const list = customers.filter(
                  (c) =>
                    !kpiSearchLower ||
                    c.name.toLowerCase().includes(kpiSearchLower) ||
                    c.id.toLowerCase().includes(kpiSearchLower) ||
                    c.address.toLowerCase().includes(kpiSearchLower) ||
                    (c.pppoeUsername && c.pppoeUsername.toLowerCase().includes(kpiSearchLower))
                );
                if (list.length === 0) {
                  return (
                    <p className="py-10 text-center text-xs text-slate-500">
                      Tidak ada pelanggan yang sesuai.
                    </p>
                  );
                }
                return list.map((c) => {
                  const st = c.mikrotikStatus ?? 'Aktif';
                  return (
                    <div key={c.id} className="p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                            {c.name}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">
                            {c.id}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {c.packageName || '-'} · {formatRupiah(c.monthlyFee)}/bln
                          {c.address ? ` · ${c.address}` : ''}
                        </p>
                      </div>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border shrink-0 ${
                          st === 'Aktif'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : st === 'Isolir'
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {st}
                      </span>
                    </div>
                  );
                });
              })()}

              {activeKpiModal === 'active' && (() => {
                if (activeSecretsFromRouters.length > 0) {
                  const list = activeSecretsFromRouters.filter(
                    (s) =>
                      !kpiSearchLower ||
                      s.username.toLowerCase().includes(kpiSearchLower) ||
                      s.routerName.toLowerCase().includes(kpiSearchLower) ||
                      s.address.toLowerCase().includes(kpiSearchLower) ||
                      (s.customer?.name.toLowerCase().includes(kpiSearchLower) ?? false)
                  );
                  if (list.length === 0) {
                    return (
                      <p className="py-10 text-center text-xs text-slate-500">
                        Tidak ada PPPoE aktif yang sesuai.
                      </p>
                    );
                  }
                  return list.map((s) => (
                    <div key={s.key} className="p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                            {s.customer ? s.customer.name : s.username}
                          </span>
                          <span className="font-mono text-[11px] text-emerald-700 shrink-0">
                            @{s.username}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
                          {s.routerName} · Profil {s.profile} · IP {s.address} · Uptime {s.uptime}
                        </p>
                      </div>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                        Online
                      </span>
                    </div>
                  ));
                }

                const list = activeCustomersFallback.filter(
                  (c) =>
                    !kpiSearchLower ||
                    c.name.toLowerCase().includes(kpiSearchLower) ||
                    c.id.toLowerCase().includes(kpiSearchLower) ||
                    (c.pppoeUsername && c.pppoeUsername.toLowerCase().includes(kpiSearchLower))
                );
                if (list.length === 0) {
                  return (
                    <p className="py-10 text-center text-xs text-slate-500">
                      Belum ada pelanggan aktif.
                    </p>
                  );
                }
                return list.map((c) => (
                  <div key={c.id} className="p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                          {c.name}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400 shrink-0">
                          {c.id}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {c.packageName || '-'} · {formatRupiah(c.monthlyFee)}
                        {c.pppoeUsername ? ` · PPPoE ${c.pppoeUsername}` : ''}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                      Aktif
                    </span>
                  </div>
                ));
              })()}

              {activeKpiModal === 'inactive' && (() => {
                if (connectedRouters.length > 0) {
                  const list = nonActiveSecretsFromRouters.filter(
                    (s) =>
                      !kpiSearchLower ||
                      s.username.toLowerCase().includes(kpiSearchLower) ||
                      s.routerName.toLowerCase().includes(kpiSearchLower) ||
                      s.address.toLowerCase().includes(kpiSearchLower) ||
                      (s.customer?.name.toLowerCase().includes(kpiSearchLower) ?? false) ||
                      (s.customer?.id.toLowerCase().includes(kpiSearchLower) ?? false)
                  );
                  if (list.length === 0) {
                    return (
                      <p className="py-10 text-center text-xs text-slate-500">
                        Tidak ada pelanggan Non Aktif yang sesuai.
                      </p>
                    );
                  }
                  return list.map((s) => {
                    const cust = s.customer;
                    const offTime = formatTimeOnlyIndo(cust?.offlineSinceAt);
                    const offDur = formatOfflineDuration(cust?.offlineSinceAt);
                    const offReason = resolveOfflineReasonLabel({
                      reason: cust?.offlineReason,
                      mikrotikDisabled: s.disabled,
                    });
                    return (
                      <div key={s.key} className="p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                              {cust ? cust.name : s.username}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 shrink-0">
                              @{s.username}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
                            {s.routerName} · Profil {s.profile}
                            {s.address !== '-' ? ` · IP ${s.address}` : ''}
                            {offTime !== '-'
                              ? ` · Offline ${offTime}${offDur ? ` (${offDur})` : ''} · ${offReason.shortLabel}`
                              : ` · ${offReason.shortLabel}`}
                          </p>
                        </div>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 shrink-0">
                          {s.disabled ? 'Disabled' : 'Offline'}
                        </span>
                      </div>
                    );
                  });
                }

                const list = nonActiveCustomersFallback.filter(
                  (c) =>
                    !kpiSearchLower ||
                    c.name.toLowerCase().includes(kpiSearchLower) ||
                    c.id.toLowerCase().includes(kpiSearchLower) ||
                    c.address.toLowerCase().includes(kpiSearchLower) ||
                    (c.pppoeUsername && c.pppoeUsername.toLowerCase().includes(kpiSearchLower))
                );
                if (list.length === 0) {
                  return (
                    <p className="py-10 text-center text-xs text-slate-500">
                      Tidak ada pelanggan berstatus Non Aktif.
                    </p>
                  );
                }
                return list.map((c) => {
                  const offSince = c.offlineSinceAt || c.lastStatusAt;
                  const offTime = formatTimeOnlyIndo(offSince);
                  const offDur = formatOfflineDuration(offSince);
                  const offReason = resolveOfflineReasonLabel({ reason: c.offlineReason });
                  return (
                    <div key={c.id} className="p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                            {c.name}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">
                            {c.id}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {c.packageName || '-'} · {formatRupiah(c.monthlyFee)}
                          {c.pppoeUsername ? ` · PPPoE ${c.pppoeUsername}` : ''}
                          {offTime !== '-'
                            ? ` · Offline ${offTime}${offDur ? ` (${offDur})` : ''}`
                            : ''}
                          {` · ${offReason.shortLabel}`}
                        </p>
                      </div>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                        Non Aktif
                      </span>
                    </div>
                  );
                });
              })()}

              {activeKpiModal === 'isolir' && (() => {
                if (connectedRouters.length > 0 && isolatedSecretsFromRouters.length > 0) {
                  const list = isolatedSecretsFromRouters.filter(
                    (s) =>
                      !kpiSearchLower ||
                      s.username.toLowerCase().includes(kpiSearchLower) ||
                      s.routerName.toLowerCase().includes(kpiSearchLower) ||
                      (s.customer?.name.toLowerCase().includes(kpiSearchLower) ?? false) ||
                      (s.customer?.id.toLowerCase().includes(kpiSearchLower) ?? false)
                  );
                  if (list.length === 0) {
                    return (
                      <p className="py-10 text-center text-xs text-slate-500">
                        Tidak ada pelanggan terisolir yang sesuai.
                      </p>
                    );
                  }
                  return list.map((s) => (
                    <div
                      key={s.key}
                      className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-red-50/30"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                            {s.customer ? s.customer.name : s.username}
                          </span>
                          <span className="font-mono text-[11px] text-red-700 shrink-0">
                            @{s.username}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
                          {s.routerName} · Profil {s.profile}
                          {s.customer ? ` · ${formatRupiah(s.customer.monthlyFee)}/bln` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {s.customer ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveKpiModal(null);
                                onOpenPayModal(s.customer!);
                              }}
                              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Lunasi
                            </button>
                            {canManageIsolir && (
                              <button
                                type="button"
                                onClick={() => onChangeCustomerStatus(s.customer!, 'Aktif')}
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ShieldCheck className="w-3 h-3" />
                                Pulihkan
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
                            Isolir
                          </span>
                        )}
                      </div>
                    </div>
                  ));
                }

                const list = isolatedCustomers.filter(
                  (c) =>
                    !kpiSearchLower ||
                    c.name.toLowerCase().includes(kpiSearchLower) ||
                    c.id.toLowerCase().includes(kpiSearchLower) ||
                    c.address.toLowerCase().includes(kpiSearchLower) ||
                    (c.pppoeUsername && c.pppoeUsername.toLowerCase().includes(kpiSearchLower))
                );
                if (list.length === 0) {
                  return (
                    <p className="py-10 text-center text-xs text-slate-500">
                      Tidak ada pelanggan yang sedang terisolir saat ini.
                    </p>
                  );
                }
                return list.map((c) => (
                  <div
                    key={c.id}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-red-50/30"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                          {c.name}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400 shrink-0">
                          {c.id}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
                        {c.pppoeUsername ? `PPPoE ${c.pppoeUsername} · ` : ''}
                        {formatRupiah(c.monthlyFee)}/bln
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveKpiModal(null);
                          onOpenPayModal(c);
                        }}
                        className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Lunasi
                      </button>
                      {canManageIsolir && (
                        <button
                          type="button"
                          onClick={() => onChangeCustomerStatus(c, 'Aktif')}
                          className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          Pulihkan
                        </button>
                      )}
                    </div>
                  </div>
                ));
              })()}

              {activeKpiModal === 'unpaid' && (() => {
                const list = unpaidRecords.filter(
                  ({ customer }) =>
                    !kpiSearchLower ||
                    customer.name.toLowerCase().includes(kpiSearchLower) ||
                    customer.id.toLowerCase().includes(kpiSearchLower) ||
                    customer.address.toLowerCase().includes(kpiSearchLower) ||
                    customer.whatsapp.includes(kpiSearchLower)
                );
                if (list.length === 0) {
                  return (
                    <p className="py-10 text-center text-xs text-slate-500">
                      Semua pelanggan sudah lunas pada periode ini!
                    </p>
                  );
                }
                return list.map(({ customer, status }) => (
                  <div
                    key={customer.id}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                          {customer.name}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${
                            status === 'Tunggakan/Terlambat'
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                        {customer.id} · {formatRupiah(customer.monthlyFee)}
                      </p>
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
                        className="min-h-[34px] px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Send className="w-3 h-3 text-amber-700" />
                        WA
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveKpiModal(null);
                          onOpenPayModal(customer);
                        }}
                        className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Tandai Lunas
                      </button>
                    </div>
                  </div>
                ));
              })()}

              {activeKpiModal === 'paid' && (() => {
                const list = paidRecords.filter(
                  ({ customer }) =>
                    !kpiSearchLower ||
                    customer.name.toLowerCase().includes(kpiSearchLower) ||
                    customer.id.toLowerCase().includes(kpiSearchLower) ||
                    customer.address.toLowerCase().includes(kpiSearchLower) ||
                    customer.whatsapp.includes(kpiSearchLower)
                );
                if (list.length === 0) {
                  return (
                    <p className="py-10 text-center text-xs text-slate-500">
                      Belum ada pelanggan yang lunas pada periode ini.
                    </p>
                  );
                }
                return list.map(({ customer, payment }) => (
                  <div key={customer.id} className="p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                          {customer.name}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400 shrink-0">
                          {customer.id}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {customer.packageName || '-'} ·{' '}
                        <span className="font-mono text-emerald-700 font-semibold">
                          {formatRupiah(payment?.amount ?? customer.monthlyFee)}
                        </span>
                        {payment?.method
                          ? ` · ${getPaymentMethodLabel(payment.method, paymentMethodLabels)}`
                          : ''}
                        {payment?.paidDate ? ` · ${payment.paidDate}` : ''}
                        {payment?.confirmedByName ? ` · Oleh ${payment.confirmedByName}` : ''}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                      Lunas
                    </span>
                  </div>
                ));
              })()}
            </div>

            {activeKpiModal === 'isolir' && (
              <div className="pt-3 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  Jatuh tempo Tgl {profile.dueStartDay ?? 1}–{profile.dueDay}
                  {profile.autoIsolirEnabled
                    ? ` · Auto-Isolir +${profile.toleranceDays ?? 0} hr`
                    : ''}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveKpiModal(null);
                    openIsolirModal();
                  }}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Kelola Isolir &amp; Periode
                </button>
              </div>
            )}

            {activeKpiModal === 'unpaid' && stats.lateList.length > 0 && (
              <div className="pt-3 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  {stats.lateList.length} pelanggan melewati batas tanggal {dueDay}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveKpiModal(null);
                    setBulkWaOpen(true);
                  }}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  Kirim WA Telat Bayar
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL ISOLIR & EDIT PERIODE TAGIHAN */}
      {activeModal === 'isolir' && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] flex flex-col">
            <div className="flex items-start justify-between gap-2 mb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 text-red-700 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-slate-900">
                    Manajemen Isolir ({stats.mikrotikIsolir} Terisolir)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Periode {getMonthYearLabel(selectedMonth, selectedYear)} · Jatuh tempo Tgl{' '}
                    {profile.dueStartDay ?? 1}–{profile.dueDay}
                    {profile.autoIsolirEnabled
                      ? ` · Auto-Isolir +${profile.toleranceDays ?? 0} hr`
                      : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl mb-3 shrink-0">
              <button
                type="button"
                onClick={() => setIsolirTab('list')}
                className={`min-h-[38px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  isolirTab === 'list'
                    ? 'bg-red-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                Pelanggan Terisolir ({stats.mikrotikIsolir})
              </button>
              <button
                type="button"
                onClick={() => setIsolirTab('period')}
                className={`min-h-[38px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  isolirTab === 'period'
                    ? 'bg-emerald-800 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CalendarRange className="w-3.5 h-3.5" />
                Edit Periode Tagihan
              </button>
            </div>

            {isolirTab === 'list' ? (
              <div className="flex-1 overflow-y-auto space-y-3 pr-0.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={isolirSearch}
                    onChange={(e) => setIsolirSearch(e.target.value)}
                    placeholder="Cari pelanggan terisolir atau telat bayar..."
                    className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs outline-none focus:bg-white focus:border-emerald-700"
                  />
                </div>

                {/* Daftar Pelanggan Berstatus Isolir */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-red-800">
                    <span>Daftar Terisolir Saat Ini</span>
                    <span className="font-mono">
                      {isolatedCustomers.length > 0
                        ? `${isolatedCustomers.length} pelanggan`
                        : `${isolatedSecretsFromRouters.length} secret MikroTik`}
                    </span>
                  </div>

                  {isolatedCustomers.length === 0 && isolatedSecretsFromRouters.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500">
                      Tidak ada pelanggan yang sedang terisolir saat ini.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-red-200 rounded-xl overflow-hidden bg-white">
                      {isolatedCustomers
                        .filter((c) => {
                          const q = isolirSearch.trim().toLowerCase();
                          return (
                            !q ||
                            c.name.toLowerCase().includes(q) ||
                            c.id.toLowerCase().includes(q) ||
                            (c.pppoeUsername && c.pppoeUsername.toLowerCase().includes(q))
                          );
                        })
                        .map((c) => (
                          <div
                            key={c.id}
                            className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-red-50/30"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                                  {c.name}
                                </span>
                                <span className="font-mono text-[11px] text-slate-400">
                                  {c.id}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 font-mono truncate">
                                {c.pppoeUsername ? `PPPoE ${c.pppoeUsername} · ` : ''}
                                {formatRupiah(c.monthlyFee)}/bln
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveModal(null);
                                  onOpenPayModal(c);
                                }}
                                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Lunasi
                              </button>
                              {canManageIsolir && (
                                <button
                                  type="button"
                                  onClick={() => onChangeCustomerStatus(c, 'Aktif')}
                                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  Pulihkan Aktif
                                </button>
                              )}
                            </div>
                          </div>
                        ))}

                      {isolatedCustomers.length === 0 &&
                        isolatedSecretsFromRouters.map((s) => (
                          <div key={s.key} className="p-3 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {s.customer ? s.customer.name : s.username}
                              </p>
                              <p className="text-[11px] font-mono text-slate-500">
                                {s.routerName} · @{s.username} · Profil {s.profile}
                              </p>
                            </div>
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 shrink-0">
                              Isolir
                            </span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>

                {/* Pelanggan Telat Bayar Belum Terisolir */}
                {overdueNotIsolated.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <div className="flex items-center justify-between text-xs font-bold text-amber-900">
                      <span>Pelanggan Terlambat Belum Terisolir ({overdueNotIsolated.length})</span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveModal(null);
                          setBulkWaOpen(true);
                        }}
                        className="text-[11px] font-semibold text-emerald-800 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <MessageCircle className="w-3 h-3" />
                        Kirim WA Semua
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100 border border-amber-200 rounded-xl overflow-hidden bg-white">
                      {overdueNotIsolated
                        .filter(({ customer }) => {
                          const q = isolirSearch.trim().toLowerCase();
                          return (
                            !q ||
                            customer.name.toLowerCase().includes(q) ||
                            customer.id.toLowerCase().includes(q)
                          );
                        })
                        .map(({ customer, status }) => (
                          <div
                            key={customer.id}
                            className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {customer.name}{' '}
                                <span className="font-mono text-slate-400 font-normal">
                                  ({customer.id})
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-500 font-mono">
                                {formatRupiah(customer.monthlyFee)} · {status}
                              </p>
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
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-semibold inline-flex items-center gap-1"
                              >
                                <Send className="w-3 h-3" />
                                WA
                              </a>
                              {canManageIsolir && (
                                <button
                                  type="button"
                                  onClick={() => onChangeCustomerStatus(customer, 'Isolir')}
                                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Power className="w-3 h-3" />
                                  Isolir
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <form onSubmit={handleSavePeriod} className="flex-1 overflow-y-auto space-y-3.5 pr-0.5">
                {!canEditBillingPeriod && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                    Hanya Admin / Super Admin yang dapat mengubah konfigurasi periode tagihan.
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Bulan Tagihan
                    </label>
                    <select
                      disabled={!canEditBillingPeriod}
                      value={periodMonth}
                      onChange={(e) => setPeriodMonth(Number(e.target.value))}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold outline-none focus:border-emerald-700 disabled:bg-slate-50"
                    >
                      {BULAN_INDO.map((bln, idx) => (
                        <option key={bln} value={idx + 1}>
                          {bln}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tahun
                    </label>
                    <input
                      type="number"
                      disabled={!canEditBillingPeriod}
                      min={2020}
                      max={2099}
                      value={periodYear}
                      onChange={(e) => setPeriodYear(Number(e.target.value) || new Date().getFullYear())}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono font-semibold outline-none focus:border-emerald-700 disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tgl Mulai Bayar (1–28)
                    </label>
                    <input
                      type="number"
                      disabled={!canEditBillingPeriod}
                      min={1}
                      max={28}
                      value={periodStartDay}
                      onChange={(e) => setPeriodStartDay(Number(e.target.value) || 1)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700 disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Batas Tanggal Bayar (1–28)
                    </label>
                    <input
                      type="number"
                      disabled={!canEditBillingPeriod}
                      min={1}
                      max={28}
                      value={periodDueDay}
                      onChange={(e) => setPeriodDueDay(Number(e.target.value) || 5)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700 disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-slate-900">Isolir Otomatis MikroTik</p>
                      <p className="text-[11px] text-slate-500">
                        Ubah profil PPPoE ke profil <span className="font-mono">isolir</span> saat
                        melewati toleransi keterlambatan, dan pulihkan otomatis saat lunas.
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        disabled={!canEditBillingPeriod}
                        checked={periodAutoIsolir}
                        onChange={(e) => setPeriodAutoIsolir(e.target.checked)}
                        className="w-4 h-4 accent-emerald-700 cursor-pointer"
                      />
                      <span className="text-xs font-bold text-slate-800">
                        {periodAutoIsolir ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </label>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Toleransi Keterlambatan Pembayaran (Hari)
                    </label>
                    <input
                      type="number"
                      disabled={!canEditBillingPeriod}
                      min={0}
                      max={30}
                      value={periodToleranceDays}
                      onChange={(e) =>
                        setPeriodToleranceDays(
                          Math.min(30, Math.max(0, Number(e.target.value) || 0))
                        )
                      }
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono outline-none focus:border-emerald-700 disabled:bg-slate-100"
                    />
                  </div>
                </div>

                {(() => {
                  const usage = getUsagePeriod(periodMonth, periodYear);
                  const effEndDay = Math.min(28, Math.max(periodStartDay, periodDueDay));
                  const tol = Math.min(30, Math.max(0, Number(periodToleranceDays) || 0));
                  return (
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-950 space-y-1">
                      <p className="font-semibold">
                        Periode Bayar: {getMonthYearLabel(periodMonth, periodYear)} (Tgl{' '}
                        {Math.min(28, Math.max(1, periodStartDay))}–{effEndDay})
                      </p>
                      <p className="text-emerald-800">
                        Pemakaian WiFi: {getMonthYearLabel(usage.month, usage.year)} · Toleransi:{' '}
                        <strong>{tol} hari</strong> ·{' '}
                        {periodAutoIsolir
                          ? `Auto-isolir aktif setelah melewati tgl ${effEndDay} + ${tol} hari.`
                          : 'Auto-isolir nonaktif.'}
                      </p>
                    </div>
                  );
                })()}

                {canEditBillingPeriod && (
                  <button
                    type="submit"
                    className="w-full min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-semibold cursor-pointer"
                  >
                    Simpan Periode Tagihan
                  </button>
                )}
              </form>
            )}
          </div>
        </div>
      )}

      {/* MODAL PEMBUKUAN PENDAPATAN & PENGELUARAN */}
      {activeModal === 'expenses' && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">
                Pembukuan (Pendapatan & Pengeluaran)
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateExpense} className="space-y-2.5 mb-4">
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setExpType('expense');
                    setExpCategory('Bandwidth / ISP');
                    setExpCustomCategory('');
                  }}
                  className={`min-h-[34px] rounded-lg text-xs font-bold transition cursor-pointer ${
                    expType === 'expense'
                      ? 'bg-red-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pengeluaran (-)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExpType('income');
                    setExpCategory('Pemasangan Baru');
                    setExpCustomCategory('');
                  }}
                  className={`min-h-[34px] rounded-lg text-xs font-bold transition cursor-pointer ${
                    expType === 'income'
                      ? 'bg-emerald-800 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pendapatan (+)
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={expTitle}
                  onChange={(e) => setExpTitle(e.target.value)}
                  placeholder={
                    expType === 'income'
                      ? 'Keterangan (mis: Biaya Pasang Baru)'
                      : 'Keterangan (mis: Bayar Bandwidth)'
                  }
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
                />
                <select
                  value={expCategory}
                  onChange={(e) => setExpCategory(e.target.value)}
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                >
                  {expType === 'income' ? (
                    <>
                      <option value="Pemasangan Baru">Pemasangan Baru</option>
                      <option value="Penjualan Perangkat">Penjualan Perangkat</option>
                      <option value="Voucher / Hotspot">Voucher / Hotspot</option>
                      <option value="Lainnya">Lainnya</option>
                    </>
                  ) : (
                    <>
                      <option value="Bandwidth / ISP">Bandwidth / ISP</option>
                      <option value="Listrik & Sewa">Listrik & Sewa</option>
                      <option value="Perawatan Kabel/Alat">Perawatan Kabel/Alat</option>
                      <option value="Gaji / Operasional">Gaji / Operasional</option>
                      <option value="Lainnya">Lainnya</option>
                    </>
                  )}
                </select>
              </div>

              {expCategory === 'Lainnya' && (
                <input
                  type="text"
                  required
                  value={expCustomCategory}
                  onChange={(e) => setExpCustomCategory(e.target.value)}
                  placeholder="Tulis kriteria/kategori kustom sendiri..."
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-emerald-300 bg-emerald-50/40 text-xs outline-none focus:border-emerald-700"
                />
              )}

              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  required
                  min={1}
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                  placeholder="Nominal Rp"
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono outline-none focus:border-emerald-700"
                />
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    required
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-mono outline-none focus:border-emerald-700"
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] px-3.5 rounded-xl bg-emerald-800 text-white text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    Tambah
                  </button>
                </div>
              </div>
            </form>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {expenses.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Belum ada catatan pembukuan pendapatan atau pengeluaran.
                </p>
              ) : (
                expenses.map((ex) => {
                  const isIncome = ex.type === 'income';
                  return (
                    <div key={ex.id} className="py-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                              isIncome
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            {isIncome ? 'Pendapatan' : 'Pengeluaran'}
                          </span>
                          <p className="text-sm font-semibold text-slate-900">{ex.title}</p>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {ex.category} · <span className="font-mono">{ex.date}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono tabular-nums text-xs font-bold ${
                            isIncome ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {isIncome ? '+' : '-'}
                          {formatRupiah(ex.amount)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onDeleteExpense(ex.id)}
                          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL TIKET GANGGUAN */}
      {activeModal === 'tickets' && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">Tiket Gangguan</h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTicket} className="space-y-2 mb-4">
              <input
                type="text"
                required
                value={ticketCustomer}
                onChange={(e) => setTicketCustomer(e.target.value)}
                placeholder="Nama Pelanggan"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={ticketIssue}
                  onChange={(e) => setTicketIssue(e.target.value)}
                  placeholder="Keluhan (mis: Modem LOS merah)"
                  className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
                />
                <button
                  type="submit"
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-800 text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  Buat Tiket
                </button>
              </div>
            </form>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {tickets.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Belum ada tiket gangguan.
                </p>
              ) : (
                tickets.map((t) => (
                  <div key={t.id} className="py-3 flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-slate-900">{t.customerName}</p>
                      <p className="text-xs text-slate-600 mt-0.5">{t.issue}</p>
                      <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                        {formatDateTimeIndo(t.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleTicketStatus(t.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                          t.status === 'Selesai'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : t.status === 'Proses'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-red-50 text-red-700 border-red-200'
                        }`}
                      >
                        {t.status}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteTicket(t.id)}
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL KIRIM WA MASSAL PELANGGAN TELAT BAYAR */}
      <BulkLateWaModal
        isOpen={bulkWaOpen}
        records={stats.lateList}
        selectedMonth={selectedMonth}
        selectedYear={selectedYear}
        waBrandName={waBrandName}
        dueDay={dueDay}
        onClose={() => setBulkWaOpen(false)}
        onShowToast={onShowToast}
      />
    </div>
  );
}

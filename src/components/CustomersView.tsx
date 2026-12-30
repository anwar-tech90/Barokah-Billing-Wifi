import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Edit2,
  Filter,
  Globe,
  MapPin,
  MessageCircle,
  MoreVertical,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
  X,
  ZapOff,
} from 'lucide-react';
import type {
  ActivationStatus,
  BillingRecord,
  Customer,
  MikrotikCustomerStatus,
  OltDevice,
  OltOntRecord,
  MikrotikRouter,
  PaymentRecord,
} from '../types/billing';
import {
  buildCustomerImportPreview,
  parseCustomersFromFile,
  type CustomerImportMode,
  type ParsedCustomerImportRow,
} from '../utils/customerExcel';
import {
  buildReceiptWALink,
  buildReminderWALink,
  compareCustomerCode,
  formatClientSpeedRate,
  formatDateTimeIndo,
  formatDateTimeWIB,
  formatFirstBillingPeriodLabel,
  formatMikrotikUptime,
  formatOfflineDuration,
  formatRupiah,
  formatShortDateIndo,
  formatTanggalLengkap,
  formatTimeOnlyIndo,
  formatTrafficBytes,
  getMonthYearLabel,
  getUsagePeriod,
  isCustomerBillableForPeriod,
  normalizePhoneForWA,
  resolveOfflineReasonLabel,
} from '../utils/billing';
import { ExportMenuButton } from './ExportMenuButton';

interface CustomersViewProps {
  customers: Customer[];
  totalCount: number;
  searchQuery?: string;
  searchResetToken?: number;
  statusFilter?: 'Semua' | MikrotikCustomerStatus;
  statusCounts?: {
    total: number;
    aktif: number;
    nonAktif: number;
    isolir: number;
  };
  oltDevices?: OltDevice[];
  billingRecords?: BillingRecord[];
  payments?: PaymentRecord[];
  selectedMonth?: number;
  selectedYear?: number;
  waBrandName?: string;
  dueDay?: number;
  receiptFooter?: string;
  canImportExport?: boolean;
  canAddCustomer?: boolean;
  canDeleteCustomer?: boolean;
  canManageIsolir?: boolean;
  canManageBilling?: boolean;
  canCollectPayment?: boolean;
  canAccessOlt?: boolean;
  canUpdateConnectedDevices?: boolean;
  isKasirRestricted?: boolean;
  onSearchChange?: (q: string) => void;
  onStatusFilterChange?: (status: 'Semua' | MikrotikCustomerStatus) => void;
  onAddCustomer: () => void;
  onEditCustomer: (customer: Customer) => void;
  onDeleteCustomer: (customer: Customer) => void;
  onImportFile?: (file: File) => void;
  onImportCustomers?: (
    parsedRows: ParsedCustomerImportRow[],
    mode: CustomerImportMode,
    options: { syncToRouter: boolean }
  ) => Promise<void> | void;
  onExportCustomersExcel: (
    filteredCustomers?: Customer[],
    opts?: { includePppoePassword?: boolean }
  ) => void;
  onExportCustomersCSV: (
    filteredCustomers?: Customer[],
    opts?: { includePppoePassword?: boolean }
  ) => void;
  onExportFullBackup?: (opts?: { includePppoePassword?: boolean }) => Promise<void> | void;
  onDownloadTemplate: () => void;
  routers?: MikrotikRouter[];
  defaultFirstBillingDate?: string;
  onOpenRemoteOnt: (customer: Customer) => void;
  onDeleteAllCustomers?: () => Promise<void>;
  onChangeCustomerStatus?: (
    customer: Customer,
    status: MikrotikCustomerStatus,
    options?: { skipConfirm?: boolean; supabaseOnly?: boolean }
  ) => Promise<void> | void;
  onRefreshCustomerConnection?: (
    customer: Customer
  ) => Promise<{ ok: boolean; summary: string }>;
  onRebootCustomerOnt?: (
    olt: OltDevice,
    ont: OltOntRecord,
    customer: Customer
  ) => Promise<boolean>;
  onUpdateConnectedDevices?: (customer: Customer, count: number | null) => Promise<void>;
  onOpenBillingHistory?: (customer: Customer) => void;
  onOpenPayModal?: (customer: Customer) => void;
  onNavigateToOlt?: () => void;
}

function findMatchedOltOnt(
  customer: Customer,
  oltDevices: OltDevice[]
): { olt: OltDevice; ont: OltOntRecord } | null {
  const pppoe = (customer.pppoeUsername || '').trim().toLowerCase();
  const custName = customer.name.trim().toLowerCase();
  for (const olt of oltDevices) {
    const list = olt.ontList || [];
    if (pppoe) {
      const byPppoe = list.find(
        (o) =>
          (o.pppoeUsername || '').trim().toLowerCase() === pppoe ||
          o.customerName.trim().toLowerCase() === pppoe
      );
      if (byPppoe) return { olt, ont: byPppoe };
    }
    if (custName) {
      const byName = list.find((o) => {
        if (o.customerName.trim().toLowerCase() !== custName) return false;
        const ontPppoe = (o.pppoeUsername || '').trim().toLowerCase();
        return !pppoe || !ontPppoe || ontPppoe === pppoe;
      });
      if (byName) return { olt, ont: byName };
    }
  }
  return null;
}

function formatRxBadge(rx?: number | null): { text: string; cls: string } {
  if (typeof rx !== 'number' || Number.isNaN(rx)) {
    return { text: '-', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
  }
  if (rx >= -25) {
    return { text: `${rx.toFixed(2)} dBm`, cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
  }
  if (rx >= -27.99) {
    return { text: `${rx.toFixed(2)} dBm`, cls: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
  return { text: `${rx.toFixed(2)} dBm`, cls: 'bg-red-50 text-red-800 border-red-200' };
}

function normSearchText(val: unknown): string {
  return String(val || '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizePhoneDigits(digits: string): string {
  if (!digits) return '';
  if (digits.startsWith('0062')) return '62' + digits.slice(4);
  if (digits.startsWith('620')) return '62' + digits.slice(3);
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  return digits;
}

function getCustomerBaseKey(c: Customer): string {
  if (c.supabaseId) {
    return `${c.id}::${c.supabaseId}`;
  }
  return `${c.id}::${normSearchText(c.name)}::${normSearchText(c.pppoeUsername)}::${normSearchText(
    c.whatsapp
  )}::${normSearchText(c.address)}`;
}

interface IndexedCustomerItem {
  customer: Customer;
  uniqueKey: string;
  status: MikrotikCustomerStatus;
  searchBlob: string;
  waDigits: string;
  waPhoneNorm: string;
}

interface CustomerCardProps {
  customer: Customer;
  uniqueKey: string;
  matchedOltOnt?: { oltName: string; ont: OltOntRecord } | null;
  nowMs: number;
  nowMonth: number;
  nowYear: number;
  isKasirRestricted: boolean;
  canDeleteCustomer: boolean;
  canUpdateConnectedDevices: boolean;
  onOpenQuickAction: (uniqueKey: string) => void;
  onOpenRemoteOnt: (customer: Customer) => void;
  onEditCustomer: (customer: Customer) => void;
  onDeleteCustomer: (customer: Customer) => void;
  onOpenDeviceCountModal: (customer: Customer) => void;
}

function formatInstallDateShort(dateStr?: string): string {
  const clean = String(dateStr || '').trim();
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '-';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function getActivationBadgeCls(status?: ActivationStatus): string {
  if (status === 'Aktif') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'Gratis') return 'bg-sky-50 text-sky-700 border-sky-200';
  return 'bg-amber-50 text-amber-700 border-amber-200';
}

const CustomerCard = React.memo(function CustomerCard({
  customer,
  uniqueKey,
  matchedOltOnt = null,
  nowMs,
  nowMonth,
  nowYear,
  isKasirRestricted,
  canDeleteCustomer,
  canUpdateConnectedDevices,
  onOpenQuickAction,
  onOpenRemoteOnt,
  onEditCustomer,
  onDeleteCustomer,
  onOpenDeviceCountModal,
}: CustomerCardProps) {
  const dlBytes = customer.usageDownloadBytes ?? 0;
  const ulBytes = customer.usageUploadBytes ?? 0;
  const totBytes = customer.usageTotalBytes ?? dlBytes + ulBytes;
  const custStatus = customer.mikrotikStatus ?? 'Aktif';
  const isMikrotikOffline = custStatus === 'Non Aktif';
  const hasLiveActiveSession = custStatus === 'Aktif' && Boolean(customer.lastUptime);
  const isOntOffline = matchedOltOnt?.ont.status === 'Tidak Aktif' && !hasLiveActiveSession;
  const showOfflineDetail = isMikrotikOffline || (custStatus !== 'Isolir' && isOntOffline);

  const offlineSince = showOfflineDetail
    ? (isMikrotikOffline ? customer.offlineSinceAt : undefined) ||
      (isOntOffline
        ? matchedOltOnt?.ont.offlineSinceAt || matchedOltOnt?.ont.lastInactiveAt
        : undefined) ||
      (isMikrotikOffline ? customer.lastStatusAt : undefined)
    : undefined;
  const offlineTimeStr = formatTimeOnlyIndo(offlineSince);
  const offlineDateShort = formatShortDateIndo(offlineSince);
  const offlineDuration = formatOfflineDuration(offlineSince, nowMs);
  const offlineReasonInfo = showOfflineDetail
    ? resolveOfflineReasonLabel({
        reason:
          (isOntOffline ? matchedOltOnt?.ont.inactiveReason : undefined) ||
          customer.offlineReason,
        rawReason: isOntOffline ? matchedOltOnt?.ont.rawInactiveReason : undefined,
        ontStatus: matchedOltOnt?.ont.status,
        rxPowerDbm: isOntOffline ? matchedOltOnt?.ont.rxPowerDbm : undefined,
      })
    : null;

  const uptimeText = customer.lastUptime
    ? formatMikrotikUptime(customer.lastUptime)
    : custStatus === 'Aktif' && !isOntOffline
    ? '-'
    : offlineTimeStr !== '-'
    ? `Offline ${offlineTimeStr}`
    : 'Offline';
  const isBillableNow = customer.firstBillingDate
    ? isCustomerBillableForPeriod(customer, nowMonth, nowYear)
    : true;

  return (
    <article className="bg-white rounded-xl p-2.5 sm:p-3.5 border border-slate-200 hover:border-slate-300 flex items-start justify-between gap-2 transition">
      <div className="min-w-0 flex-1 space-y-1">
        <div>
          <div className="flex items-center gap-1.5">
            <h3 className="font-bold text-sm sm:text-base text-slate-900 truncate leading-snug">
              {customer.name}
            </h3>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="font-mono text-[11px] font-medium text-emerald-800 shrink-0">
              {customer.id}
            </span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] sm:text-xs text-slate-600">
            <Wifi className="w-3 h-3 text-blue-600 shrink-0" />
            <span className="font-medium">{customer.packageName || '-'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums font-bold text-emerald-800">
              {formatRupiah(customer.monthlyFee)}/bln
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-semibold ${
                custStatus === 'Aktif'
                  ? 'text-emerald-700'
                  : custStatus === 'Isolir'
                  ? 'text-red-700'
                  : 'text-amber-700'
              }`}
            >
              {custStatus}
            </span>
          </div>
        </div>

        <div className="space-y-0.5 pt-0.5 text-[11px] sm:text-xs text-slate-500">
          <p className="flex items-center gap-1.5">
            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
            <span className="truncate">{customer.address || 'Alamat belum diisi'}</span>
          </p>
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono">
            <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
            <span>{customer.whatsapp || '-'}</span>
            {customer.pppoeUsername && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-600">PPPoE: {customer.pppoeUsername}</span>
              </>
            )}
            {customer.lastIpAddress && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-blue-700 font-semibold">IP: {customer.lastIpAddress}</span>
              </>
            )}
          </p>
          {customer.firstBillingDate && (
            <p className="flex items-center gap-1.5 text-[10.5px] sm:text-[11px]">
              <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
              <span className={isBillableNow ? 'text-slate-500' : 'text-blue-700 font-semibold'}>
                Tagihan pertama: {formatFirstBillingPeriodLabel(customer.firstBillingDate)}
                {!isBillableNow ? ' (Belum masuk periode)' : ''}
              </span>
            </p>
          )}
          <p className="flex items-center gap-1.5 text-[10.5px] sm:text-[11px] text-slate-600 flex-wrap">
            <span>
              Pasang:{' '}
              <strong className="font-mono text-slate-800">
                {formatInstallDateShort(customer.installationDate)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono font-semibold text-slate-800">
              {formatRupiah(Number(customer.installationFee) || 0)}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none ${getActivationBadgeCls(
                customer.activationStatus
              )}`}
            >
              {customer.activationStatus || 'Menunggu'}
            </span>
          </p>
        </div>

        {showOfflineDetail && offlineReasonInfo && (
          <div className="rounded-lg bg-red-50/75 border border-red-200/90 px-2.5 py-1.5 text-[10.5px] space-y-0.5">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
              <span className="inline-flex items-center gap-1 font-bold text-red-800">
                <WifiOff className="w-3 h-3 shrink-0" />
                <span>{isMikrotikOffline ? 'Status: Offline' : 'ONT Offline'}</span>
              </span>
              <span className="inline-flex items-center gap-1 font-mono tabular-nums font-bold text-red-900">
                <Clock className="w-3 h-3 text-red-700 shrink-0" />
                <span>
                  {offlineTimeStr !== '-' ? `Sejak ${offlineTimeStr}` : 'Waktu belum tercatat'}
                </span>
                {offlineDateShort ? (
                  <span className="font-normal text-red-700">({offlineDateShort})</span>
                ) : null}
                {offlineDuration ? (
                  <span className="font-sans font-semibold text-red-700">
                    · {offlineDuration}
                  </span>
                ) : null}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-slate-700">
              <span className="inline-flex items-center gap-1 font-semibold">
                {offlineReasonInfo.category === 'power' ? (
                  <ZapOff className="w-3 h-3 text-amber-700 shrink-0" />
                ) : offlineReasonInfo.category === 'los' ? (
                  <AlertTriangle className="w-3 h-3 text-red-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-3 h-3 text-slate-600 shrink-0" />
                )}
                <span>Alasan: {offlineReasonInfo.label}</span>
              </span>
              {matchedOltOnt &&
                typeof matchedOltOnt.ont.rxPowerDbm === 'number' &&
                !Number.isNaN(matchedOltOnt.ont.rxPowerDbm) && (
                  <span
                    className={`font-mono font-bold px-1.5 py-0.5 rounded border text-[10px] ${
                      formatRxBadge(matchedOltOnt.ont.rxPowerDbm).cls
                    }`}
                  >
                    RX {formatRxBadge(matchedOltOnt.ont.rxPowerDbm).text}
                  </span>
                )}
            </div>
          </div>
        )}

        {/* DATA USAGE & UPTIME (SYNCED VIA MIKROTIK) */}
        <div className="pt-1.5 mt-0.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] sm:text-[11px] font-mono text-slate-600">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
              <Activity className="w-3 h-3 shrink-0" />
              Unduh: {formatTrafficBytes(dlBytes)}
            </span>
            <span>Unggah: {formatTrafficBytes(ulBytes)}</span>
            <span className="font-bold text-slate-800">Total: {formatTrafficBytes(totBytes)}</span>
            {customer.usageDownloadMbps || customer.usageUploadMbps ? (
              <span className="text-blue-700">
                ({formatClientSpeedRate(customer.usageDownloadMbps)}/
                {formatClientSpeedRate(customer.usageUploadMbps)})
              </span>
            ) : null}
          </div>
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10.5px] font-mono font-semibold ${
              customer.lastUptime && custStatus === 'Aktif' && !isOntOffline
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : showOfflineDetail
                ? 'bg-red-50 text-red-700 border-red-200'
                : 'bg-slate-50 text-slate-500 border-slate-200'
            }`}
          >
            <Clock className="w-3 h-3 shrink-0" />
            <span>{showOfflineDetail ? uptimeText : `Uptime: ${uptimeText}`}</span>
          </span>
        </div>

        {/* PERANGKAT TERHUBUNG (HP/DEVICE) */}
        <div className="pt-1 border-t border-slate-100 flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] sm:text-[11px]">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-slate-700 min-w-0">
            <Smartphone className="w-3 h-3 text-slate-500 shrink-0" />
            <span>
              Perangkat Terhubung:{' '}
              <strong className="font-mono text-slate-900">
                {typeof customer.connectedDevicesCount === 'number'
                  ? `${customer.connectedDevicesCount} device`
                  : 'Belum diisi'}
              </strong>
            </span>
            {customer.connectedDevicesUpdatedAt && (
              <span className="text-[10px] font-mono text-slate-400">
                · {formatDateTimeWIB(customer.connectedDevicesUpdatedAt)}
              </span>
            )}
          </div>
          {canUpdateConnectedDevices && (
            <button
              type="button"
              onClick={() => onOpenDeviceCountModal(customer)}
              className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 border border-slate-200 hover:border-emerald-300 text-[10.5px] font-semibold transition cursor-pointer shrink-0"
            >
              Update Jumlah
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1 shrink-0">
        <button
          type="button"
          onClick={() => onOpenQuickAction(uniqueKey)}
          title={`Menu Aksi Cepat ${customer.name}`}
          aria-label={`Menu Aksi Cepat ${customer.name}`}
          className="min-h-[34px] min-w-[34px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200/80 flex items-center justify-center transition cursor-pointer"
        >
          <AlertCircle className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onOpenRemoteOnt(customer)}
          title={`Remote Router / ONT ${customer.name}`}
          aria-label={`Remote Router / ONT ${customer.name}`}
          className="min-h-[34px] min-w-[34px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg bg-cyan-50 hover:bg-cyan-100 text-cyan-700 flex items-center justify-center transition cursor-pointer"
        >
          <Globe className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onEditCustomer(customer)}
          title={
            isKasirRestricted
              ? `Ubah Alamat & Nomor HP ${customer.name}`
              : `Edit ${customer.name}`
          }
          aria-label={
            isKasirRestricted
              ? `Ubah Alamat & Nomor HP ${customer.name}`
              : `Edit ${customer.name}`
          }
          className="min-h-[34px] min-w-[34px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 flex items-center justify-center transition cursor-pointer"
        >
          <Edit2 className="w-3.5 h-3.5" />
        </button>
        {canDeleteCustomer && (
          <button
            type="button"
            onClick={() => onDeleteCustomer(customer)}
            aria-label={`Hapus ${customer.name}`}
            className="min-h-[34px] min-w-[34px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg bg-red-50 hover:bg-red-100 text-red-700 flex items-center justify-center transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </article>
  );
});

export function CustomersView({
  customers,
  totalCount,
  searchQuery: externalSearchQuery,
  searchResetToken = 0,
  statusFilter = 'Semua',
  statusCounts,
  oltDevices = [],
  billingRecords = [],
  payments = [],
  selectedMonth = new Date().getMonth() + 1,
  selectedYear = new Date().getFullYear(),
  waBrandName = 'Abrizam Billing',
  dueDay = 5,
  receiptFooter = 'Layanan Anda tetap aktif. Sampai jumpa bulan depan!',
  canImportExport = true,
  canAddCustomer = true,
  canDeleteCustomer = true,
  canManageIsolir = true,
  canManageBilling = true,
  canCollectPayment = true,
  canAccessOlt = true,
  canUpdateConnectedDevices = false,
  isKasirRestricted = false,
  onSearchChange,
  onStatusFilterChange,
  onAddCustomer,
  onEditCustomer,
  onDeleteCustomer,
  onImportFile,
  onImportCustomers,
  onExportCustomersExcel,
  onExportCustomersCSV,
  onExportFullBackup,
  onDownloadTemplate,
  routers = [],
  defaultFirstBillingDate = '',
  onOpenRemoteOnt,
  onDeleteAllCustomers,
  onChangeCustomerStatus,
  onRefreshCustomerConnection,
  onRebootCustomerOnt,
  onUpdateConnectedDevices,
  onOpenBillingHistory,
  onOpenPayModal,
  onNavigateToOlt,
}: CustomersViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mobileActionsRef = useRef<HTMLDivElement>(null);
  const [localSearchQuery, setLocalSearchQuery] = useState<string>(externalSearchQuery ?? '');
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const [deleteAllConfirmText, setDeleteAllConfirmText] = useState('');
  const [deletingAll, setDeletingAll] = useState(false);
  const [deleteAllError, setDeleteAllError] = useState('');

  // Quick Action Sheet state (keyed by unique customer key so duplicate IDs never collide)
  const [quickActionCustomerKey, setQuickActionCustomerKey] = useState<string | null>(null);
  const [confirmActionMode, setConfirmActionMode] = useState<'none' | 'reboot' | 'isolir' | 'unisolir'>('none');
  const [showBillingDetail, setShowBillingDetail] = useState(false);
  const [busyAction, setBusyAction] = useState<'refresh' | 'reboot' | 'status' | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    ok: boolean;
    text: string;
    offerSupabaseOnlyIsolir?: boolean;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Connected devices count editor modal state
  const [deviceModalCustomer, setDeviceModalCustomer] = useState<Customer | null>(null);
  const [deviceCountInput, setDeviceCountInput] = useState('');
  const [savingDeviceCount, setSavingDeviceCount] = useState(false);
  const [deviceCountError, setDeviceCountError] = useState('');

  // Import / Export backup modal state
  const [exportIncludePassword, setExportIncludePassword] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importMode, setImportMode] = useState<CustomerImportMode>('merge');
  const [importFileName, setImportFileName] = useState('');
  const [importParsedRows, setImportParsedRows] = useState<ParsedCustomerImportRow[]>([]);
  const [importParsing, setImportParsing] = useState(false);
  const [importError, setImportError] = useState('');
  const [importSubmitting, setImportSubmitting] = useState(false);
  const [replaceConfirmOpen, setReplaceConfirmOpen] = useState(false);
  const [replaceConfirmText, setReplaceConfirmText] = useState('');
  const [replaceSyncRouter, setReplaceSyncRouter] = useState(false);
  const [backupDownloading, setBackupDownloading] = useState(false);

  const importPreview = useMemo(() => {
    if (!importParsedRows.length) return null;
    return buildCustomerImportPreview(customers, importParsedRows, importMode);
  }, [customers, importParsedRows, importMode]);

  const openImportModal = () => {
    setImportMode('merge');
    setImportFileName('');
    setImportParsedRows([]);
    setImportError('');
    setReplaceConfirmOpen(false);
    setReplaceConfirmText('');
    setReplaceSyncRouter(false);
    setImportModalOpen(true);
  };

  const openDeviceCountModal = useCallback((customer: Customer) => {
    setDeviceModalCustomer(customer);
    setDeviceCountInput(
      typeof customer.connectedDevicesCount === 'number'
        ? String(customer.connectedDevicesCount)
        : ''
    );
    setDeviceCountError('');
  }, []);

  const handleSaveDeviceCount = async (e: React.FormEvent, clear = false) => {
    e.preventDefault();
    if (!deviceModalCustomer || !onUpdateConnectedDevices) return;
    let nextCount: number | null = null;
    if (!clear) {
      const trimmed = deviceCountInput.trim();
      if (trimmed === '') {
        nextCount = null;
      } else {
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > 500) {
          setDeviceCountError('Masukkan angka bulat antara 0 sampai 500.');
          return;
        }
        nextCount = parsed;
      }
    }
    setSavingDeviceCount(true);
    setDeviceCountError('');
    try {
      await onUpdateConnectedDevices(deviceModalCustomer, nextCount);
      setDeviceModalCustomer(null);
    } catch (err) {
      setDeviceCountError(
        err instanceof Error ? err.message : 'Gagal menyimpan jumlah perangkat.'
      );
    } finally {
      setSavingDeviceCount(false);
    }
  };

  useEffect(() => {
    if (!mobileActionsOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (mobileActionsRef.current && !mobileActionsRef.current.contains(e.target as Node)) {
        setMobileActionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [mobileActionsOpen]);

  useEffect(() => {
    if (externalSearchQuery !== undefined) {
      setLocalSearchQuery(externalSearchQuery);
    }
  }, [externalSearchQuery]);

  useEffect(() => {
    if (searchResetToken > 0) {
      setLocalSearchQuery('');
    }
  }, [searchResetToken]);

  const handleSearchInputChange = useCallback(
    (nextValue: string) => {
      setLocalSearchQuery(nextValue);
      onSearchChange?.(nextValue);
    },
    [onSearchChange]
  );

  const handleClearSearch = useCallback(() => {
    setLocalSearchQuery('');
    onSearchChange?.('');
    searchInputRef.current?.focus();
  }, [onSearchChange]);

  const handleResetAllFilters = useCallback(() => {
    onStatusFilterChange?.('Semua');
    setLocalSearchQuery('');
    onSearchChange?.('');
  }, [onStatusFilterChange, onSearchChange]);

  const openQuickActionSheet = useCallback((customerKey: string) => {
    setQuickActionCustomerKey(customerKey);
    setConfirmActionMode('none');
    setShowBillingDetail(false);
    setActionFeedback(null);
    setBusyAction(null);
  }, []);

  const closeQuickActionSheet = useCallback(() => {
    setQuickActionCustomerKey(null);
    setConfirmActionMode('none');
    setShowBillingDetail(false);
    setActionFeedback(null);
    setBusyAction(null);
  }, []);

  const indexedCustomers = useMemo<IndexedCustomerItem[]>(() => {
    const seenKeys = new Map<string, number>();
    return [...customers].sort(compareCustomerCode).map((c) => {
      const baseKey = getCustomerBaseKey(c);
      const count = (seenKeys.get(baseKey) ?? 0) + 1;
      seenKeys.set(baseKey, count);
      const uniqueKey = count === 1 ? baseKey : `${baseKey}::${count}`;
      const waRaw = String(c.whatsapp || '');
      const waDigits = waRaw.replace(/[^0-9]/g, '');
      const waPhoneNorm = normalizePhoneDigits(waDigits);
      const searchBlob = [
        normSearchText(c.id),
        normSearchText(c.name),
        normSearchText(c.address),
        normSearchText(waRaw),
        normSearchText(c.pppoeUsername),
        normSearchText(c.lastIpAddress),
        normSearchText(c.remoteAddress),
      ]
        .filter(Boolean)
        .join(' ');
      return {
        customer: c,
        uniqueKey,
        status: c.mikrotikStatus ?? 'Aktif',
        searchBlob,
        waDigits,
        waPhoneNorm,
      };
    });
  }, [customers]);

  const ontLookup = useMemo(() => {
    const byPppoe = new Map<string, { oltName: string; ont: OltOntRecord }>();
    const byName = new Map<string, { oltName: string; ont: OltOntRecord }>();
    for (const olt of oltDevices) {
      for (const ont of olt.ontList || []) {
        const entry = { oltName: olt.name, ont };
        if (ont.pppoeUsername) {
          const pk = ont.pppoeUsername.trim().toLowerCase();
          if (!byPppoe.has(pk)) byPppoe.set(pk, entry);
        }
        if (ont.customerName) {
          const nk = ont.customerName.trim().toLowerCase();
          if (!byName.has(nk)) byName.set(nk, entry);
        }
      }
    }
    return { byPppoe, byName };
  }, [oltDevices]);

  const getMatchedOltForCustomer = useCallback(
    (c: Customer): { oltName: string; ont: OltOntRecord } | null => {
      const pppoe = (c.pppoeUsername || '').trim().toLowerCase();
      const custName = c.name.trim().toLowerCase();
      if (pppoe) {
        const matched = ontLookup.byPppoe.get(pppoe) || ontLookup.byName.get(pppoe);
        if (matched) return matched;
      }
      if (custName) {
        const byName = ontLookup.byName.get(custName);
        if (byName) {
          const ontPppoe = (byName.ont.pppoeUsername || '').trim().toLowerCase();
          if (!pppoe || !ontPppoe || ontPppoe === pppoe) {
            return byName;
          }
        }
      }
      return null;
    },
    [ontLookup]
  );

  const hasAnyOffline = useMemo(() => {
    for (const c of customers) {
      if ((c.mikrotikStatus ?? 'Aktif') === 'Non Aktif') return true;
      if (getMatchedOltForCustomer(c)?.ont.status === 'Tidak Aktif') return true;
    }
    return false;
  }, [customers, getMatchedOltForCustomer]);

  useEffect(() => {
    if (!hasAnyOffline) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [hasAnyOffline]);

  const quickActionCustomer = useMemo(
    () =>
      indexedCustomers.find((item) => item.uniqueKey === quickActionCustomerKey)?.customer || null,
    [indexedCustomers, quickActionCustomerKey]
  );

  const quickMatchedOlt = useMemo(() => {
    if (!quickActionCustomer) return null;
    return findMatchedOltOnt(quickActionCustomer, oltDevices);
  }, [quickActionCustomer, oltDevices]);

  const quickBillingRecord = useMemo(() => {
    if (!quickActionCustomer) return null;
    return billingRecords.find((r) => r.customer.id === quickActionCustomer.id) || null;
  }, [billingRecords, quickActionCustomer]);

  const quickPaymentHistory = useMemo(() => {
    if (!quickActionCustomer) return [];
    return payments
      .filter((p) => p.customerId === quickActionCustomer.id)
      .sort((a, b) => {
        const ordDiff = b.billingYear * 12 + b.billingMonth - (a.billingYear * 12 + a.billingMonth);
        if (ordDiff !== 0) return ordDiff;
        return b.paidDate.localeCompare(a.paidDate);
      })
      .slice(0, 8);
  }, [payments, quickActionCustomer]);

  const filteredItems = useMemo(() => {
    const q = normSearchText(localSearchQuery);
    const qDigits = q.replace(/[^0-9]/g, '');
    const qPhoneNorm = normalizePhoneDigits(qDigits);

    if (!q && statusFilter === 'Semua') {
      return indexedCustomers;
    }

    return indexedCustomers.filter((item) => {
      if (statusFilter !== 'Semua' && item.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.searchBlob.includes(q) ||
        (qDigits.length >= 3 && item.waDigits.includes(qDigits)) ||
        (qPhoneNorm.length >= 4 && item.waPhoneNorm.includes(qPhoneNorm))
      );
    });
  }, [indexedCustomers, localSearchQuery, statusFilter]);

  const filteredCustomers = useMemo(
    () => filteredItems.map((item) => item.customer),
    [filteredItems]
  );

  const hasActiveFilterOrSearch = Boolean(localSearchQuery.trim()) || statusFilter !== 'Semua';
  const currentNow = new Date();
  const nowMonth = currentNow.getMonth() + 1;
  const nowYear = currentNow.getFullYear();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!onImportCustomers) {
      onImportFile?.(file);
      return;
    }

    setImportParsing(true);
    setImportError('');
    setImportFileName(file.name);
    setImportParsedRows([]);
    try {
      const fallbackBilling =
        defaultFirstBillingDate || new Date().toISOString().slice(0, 10);
      const parsed = await parseCustomersFromFile(file, routers, fallbackBilling);
      if (!parsed.length) {
        setImportError(
          'Tidak ditemukan baris pelanggan yang valid. Pastikan kolom Nama Pelanggan terisi.'
        );
        return;
      }
      setImportParsedRows(parsed);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Gagal membaca file Excel / CSV.'
      );
    } finally {
      setImportParsing(false);
    }
  };

  const executeImportSubmit = async (syncToRouter: boolean) => {
    if (!onImportCustomers || !importParsedRows.length) return;
    setImportSubmitting(true);
    setImportError('');
    try {
      await onImportCustomers(importParsedRows, importMode, { syncToRouter });
      setReplaceConfirmOpen(false);
      setImportModalOpen(false);
      setImportParsedRows([]);
      setImportFileName('');
      setReplaceConfirmText('');
      setReplaceSyncRouter(false);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Gagal mengimpor data pelanggan.'
      );
    } finally {
      setImportSubmitting(false);
    }
  };

  const handleConfirmDeleteAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onDeleteAllCustomers) return;
    if (deleteAllConfirmText.trim().toUpperCase() !== 'HAPUS SEMUA') {
      setDeleteAllError('Ketik HAPUS SEMUA dengan tepat untuk mengonfirmasi.');
      return;
    }
    setDeleteAllError('');
    setDeletingAll(true);
    try {
      await onDeleteAllCustomers();
      setDeleteAllOpen(false);
      setDeleteAllConfirmText('');
    } catch (err) {
      setDeleteAllError(
        err instanceof Error ? err.message : 'Gagal menghapus seluruh pelanggan.'
      );
    } finally {
      setDeletingAll(false);
    }
  };

  const handleQuickRefreshStatus = async () => {
    if (!quickActionCustomer || !onRefreshCustomerConnection) return;
    setBusyAction('refresh');
    setActionFeedback(null);
    setConfirmActionMode('none');
    try {
      const result = await onRefreshCustomerConnection(quickActionCustomer);
      setActionFeedback({ ok: result.ok, text: result.summary });
    } catch (err) {
      setActionFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal memeriksa status koneksi pelanggan.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickRebootOnt = async () => {
    if (!quickActionCustomer || !quickMatchedOlt || !onRebootCustomerOnt) return;
    setBusyAction('reboot');
    setConfirmActionMode('none');
    setActionFeedback(null);
    try {
      const ok = await onRebootCustomerOnt(
        quickMatchedOlt.olt,
        quickMatchedOlt.ont,
        quickActionCustomer
      );
      setActionFeedback({
        ok,
        text: ok
          ? `Perintah Reboot ONT ${quickMatchedOlt.ont.sn} terkirim ke ${quickMatchedOlt.olt.name}.`
          : `Gagal mengirim perintah Reboot ONT ${quickMatchedOlt.ont.sn}.`,
      });
    } catch (err) {
      setActionFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal mengirim perintah Reboot ONT.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickToggleIsolir = async (
    targetStatus: MikrotikCustomerStatus,
    supabaseOnly = false
  ) => {
    if (!quickActionCustomer || !onChangeCustomerStatus) return;
    setBusyAction('status');
    setConfirmActionMode('none');
    setActionFeedback(null);
    try {
      await onChangeCustomerStatus(quickActionCustomer, targetStatus, {
        skipConfirm: true,
        supabaseOnly,
      });
      setActionFeedback({
        ok: true,
        text: supabaseOnly
          ? targetStatus === 'Isolir'
            ? `Pelanggan ${quickActionCustomer.name} berhasil diisolir di Aplikasi/Supabase saja (tanpa mengubah profil MikroTik).`
            : `Isolir pelanggan ${quickActionCustomer.name} dibuka di Aplikasi/Supabase saja.`
          : targetStatus === 'Isolir'
          ? `Pelanggan ${quickActionCustomer.name} berhasil diisolir, sesi PPPoE diputus, dan status terbaru sudah disegarkan.`
          : `Isolir pelanggan ${quickActionCustomer.name} dibuka, profil dipulihkan, dan status MikroTik sudah disegarkan.`,
      });
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : 'Gagal mengubah status pelanggan di MikroTik.';
      const lower = rawMsg.toLowerCase();
      const canFallback =
        targetStatus === 'Isolir' &&
        (Boolean((err as { canFallbackSupabaseOnly?: boolean })?.canFallbackSupabaseOnly) ||
          lower.includes('profile') ||
          lower.includes('pppoe') ||
          lower.includes('secret') ||
          lower.includes('tidak ditemukan') ||
          lower.includes('router'));
      const displayMsg = lower.includes('does not match any value of profile')
        ? 'Profile isolir tidak ditemukan di MikroTik — cek nama profile di pengaturan.'
        : rawMsg;
      setActionFeedback({
        ok: false,
        text: displayMsg,
        offerSupabaseOnlyIsolir: canFallback,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const filterChips: {
    key: 'Semua' | MikrotikCustomerStatus;
    label: string;
    count: number;
    activeCls: string;
  }[] = [
    {
      key: 'Semua',
      label: 'Semua',
      count: statusCounts?.total ?? totalCount,
      activeCls: 'bg-emerald-800 text-white border-emerald-800',
    },
    {
      key: 'Aktif',
      label: 'Aktif',
      count: statusCounts?.aktif ?? 0,
      activeCls: 'bg-emerald-700 text-white border-emerald-700',
    },
    {
      key: 'Non Aktif',
      label: 'Non Aktif',
      count: statusCounts?.nonAktif ?? 0,
      activeCls: 'bg-amber-600 text-white border-amber-600',
    },
    {
      key: 'Isolir',
      label: 'Isolir',
      count: statusCounts?.isolir ?? 0,
      activeCls: 'bg-red-600 text-white border-red-600',
    },
  ];

  const renderQuickWaLink = (customer: Customer) => {
    const cleanPhone = normalizePhoneForWA(customer.whatsapp);
    if (!cleanPhone) {
      return { href: '', label: 'Nomor WA Belum Diisi', disabled: true };
    }
    const isBillable = isCustomerBillableForPeriod(customer, selectedMonth, selectedYear);
    if (quickBillingRecord?.status === 'Lunas' && quickBillingRecord.payment) {
      return {
        href: buildReceiptWALink(
          customer,
          quickBillingRecord.payment,
          selectedMonth,
          selectedYear,
          waBrandName,
          receiptFooter
        ),
        label: 'Kirim Kuitansi WA',
        disabled: false,
      };
    }
    if (isBillable && quickBillingRecord) {
      return {
        href: buildReminderWALink(
          customer,
          quickBillingRecord.status,
          selectedMonth,
          selectedYear,
          waBrandName,
          dueDay
        ),
        label: 'Kirim Tagihan WA',
        disabled: false,
      };
    }
    const greeting = `Halo ${customer.name}, kami dari layanan WiFi *${waBrandName}*.`;
    return {
      href: `https://wa.me/${cleanPhone}?text=${encodeURIComponent(greeting)}`,
      label: 'Kirim Pesan WA',
      disabled: false,
    };
  };

  const hasMobileSecondaryActions =
    canImportExport || (canDeleteCustomer && totalCount > 0 && Boolean(onDeleteAllCustomers));

  return (
    <div className="space-y-2.5 sm:space-y-3">
      {/* TOOLBAR */}
      <div className="bg-white rounded-xl p-2.5 sm:p-3.5 border border-slate-200 space-y-2">
        {canImportExport && (
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            onChange={handleFileChange}
            className="hidden"
          />
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-bold text-sm sm:text-base text-slate-900 truncate">
              Manajemen Pelanggan (
              {hasActiveFilterOrSearch
                ? `${filteredItems.length}/${totalCount}`
                : totalCount}
              )
            </h2>
            <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
              {isKasirRestricted
                ? 'Akses Kasir: lihat daftar pelanggan Admin induk, ubah Alamat & Nomor HP, dan remote router pelanggan.'
                : canImportExport
                ? 'Kelola data pelanggan, import massal, dan export data pelanggan ke CSV atau Excel.'
                : 'Kelola data pelanggan dan koneksi PPPoE MikroTik milik Admin induk.'}
            </p>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Desktop secondary destructive button */}
            {canDeleteCustomer && totalCount > 0 && onDeleteAllCustomers && (
              <button
                type="button"
                onClick={() => {
                  setDeleteAllConfirmText('');
                  setDeleteAllError('');
                  setDeleteAllOpen(true);
                }}
                className="hidden sm:inline-flex min-h-[38px] px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold items-center justify-center gap-1.5 transition whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                Hapus Semua
              </button>
            )}

            {canAddCustomer && (
              <button
                type="button"
                onClick={onAddCustomer}
                className="min-h-[38px] sm:min-h-[40px] px-3 sm:px-4 py-1.5 rounded-xl theme-btn-primary text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs transition whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span className="sm:hidden">Tambah</span>
                <span className="hidden sm:inline">Tambah Pelanggan</span>
              </button>
            )}

            {/* Mobile compact overflow menu for Import / Export / Template / Hapus Semua */}
            {hasMobileSecondaryActions && (
              <div ref={mobileActionsRef} className="relative sm:hidden">
                <button
                  type="button"
                  onClick={() => setMobileActionsOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={mobileActionsOpen}
                  aria-label="Aksi Lainnya"
                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <MoreVertical className="w-4 h-4" />
                  <span>Lainnya</span>
                </button>

                {mobileActionsOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-52 bg-white rounded-xl border border-slate-200 shadow-xl py-1.5 z-40"
                  >
                    {canImportExport && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMobileActionsOpen(false);
                            if (onImportCustomers) openImportModal();
                            else fileInputRef.current?.click();
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                        >
                          <Upload className="w-4 h-4 text-blue-600 shrink-0" />
                          <span>Import CSV / Excel</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMobileActionsOpen(false);
                            onExportCustomersExcel(filteredCustomers, {
                              includePppoePassword: exportIncludePassword,
                            });
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                        >
                          <Download className="w-4 h-4 text-emerald-700 shrink-0" />
                          <span>Export Excel (.xlsx)</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMobileActionsOpen(false);
                            onExportCustomersCSV(filteredCustomers, {
                              includePppoePassword: exportIncludePassword,
                            });
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                        >
                          <Download className="w-4 h-4 text-sky-600 shrink-0" />
                          <span>Export CSV (.csv)</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMobileActionsOpen(false);
                            onDownloadTemplate();
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                        >
                          <Download className="w-4 h-4 text-slate-500 shrink-0" />
                          <span>Template Import</span>
                        </button>
                      </>
                    )}
                    {canDeleteCustomer && totalCount > 0 && onDeleteAllCustomers && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMobileActionsOpen(false);
                          setDeleteAllConfirmText('');
                          setDeleteAllError('');
                          setDeleteAllOpen(true);
                        }}
                        className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-red-700 hover:bg-red-50 flex items-center gap-2 border-t border-slate-100 mt-1 pt-2 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4 shrink-0" />
                        <span>Hapus Seluruh Pelanggan</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* DESKTOP IMPORT & EXPORT EXCEL/CSV (Tersembunyi di HP karena masuk menu Lainnya) */}
        {canImportExport && (
          <div className="hidden sm:flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                if (onImportCustomers) openImportModal();
                else fileInputRef.current?.click();
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              Import CSV / Excel
            </button>
            <ExportMenuButton
              onExportExcel={() =>
                onExportCustomersExcel(filteredCustomers, {
                  includePppoePassword: exportIncludePassword,
                })
              }
              onExportCSV={() =>
                onExportCustomersCSV(filteredCustomers, {
                  includePppoePassword: exportIncludePassword,
                })
              }
            />
            <button
              type="button"
              onClick={onDownloadTemplate}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              Template Import
            </button>
            <label
              className="ml-auto inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer select-none"
              title="Secara default Password PPPoE tidak ikut diekspor demi keamanan"
            >
              <input
                type="checkbox"
                checked={exportIncludePassword}
                onChange={(e) => setExportIncludePassword(e.target.checked)}
                className="accent-amber-600"
              />
              <span>Sertakan Password PPPoE saat ekspor</span>
            </label>
          </div>
        )}

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div className="relative w-full md:flex-1 md:max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              inputMode="search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={localSearchQuery}
              onChange={(e) => handleSearchInputChange(e.target.value)}
              placeholder="Cari ID, nama, alamat, IP, atau WA..."
              className="w-full min-h-[38px] pl-9 pr-9 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:bg-white focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 transition"
            />
            {localSearchQuery.length > 0 && (
              <button
                type="button"
                aria-label="Hapus pencarian pelanggan"
                onClick={handleClearSearch}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[28px] min-w-[28px] rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {onStatusFilterChange && (
            <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
              <span className="hidden sm:inline-flex text-[11px] font-semibold text-slate-500 items-center gap-1 mr-0.5 shrink-0">
                <Filter className="w-3.5 h-3.5" />
                Status:
              </span>
              {filterChips.map((chip) => {
                const isActive = statusFilter === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => onStatusFilterChange(chip.key)}
                    aria-pressed={isActive}
                    className={`min-h-[32px] px-2 sm:px-2.5 py-1 rounded-lg border text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition cursor-pointer ${
                      isActive
                        ? chip.activeCls
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    <span>{chip.label}</span>
                    {statusCounts && (
                      <span
                        className={`font-mono tabular-nums text-[10px] sm:text-[11px] ${
                          isActive ? 'opacity-90' : 'text-slate-500'
                        }`}
                      >
                        ({chip.count})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {totalCount > 0 && (hasActiveFilterOrSearch || !isKasirRestricted) && (
          <div className="hidden sm:flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              Klik tombol ikon <strong className="text-amber-700 font-bold">!</strong> pada kartu pelanggan untuk membuka menu aksi cepat.
            </span>
            {hasActiveFilterOrSearch && (
              <button
                type="button"
                onClick={handleResetAllFilters}
                className="font-semibold theme-accent-text hover:underline cursor-pointer"
              >
                Menampilkan {filteredItems.length} dari {totalCount} pelanggan
                {statusFilter !== 'Semua' ? ` (${statusFilter})` : ''} · Reset
              </button>
            )}
          </div>
        )}
        {totalCount > 0 && hasActiveFilterOrSearch && (
          <div className="sm:hidden flex items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={handleResetAllFilters}
              className="font-semibold theme-accent-text hover:underline cursor-pointer"
            >
              {filteredItems.length}/{totalCount} pelanggan
              {statusFilter !== 'Semua' ? ` (${statusFilter})` : ''} · Reset
            </button>
          </div>
        )}
      </div>

      {/* CUSTOMER LIST */}
      {filteredItems.length === 0 ? (
        <div className="bg-white rounded-2xl p-10 text-center border border-slate-200">
          {totalCount === 0 ? (
            <div className="space-y-3 max-w-sm mx-auto">
              <p className="text-sm text-slate-600">
                {canAddCustomer
                  ? 'Belum ada pelanggan terdaftar. Tambahkan pelanggan baru untuk mulai mencatat layanan.'
                  : 'Belum ada pelanggan terdaftar dari Admin induk Anda.'}
              </p>
              {canAddCustomer && (
                <button
                  type="button"
                  onClick={onAddCustomer}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Tambah Pelanggan Pertama
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <p className="text-sm font-bold text-slate-800">Pelanggan tidak ditemukan</p>
              <p className="text-xs text-slate-500">
                Tidak ada pelanggan yang cocok dengan
                {statusFilter !== 'Semua' ? ` status "${statusFilter}"` : ''}
                {localSearchQuery.trim()
                  ? `${statusFilter !== 'Semua' ? ' dan ' : ' '}kata kunci "${localSearchQuery.trim()}"`
                  : ''}
                .
              </p>
              {hasActiveFilterOrSearch && (
                <button
                  type="button"
                  onClick={handleResetAllFilters}
                  className="min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold cursor-pointer"
                >
                  Tampilkan Semua Pelanggan
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 sm:gap-2.5">
          {filteredItems.map((item) => (
            <CustomerCard
              key={item.uniqueKey}
              customer={item.customer}
              uniqueKey={item.uniqueKey}
              matchedOltOnt={getMatchedOltForCustomer(item.customer)}
              nowMs={nowMs}
              nowMonth={nowMonth}
              nowYear={nowYear}
              isKasirRestricted={isKasirRestricted}
              canDeleteCustomer={canDeleteCustomer}
              canUpdateConnectedDevices={canUpdateConnectedDevices && Boolean(onUpdateConnectedDevices)}
              onOpenQuickAction={openQuickActionSheet}
              onOpenRemoteOnt={onOpenRemoteOnt}
              onEditCustomer={onEditCustomer}
              onDeleteCustomer={onDeleteCustomer}
              onOpenDeviceCountModal={openDeviceCountModal}
            />
          ))}
        </div>
      )}

      {/* ==================== QUICK ACTION POPUP / BOTTOM SHEET (TOMBOL !) ==================== */}
      {quickActionCustomer && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Aksi Cepat ${quickActionCustomer.name}`}
          onClick={closeQuickActionSheet}
        >
          <div
            className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Mobile grab bar */}
            <div className="w-10 h-1 bg-slate-300 rounded-full mx-auto mt-2.5 sm:hidden" />

            {/* Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-base sm:text-lg text-slate-900 truncate">
                    {quickActionCustomer.name}
                  </h3>
                  <span className="font-mono text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                    {quickActionCustomer.id}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {quickActionCustomer.packageName || '-'} ·{' '}
                  <span className="font-mono font-bold text-slate-800">
                    {formatRupiah(quickActionCustomer.monthlyFee)}/bln
                  </span>
                  {quickActionCustomer.whatsapp ? ` · ${quickActionCustomer.whatsapp}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={closeQuickActionSheet}
                aria-label="Tutup aksi cepat"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              {/* Compact Customer Status & Network Summary */}
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-2.5 text-xs">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <span className="text-[11px] text-slate-500 block">Status MikroTik</span>
                    <span
                      className={`inline-flex items-center gap-1 mt-0.5 font-bold ${
                        (quickActionCustomer.mikrotikStatus ?? 'Aktif') === 'Aktif'
                          ? 'text-emerald-700'
                          : quickActionCustomer.mikrotikStatus === 'Isolir'
                          ? 'text-red-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {(quickActionCustomer.mikrotikStatus ?? 'Aktif') === 'Aktif' ? (
                        <Wifi className="w-3.5 h-3.5" />
                      ) : quickActionCustomer.mikrotikStatus === 'Isolir' ? (
                        <ShieldAlert className="w-3.5 h-3.5" />
                      ) : (
                        <WifiOff className="w-3.5 h-3.5" />
                      )}
                      {quickActionCustomer.mikrotikStatus ?? 'Aktif'}
                    </span>
                  </div>

                  <div>
                    <span className="text-[11px] text-slate-500 block">
                      Tagihan ({getMonthYearLabel(selectedMonth, selectedYear)})
                    </span>
                    {(() => {
                      const billable = isCustomerBillableForPeriod(
                        quickActionCustomer,
                        selectedMonth,
                        selectedYear
                      );
                      if (!billable) {
                        return (
                          <span className="inline-block mt-0.5 font-semibold text-blue-700">
                            Belum Masuk Periode
                          </span>
                        );
                      }
                      const st = quickBillingRecord?.status || 'Belum Bayar';
                      return (
                        <span
                          className={`inline-block mt-0.5 font-bold ${
                            st === 'Lunas'
                              ? 'text-emerald-700'
                              : st === 'Belum Bayar'
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }`}
                        >
                          {st}
                        </span>
                      );
                    })()}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200/80 grid grid-cols-2 gap-2 font-mono text-[11px] text-slate-600">
                  <div className="truncate">
                    <span className="text-slate-400">PPPoE:</span>{' '}
                    <span className="text-slate-800 font-semibold">
                      {quickActionCustomer.pppoeUsername || '-'}
                    </span>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-400">IP:</span>{' '}
                    <span className="text-blue-700 font-semibold">
                      {quickActionCustomer.lastIpAddress || '-'}
                    </span>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-400">Uptime:</span>{' '}
                    <span className="text-slate-800 font-semibold">
                      {quickActionCustomer.lastUptime
                        ? formatMikrotikUptime(quickActionCustomer.lastUptime)
                        : '-'}
                    </span>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-400">Traffic:</span>{' '}
                    <span className="text-slate-800 font-semibold">
                      {formatTrafficBytes(quickActionCustomer.usageTotalBytes)}
                    </span>
                  </div>
                </div>

                {/* Aktivasi Pemasangan Awal (ringkas 1 baris) */}
                <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-600 truncate">
                    Pasang:{' '}
                    <strong className="font-mono text-slate-800">
                      {formatInstallDateShort(quickActionCustomer.installationDate)}
                    </strong>
                    {' · '}
                    <strong className="font-mono text-slate-800">
                      {formatRupiah(Number(quickActionCustomer.installationFee) || 0)}
                    </strong>
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none shrink-0 ${getActivationBadgeCls(
                      quickActionCustomer.activationStatus
                    )}`}
                  >
                    {quickActionCustomer.activationStatus || 'Menunggu'}
                  </span>
                </div>

                {/* Perangkat Terhubung di Quick Action Sheet */}
                <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px]">
                  <div className="min-w-0">
                    <p className="inline-flex items-center gap-1 text-slate-700">
                      <Smartphone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span>
                        Perangkat Terhubung:{' '}
                        <strong className="font-mono text-slate-900">
                          {typeof quickActionCustomer.connectedDevicesCount === 'number'
                            ? `${quickActionCustomer.connectedDevicesCount} device`
                            : 'Belum diisi'}
                        </strong>
                      </span>
                    </p>
                    {quickActionCustomer.connectedDevicesUpdatedAt && (
                      <p className="text-[10px] font-mono text-slate-400 mt-0.5 pl-4">
                        Diperbarui {formatDateTimeWIB(quickActionCustomer.connectedDevicesUpdatedAt)}
                      </p>
                    )}
                  </div>
                  {canUpdateConnectedDevices && onUpdateConnectedDevices && (
                    <button
                      type="button"
                      onClick={() => openDeviceCountModal(quickActionCustomer)}
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold cursor-pointer shrink-0"
                    >
                      Update Jumlah
                    </button>
                  )}
                </div>

                {((quickActionCustomer.mikrotikStatus ?? 'Aktif') === 'Non Aktif' ||
                  quickMatchedOlt?.ont.status === 'Tidak Aktif') && (() => {
                  const isMkOff = (quickActionCustomer.mikrotikStatus ?? 'Aktif') === 'Non Aktif';
                  const isOntOff = quickMatchedOlt?.ont.status === 'Tidak Aktif';
                  const qOfflineSince =
                    (isMkOff ? quickActionCustomer.offlineSinceAt : undefined) ||
                    (isOntOff
                      ? quickMatchedOlt?.ont.offlineSinceAt || quickMatchedOlt?.ont.lastInactiveAt
                      : undefined) ||
                    (isMkOff ? quickActionCustomer.lastStatusAt : undefined);
                  const qReason = resolveOfflineReasonLabel({
                    reason:
                      (isOntOff ? quickMatchedOlt?.ont.inactiveReason : undefined) ||
                      quickActionCustomer.offlineReason,
                    rawReason: isOntOff ? quickMatchedOlt?.ont.rawInactiveReason : undefined,
                    ontStatus: quickMatchedOlt?.ont.status,
                    rxPowerDbm: isOntOff ? quickMatchedOlt?.ont.rxPowerDbm : undefined,
                  });
                  const qDuration = formatOfflineDuration(qOfflineSince, nowMs);
                  const qOnlineAt =
                    quickActionCustomer.lastOnlineAt || quickMatchedOlt?.ont.lastActiveAt;
                  return (
                    <div className="pt-2 border-t border-red-200/80 bg-red-50/70 -mx-1 px-2.5 py-2 rounded-xl space-y-1 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-red-800 inline-flex items-center gap-1">
                          <WifiOff className="w-3.5 h-3.5" />
                          {isMkOff ? 'Status: Offline' : 'ONT Terdeteksi Offline'}
                        </span>
                        <span className="font-mono font-bold text-red-900">
                          Jam Offline: {formatTimeOnlyIndo(qOfflineSince)}
                          {qDuration ? ` (${qDuration})` : ''}
                        </span>
                      </div>
                      <p className="text-slate-800 font-semibold">
                        Alasan: {qReason.label}
                      </p>
                      <p className="text-slate-500 font-mono text-[10px]">
                        Tercatat: {formatDateTimeIndo(qOfflineSince)}
                        {qOnlineAt ? ` · Online terakhir: ${formatDateTimeIndo(qOnlineAt)}` : ''}
                      </p>
                    </div>
                  );
                })()}

                {/* Matched OLT ONT info if available */}
                {quickMatchedOlt ? (
                  <div className="pt-2 border-t border-slate-200/80 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                        <Server className="w-3.5 h-3.5 text-emerald-700" />
                        OLT: {quickMatchedOlt.olt.name} · PON {quickMatchedOlt.ont.ponPort} #
                        {quickMatchedOlt.ont.ontIndex}
                      </span>
                      <span
                        className={`text-[11px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                          formatRxBadge(quickMatchedOlt.ont.rxPowerDbm).cls
                        }`}
                      >
                        RX {formatRxBadge(quickMatchedOlt.ont.rxPowerDbm).text}
                      </span>
                    </div>
                    <p className="text-[11px] font-mono text-slate-500">
                      SN {quickMatchedOlt.ont.sn} · Status ONT: {quickMatchedOlt.ont.status}
                      {quickMatchedOlt.ont.status === 'Tidak Aktif' &&
                      quickMatchedOlt.ont.inactiveReason &&
                      quickMatchedOlt.ont.inactiveReason !== '-'
                        ? ` (${quickMatchedOlt.ont.inactiveReason})`
                        : ''}
                    </p>
                  </div>
                ) : (
                  <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Server className="w-3.5 h-3.5 text-slate-400" />
                      {oltDevices.length === 0
                        ? 'Belum ada perangkat OLT terhubung'
                        : 'ONT belum terdeteksi di data sinkron OLT'}
                    </span>
                    {canAccessOlt && onNavigateToOlt && (
                      <button
                        type="button"
                        onClick={() => {
                          closeQuickActionSheet();
                          onNavigateToOlt();
                        }}
                        className="font-semibold text-emerald-800 hover:underline shrink-0 cursor-pointer"
                      >
                        Buka OLT
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Action feedback banner */}
              {actionFeedback && (
                <div
                  className={`rounded-xl px-3.5 py-2.5 border text-xs font-medium space-y-2 ${
                    actionFeedback.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {actionFeedback.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    )}
                    <span className="leading-snug">{actionFeedback.text}</span>
                  </div>
                  {!actionFeedback.ok && actionFeedback.offerSupabaseOnlyIsolir && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleQuickToggleIsolir('Isolir', true)}
                      className="w-full min-h-[38px] rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
                    >
                      {busyAction === 'status'
                        ? 'Menyimpan...'
                        : 'Isolir di Aplikasi/Supabase Saja'}
                    </button>
                  )}
                </div>
              )}

              {/* Inline safe confirmation for Reboot ONT */}
              {confirmActionMode === 'reboot' && quickMatchedOlt && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 space-y-2.5 text-xs text-amber-950">
                  <div className="flex items-start gap-2">
                    <RotateCcw className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                    <div>
                      <p className="font-bold">Konfirmasi Reboot ONT</p>
                      <p className="text-amber-900 mt-0.5">
                        Modem ONT SN <strong className="font-mono">{quickMatchedOlt.ont.sn}</strong>{' '}
                        (PON {quickMatchedOlt.ont.ponPort}) akan direstart dan internet pelanggan terputus ±1–2 menit.
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmActionMode('none')}
                      className="flex-1 min-h-[40px] rounded-xl bg-white border border-amber-200 text-slate-700 font-semibold cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleQuickRebootOnt()}
                      className="flex-1 min-h-[40px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer disabled:opacity-50"
                    >
                      Ya, Reboot ONT
                    </button>
                  </div>
                </div>
              )}

              {/* Inline safe confirmation for Isolir */}
              {confirmActionMode === 'isolir' && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 space-y-2.5 text-xs text-red-950">
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                    <div className="space-y-1">
                      <p className="font-bold">Konfirmasi Isolir Pelanggan</p>
                      {quickActionCustomer.pppoeUsername?.trim() ? (
                        <p className="text-red-900">
                          Akses internet <strong>{quickActionCustomer.name}</strong> akan dialihkan ke profil isolir di MikroTik &amp; disimpan ke Supabase.
                        </p>
                      ) : (
                        <p className="text-red-900">
                          Pelanggan <strong>{quickActionCustomer.name}</strong> belum memiliki username PPPoE (<code>PPPoE: -</code>). Anda dapat langsung mengisolir di Aplikasi/Supabase saja atau mencoba pencocokan di MikroTik.
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col gap-2">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmActionMode('none')}
                        className="flex-1 min-h-[40px] rounded-xl bg-white border border-red-200 text-slate-700 font-semibold cursor-pointer"
                      >
                        Batal
                      </button>
                      {quickActionCustomer.pppoeUsername?.trim() ? (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleQuickToggleIsolir('Isolir', false)}
                          className="flex-1 min-h-[40px] rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-50"
                        >
                          Ya, Isolir Sekarang
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleQuickToggleIsolir('Isolir', true)}
                          className="flex-1 min-h-[40px] rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-50"
                        >
                          Isolir di Aplikasi Saja
                        </button>
                      )}
                    </div>
                    {!quickActionCustomer.pppoeUsername?.trim() && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleQuickToggleIsolir('Isolir', false)}
                        className="w-full min-h-[36px] rounded-xl bg-white hover:bg-red-100/60 border border-red-300 text-red-800 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Coba Cari &amp; Isolir di MikroTik
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Inline safe confirmation for Buka Isolir */}
              {confirmActionMode === 'unisolir' && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 space-y-2.5 text-xs text-emerald-950">
                  <div className="flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                    <div>
                      <p className="font-bold">Konfirmasi Buka Isolir</p>
                      <p className="text-emerald-900 mt-0.5">
                        Profil PPPoE <strong>{quickActionCustomer.name}</strong> akan dikembalikan ke paket semula (
                        <span className="font-mono font-semibold">
                          {quickActionCustomer.previousPppoeProfile || 'paket asal'}
                        </span>
                        ) &amp; sesi aktif disegarkan agar langsung terkoneksi.
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmActionMode('none')}
                      className="flex-1 min-h-[40px] rounded-xl bg-white border border-emerald-200 text-slate-700 font-semibold cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleQuickToggleIsolir('Aktif')}
                      className="flex-1 min-h-[40px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50"
                    >
                      Ya, Buka Isolir
                    </button>
                  </div>
                </div>
              )}

              {/* Action Buttons Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {onRefreshCustomerConnection && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleQuickRefreshStatus()}
                    className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-4 h-4 shrink-0 ${
                        busyAction === 'refresh' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>
                      {busyAction === 'refresh'
                        ? 'Memeriksa...'
                        : 'Cek Status / Refresh ONT & MikroTik'}
                    </span>
                  </button>
                )}

                {canAccessOlt && (
                  <button
                    type="button"
                    disabled={busyAction !== null || !quickMatchedOlt || !onRebootCustomerOnt}
                    onClick={() =>
                      setConfirmActionMode((m) => (m === 'reboot' ? 'none' : 'reboot'))
                    }
                    className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 border border-amber-200 text-amber-900 text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer disabled:cursor-not-allowed"
                  >
                    <RotateCcw
                      className={`w-4 h-4 shrink-0 ${
                        busyAction === 'reboot' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>
                      {busyAction === 'reboot'
                        ? 'Mereboot ONT...'
                        : quickMatchedOlt
                        ? 'Reboot ONT'
                        : 'Reboot ONT (Belum Tertaut)'}
                    </span>
                  </button>
                )}

                {canManageIsolir && onChangeCustomerStatus && (
                  (quickActionCustomer.mikrotikStatus ?? 'Aktif') === 'Isolir' ? (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        setConfirmActionMode((m) => (m === 'unisolir' ? 'none' : 'unisolir'))
                      }
                      className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                    >
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>
                        {busyAction === 'status' ? 'Memproses...' : 'Buka Isolir'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        setConfirmActionMode((m) => (m === 'isolir' ? 'none' : 'isolir'))
                      }
                      className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-800 text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                    >
                      <ShieldAlert className="w-4 h-4 shrink-0" />
                      <span>Isolir Pelanggan</span>
                    </button>
                  )
                )}

                {(() => {
                  const waInfo = renderQuickWaLink(quickActionCustomer);
                  if (waInfo.disabled) {
                    return (
                      <span className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-400 text-xs font-semibold inline-flex items-center justify-center gap-2">
                        <MessageCircle className="w-4 h-4 shrink-0" />
                        {waInfo.label}
                      </span>
                    );
                  }
                  return (
                    <a
                      href={waInfo.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition"
                    >
                      <MessageCircle className="w-4 h-4 shrink-0" />
                      <span>{waInfo.label}</span>
                    </a>
                  );
                })()}

                <button
                  type="button"
                  onClick={() => {
                    const target = quickActionCustomer;
                    closeQuickActionSheet();
                    onEditCustomer(target);
                  }}
                  className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <Edit2 className="w-4 h-4 shrink-0" />
                  <span>
                    {isKasirRestricted ? 'Edit Alamat / No. HP' : 'Edit Pelanggan'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowBillingDetail((v) => !v)}
                  className={`min-h-[46px] px-3.5 py-2.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer ${
                    showBillingDetail
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                  }`}
                >
                  <Receipt className="w-4 h-4 shrink-0" />
                  <span>Lihat Detail &amp; Riwayat Tagihan</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const target = quickActionCustomer;
                    closeQuickActionSheet();
                    onOpenRemoteOnt(target);
                  }}
                  className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-800 text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <Globe className="w-4 h-4 shrink-0" />
                  <span>Remote Router / ONT</span>
                </button>

                {canDeleteCustomer && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = quickActionCustomer;
                      closeQuickActionSheet();
                      onDeleteCustomer(target);
                    }}
                    className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-white hover:bg-red-50 border border-red-200 text-red-700 text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" />
                    <span>Hapus Pelanggan</span>
                  </button>
                )}
              </div>

              {/* Inline Detail & Billing History Drawer */}
              {showBillingDetail && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-bold text-xs text-slate-900">
                        Riwayat Pembayaran &amp; Tagihan ({quickPaymentHistory.length})
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Alamat: {quickActionCustomer.address || '-'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {canCollectPayment &&
                        onOpenPayModal &&
                        quickBillingRecord?.status !== 'Lunas' &&
                        isCustomerBillableForPeriod(
                          quickActionCustomer,
                          selectedMonth,
                          selectedYear
                        ) && (
                          <button
                            type="button"
                            onClick={() => {
                              const target = quickActionCustomer;
                              closeQuickActionSheet();
                              onOpenPayModal(target);
                            }}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            Bayar Bulan Ini
                          </button>
                        )}
                      {canManageBilling && onOpenBillingHistory && (
                        <button
                          type="button"
                          onClick={() => {
                            const target = quickActionCustomer;
                            closeQuickActionSheet();
                            onOpenBillingHistory(target);
                          }}
                          className="min-h-[34px] px-3 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          Buka Menu Tagihan
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {quickPaymentHistory.length === 0 ? (
                    <p className="text-xs text-slate-500 py-3 text-center bg-white rounded-xl border border-slate-200/80">
                      Belum ada riwayat pembayaran tercatat untuk pelanggan ini.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 bg-white rounded-xl border border-slate-200/80 overflow-hidden">
                      {quickPaymentHistory.map((p) => {
                        const usage = getUsagePeriod(p.billingMonth, p.billingYear);
                        return (
                          <div
                            key={p.id}
                            className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate">
                                Pemakaian {getMonthYearLabel(usage.month, usage.year)}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {formatTanggalLengkap(p.paidDate)} · {p.method}
                              </p>
                            </div>
                            <span className="font-mono tabular-nums font-bold text-emerald-800 shrink-0">
                              {formatRupiah(p.amount)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {deleteAllOpen && onDeleteAllCustomers && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-red-200 max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-red-700">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h3 className="font-bold text-base">Hapus Seluruh Pelanggan</h3>
              </div>
              <button
                type="button"
                disabled={deletingAll}
                onClick={() => setDeleteAllOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 text-xs text-red-900 space-y-1.5">
              <p className="font-bold">Peringatan: Penghapusan Massal Permanen</p>
              <p className="leading-relaxed">
                Seluruh <strong>{totalCount} pelanggan</strong> beserta riwayat tagihan,
                transaksi pembayaran, dan sesi portal pelanggan di cloud akan dihapus secara
                permanen. Konfigurasi Router MikroTik, OLT, Paket WiFi, dan Profil Usaha tetap
                aman.
              </p>
            </div>

            <form onSubmit={(e) => void handleConfirmDeleteAll(e)} className="space-y-3">
              {deleteAllError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                  {deleteAllError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ketik <span className="font-mono font-bold text-red-700">HAPUS SEMUA</span>{' '}
                  untuk mengonfirmasi:
                </label>
                <input
                  type="text"
                  required
                  value={deleteAllConfirmText}
                  onChange={(e) => setDeleteAllConfirmText(e.target.value)}
                  placeholder="Ketik HAPUS SEMUA"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-red-300 text-sm font-mono uppercase outline-none focus:border-red-600"
                />
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={deletingAll}
                  onClick={() => setDeleteAllOpen(false)}
                  className="flex-1 min-h-[42px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={
                    deletingAll || deleteAllConfirmText.trim().toUpperCase() !== 'HAPUS SEMUA'
                  }
                  className="flex-1 min-h-[42px] rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {deletingAll ? 'Menghapus...' : `Hapus ${totalCount} Pelanggan`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Update Jumlah Perangkat Terhubung (Admin & Teknisi) */}
      {deviceModalCustomer && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl p-5 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-sm text-slate-900 truncate">
                    Perangkat Terhubung
                  </h3>
                  <p className="text-[11px] text-slate-500 truncate">
                    {deviceModalCustomer.name} ({deviceModalCustomer.id})
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={savingDeviceCount}
                onClick={() => setDeviceModalCustomer(null)}
                className="min-h-[36px] min-w-[36px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveDeviceCount(e, false)} className="space-y-3">
              {deviceCountError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                  {deviceCountError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Jumlah HP / Perangkat Terhubung (0–500)
                </label>
                <input
                  type="number"
                  min={0}
                  max={500}
                  step={1}
                  inputMode="numeric"
                  value={deviceCountInput}
                  onChange={(e) => setDeviceCountInput(e.target.value)}
                  placeholder="Contoh: 4 (kosongkan jika belum diketahui)"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono outline-none focus:border-emerald-700"
                />
                {deviceModalCustomer.connectedDevicesUpdatedAt && (
                  <p className="text-[10.5px] font-mono text-slate-400 mt-1">
                    Terakhir diperbarui:{' '}
                    {formatDateTimeWIB(deviceModalCustomer.connectedDevicesUpdatedAt)}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 pt-1">
                {typeof deviceModalCustomer.connectedDevicesCount === 'number' && (
                  <button
                    type="button"
                    disabled={savingDeviceCount}
                    onClick={(e) => void handleSaveDeviceCount(e, true)}
                    className="min-h-[40px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Kosongkan
                  </button>
                )}
                <button
                  type="button"
                  disabled={savingDeviceCount}
                  onClick={() => setDeviceModalCustomer(null)}
                  className="flex-1 min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingDeviceCount}
                  className="flex-1 min-h-[40px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {savingDeviceCount ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL IMPORT PELANGGAN (Anti-Ganda / Ganti Semua) */}
      {importModalOpen && canImportExport && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="min-w-0">
                <h3 className="font-bold text-sm sm:text-base text-slate-900">
                  Import Data Pelanggan (.xlsx / .csv)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Hanya berlaku untuk workspace aktif Anda saat ini.
                </p>
              </div>
              <button
                type="button"
                disabled={importSubmitting}
                onClick={() => setImportModalOpen(false)}
                className="min-h-[36px] min-w-[36px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3.5 py-3.5 pr-0.5">
              {/* Mode selection */}
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-700">Pilih Mode Import</p>
                <label
                  className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
                    importMode === 'merge'
                      ? 'border-emerald-600 bg-emerald-50/70'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="customer-import-mode"
                    checked={importMode === 'merge'}
                    onChange={() => setImportMode('merge')}
                    className="mt-0.5 accent-emerald-700"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900">
                      Gabung &amp; Update (Cegah Ganda)
                    </p>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                      Aman untuk upload ulang. Data dicocokkan berdasarkan{' '}
                      <span className="font-mono">No. Registrasi / ID</span> atau{' '}
                      <span className="font-mono">Username PPPoE</span> agar tidak duplikat.
                    </p>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
                    importMode === 'replace'
                      ? 'border-red-500 bg-red-50/70'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="customer-import-mode"
                    checked={importMode === 'replace'}
                    onChange={() => setImportMode('replace')}
                    className="mt-0.5 accent-red-600"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-red-900">
                      Ganti Semua Data (Replace All)
                    </p>
                    <p className="text-[11px] text-red-700 mt-0.5 leading-snug">
                      Menghapus data pelanggan lama yang tidak ada di file lalu memuat seluruh isi file. Memerlukan konfirmasi ganda &amp; tidak menyentuh router MikroTik secara otomatis.
                    </p>
                  </div>
                </label>
              </div>

              {/* File picker */}
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3.5 text-center space-y-2">
                <p className="text-xs font-semibold text-slate-800">
                  {importFileName ? `File dipilih: ${importFileName}` : 'Pilih file .xlsx, .xls, atau .csv'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    disabled={importParsing || importSubmitting}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{importParsing ? 'Membaca file...' : 'Pilih File'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onDownloadTemplate}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Template</span>
                  </button>
                </div>
              </div>

              {importError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{importError}</span>
                </div>
              )}

              {importPreview && (
                <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                  <p className="text-[11px] font-bold text-slate-700">
                    Ringkasan Pratinjau ({importMode === 'replace' ? 'Ganti Semua' : 'Gabung & Update'})
                  </p>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-emerald-50 border border-emerald-200 py-2 px-1">
                      <p className="text-[10px] text-emerald-800">Ditambah</p>
                      <p className="text-sm font-bold font-mono text-emerald-900">
                        {importPreview.addedCount}
                      </p>
                    </div>
                    <div className="rounded-lg bg-blue-50 border border-blue-200 py-2 px-1">
                      <p className="text-[10px] text-blue-800">Diperbarui</p>
                      <p className="text-sm font-bold font-mono text-blue-900">
                        {importPreview.updatedCount}
                      </p>
                    </div>
                    <div
                      className={`rounded-lg py-2 px-1 border ${
                        importPreview.removedCount > 0
                          ? 'bg-red-50 border-red-200'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <p
                        className={`text-[10px] ${
                          importPreview.removedCount > 0 ? 'text-red-800' : 'text-slate-600'
                        }`}
                      >
                        Dihapus
                      </p>
                      <p
                        className={`text-sm font-bold font-mono ${
                          importPreview.removedCount > 0 ? 'text-red-900' : 'text-slate-800'
                        }`}
                      >
                        {importPreview.removedCount}
                      </p>
                    </div>
                  </div>
                  {importPreview.duplicateInFileCount > 0 && (
                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      {importPreview.duplicateInFileCount} baris ganda di dalam file otomatis dilewati.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={importSubmitting}
                onClick={() => setImportModalOpen(false)}
                className="flex-1 min-h-[42px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={!importPreview || importSubmitting || importParsing}
                onClick={() => {
                  if (importMode === 'replace') {
                    setReplaceConfirmText('');
                    setReplaceSyncRouter(false);
                    setReplaceConfirmOpen(true);
                  } else {
                    void executeImportSubmit(false);
                  }
                }}
                className={`flex-1 min-h-[42px] rounded-xl text-white text-xs font-bold cursor-pointer disabled:opacity-50 ${
                  importMode === 'replace'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-emerald-700 hover:bg-emerald-800'
                }`}
              >
                {importSubmitting
                  ? 'Memproses...'
                  : importMode === 'replace'
                  ? 'Lanjut Konfirmasi'
                  : 'Import Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DOUBLE CONFIRMATION MODAL: GANTI SEMUA DATA (REPLACE ALL) */}
      {replaceConfirmOpen && importPreview && (
        <div className="fixed inset-0 z-[60] bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 shadow-2xl border border-red-200 space-y-3.5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-red-100 border border-red-200 text-red-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-red-900">
                  Konfirmasi Ganda: Ganti Semua Data
                </h3>
                <p className="text-[11px] text-red-700 leading-snug mt-0.5">
                  Seluruh data pelanggan di workspace aktif ini akan ditimpa mengikuti isi file upload.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2">
                <p className="text-[10px] text-slate-600">Data Lama</p>
                <p className="text-base font-bold font-mono text-slate-900">{customers.length}</p>
              </div>
              <div className="rounded-xl bg-blue-50 border border-blue-200 p-2">
                <p className="text-[10px] text-blue-800">Data Baru</p>
                <p className="text-base font-bold font-mono text-blue-900">
                  {importPreview.nextCustomers.length}
                </p>
              </div>
              <div className="rounded-xl bg-red-50 border border-red-200 p-2">
                <p className="text-[10px] text-red-800">Akan Dihapus</p>
                <p className="text-base font-bold font-mono text-red-900">
                  {importPreview.removedCount}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
              <p className="text-[11px] text-amber-900 leading-relaxed">
                <strong>Saran penting:</strong> Unduh Backup Lengkap terlebih dahulu sebelum menimpa data pelanggan.
              </p>
              {onExportFullBackup && (
                <button
                  type="button"
                  disabled={backupDownloading}
                  onClick={async () => {
                    setBackupDownloading(true);
                    try {
                      await onExportFullBackup({ includePppoePassword: false });
                    } finally {
                      setBackupDownloading(false);
                    }
                  }}
                  className="w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {backupDownloading
                      ? 'Menyiapkan Backup...'
                      : 'Download Backup Lengkap (.xlsx) Dulu'}
                  </span>
                </button>
              )}
            </div>

            <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={replaceSyncRouter}
                onChange={(e) => setReplaceSyncRouter(e.target.checked)}
                className="mt-0.5 accent-emerald-700"
              />
              <span className="text-[11px] text-slate-700 leading-snug">
                Sinkronkan status PPPoE ke router MikroTik setelah impor (opsional — <strong>tidak aktif</strong> secara default, secret/profil router tidak disentuh tanpa centang ini).
              </span>
            </label>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Ketik <span className="font-mono text-red-700">GANTI SEMUA</span> untuk mengonfirmasi:
              </label>
              <input
                type="text"
                value={replaceConfirmText}
                onChange={(e) => setReplaceConfirmText(e.target.value)}
                placeholder="GANTI SEMUA"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono outline-none focus:border-red-600"
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={importSubmitting}
                onClick={() => setReplaceConfirmOpen(false)}
                className="flex-1 min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Kembali
              </button>
              <button
                type="button"
                disabled={
                  importSubmitting ||
                  replaceConfirmText.trim().toUpperCase() !== 'GANTI SEMUA'
                }
                onClick={() => void executeImportSubmit(replaceSyncRouter)}
                className="flex-1 min-h-[40px] rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {importSubmitting ? 'Mengganti...' : 'Konfirmasi Ganti Semua'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

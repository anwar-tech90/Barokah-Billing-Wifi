import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Bluetooth,
  CalendarClock,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  EyeOff,
  History,
  Loader2,
  Pencil,
  Phone,
  Plus,
  Power,
  Printer,
  RefreshCw,
  Router,
  Search,
  Share2,
  ShieldAlert,
  ShieldBan,
  Smartphone,
  Ticket,
  Trash2,
  Unplug,
  UserPlus,
  Wifi,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  BusinessProfile,
  HotspotExpireAction,
  HotspotProfileOption,
  HotspotRouterSummary,
  HotspotSaleLog,
  HotspotSummary,
  HotspotVoucher,
  TransactionEntry,
} from '../types/billing';
import { formatRupiah } from '../utils/billing';
import {
  isWebBluetoothSupported,
  printHotspotVouchersViaBluetooth,
  type ThermalPaperWidth,
} from '../utils/thermalPrint';
import { recordHotspotSaleInSupabase } from '../services/supabaseCloud';
import { HotspotAppModal } from './HotspotAppModal';

interface HotspotViewProps {
  authToken: string;
  currentUser: AuthUser;
  profile: BusinessProfile;
  canManageRouters: boolean;
  onBack?: () => void;
  onNavigateToMikrotik?: () => void;
  onTransactionRecorded?: (tx: TransactionEntry) => void;
  onShowToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

type FilterChip = 'Semua' | 'Online' | 'Bulanan' | 'Isolir' | 'Habis';
type HotspotSubTab = 'users' | 'online' | 'sales';

const DURATION_PRESETS: Array<{ label: string; limitUptime: string; defaultPrice: number }> = [
  { label: '1 Jam', limitUptime: '1h', defaultPrice: 2000 },
  { label: '3 Jam', limitUptime: '3h', defaultPrice: 3000 },
  { label: '6 Jam', limitUptime: '6h', defaultPrice: 5000 },
  { label: '12 Jam', limitUptime: '12h', defaultPrice: 7000 },
  { label: '1 Hari', limitUptime: '1d', defaultPrice: 10000 },
  { label: '3 Hari', limitUptime: '3d', defaultPrice: 20000 },
  { label: '7 Hari', limitUptime: '7d', defaultPrice: 35000 },
  { label: '30 Hari', limitUptime: '30d', defaultPrice: 100000 },
];

const PAYMENT_OPTIONS = ['Tunai', 'Transfer BRI', 'Transfer Dana', 'QRIS'];

const EXPIRY_PRESETS: Array<{ label: string; hours: number }> = [
  { label: 'Tanpa batas', hours: 0 },
  { label: '1 Jam', hours: 1 },
  { label: '3 Jam', hours: 3 },
  { label: '6 Jam', hours: 6 },
  { label: '12 Jam', hours: 12 },
  { label: '1 Hari', hours: 24 },
  { label: '3 Hari', hours: 72 },
  { label: '7 Hari', hours: 168 },
  { label: '14 Hari', hours: 336 },
  { label: '1 Bulan', hours: 720 },
];

const EXTEND_PRESETS: Array<{ label: string; hours: number }> = [
  { label: '+1 Jam', hours: 1 },
  { label: '+6 Jam', hours: 6 },
  { label: '+1 Hari', hours: 24 },
  { label: '+3 Hari', hours: 72 },
  { label: '+7 Hari', hours: 168 },
  { label: '+14 Hari', hours: 336 },
  { label: '+1 Bulan', hours: 720 },
];

const EXPIRE_ACTION_OPTIONS: Array<{ value: HotspotExpireAction; label: string }> = [
  { value: 'isolir', label: 'Isolir (pindah profil isolir + putus)' },
  { value: 'disable', label: 'Nonaktifkan (disable + putus)' },
  { value: 'remove', label: 'Hapus user dari MikroTik' },
];

function formatExpireActionLabel(action?: HotspotExpireAction): string {
  if (action === 'disable') return 'Nonaktifkan';
  if (action === 'remove') return 'Hapus';
  return 'Isolir';
}

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function hoursToDatetimeLocalValue(hours: number): string {
  if (!hours || hours <= 0) return '';
  return toDatetimeLocalValue(new Date(Date.now() + hours * 3600 * 1000).toISOString());
}

function datetimeLocalToIso(val: string): string | undefined {
  if (!val.trim()) return undefined;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

function formatBytes(bytes?: number): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatRemainingTime(iso?: string): { text: string; expired: boolean } | null {
  if (!iso) return null;
  const expMs = new Date(iso).getTime();
  if (Number.isNaN(expMs)) return null;
  const diffMs = expMs - Date.now();
  const absMin = Math.floor(Math.abs(diffMs) / 60000);
  const days = Math.floor(absMin / (60 * 24));
  const hours = Math.floor((absMin % (60 * 24)) / 60);
  const mins = absMin % 60;

  let parts: string[] = [];
  if (days > 0) parts.push(`${days} hari`);
  if (hours > 0) parts.push(`${hours} jam`);
  if (days === 0 && hours === 0) parts.push(`${Math.max(1, mins)} mnt`);
  const duration = parts.slice(0, 2).join(' ');

  if (diffMs <= 0) return { text: `Lewat ${duration}`, expired: true };
  return { text: `Sisa ${duration}`, expired: false };
}

function isMonthlyVoucher(v: HotspotVoucher): boolean {
  const dur = (v.durationLabel || '').toLowerCase();
  const lim = (v.limitUptime || '').toLowerCase();
  const prof = (v.profile || '').toLowerCase();
  if (/bulan|month|30\s*hari|30d|4w/.test(dur) || /^30d|^4w|^1m\b/.test(lim)) {
    return true;
  }
  if (/bulanan|month|30d|30-hari/.test(prof)) {
    return true;
  }
  if (v.expiresAt && v.createdAt) {
    const expMs = new Date(v.expiresAt).getTime();
    const crtMs = new Date(v.createdAt).getTime();
    if (!Number.isNaN(expMs) && !Number.isNaN(crtMs) && expMs - crtMs >= 20 * 86400 * 1000) {
      return true;
    }
  }
  return false;
}

function isIsolatedVoucher(v: HotspotVoucher): boolean {
  return Boolean(v.isIsolated) || /isolir|expired|habis|suspend/i.test(v.profile || '');
}

function isExpiredVoucher(v: HotspotVoucher): boolean {
  if (!v.expiresAt) return false;
  const expMs = new Date(v.expiresAt).getTime();
  return !Number.isNaN(expMs) && expMs <= Date.now();
}

function getDisplayStatusMeta(v: HotspotVoucher): { label: string; cls: string; dot: string } {
  if (v.disabled || v.status === 'Nonaktif') {
    return {
      label: 'Nonaktif',
      cls: 'bg-slate-100 text-slate-600 border-slate-200',
      dot: 'bg-slate-400',
    };
  }
  if (isIsolatedVoucher(v)) {
    return {
      label: 'Isolir',
      cls: 'bg-red-50 text-red-700 border-red-200',
      dot: 'bg-red-500',
    };
  }
  if (isExpiredVoucher(v)) {
    return {
      label: 'Habis',
      cls: 'bg-amber-50 text-amber-800 border-amber-200',
      dot: 'bg-amber-500',
    };
  }
  if (v.status === 'Online') {
    return {
      label: 'Online',
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      dot: 'bg-emerald-500',
    };
  }
  if (v.status === 'Terpakai') {
    return {
      label: 'Terpakai',
      cls: 'bg-amber-50 text-amber-700 border-amber-200',
      dot: 'bg-amber-500',
    };
  }
  return {
    label: 'Aktif',
    cls: 'bg-blue-50 text-blue-700 border-blue-200',
    dot: 'bg-blue-500',
  };
}

export function HotspotView({
  authToken,
  currentUser,
  profile,
  canManageRouters,
  onBack,
  onNavigateToMikrotik,
  onTransactionRecorded,
  onShowToast,
}: HotspotViewProps) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [checkingExpired, setCheckingExpired] = useState(false);
  const [routers, setRouters] = useState<HotspotRouterSummary[]>([]);
  const [selectedRouterId, setSelectedRouterId] = useState<string>('');
  const [routerProfiles, setRouterProfiles] = useState<HotspotProfileOption[]>([]);
  const [vouchers, setVouchers] = useState<HotspotVoucher[]>([]);
  const [sales, setSales] = useState<HotspotSaleLog[]>([]);
  const [summary, setSummary] = useState<HotspotSummary>({
    totalActive: 0,
    soldTodayCount: 0,
    soldTodayRevenue: 0,
    onlineCount: 0,
    routerStatus: 'unconfigured',
    routerMessage: 'Memeriksa status router MikroTik...',
  });

  const [subTab, setSubTab] = useState<HotspotSubTab>('users');
  const [filterChip, setFilterChip] = useState<FilterChip>('Semua');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState<string>('');

  // Bottom sheet detail state (reference by id so updates stay live)
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);
  const [sheetShowPass, setSheetShowPass] = useState(false);
  const [confirmIsolate, setConfirmIsolate] = useState(false);
  const [isolatingId, setIsolatingId] = useState('');
  const [togglingId, setTogglingId] = useState('');

  // Extend modal state
  const [extendTarget, setExtendTarget] = useState<HotspotVoucher | null>(null);
  const [extendHours, setExtendHours] = useState<number>(720);
  const [extendCustomLocal, setExtendCustomLocal] = useState<string>('');
  const [extendPrice, setExtendPrice] = useState<number>(0);
  const [extendPaymentMethod, setExtendPaymentMethod] = useState('Tunai');
  const [extendRecordSale, setExtendRecordSale] = useState(true);
  const [extending, setExtending] = useState(false);

  // Buat App (Web App Shortcut / Portal User) modal state
  const [appModalVoucher, setAppModalVoucher] = useState<HotspotVoucher | null>(null);

  // Generate Voucher modal states
  const [generateOpen, setGenerateOpen] = useState(false);
  const [genCount, setGenCount] = useState(5);
  const [genPrefix, setGenPrefix] = useState('ABZ-');
  const [genCodeLength, setGenCodeLength] = useState(6);
  const [genPasswordMode, setGenPasswordMode] = useState<'same' | 'random'>('same');
  const [genProfile, setGenProfile] = useState('');
  const [genDurationLabel, setGenDurationLabel] = useState('1 Hari');
  const [genLimitUptime, setGenLimitUptime] = useState('1d');
  const [genPrice, setGenPrice] = useState(10000);
  const [genPaymentMethod, setGenPaymentMethod] = useState('Tunai');
  const [genRecordSale, setGenRecordSale] = useState(true);
  const [genExpiresAtLocal, setGenExpiresAtLocal] = useState('');
  const [genExpireAction, setGenExpireAction] = useState<HotspotExpireAction>('isolir');
  const [genIsolirProfile, setGenIsolirProfile] = useState('');
  const [genNotes, setGenNotes] = useState('');
  const [genDisabled, setGenDisabled] = useState(false);
  const [generating, setGenerating] = useState(false);

  // Add / Edit Single User Hotspot modal states
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<HotspotVoucher | null>(null);
  const [userFormUsername, setUserFormUsername] = useState('');
  const [userFormPassword, setUserFormPassword] = useState('');
  const [userFormShowPass, setUserFormShowPass] = useState(false);
  const [userFormPhone, setUserFormPhone] = useState('');
  const [userFormProfile, setUserFormProfile] = useState('');
  const [userFormLimitUptime, setUserFormLimitUptime] = useState('');
  const [userFormDurationLabel, setUserFormDurationLabel] = useState('');
  const [userFormPrice, setUserFormPrice] = useState(0);
  const [userFormNotes, setUserFormNotes] = useState('');
  const [userFormDisabled, setUserFormDisabled] = useState(false);
  const [userFormExpiresAtLocal, setUserFormExpiresAtLocal] = useState('');
  const [userFormExpireAction, setUserFormExpireAction] = useState<HotspotExpireAction>('isolir');
  const [userFormIsolirProfile, setUserFormIsolirProfile] = useState('');
  const [userFormRecordSale, setUserFormRecordSale] = useState(false);
  const [userFormPaymentMethod, setUserFormPaymentMethod] = useState('Tunai');
  const [savingUser, setSavingUser] = useState(false);

  // Dedicated live profile refresh state
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [profileLoadNotice, setProfileLoadNotice] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Delete / Disconnect states
  const [confirmDelete, setConfirmDelete] = useState<HotspotVoucher | null>(null);
  const [deletingId, setDeletingId] = useState<string>('');
  const [disconnectingUser, setDisconnectingUser] = useState<string>('');

  // Thermal Receipt Print Preview states
  const [printVouchers, setPrintVouchers] = useState<HotspotVoucher[] | null>(null);
  const [paperWidth, setPaperWidth] = useState<ThermalPaperWidth>('58mm');
  const [printingBt, setPrintingBt] = useState(false);

  const hasRouterConfigured = routers.length > 0;

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    }),
    [authToken]
  );

  const selectedVoucher = useMemo(
    () => (selectedVoucherId ? vouchers.find((v) => v.id === selectedVoucherId) || null : null),
    [selectedVoucherId, vouchers]
  );

  const fetchOverview = useCallback(
    async (routerIdOverride?: string, isManualRefresh = false) => {
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const targetRouterId = routerIdOverride ?? selectedRouterId;
        const query = targetRouterId
          ? `?routerId=${encodeURIComponent(targetRouterId)}`
          : '';
        const res = await fetch(`/api/hotspot/overview${query}`, {
          method: 'GET',
          headers: authHeaders,
          credentials: 'include',
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          routers?: HotspotRouterSummary[];
          selectedRouterId?: string;
          profiles?: HotspotProfileOption[];
          vouchers?: HotspotVoucher[];
          sales?: HotspotSaleLog[];
          summary?: HotspotSummary;
        };
        if (!res.ok || !json.ok) {
          onShowToast(json.error || 'Gagal memuat data Hotspot.', 'error');
          return;
        }
        setRouters(Array.isArray(json.routers) ? json.routers : []);
        if (typeof json.selectedRouterId === 'string') {
          setSelectedRouterId(json.selectedRouterId);
        }
        const loadedProfiles = Array.isArray(json.profiles) ? json.profiles : [];
        setRouterProfiles(loadedProfiles);
        if (loadedProfiles.length > 0) {
          setGenProfile((prev) => (prev ? prev : loadedProfiles[0].name));
          setUserFormProfile((prev) => (prev ? prev : loadedProfiles[0].name));
          setProfileLoadNotice(null);
        } else if (json.summary?.profilesError) {
          setProfileLoadNotice({ type: 'error', text: json.summary.profilesError });
        }
        setVouchers(Array.isArray(json.vouchers) ? json.vouchers : []);
        setSales(Array.isArray(json.sales) ? json.sales : []);
        if (json.summary) setSummary(json.summary);
        if (isManualRefresh) {
          onShowToast(
            json.summary?.routerStatus === 'connected'
              ? `Sinkronisasi MikroTik berhasil (${loadedProfiles.length} profil).`
              : 'Data lokal Hotspot diperbarui.',
            json.summary?.routerStatus === 'connected' ? 'success' : 'info'
          );
        }
      } catch {
        onShowToast('Tidak dapat terhubung ke server untuk memuat Hotspot.', 'error');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [authHeaders, onShowToast, selectedRouterId]
  );

  const refreshProfilesFromRouter = useCallback(
    async (routerIdOverride?: string) => {
      setLoadingProfiles(true);
      setProfileLoadNotice(null);
      try {
        const targetRouterId = routerIdOverride ?? selectedRouterId;
        const query = targetRouterId
          ? `?routerId=${encodeURIComponent(targetRouterId)}`
          : '';
        const res = await fetch(`/api/hotspot/profiles${query}`, {
          method: 'GET',
          headers: authHeaders,
          credentials: 'include',
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          profiles?: HotspotProfileOption[];
          routerStatus?: 'connected' | 'offline' | 'unconfigured';
          syncMode?: string;
          message?: string;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          const errText = json.error || 'Gagal membaca profil Hotspot dari MikroTik.';
          setProfileLoadNotice({ type: 'error', text: errText });
          onShowToast(errText, 'error');
          return;
        }
        const loaded = Array.isArray(json.profiles) ? json.profiles : [];
        setRouterProfiles(loaded);
        if (loaded.length > 0) {
          setGenProfile((prev) => (prev ? prev : loaded[0].name));
          setUserFormProfile((prev) => (prev ? prev : loaded[0].name));
        }
        setSummary((prev) => ({
          ...prev,
          routerStatus: json.routerStatus || prev.routerStatus,
          syncMode: json.syncMode || prev.syncMode,
          profilesError: loaded.length === 0 ? json.message : undefined,
        }));
        const msg =
          json.message || `${loaded.length} profil Hotspot berhasil dimuat dari MikroTik.`;
        setProfileLoadNotice({ type: loaded.length > 0 ? 'success' : 'info', text: msg });
        onShowToast(msg, loaded.length > 0 ? 'success' : 'info');
      } catch {
        const errText = 'Tidak dapat terhubung ke server untuk membaca profil MikroTik.';
        setProfileLoadNotice({ type: 'error', text: errText });
        onShowToast(errText, 'error');
      } finally {
        setLoadingProfiles(false);
      }
    },
    [authHeaders, onShowToast, selectedRouterId]
  );

  useEffect(() => {
    void fetchOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Real live counts calculated strictly from active data (no dummy numbers)
  const counts = useMemo(() => {
    let online = 0;
    let bulanan = 0;
    let isolir = 0;
    let habis = 0;
    for (const v of vouchers) {
      if (v.status === 'Online') online += 1;
      if (isMonthlyVoucher(v)) bulanan += 1;
      if (isIsolatedVoucher(v)) isolir += 1;
      if (isExpiredVoucher(v)) habis += 1;
    }
    return {
      total: vouchers.length,
      online,
      bulanan,
      isolir,
      habis,
    };
  }, [vouchers]);

  const filteredVouchers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return vouchers.filter((v) => {
      if (subTab === 'online' && v.status !== 'Online') return false;
      if (subTab === 'users') {
        if (filterChip === 'Online' && v.status !== 'Online') return false;
        if (filterChip === 'Bulanan' && !isMonthlyVoucher(v)) return false;
        if (filterChip === 'Isolir' && !isIsolatedVoucher(v)) return false;
        if (filterChip === 'Habis' && !isExpiredVoucher(v)) return false;
      }
      if (!q) return true;
      return (
        v.username.toLowerCase().includes(q) ||
        v.profile.toLowerCase().includes(q) ||
        (v.notes || '').toLowerCase().includes(q) ||
        (v.customerPhone || '').toLowerCase().includes(q) ||
        (v.comment || '').toLowerCase().includes(q) ||
        (v.macAddress || '').toLowerCase().includes(q) ||
        (v.ipAddress || '').toLowerCase().includes(q)
      );
    });
  }, [filterChip, searchQuery, subTab, vouchers]);

  const filteredSales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sales;
    return sales.filter(
      (s) =>
        s.batchLabel.toLowerCase().includes(q) ||
        s.profile.toLowerCase().includes(q) ||
        s.soldByName.toLowerCase().includes(q) ||
        s.paymentMethod.toLowerCase().includes(q) ||
        s.voucherUsernames.some((u) => u.toLowerCase().includes(q))
    );
  }, [sales, searchQuery]);

  const totalSalesRevenueAll = useMemo(
    () => sales.reduce((acc, s) => acc + (Number(s.totalAmount) || 0), 0),
    [sales]
  );

  const handleCopyText = async (text: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 1500);
      onShowToast(`${label} disalin.`, 'success');
    } catch {
      onShowToast('Gagal menyalin ke clipboard.', 'error');
    }
  };

  const handleRunExpiryCheck = async () => {
    setCheckingExpired(true);
    try {
      const res = await fetch('/api/hotspot/run-expiry-check', {
        method: 'POST',
        headers: authHeaders,
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        processedCount?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        onShowToast(json.error || 'Gagal menjalankan cek expired Hotspot.', 'error');
        return;
      }
      onShowToast(
        json.message || 'Pemeriksaan masa aktif Hotspot selesai.',
        (json.processedCount || 0) > 0 ? 'success' : 'info'
      );
      if ((json.processedCount || 0) > 0) {
        await fetchOverview(undefined, false);
      }
    } catch {
      onShowToast('Gagal menghubungi server untuk cek expired.', 'error');
    } finally {
      setCheckingExpired(false);
    }
  };

  const handleShareVoucher = async (v: HotspotVoucher) => {
    const exp = v.expiresAt ? formatDateTime(v.expiresAt) : 'Tanpa batas';
    const text = [
      `*${profile.businessName || 'WiFi Hotspot'} — Akun WiFi Hotspot*`,
      `Username: ${v.username}`,
      `Password: ${v.password || '-'}`,
      `Profil: ${v.profile}`,
      v.price > 0 ? `Harga: ${formatRupiah(v.price)}` : '',
      `Masa Aktif s/d: ${exp}`,
    ]
      .filter(Boolean)
      .join('\n');

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Akun Hotspot ${v.username}`,
          text,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopyText(text, `share-${v.id}`, 'Kredensial user');
  };

  const handleIsolateUser = async (v: HotspotVoucher) => {
    if (!hasRouterConfigured) {
      onShowToast('Router MikroTik belum dikonfigurasi.', 'error');
      return;
    }
    setIsolatingId(v.id);
    try {
      const res = await fetch('/api/hotspot/users/isolate', {
        method: 'POST',
        headers: authHeaders,
        credentials: 'include',
        body: JSON.stringify({
          id: v.id,
          routerId: v.routerId || selectedRouterId || undefined,
          username: v.username,
          profile: v.profile,
          isolirProfile: v.isolirProfile,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        voucher?: HotspotVoucher;
        routerMessage?: string;
      };
      if (!res.ok || !json.ok || !json.voucher) {
        onShowToast(json.error || 'Gagal mengisolir user Hotspot.', 'error');
        return;
      }
      const updated = json.voucher;
      setVouchers((prev) =>
        prev.map((item) => (item.id === v.id ? { ...item, ...updated, activeId: undefined, ipAddress: undefined } : item))
      );
      setConfirmIsolate(false);
      onShowToast(json.routerMessage || `User ${v.username} diisolir.`, 'success');
    } catch {
      onShowToast('Tidak dapat menghubungi server untuk mengisolir user.', 'error');
    } finally {
      setIsolatingId('');
    }
  };

  const handleToggleDisabled = async (v: HotspotVoucher) => {
    if (!hasRouterConfigured) {
      onShowToast('Router MikroTik belum dikonfigurasi.', 'error');
      return;
    }
    const nextDisabled = !(v.disabled || v.status === 'Nonaktif');
    setTogglingId(v.id);
    try {
      const res = await fetch('/api/hotspot/users/toggle-disabled', {
        method: 'POST',
        headers: authHeaders,
        credentials: 'include',
        body: JSON.stringify({
          id: v.id,
          routerId: v.routerId || selectedRouterId || undefined,
          username: v.username,
          password: v.password,
          profile: v.profile,
          disabled: nextDisabled,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        voucher?: HotspotVoucher;
        routerMessage?: string;
      };
      if (!res.ok || !json.ok || !json.voucher) {
        onShowToast(json.error || 'Gagal mengubah status user Hotspot.', 'error');
        return;
      }
      const updated = json.voucher;
      setVouchers((prev) =>
        prev.map((item) =>
          item.id === v.id
            ? {
                ...item,
                ...updated,
                ...(nextDisabled ? { activeId: undefined, ipAddress: undefined } : {}),
              }
            : item
        )
      );
      onShowToast(
        json.routerMessage ||
          `User ${v.username} ${nextDisabled ? 'dinonaktifkan' : 'diaktifkan'}.`,
        'success'
      );
    } catch {
      onShowToast('Tidak dapat menghubungi server untuk mengubah status user.', 'error');
    } finally {
      setTogglingId('');
    }
  };

  const openExtendModal = (v: HotspotVoucher) => {
    setExtendTarget(v);
    setExtendHours(720);
    setExtendCustomLocal('');
    setExtendPrice(Number(v.price) || 0);
    setExtendPaymentMethod('Tunai');
    setExtendRecordSale((Number(v.price) || 0) > 0);
  };

  const handleExtendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extendTarget) return;
    if (!extendCustomLocal && (!extendHours || extendHours <= 0)) {
      onShowToast('Pilih durasi atau tanggal perpanjangan.', 'error');
      return;
    }
    setExtending(true);
    try {
      const payload = {
        id: extendTarget.id,
        routerId: extendTarget.routerId || selectedRouterId || undefined,
        username: extendTarget.username,
        password: extendTarget.password,
        profile: extendTarget.previousProfile || extendTarget.profile,
        restoreProfile: extendTarget.previousProfile || undefined,
        addHours: extendCustomLocal ? undefined : extendHours,
        newExpiresAt: extendCustomLocal ? datetimeLocalToIso(extendCustomLocal) : undefined,
        durationLabel:
          EXTEND_PRESETS.find((p) => p.hours === extendHours)?.label.replace('+', '') ||
          extendTarget.durationLabel,
        price: Math.max(0, Math.round(Number(extendPrice) || 0)),
        paymentMethod: extendPaymentMethod,
        recordAsSale: extendRecordSale,
      };
      const res = await fetch('/api/hotspot/users/extend', {
        method: 'POST',
        headers: authHeaders,
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        voucher?: HotspotVoucher;
        saleLog?: HotspotSaleLog | null;
        transaction?: TransactionEntry | null;
        routerStatus?: 'connected' | 'offline' | 'unconfigured';
        routerMessage?: string;
      };
      if (!res.ok || !json.ok || !json.voucher) {
        onShowToast(json.error || 'Gagal memperpanjang user Hotspot.', 'error');
        return;
      }

      const updated = json.voucher;
      setVouchers((prev) =>
        prev.map((item) => (item.id === extendTarget.id ? { ...item, ...updated } : item))
      );
      if (json.saleLog) {
        let saleEntry = json.saleLog;
        if (currentUser?.id && currentUser.id.length > 20) {
          const supaRes = await recordHotspotSaleInSupabase({
            userId: currentUser.id,
            saleId: saleEntry.id,
            batchLabel: saleEntry.batchLabel,
            profile: saleEntry.profile,
            durationLabel: saleEntry.durationLabel,
            count: saleEntry.count,
            unitPrice: saleEntry.price,
            totalAmount: saleEntry.totalAmount,
            paymentMethod: saleEntry.paymentMethod,
            soldByName: saleEntry.soldByName,
            soldAt: saleEntry.soldAt,
          });
          if (supaRes.syncedToTransaction || supaRes.syncedToActivityLog) {
            saleEntry = { ...saleEntry, syncedToSupabase: true };
          }
        }
        setSales((prev) => [saleEntry, ...prev]);
        setSummary((prev) => ({
          ...prev,
          soldTodayCount: prev.soldTodayCount + saleEntry.count,
          soldTodayRevenue: prev.soldTodayRevenue + saleEntry.totalAmount,
          routerStatus: json.routerStatus || prev.routerStatus,
          routerMessage: json.routerMessage || prev.routerMessage,
        }));
      }
      if (json.transaction && onTransactionRecorded) {
        onTransactionRecorded(json.transaction);
      }
      setExtendTarget(null);
      onShowToast(
        json.routerMessage || `Masa aktif ${updated.username} berhasil diperpanjang.`,
        json.routerStatus === 'connected' ? 'success' : 'info'
      );
    } catch {
      onShowToast('Gagal terhubung ke server saat memperpanjang user.', 'error');
    } finally {
      setExtending(false);
    }
  };

  const handleGenerateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (genCount < 1 || genCount > 50) {
      onShowToast('Jumlah voucher harus antara 1 sampai 50.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const res = await fetch('/api/hotspot/vouchers/generate', {
        method: 'POST',
        headers: authHeaders,
        credentials: 'include',
        body: JSON.stringify({
          routerId: selectedRouterId || undefined,
          count: genCount,
          prefix: genPrefix.trim(),
          codeLength: genCodeLength,
          passwordMode: genPasswordMode,
          profile: genProfile.trim() || routerProfiles[0]?.name || 'default',
          durationLabel: genDurationLabel.trim() || genLimitUptime || '1 Hari',
          limitUptime: genLimitUptime.trim(),
          price: Math.max(0, Math.round(Number(genPrice) || 0)),
          paymentMethod: genPaymentMethod,
          recordAsSale: genRecordSale,
          disabled: genDisabled,
          expiresAt: datetimeLocalToIso(genExpiresAtLocal),
          expireAction: genExpireAction,
          isolirProfile: genIsolirProfile.trim() || undefined,
          notes: genNotes.trim() || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        vouchers?: HotspotVoucher[];
        saleLog?: HotspotSaleLog | null;
        transaction?: TransactionEntry | null;
        routerStatus?: 'connected' | 'offline' | 'unconfigured';
        routerMessage?: string;
      };
      if (!res.ok || !json.ok || !Array.isArray(json.vouchers)) {
        onShowToast(json.error || 'Gagal membuat voucher Hotspot.', 'error');
        return;
      }

      const created = json.vouchers;
      setVouchers((prev) => [...created, ...prev]);

      if (json.saleLog) {
        let saleEntry = json.saleLog;
        if (currentUser?.id && currentUser.id.length > 20) {
          const supaRes = await recordHotspotSaleInSupabase({
            userId: currentUser.id,
            saleId: saleEntry.id,
            batchLabel: saleEntry.batchLabel,
            profile: saleEntry.profile,
            durationLabel: saleEntry.durationLabel,
            count: saleEntry.count,
            unitPrice: saleEntry.price,
            totalAmount: saleEntry.totalAmount,
            paymentMethod: saleEntry.paymentMethod,
            soldByName: saleEntry.soldByName,
            soldAt: saleEntry.soldAt,
          });
          if (supaRes.syncedToTransaction || supaRes.syncedToActivityLog) {
            saleEntry = { ...saleEntry, syncedToSupabase: true };
          }
        }
        setSales((prev) => [saleEntry, ...prev]);
        setSummary((prev) => ({
          ...prev,
          soldTodayCount: prev.soldTodayCount + saleEntry.count,
          soldTodayRevenue: prev.soldTodayRevenue + saleEntry.totalAmount,
          routerStatus: json.routerStatus || prev.routerStatus,
          routerMessage: json.routerMessage || prev.routerMessage,
        }));
      }

      if (json.transaction && onTransactionRecorded) {
        onTransactionRecorded(json.transaction);
      }

      setGenerateOpen(false);
      setPrintVouchers(created);
      onShowToast(
        json.routerMessage || `${created.length} voucher Hotspot berhasil dibuat.`,
        json.routerStatus === 'connected' ? 'success' : 'info'
      );
    } catch {
      onShowToast('Gagal terhubung ke server saat membuat voucher.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const openAddUserModal = () => {
    setEditingVoucher(null);
    setUserFormUsername('');
    setUserFormPassword('');
    setUserFormShowPass(false);
    setUserFormPhone('');
    setUserFormProfile(routerProfiles[0]?.name || '');
    setUserFormLimitUptime('');
    setUserFormDurationLabel('');
    setUserFormPrice(0);
    setUserFormNotes('');
    setUserFormDisabled(false);
    setUserFormExpiresAtLocal('');
    setUserFormExpireAction('isolir');
    setUserFormIsolirProfile('');
    setUserFormRecordSale(false);
    setUserFormPaymentMethod('Tunai');
    setProfileLoadNotice(null);
    if (routerProfiles.length === 0 && hasRouterConfigured) {
      void refreshProfilesFromRouter();
    }
    setUserModalOpen(true);
  };

  const openEditUserModal = (v: HotspotVoucher) => {
    setEditingVoucher(v);
    setUserFormUsername(v.username);
    setUserFormPassword(v.password || '');
    setUserFormShowPass(false);
    setUserFormPhone(v.customerPhone || '');
    setUserFormProfile(v.profile || routerProfiles[0]?.name || '');
    setUserFormLimitUptime(v.limitUptime || '');
    setUserFormDurationLabel(v.durationLabel || '');
    setUserFormPrice(Number(v.price) || 0);
    setUserFormNotes(v.notes || '');
    setUserFormDisabled(Boolean(v.disabled || v.status === 'Nonaktif'));
    setUserFormExpiresAtLocal(toDatetimeLocalValue(v.expiresAt));
    setUserFormExpireAction(v.expireAction || 'isolir');
    setUserFormIsolirProfile(v.isolirProfile || '');
    setUserFormRecordSale(false);
    setUserFormPaymentMethod('Tunai');
    setProfileLoadNotice(null);
    setUserModalOpen(true);
  };

  const handleSaveUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUser = userFormUsername.trim();
    if (!trimmedUser) {
      onShowToast('Username Hotspot wajib diisi.', 'error');
      return;
    }
    setSavingUser(true);
    try {
      const res = await fetch('/api/hotspot/users/upsert', {
        method: 'POST',
        headers: authHeaders,
        credentials: 'include',
        body: JSON.stringify({
          id: editingVoucher?.id,
          routerId: editingVoucher?.routerId || selectedRouterId || undefined,
          originalUsername: editingVoucher?.username,
          username: trimmedUser,
          password: userFormPassword,
          customerPhone: userFormPhone.trim(),
          profile: userFormProfile.trim() || routerProfiles[0]?.name || 'default',
          durationLabel: userFormDurationLabel.trim() || userFormLimitUptime.trim() || 'Unlimited',
          limitUptime: userFormLimitUptime.trim(),
          price: Math.max(0, Math.round(Number(userFormPrice) || 0)),
          notes: userFormNotes.trim(),
          disabled: userFormDisabled,
          expiresAt: datetimeLocalToIso(userFormExpiresAtLocal),
          expireAction: userFormExpireAction,
          isolirProfile: userFormIsolirProfile.trim(),
          paymentMethod: userFormPaymentMethod,
          recordAsSale: !editingVoucher && userFormRecordSale,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        voucher?: HotspotVoucher;
        saleLog?: HotspotSaleLog | null;
        transaction?: TransactionEntry | null;
        routerStatus?: 'connected' | 'offline' | 'unconfigured';
        routerMessage?: string;
      };
      if (!res.ok || !json.ok || !json.voucher) {
        onShowToast(json.error || 'Gagal menyimpan user Hotspot.', 'error');
        return;
      }

      const saved = json.voucher;
      setVouchers((prev) => {
        const idx = prev.findIndex(
          (item) =>
            (editingVoucher && item.id === editingVoucher.id) ||
            item.id === saved.id ||
            item.username.toLowerCase() === saved.username.toLowerCase()
        );
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], ...saved };
          return next;
        }
        return [saved, ...prev];
      });
      if (editingVoucher && selectedVoucherId === editingVoucher.id && saved.id !== editingVoucher.id) {
        setSelectedVoucherId(saved.id);
      }

      if (json.saleLog) {
        let saleEntry = json.saleLog;
        if (currentUser?.id && currentUser.id.length > 20) {
          const supaRes = await recordHotspotSaleInSupabase({
            userId: currentUser.id,
            saleId: saleEntry.id,
            batchLabel: saleEntry.batchLabel,
            profile: saleEntry.profile,
            durationLabel: saleEntry.durationLabel,
            count: saleEntry.count,
            unitPrice: saleEntry.price,
            totalAmount: saleEntry.totalAmount,
            paymentMethod: saleEntry.paymentMethod,
            soldByName: saleEntry.soldByName,
            soldAt: saleEntry.soldAt,
          });
          if (supaRes.syncedToTransaction || supaRes.syncedToActivityLog) {
            saleEntry = { ...saleEntry, syncedToSupabase: true };
          }
        }
        setSales((prev) => [saleEntry, ...prev]);
        setSummary((prev) => ({
          ...prev,
          soldTodayCount: prev.soldTodayCount + saleEntry.count,
          soldTodayRevenue: prev.soldTodayRevenue + saleEntry.totalAmount,
          routerStatus: json.routerStatus || prev.routerStatus,
          routerMessage: json.routerMessage || prev.routerMessage,
        }));
      }

      if (json.transaction && onTransactionRecorded) {
        onTransactionRecorded(json.transaction);
      }

      setUserModalOpen(false);
      setEditingVoucher(null);
      onShowToast(
        json.routerMessage || `User Hotspot "${saved.username}" berhasil disimpan.`,
        json.routerStatus === 'connected' ? 'success' : 'info'
      );
    } catch {
      onShowToast('Gagal terhubung ke server saat menyimpan user.', 'error');
    } finally {
      setSavingUser(false);
    }
  };

  const handleDisconnect = async (voucher: HotspotVoucher) => {
    setDisconnectingUser(voucher.username);
    try {
      const res = await fetch('/api/hotspot/vouchers/disconnect', {
        method: 'POST',
        headers: authHeaders,
        credentials: 'include',
        body: JSON.stringify({
          routerId: voucher.routerId || selectedRouterId || undefined,
          username: voucher.username,
          activeId: voucher.activeId,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
      };
      if (!res.ok || !json.ok) {
        onShowToast(json.error || 'Gagal memutuskan sesi Hotspot.', 'error');
        return;
      }
      setVouchers((prev) =>
        prev.map((v) =>
          v.username === voucher.username
            ? { ...v, status: 'Aktif', activeId: undefined, ipAddress: undefined }
            : v
        )
      );
      onShowToast(json.message || `Sesi ${voucher.username} diputuskan.`, 'success');
    } catch {
      onShowToast('Tidak dapat menghubungi server untuk memutus sesi.', 'error');
    } finally {
      setDisconnectingUser('');
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setDeletingId(target.id);
    try {
      const params = new URLSearchParams();
      if (target.routerId || selectedRouterId) {
        params.set('routerId', target.routerId || selectedRouterId);
      }
      params.set('username', target.username);
      const res = await fetch(
        `/api/hotspot/vouchers/${encodeURIComponent(target.id)}?${params.toString()}`,
        {
          method: 'DELETE',
          headers: authHeaders,
          credentials: 'include',
        }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        warning?: string;
      };
      if (!res.ok || !json.ok) {
        onShowToast(json.error || 'Gagal menghapus user Hotspot.', 'error');
        return;
      }
      setVouchers((prev) => prev.filter((v) => v.id !== target.id));
      if (selectedVoucherId === target.id) setSelectedVoucherId(null);
      setConfirmDelete(null);
      if (json.warning) {
        onShowToast(json.warning, 'info');
      } else {
        onShowToast(`User ${target.username} berhasil dihapus.`, 'success');
      }
    } catch {
      onShowToast('Gagal menghubungi server saat menghapus user.', 'error');
    } finally {
      setDeletingId('');
    }
  };

  const handleBrowserPrint = () => {
    if (!printVouchers || printVouchers.length === 0) return;
    const widthClass = paperWidth === '80mm' ? 'thermal-w-80' : 'thermal-w-58';
    document.body.classList.add('printing-thermal-receipt');
    const rootEl = document.getElementById('hotspot-thermal-print-target');
    if (rootEl) {
      rootEl.className = `thermal-receipt-print-root ${widthClass}`;
    }
    const cleanup = () => {
      document.body.classList.remove('printing-thermal-receipt');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1200);
    }, 80);
  };

  const handleBluetoothPrint = async () => {
    if (!printVouchers || printVouchers.length === 0) return;
    setPrintingBt(true);
    try {
      const result = await printHotspotVouchersViaBluetooth({
        businessName: profile.businessName || '',
        footerText: profile.receiptFooter || 'Terima kasih telah menggunakan layanan kami.',
        printedAtLabel: formatDateTime(new Date().toISOString()),
        paperWidth,
        vouchers: printVouchers.map((v) => ({
          username: v.username,
          password: v.password,
          profile: v.profile,
          durationLabel: v.durationLabel,
          priceFormatted: formatRupiah(v.price),
        })),
      });
      if (result.ok) {
        onShowToast(`Berhasil cetak ke ${result.deviceName}.`, 'success');
      } else if (!result.cancelled) {
        onShowToast(result.message, 'error');
      }
    } finally {
      setPrintingBt(false);
    }
  };

  const handleCopyBatchText = async () => {
    if (!printVouchers || printVouchers.length === 0) return;
    const lines = [
      `=== ${profile.businessName || 'WiFi Hotspot'} — VOUCHER HOTSPOT ===`,
      ...printVouchers.map(
        (v, idx) =>
          `${idx + 1}. User: ${v.username} | Pass: ${v.password} | ${v.profile} (${v.durationLabel}) | ${formatRupiah(v.price)}`
      ),
    ];
    await handleCopyText(lines.join('\n'), 'batch-copy', `${printVouchers.length} voucher`);
  };

  const buildProfileOptions = useCallback(
    (currentValue?: string) => {
      const seen = new Set<string>();
      const opts: Array<{ name: string; label: string }> = [];
      for (const p of routerProfiles) {
        if (!p.name || seen.has(p.name)) continue;
        seen.add(p.name);
        opts.push({
          name: p.name,
          label:
            p.source === 'server-profile' ? `${p.name} (Server Profile)` : p.name,
        });
      }
      if (currentValue && !seen.has(currentValue)) {
        opts.push({ name: currentValue, label: `${currentValue} (tersimpan)` });
      }
      return opts;
    },
    [routerProfiles]
  );

  const genProfileOptions = useMemo(
    () => buildProfileOptions(genProfile),
    [buildProfileOptions, genProfile]
  );
  const genIsolirProfileOptions = useMemo(
    () => buildProfileOptions(genIsolirProfile),
    [buildProfileOptions, genIsolirProfile]
  );
  const userProfileOptions = useMemo(
    () => buildProfileOptions(userFormProfile),
    [buildProfileOptions, userFormProfile]
  );
  const userIsolirProfileOptions = useMemo(
    () => buildProfileOptions(userFormIsolirProfile),
    [buildProfileOptions, userFormIsolirProfile]
  );

  const chipItems: Array<{ key: FilterChip; label: string; count: number }> = [
    { key: 'Semua', label: 'Semua', count: counts.total },
    { key: 'Online', label: 'Online', count: counts.online },
    { key: 'Bulanan', label: 'Bulanan', count: counts.bulanan },
    { key: 'Isolir', label: 'Isolir', count: counts.isolir },
    { key: 'Habis', label: 'Habis', count: counts.habis },
  ];

  const extendPreviewIso = useMemo(() => {
    if (!extendTarget) return undefined;
    if (extendCustomLocal) return datetimeLocalToIso(extendCustomLocal);
    const curMs = extendTarget.expiresAt ? new Date(extendTarget.expiresAt).getTime() : 0;
    const baseMs = Number.isFinite(curMs) && curMs > Date.now() ? curMs : Date.now();
    return new Date(baseMs + extendHours * 3600 * 1000).toISOString();
  }, [extendCustomLocal, extendHours, extendTarget]);

  return (
    <div className="space-y-4 pb-24">
      {/* Header */}
      <div className="theme-shell-banner rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Kembali"
              className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-white flex items-center justify-center shrink-0 transition cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="min-w-0">
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white truncate">
              Hotspot
            </h2>
            <p className="text-[11px] sm:text-xs theme-shell-muted truncate">
              {summary.routerName
                ? `${summary.routerName}${summary.syncMode ? ` · ${summary.syncMode}` : ''}`
                : summary.routerStatus === 'unconfigured'
                  ? 'Router belum dikonfigurasi'
                  : 'Sinkronisasi MikroTik'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {routers.length > 1 && (
            <select
              value={selectedRouterId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedRouterId(nextId);
                void fetchOverview(nextId, true);
              }}
              aria-label="Pilih Router MikroTik"
              className="hidden sm:block theme-shell-select min-h-[40px] px-3 py-1.5 rounded-xl bg-white/15 text-white border border-white/25 text-xs font-semibold outline-none cursor-pointer"
            >
              {routers.map((r) => (
                <option key={r.id} value={r.id} className="text-slate-900 bg-white">
                  {r.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => void handleRunExpiryCheck()}
            disabled={checkingExpired || loading}
            title="Cek & Proses User Expired / Isolir Sekarang"
            className="min-h-[40px] px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
          >
            {checkingExpired ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ShieldAlert className="w-4 h-4" />
            )}
            <span className="hidden sm:inline">Cek Expired</span>
          </button>

          <button
            type="button"
            onClick={() => void fetchOverview(undefined, true)}
            disabled={refreshing || loading}
            title="Refresh sinkronisasi dari MikroTik"
            className="theme-keep-light min-h-[40px] px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-900 text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{refreshing ? 'Sinkron...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Router Selector (mobile when >1 router) */}
      {routers.length > 1 && (
        <div className="sm:hidden">
          <select
            value={selectedRouterId}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedRouterId(nextId);
              void fetchOverview(nextId, true);
            }}
            aria-label="Pilih Router MikroTik"
            className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800 outline-none"
          >
            {routers.map((r) => (
              <option key={r.id} value={r.id}>
                Router: {r.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* 4 Summary Cards (live counts only, zero dummy numbers) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setSubTab('users');
            setFilterChip('Semua');
          }}
          className="text-left bg-white rounded-2xl border border-slate-200 p-4 shadow-sm hover:border-blue-300 transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-xs font-semibold text-slate-500">Total</span>
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
              <Ticket className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">{counts.total}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">User & voucher aktif</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('online');
            setFilterChip('Online');
          }}
          className="text-left bg-white rounded-2xl border border-slate-200 p-4 shadow-sm hover:border-emerald-300 transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-xs font-semibold text-slate-500">Online</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Wifi className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">{counts.online}</p>
          <p className="text-[11px] text-emerald-700 font-medium mt-0.5">Sesi terhubung</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('users');
            setFilterChip('Bulanan');
          }}
          className="text-left bg-white rounded-2xl border border-slate-200 p-4 shadow-sm hover:border-indigo-300 transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-xs font-semibold text-slate-500">Bulanan</span>
            <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
              <CalendarClock className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">{counts.bulanan}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Paket ≥ 20 hari / bulan</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('users');
            setFilterChip('Isolir');
          }}
          className="text-left bg-white rounded-2xl border border-slate-200 p-4 shadow-sm hover:border-red-300 transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-xs font-semibold text-slate-500">Isolir</span>
            <div className="w-8 h-8 rounded-xl bg-red-50 text-red-700 flex items-center justify-center shrink-0">
              <ShieldBan className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">{counts.isolir}</p>
          <p className="text-[11px] text-red-600 font-medium mt-0.5">
            {counts.habis > 0 ? `${counts.habis} melewati waktu habis` : 'Tidak ada isolir'}
          </p>
        </button>
      </div>

      {/* Router Offline / Unconfigured Notice */}
      {summary.routerStatus !== 'connected' && !loading && (
        <div
          role="status"
          className={`rounded-2xl border p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
            summary.routerStatus === 'offline'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-amber-50 border-amber-200 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0 text-xs">
            <Router className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <p className="font-bold">
                {summary.routerStatus === 'offline'
                  ? 'Router MikroTik Sedang Offline'
                  : 'Router MikroTik Belum Dikonfigurasi'}
              </p>
              <p className="opacity-90 mt-0.5">{summary.routerMessage}</p>
            </div>
          </div>
          {canManageRouters && onNavigateToMikrotik && (
            <button
              type="button"
              onClick={onNavigateToMikrotik}
              className="theme-keep-light min-h-[36px] px-3.5 py-1.5 rounded-xl bg-white border border-current/20 text-xs font-bold shrink-0 hover:bg-slate-50 transition cursor-pointer"
            >
              Atur MikroTik
            </button>
          )}
        </div>
      )}

      {/* Profile Sync Warning */}
      {!loading &&
        summary.routerStatus === 'connected' &&
        (summary.profilesError || routerProfiles.length === 0) && (
          <div
            role="status"
            className="rounded-2xl border border-amber-200 bg-amber-50 text-amber-950 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
          >
            <div className="flex items-start gap-2 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <p>
                {summary.profilesError ||
                  'Belum ada profil Hotspot terbaca dari MikroTik. Tekan Refresh dari MikroTik.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refreshProfilesFromRouter()}
              disabled={loadingProfiles}
              className="theme-keep-light min-h-[34px] px-3 py-1 rounded-xl bg-white border border-amber-300 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingProfiles ? 'animate-spin' : ''}`} />
              <span>{loadingProfiles ? 'Memuat...' : 'Refresh dari MikroTik'}</span>
            </button>
          </div>
        )}

      {/* Main List Card */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Sub-tab Bar + Search + Chips */}
        <div className="p-4 border-b border-slate-100 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            {/* Sub-tabs: Users | Online | Bayar */}
            <div className="grid grid-cols-3 sm:inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200/70">
              {(
                [
                  { id: 'users', label: `Users (${counts.total})`, icon: Ticket },
                  { id: 'online', label: `Online (${counts.online})`, icon: Wifi },
                  { id: 'sales', label: `Bayar (${sales.length})`, icon: History },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = subTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSubTab(tab.id)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Search */}
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  subTab === 'sales'
                    ? 'Cari batch, profil, petugas...'
                    : 'Cari username, nama, profil, HP...'
                }
                className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-600 focus:bg-white transition"
              />
            </div>
          </div>

          {subTab === 'users' && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {chipItems.map((chip) => {
                const active = filterChip === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => setFilterChip(chip.key)}
                    className={`min-h-[32px] px-3 py-1 rounded-full text-xs font-semibold border whitespace-nowrap transition cursor-pointer ${
                      active
                        ? 'theme-btn-primary border-transparent'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {chip.label} ({chip.count})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Body */}
        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2.5 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin" />
            <p className="text-xs font-medium">Memuat data Hotspot...</p>
          </div>
        ) : subTab === 'sales' ? (
          filteredSales.length === 0 ? (
            <div className="py-14 px-6 text-center">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                <History className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-slate-800">Belum ada riwayat pembayaran</p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                Aktifkan &ldquo;Catat ke Rekap Kas&rdquo; saat Tambah User, Perpanjang, atau Generate Voucher agar tercatat otomatis di sini.
              </p>
            </div>
          ) : (
            <div>
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 font-medium">
                  Hari ini: <strong className="text-slate-900">{summary.soldTodayCount} transaksi</strong>{' '}
                  (<strong className="text-emerald-700 tabular-nums">{formatRupiah(summary.soldTodayRevenue)}</strong>)
                </span>
                <span className="font-bold text-emerald-700 tabular-nums">
                  Total Akumulasi: {formatRupiah(totalSalesRevenueAll)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3">Tanggal</th>
                      <th className="px-4 py-3">User / Batch</th>
                      <th className="px-4 py-3">Profil</th>
                      <th className="px-4 py-3 text-center">Qty</th>
                      <th className="px-4 py-3 text-right">Total</th>
                      <th className="px-4 py-3">Metode</th>
                      <th className="px-4 py-3">Petugas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredSales.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                          {formatDateTime(s.soldAt)}
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                          {s.batchLabel}
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-semibold text-slate-800 block">{s.profile}</span>
                          <span className="text-[11px] text-slate-500">{s.durationLabel}</span>
                        </td>
                        <td className="px-4 py-3 text-center font-bold text-slate-800 tabular-nums">
                          {s.count}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                          {formatRupiah(s.totalAmount)}
                        </td>
                        <td className="px-4 py-3 text-slate-700">{s.paymentMethod}</td>
                        <td className="px-4 py-3 text-slate-700">{s.soldByName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )
        ) : filteredVouchers.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
              <Ticket className="w-6 h-6" />
            </div>
            <p className="text-sm font-bold text-slate-800">
              {subTab === 'online'
                ? 'Tidak ada user Hotspot yang sedang online'
                : 'Belum ada user Hotspot yang cocok'}
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              Tambahkan user baru dengan tombol <strong>Tambah User</strong> di kanan bawah atau segarkan sinkronisasi router MikroTik.
            </p>
          </div>
        ) : (
          <div className="p-3 sm:p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {filteredVouchers.map((v) => {
              const statusMeta = getDisplayStatusMeta(v);
              const monthly = isMonthlyVoucher(v);
              const remaining = formatRemainingTime(v.expiresAt);
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setSheetShowPass(false);
                    setConfirmIsolate(false);
                    setSelectedVoucherId(v.id);
                  }}
                  className="text-left w-full rounded-2xl border border-slate-200 bg-white hover:border-blue-400 hover:shadow-md p-3.5 transition cursor-pointer flex flex-col gap-2.5 group"
                >
                  {/* Top row: username + status badge */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-sm font-extrabold text-slate-900 truncate group-hover:text-blue-800 transition">
                          {v.username}
                        </span>
                        {monthly && (
                          <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                            Bulanan
                          </span>
                        )}
                      </div>
                      {(v.notes || v.customerPhone) && (
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {[v.notes, v.customerPhone].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${statusMeta.cls}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
                      {statusMeta.label}
                    </span>
                  </div>

                  {/* Info chips row */}
                  <div className="grid grid-cols-2 gap-2 text-[11px] bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                    <div className="min-w-0">
                      <span className="text-slate-400 block">Profil</span>
                      <span className="font-bold text-slate-800 block truncate">{v.profile}</span>
                    </div>
                    <div className="min-w-0 text-right">
                      <span className="text-slate-400 block">Harga</span>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {v.price > 0 ? formatRupiah(v.price) : '-'}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="text-slate-400 block">Uptime / Batas</span>
                      <span className="font-mono font-semibold text-slate-700 block truncate">
                        {v.uptime || '0s'}
                        {v.limitUptime ? ` / ${v.limitUptime}` : ''}
                      </span>
                    </div>
                    <div className="min-w-0 text-right">
                      <span className="text-slate-400 block">Sinkron</span>
                      <span
                        className={`font-semibold inline-flex items-center gap-1 ${
                          v.syncedToMikrotik ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {v.syncedToMikrotik ? 'MikroTik' : 'Lokal'}
                      </span>
                    </div>
                  </div>

                  {/* Bottom row: expiry & remaining time + chevron */}
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="min-w-0 text-[11px]">
                      {v.expiresAt ? (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Clock
                            className={`w-3.5 h-3.5 shrink-0 ${
                              remaining?.expired ? 'text-red-600' : 'text-blue-600'
                            }`}
                          />
                          <span className="text-slate-600 truncate">
                            {formatDateTime(v.expiresAt)}
                          </span>
                          {remaining && (
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                                remaining.expired
                                  ? 'bg-red-50 text-red-700'
                                  : 'bg-blue-50 text-blue-700'
                              }`}
                            >
                              {remaining.text}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400 inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          Tanpa batas waktu
                        </span>
                      )}
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-blue-700 shrink-0 transition" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* FAB Kanan Bawah: Tambah User + Generate Voucher Cepat */}
      <div className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-30 flex flex-col items-end gap-2">
        <button
          type="button"
          onClick={() => {
            setProfileLoadNotice(null);
            if (routerProfiles.length === 0 && hasRouterConfigured) {
              void refreshProfilesFromRouter();
            }
            setGenerateOpen(true);
          }}
          className="theme-keep-light min-h-[42px] px-3.5 py-2 rounded-full bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold shadow-lg inline-flex items-center gap-1.5 transition cursor-pointer"
        >
          <Ticket className="w-4 h-4 text-blue-700" />
          <span>Generate</span>
        </button>

        <button
          type="button"
          onClick={openAddUserModal}
          className="theme-btn-primary min-h-[50px] px-5 py-3 rounded-full text-sm font-bold shadow-xl inline-flex items-center gap-2 transition hover:scale-[1.02] cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          <span>Tambah User</span>
        </button>
      </div>

      {/* BOTTOM SHEET DETAIL USER HOTSPOT */}
      {selectedVoucher && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => {
            setConfirmIsolate(false);
            setSelectedVoucherId(null);
          }}
        >
          <div
            className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Mobile drag handle */}
            <div className="sm:hidden pt-2.5 flex justify-center">
              <div className="w-10 h-1 rounded-full bg-slate-300" />
            </div>

            {/* Header */}
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-lg font-mono font-extrabold text-slate-900 truncate">
                    {selectedVoucher.username}
                  </h3>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                      getDisplayStatusMeta(selectedVoucher).cls
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        getDisplayStatusMeta(selectedVoucher).dot
                      }`}
                    />
                    {getDisplayStatusMeta(selectedVoucher).label}
                  </span>
                </div>
                {(selectedVoucher.notes || selectedVoucher.customerPhone) && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    {[selectedVoucher.notes, selectedVoucher.customerPhone]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setConfirmIsolate(false);
                  setSelectedVoucherId(null);
                }}
                aria-label="Tutup detail user"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Detail Content */}
            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Summary Grid */}
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                  <span className="text-[11px] text-slate-500 block">Profil</span>
                  <span className="font-bold text-slate-900 block mt-0.5 truncate">
                    {selectedVoucher.profile}
                  </span>
                  {selectedVoucher.previousProfile && (
                    <span className="text-[10px] text-slate-400 block mt-0.5">
                      Sebelumnya: {selectedVoucher.previousProfile}
                    </span>
                  )}
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                  <span className="text-[11px] text-slate-500 block">Password</span>
                  <div className="flex items-center justify-between gap-1 mt-0.5">
                    <span className="font-mono font-bold text-slate-900 truncate">
                      {sheetShowPass ? selectedVoucher.password || '-' : '••••••'}
                    </span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSheetShowPass((p) => !p)}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label="Lihat atau sembunyikan password"
                      >
                        {sheetShowPass ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {selectedVoucher.password && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              selectedVoucher.password,
                              `pw-${selectedVoucher.id}`,
                              'Password'
                            )
                          }
                          className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                          aria-label="Salin password"
                        >
                          {copiedKey === `pw-${selectedVoucher.id}` ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                  <span className="text-[11px] text-slate-500 block">Harga</span>
                  <span className="font-bold text-slate-900 tabular-nums block mt-0.5">
                    {selectedVoucher.price > 0 ? formatRupiah(selectedVoucher.price) : '-'}
                  </span>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                  <span className="text-[11px] text-slate-500 block">Uptime / Batas</span>
                  <span className="font-mono font-bold text-slate-900 block mt-0.5 truncate">
                    {selectedVoucher.uptime || '0s'}
                    {selectedVoucher.limitUptime ? ` / ${selectedVoucher.limitUptime}` : ''}
                  </span>
                  {(selectedVoucher.bytesIn || selectedVoucher.bytesOut) ? (
                    <span className="text-[10px] text-slate-500 block mt-0.5">
                      ↓ {formatBytes(selectedVoucher.bytesIn)} · ↑{' '}
                      {formatBytes(selectedVoucher.bytesOut)}
                    </span>
                  ) : null}
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                  <span className="text-[11px] text-slate-500 block">Waktu Habis</span>
                  <span className="font-bold text-slate-900 block mt-0.5">
                    {selectedVoucher.expiresAt
                      ? formatDateTime(selectedVoucher.expiresAt)
                      : 'Tanpa batas'}
                  </span>
                  {selectedVoucher.expiresAt &&
                    (() => {
                      const rem = formatRemainingTime(selectedVoucher.expiresAt);
                      return rem ? (
                        <span
                          className={`text-[10px] font-bold block mt-0.5 ${
                            rem.expired ? 'text-red-600' : 'text-blue-700'
                          }`}
                        >
                          {rem.text}
                        </span>
                      ) : null;
                    })()}
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                  <span className="text-[11px] text-slate-500 block">Aksi Habis</span>
                  <span className="font-bold text-slate-900 block mt-0.5">
                    {formatExpireActionLabel(selectedVoucher.expireAction)}
                  </span>
                  {selectedVoucher.isolirProfile && (
                    <span className="text-[10px] text-slate-500 block mt-0.5 truncate">
                      Profil: {selectedVoucher.isolirProfile}
                    </span>
                  )}
                </div>
              </div>

              {selectedVoucher.expiredResult && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-800">
                  <strong>Status terakhir:</strong> {selectedVoucher.expiredResult}
                </div>
              )}

              {selectedVoucher.status === 'Online' && (
                <button
                  type="button"
                  onClick={() => void handleDisconnect(selectedVoucher)}
                  disabled={disconnectingUser === selectedVoucher.username}
                  className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Unplug className="w-4 h-4" />
                  <span>
                    {disconnectingUser === selectedVoucher.username
                      ? 'Memutuskan sesi...'
                      : `Putuskan Sesi Online${selectedVoucher.ipAddress ? ` (${selectedVoucher.ipAddress})` : ''}`}
                  </span>
                </button>
              )}

              {/* Inline Isolate Confirmation */}
              {confirmIsolate && (
                <div className="rounded-2xl border border-red-200 bg-red-50 p-3.5 space-y-2.5">
                  <p className="text-xs text-red-900 font-semibold">
                    Isolir <span className="font-mono font-bold">{selectedVoucher.username}</span>{' '}
                    sekarang? User akan dipindah ke profil isolir (atau dinonaktifkan) dan sesi aktifnya diputus.
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmIsolate(false)}
                      disabled={Boolean(isolatingId)}
                      className="min-h-[34px] px-3 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleIsolateUser(selectedVoucher)}
                      disabled={Boolean(isolatingId)}
                      className="min-h-[34px] px-3.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {isolatingId ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ShieldBan className="w-3.5 h-3.5" />
                      )}
                      <span>{isolatingId ? 'Mengisolir...' : 'Ya, Isolir'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Action Buttons Grid */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => openExtendModal(selectedVoucher)}
                  className="theme-btn-primary min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <CalendarPlus className="w-4 h-4 shrink-0" />
                  <span>Perpanjang</span>
                </button>

                <button
                  type="button"
                  onClick={() => setConfirmIsolate(true)}
                  disabled={!hasRouterConfigured || Boolean(isolatingId)}
                  title={
                    !hasRouterConfigured
                      ? 'Router MikroTik belum dikonfigurasi'
                      : 'Isolir user Hotspot di MikroTik'
                  }
                  className="min-h-[44px] px-3 py-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ShieldBan className="w-4 h-4 shrink-0" />
                  <span>Isolir</span>
                </button>

                <button
                  type="button"
                  onClick={() => openEditUserModal(selectedVoucher)}
                  className="min-h-[44px] px-3 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Pencil className="w-4 h-4 shrink-0" />
                  <span>Ubah / Atur</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleToggleDisabled(selectedVoucher)}
                  disabled={!hasRouterConfigured || togglingId === selectedVoucher.id}
                  title={
                    !hasRouterConfigured
                      ? 'Router MikroTik belum dikonfigurasi'
                      : 'Ubah status aktif/nonaktif di MikroTik'
                  }
                  className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    selectedVoucher.disabled || selectedVoucher.status === 'Nonaktif'
                      ? 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800'
                  }`}
                >
                  {togglingId === selectedVoucher.id ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <Power className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {selectedVoucher.disabled || selectedVoucher.status === 'Nonaktif'
                      ? 'Aktifkan User'
                      : 'Nonaktifkan User'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setPrintVouchers([selectedVoucher])}
                  className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-slate-600 shrink-0" />
                  <span>Cetak Struk</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleShareVoucher(selectedVoucher)}
                  className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Share2 className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Bagikan</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAppModalVoucher(selectedVoucher)}
                  className="col-span-2 min-h-[44px] px-4 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Smartphone className="w-4 h-4 shrink-0" />
                  <span>Buat App (Web App Shortcut / Portal User)</span>
                </button>
              </div>

              {!hasRouterConfigured && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-center">
                  Tombol <strong>Isolir</strong> dan <strong>Aktifkan/Nonaktifkan</strong> membutuhkan router MikroTik yang terkonfigurasi.
                </p>
              )}

              <button
                type="button"
                onClick={() => setConfirmDelete(selectedVoucher)}
                className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-red-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>Hapus User Hotspot</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EXTEND DURATION MODAL */}
      {extendTarget && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !extending && setExtendTarget(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl theme-accent-soft border flex items-center justify-center">
                  <CalendarPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Perpanjang Masa Aktif</h3>
                  <p className="text-[11px] font-mono text-slate-500">{extendTarget.username}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !extending && setExtendTarget(null)}
                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleExtendSubmit(e)}
              className="p-5 space-y-4 overflow-y-auto"
            >
              <div>
                <span className="block text-xs font-bold text-slate-700 mb-1.5">
                  Tambah Durasi
                </span>
                <div className="flex flex-wrap gap-1.5 mb-2.5">
                  {EXTEND_PRESETS.map((p) => {
                    const active = !extendCustomLocal && extendHours === p.hours;
                    return (
                      <button
                        key={p.hours}
                        type="button"
                        onClick={() => {
                          setExtendCustomLocal('');
                          setExtendHours(p.hours);
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                          active
                            ? 'theme-btn-primary border-transparent'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
                <label htmlFor="ext-custom" className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Atau tentukan tanggal berakhir baru (custom)
                </label>
                <input
                  id="ext-custom"
                  type="datetime-local"
                  value={extendCustomLocal}
                  onChange={(e) => setExtendCustomLocal(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs text-slate-900 outline-none focus:border-blue-600"
                />
                {extendPreviewIso && (
                  <p className="text-[11px] text-blue-800 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2 mt-2">
                    Masa aktif baru s/d: <strong>{formatDateTime(extendPreviewIso)}</strong>
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ext-price" className="block text-xs font-bold text-slate-700 mb-1">
                    Biaya Perpanjangan (Rp)
                  </label>
                  <input
                    id="ext-price"
                    type="number"
                    min={0}
                    step={500}
                    value={extendPrice}
                    onChange={(e) => setExtendPrice(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-900 tabular-nums outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="ext-method" className="block text-xs font-bold text-slate-700 mb-1">
                    Metode Bayar
                  </label>
                  <select
                    id="ext-method"
                    value={extendPaymentMethod}
                    onChange={(e) => setExtendPaymentMethod(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 outline-none focus:border-blue-600"
                  >
                    {PAYMENT_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={extendRecordSale}
                  onChange={(e) => setExtendRecordSale(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-blue-700 cursor-pointer shrink-0"
                />
                <span className="text-xs font-semibold text-slate-800">
                  Catat ke Rekap Kas & tab Bayar ({formatRupiah(extendPrice)})
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setExtendTarget(null)}
                  disabled={extending}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={extending}
                  className="theme-btn-primary min-h-[40px] px-5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {extending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  <span>{extending ? 'Memperpanjang...' : 'Simpan Perpanjangan'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* BUAT APP MODAL (Web App Shortcut / Portal User) */}
      {appModalVoucher && (
        <HotspotAppModal
          voucher={appModalVoucher}
          profile={profile}
          authToken={authToken}
          onClose={() => setAppModalVoucher(null)}
          onTokenSaved={(voucherId, portalToken) => {
            setVouchers((prev) =>
              prev.map((item) => (item.id === voucherId ? { ...item, portalToken } : item))
            );
          }}
          onShowToast={onShowToast}
        />
      )}

      {/* GENERATE VOUCHER MODAL */}
      {generateOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !generating && setGenerateOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl theme-accent-soft border flex items-center justify-center">
                  <Ticket className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Generate Voucher Hotspot</h3>
                  <p className="text-[11px] text-slate-500">
                    Otomatis sinkron ke MikroTik bila online & siap cetak thermal.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !generating && setGenerateOpen(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Tutup modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleGenerateSubmit(e)}
              className="p-5 space-y-4 overflow-y-auto"
            >
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="hs-count" className="text-xs font-bold text-slate-700">
                    Jumlah Voucher (1–50)
                  </label>
                  <div className="flex items-center gap-1">
                    {[1, 5, 10, 20].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setGenCount(n)}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold border cursor-pointer ${
                          genCount === n
                            ? 'theme-btn-primary border-transparent'
                            : 'bg-slate-50 border-slate-200 text-slate-600'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="hs-count"
                  type="number"
                  min={1}
                  max={50}
                  value={genCount}
                  onChange={(e) =>
                    setGenCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))
                  }
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-900 outline-none focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="hs-prefix" className="block text-xs font-bold text-slate-700 mb-1">
                    Prefix Kode (Opsional)
                  </label>
                  <input
                    id="hs-prefix"
                    type="text"
                    maxLength={12}
                    value={genPrefix}
                    onChange={(e) => setGenPrefix(e.target.value.replace(/[^A-Za-z0-9_-]/g, ''))}
                    placeholder="Contoh: ABZ-"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono uppercase text-slate-900 outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="hs-len" className="block text-xs font-bold text-slate-700 mb-1">
                    Panjang Kode Acak
                  </label>
                  <select
                    id="hs-len"
                    value={genCodeLength}
                    onChange={(e) => setGenCodeLength(Number(e.target.value))}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 outline-none focus:border-blue-600"
                  >
                    {[4, 5, 6, 7, 8].map((n) => (
                      <option key={n} value={n}>
                        {n} karakter
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="hs-pwmode" className="block text-xs font-bold text-slate-700 mb-1">
                      Format Password
                    </label>
                    <select
                      id="hs-pwmode"
                      value={genPasswordMode}
                      onChange={(e) => setGenPasswordMode(e.target.value as 'same' | 'random')}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 outline-none focus:border-blue-600"
                    >
                      <option value="same">Sama dengan Username</option>
                      <option value="random">Password Acak Terpisah</option>
                    </select>
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="hs-profile" className="text-xs font-bold text-slate-700">
                        Profil Hotspot
                      </label>
                      <button
                        type="button"
                        onClick={() => void refreshProfilesFromRouter()}
                        disabled={loadingProfiles}
                        className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3 h-3 ${loadingProfiles ? 'animate-spin' : ''}`} />
                        <span>Refresh</span>
                      </button>
                    </div>
                    {genProfileOptions.length > 0 ? (
                      <select
                        id="hs-profile"
                        value={genProfile}
                        onChange={(e) => setGenProfile(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 bg-white outline-none focus:border-blue-600"
                      >
                        {!genProfile && <option value="">— Pilih Profil MikroTik —</option>}
                        {genProfileOptions.map((p) => (
                          <option key={p.name} value={p.name}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id="hs-profile"
                        type="text"
                        value={genProfile}
                        onChange={(e) => setGenProfile(e.target.value)}
                        placeholder={
                          loadingProfiles ? 'Memuat profil...' : 'default (belum dimuat)'
                        }
                        className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 outline-none focus:border-blue-600"
                      />
                    )}
                  </div>
                </div>
                {profileLoadNotice && (
                  <p
                    className={`text-[11px] px-3 py-2 rounded-xl border ${
                      profileLoadNotice.type === 'error'
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : profileLoadNotice.type === 'success'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {profileLoadNotice.text}
                  </p>
                )}
              </div>

              <div>
                <span className="block text-xs font-bold text-slate-700 mb-1.5">
                  Durasi / Paket Waktu
                </span>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {DURATION_PRESETS.map((preset) => {
                    const active = genLimitUptime === preset.limitUptime;
                    return (
                      <button
                        key={preset.limitUptime}
                        type="button"
                        onClick={() => {
                          setGenDurationLabel(preset.label);
                          setGenLimitUptime(preset.limitUptime);
                          setGenPrice(preset.defaultPrice);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                          active
                            ? 'theme-btn-primary border-transparent'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={genDurationLabel}
                    onChange={(e) => setGenDurationLabel(e.target.value)}
                    placeholder="Label (mis: 1 Hari)"
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs text-slate-900 outline-none focus:border-blue-600"
                  />
                  <input
                    type="text"
                    value={genLimitUptime}
                    onChange={(e) => setGenLimitUptime(e.target.value)}
                    placeholder="Limit RouterOS (mis: 1d)"
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-mono text-slate-900 outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="hs-price" className="block text-xs font-bold text-slate-700 mb-1">
                    Harga / Voucher (Rp)
                  </label>
                  <input
                    id="hs-price"
                    type="number"
                    min={0}
                    step={500}
                    value={genPrice}
                    onChange={(e) => setGenPrice(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-900 outline-none focus:border-blue-600 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="hs-method" className="block text-xs font-bold text-slate-700 mb-1">
                    Metode Pembayaran
                  </label>
                  <select
                    id="hs-method"
                    value={genPaymentMethod}
                    onChange={(e) => setGenPaymentMethod(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 outline-none focus:border-blue-600"
                  >
                    {PAYMENT_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Waktu Habis & Isolir */}
              <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-3">
                <div className="flex items-center gap-2">
                  <ShieldBan className="w-4 h-4 text-indigo-700 shrink-0" />
                  <h4 className="text-xs font-bold text-indigo-950">
                    Waktu Habis & Isolir (Opsional)
                  </h4>
                </div>
                <div>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {EXPIRY_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setGenExpiresAtLocal(
                            preset.hours === 0 ? '' : hoursToDatetimeLocalValue(preset.hours)
                          )
                        }
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                          preset.hours === 0 && !genExpiresAtLocal
                            ? 'theme-btn-primary border-transparent'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="datetime-local"
                    value={genExpiresAtLocal}
                    onChange={(e) => setGenExpiresAtLocal(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-blue-600"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <select
                    value={genExpireAction}
                    onChange={(e) => setGenExpireAction(e.target.value as HotspotExpireAction)}
                    className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none"
                  >
                    {EXPIRE_ACTION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={genIsolirProfile}
                    onChange={(e) => setGenIsolirProfile(e.target.value)}
                    disabled={genExpireAction !== 'isolir'}
                    className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none disabled:bg-slate-100 disabled:text-slate-400"
                  >
                    <option value="">Otomatis (profil isolir router / disable)</option>
                    {genIsolirProfileOptions.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  maxLength={140}
                  value={genNotes}
                  onChange={(e) => setGenNotes(e.target.value)}
                  placeholder="Catatan (opsional)"
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none"
                />
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={genDisabled}
                    onChange={(e) => setGenDisabled(e.target.checked)}
                    className="w-4 h-4 accent-amber-600 cursor-pointer"
                  />
                  <span className="font-semibold">Nonaktifkan sementara</span>
                </label>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genRecordSale}
                  onChange={(e) => setGenRecordSale(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-blue-700 cursor-pointer shrink-0"
                />
                <div className="text-xs">
                  <span className="font-bold text-slate-800 block">
                    Langsung catat sebagai Terjual (masuk Rekap Kas)
                  </span>
                  <span className="text-slate-500">
                    Total nilai:{' '}
                    <strong className="text-emerald-700 tabular-nums">
                      {formatRupiah(genCount * (Number(genPrice) || 0))}
                    </strong>
                  </span>
                </div>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setGenerateOpen(false)}
                  disabled={generating}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={generating}
                  className="theme-btn-primary min-h-[42px] px-5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  {generating ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Ticket className="w-4 h-4" />
                  )}
                  <span>{generating ? 'Membuat...' : `Buat ${genCount} Voucher`}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAMBAH / EDIT USER HOTSPOT MODAL */}
      {userModalOpen && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !savingUser && setUserModalOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl theme-accent-soft border flex items-center justify-center">
                  {editingVoucher ? (
                    <Pencil className="w-4 h-4" />
                  ) : (
                    <UserPlus className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {editingVoucher ? 'Edit User Hotspot' : 'Tambah User Hotspot'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Atur profil, batas uptime, waktu habis, dan aksi isolir di MikroTik.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !savingUser && setUserModalOpen(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Tutup modal user hotspot"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveUserSubmit(e)}
              className="p-5 space-y-4 overflow-y-auto"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="u-hs-username" className="block text-xs font-bold text-slate-700 mb-1">
                    Username
                  </label>
                  <input
                    id="u-hs-username"
                    type="text"
                    required
                    maxLength={64}
                    value={userFormUsername}
                    onChange={(e) => setUserFormUsername(e.target.value.replace(/\s+/g, ''))}
                    placeholder="Contoh: user01"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="u-hs-password" className="block text-xs font-bold text-slate-700 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="u-hs-password"
                      type={userFormShowPass ? 'text' : 'password'}
                      maxLength={64}
                      value={userFormPassword}
                      onChange={(e) => setUserFormPassword(e.target.value)}
                      placeholder={editingVoucher ? 'Kosongkan jika tetap' : 'Sama / custom'}
                      className="w-full min-h-[42px] pl-3.5 pr-10 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => setUserFormShowPass((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {userFormShowPass ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* No. HP / WA Pelanggan */}
              <div>
                <label htmlFor="u-hs-phone" className="block text-xs font-bold text-slate-700 mb-1">
                  No. HP / WhatsApp Pelanggan (Opsional)
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="u-hs-phone"
                    type="tel"
                    maxLength={20}
                    value={userFormPhone}
                    onChange={(e) => setUserFormPhone(e.target.value)}
                    placeholder="Contoh: 081234567890"
                    className="w-full min-h-[42px] pl-9 pr-3.5 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {/* Profil Hotspot */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="u-hs-profile" className="text-xs font-bold text-slate-700">
                    Profil Hotspot
                  </label>
                  <button
                    type="button"
                    onClick={() => void refreshProfilesFromRouter()}
                    disabled={loadingProfiles}
                    className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingProfiles ? 'animate-spin' : ''}`} />
                    <span>{loadingProfiles ? 'Memuat...' : 'Refresh dari MikroTik'}</span>
                  </button>
                </div>

                {userProfileOptions.length > 0 ? (
                  <select
                    id="u-hs-profile"
                    value={userFormProfile}
                    onChange={(e) => setUserFormProfile(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 outline-none focus:border-blue-600"
                  >
                    {!userFormProfile && <option value="">— Pilih Profil MikroTik —</option>}
                    {userProfileOptions.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="u-hs-profile"
                    type="text"
                    value={userFormProfile}
                    onChange={(e) => setUserFormProfile(e.target.value)}
                    placeholder={
                      loadingProfiles
                        ? 'Memuat profil dari MikroTik...'
                        : 'default (klik Refresh untuk tarik profil)'
                    }
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 outline-none focus:border-blue-600"
                  />
                )}

                {profileLoadNotice && (
                  <p
                    className={`text-[11px] px-3 py-2 rounded-xl border ${
                      profileLoadNotice.type === 'error'
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : profileLoadNotice.type === 'success'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {profileLoadNotice.text}
                  </p>
                )}
              </div>

              {/* Waktu Habis & Isolir Block */}
              <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-3">
                <div className="flex items-center gap-2">
                  <ShieldBan className="w-4 h-4 text-indigo-700 shrink-0" />
                  <h4 className="text-xs font-bold text-indigo-950">Waktu Habis & Isolir</h4>
                </div>
                <div>
                  <span className="block text-[11px] font-bold text-slate-700 mb-1.5">
                    Masa Aktif / Waktu Habis
                  </span>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {EXPIRY_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          if (preset.hours === 0) {
                            setUserFormExpiresAtLocal('');
                          } else {
                            setUserFormExpiresAtLocal(hoursToDatetimeLocalValue(preset.hours));
                            if (!userFormDurationLabel) setUserFormDurationLabel(preset.label);
                          }
                        }}
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                          preset.hours === 0 && !userFormExpiresAtLocal
                            ? 'theme-btn-primary border-transparent'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="datetime-local"
                    value={userFormExpiresAtLocal}
                    onChange={(e) => setUserFormExpiresAtLocal(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-blue-600"
                  />
                  {userFormExpiresAtLocal && (
                    <p className="text-[11px] text-indigo-800 mt-1">
                      Target otomatis:{' '}
                      <strong>{formatDateTime(datetimeLocalToIso(userFormExpiresAtLocal))}</strong>
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="u-hs-expire-action" className="block text-[11px] font-bold text-slate-700 mb-1">
                    Aksi Saat Waktu Habis
                  </label>
                  <select
                    id="u-hs-expire-action"
                    value={userFormExpireAction}
                    onChange={(e) => setUserFormExpireAction(e.target.value as HotspotExpireAction)}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-blue-600"
                  >
                    {EXPIRE_ACTION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="u-hs-isolir-profile" className="block text-[11px] font-bold text-slate-700 mb-1">
                    Profil Isolir Hotspot
                  </label>
                  <select
                    id="u-hs-isolir-profile"
                    value={userFormIsolirProfile}
                    onChange={(e) => setUserFormIsolirProfile(e.target.value)}
                    disabled={userFormExpireAction !== 'isolir'}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none disabled:bg-slate-100 disabled:text-slate-400"
                  >
                    <option value="">Otomatis (profil isolir router / disable)</option>
                    {userIsolirProfileOptions.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="u-hs-uptime" className="block text-xs font-bold text-slate-700 mb-1">
                    Batas Uptime MikroTik (Opsional)
                  </label>
                  <input
                    id="u-hs-uptime"
                    type="text"
                    maxLength={20}
                    value={userFormLimitUptime}
                    onChange={(e) => setUserFormLimitUptime(e.target.value)}
                    placeholder="Contoh: 1d, 6h, 30d"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="u-hs-price" className="block text-xs font-bold text-slate-700 mb-1">
                    Harga (Rp, Opsional)
                  </label>
                  <input
                    id="u-hs-price"
                    type="number"
                    min={0}
                    step={500}
                    value={userFormPrice}
                    onChange={(e) => setUserFormPrice(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-bold text-slate-900 outline-none focus:border-blue-600 tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="u-hs-notes" className="block text-xs font-bold text-slate-700 mb-1">
                  Catatan / Nama Pelanggan
                </label>
                <input
                  id="u-hs-notes"
                  type="text"
                  maxLength={140}
                  value={userFormNotes}
                  onChange={(e) => setUserFormNotes(e.target.value)}
                  placeholder="Contoh: Kamar 04 / Pak Budi"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 outline-none focus:border-blue-600"
                />
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={userFormDisabled}
                  onChange={(e) => setUserFormDisabled(e.target.checked)}
                  className="w-4 h-4 accent-amber-600 cursor-pointer shrink-0"
                />
                <div className="text-xs">
                  <span className="font-bold text-amber-950 block">Nonaktifkan sementara</span>
                  <span className="text-amber-800/90">
                    User akan di-disable di MikroTik dan sesi aktifnya otomatis diputus.
                  </span>
                </div>
              </label>

              {!editingVoucher && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={userFormRecordSale}
                      onChange={(e) => setUserFormRecordSale(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-blue-700 cursor-pointer shrink-0"
                    />
                    <span className="text-xs font-bold text-slate-800">
                      Catat sebagai penjualan di Rekap Kas ({formatRupiah(userFormPrice)})
                    </span>
                  </label>
                  {userFormRecordSale && (
                    <select
                      value={userFormPaymentMethod}
                      onChange={(e) => setUserFormPaymentMethod(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none"
                    >
                      {PAYMENT_OPTIONS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setUserModalOpen(false)}
                  disabled={savingUser}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="theme-btn-primary min-h-[42px] px-5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  {savingUser ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  <span>
                    {savingUser
                      ? 'Menyimpan...'
                      : editingVoucher
                        ? 'Simpan Perubahan'
                        : 'Tambah User'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* THERMAL RECEIPT PREVIEW MODAL */}
      {printVouchers && printVouchers.length > 0 && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPrintVouchers(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Preview Struk Thermal ({printVouchers.length})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Siap dicetak ke printer thermal 58mm / 80mm atau Bluetooth.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPrintVouchers(null)}
                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto bg-slate-100 flex flex-col items-center gap-3">
              <div className="inline-flex p-1 rounded-xl bg-white border border-slate-200 shadow-sm">
                {(['58mm', '80mm'] as ThermalPaperWidth[]).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setPaperWidth(w)}
                    className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition ${
                      paperWidth === w
                        ? 'theme-btn-primary'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Kertas {w}
                  </button>
                ))}
              </div>

              <div
                className={`theme-keep-light bg-white border border-dashed border-slate-300 shadow-sm p-4 font-mono text-slate-900 ${
                  paperWidth === '80mm' ? 'w-[300px]' : 'w-[240px]'
                }`}
              >
                <div className="text-center border-b-2 border-dashed border-slate-400 pb-2 mb-3">
                  {profile.businessName && (
                    <p className="text-sm font-bold uppercase">
                      {profile.businessName}
                    </p>
                  )}
                  <p className="text-[10px] tracking-widest mt-0.5">VOUCHER WIFI HOTSPOT</p>
                </div>
                <div className="space-y-3">
                  {printVouchers.map((v) => (
                    <div
                      key={v.id}
                      className="border-b border-dashed border-slate-300 pb-2.5 last:border-b-0 last:pb-0 text-center"
                    >
                      <p className="text-[10px] text-slate-600">
                        {v.profile} · {v.durationLabel}
                      </p>
                      <p className="text-[10px] text-slate-500 mt-1">USERNAME</p>
                      <p className="text-base font-bold tracking-wider">{v.username}</p>
                      <p className="text-[10px] text-slate-500 mt-0.5">PASSWORD</p>
                      <p className="text-sm font-bold tracking-wider">{v.password}</p>
                      <p className="text-xs font-bold mt-1">
                        {v.price > 0 ? formatRupiah(v.price) : 'Gratis / Stok'}
                      </p>
                    </div>
                  ))}
                </div>
                <div className="border-t-2 border-dashed border-slate-400 pt-2 mt-3 text-center text-[10px] text-slate-600 space-y-0.5">
                  <p>Cetak: {formatDateTime(new Date().toISOString())}</p>
                  <p>{profile.receiptFooter || 'Terima kasih!'}</p>
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 bg-white space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleBrowserPrint}
                  className="theme-btn-primary min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>Cetak Browser</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleBluetoothPrint()}
                  disabled={printingBt || !isWebBluetoothSupported()}
                  className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Bluetooth className="w-4 h-4 text-blue-600" />
                  <span>{printingBt ? 'Mencetak...' : 'Bluetooth'}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyBatchText()}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Salin Teks Voucher</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM DELETE MODAL */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !deletingId && setConfirmDelete(null)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-slate-200 p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Hapus User Hotspot?</h3>
                <p className="text-xs text-slate-500 mt-1">
                  User <strong className="font-mono text-slate-900">{confirmDelete.username}</strong> akan dihapus dari aplikasi dan dari MikroTik bila router sedang online.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                disabled={Boolean(deletingId)}
                className="min-h-[38px] px-4 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={Boolean(deletingId)}
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                {deletingId ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden thermal print portal target */}
      {printVouchers &&
        printVouchers.length > 0 &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            id="hotspot-thermal-print-target"
            className={`thermal-receipt-print-root ${
              paperWidth === '80mm' ? 'thermal-w-80' : 'thermal-w-58'
            }`}
          >
            <div className="font-mono text-black p-2">
              <div className="text-center border-b border-dashed border-black pb-1.5 mb-2">
                {profile.businessName && (
                  <div className="font-bold text-sm">
                    {profile.businessName}
                  </div>
                )}
                <div className="text-[11px]">VOUCHER WIFI HOTSPOT</div>
              </div>
              {printVouchers.map((v) => (
                <div key={v.id} className="text-center border-b border-dashed border-black py-1.5">
                  <div className="text-[11px]">
                    {v.profile} · {v.durationLabel}
                  </div>
                  <div className="text-[10px] mt-1">USER</div>
                  <div className="text-base font-bold tracking-wider">{v.username}</div>
                  <div className="text-[10px] mt-0.5">PASS</div>
                  <div className="text-sm font-bold tracking-wider">{v.password}</div>
                  <div className="text-xs font-bold mt-1">
                    {v.price > 0 ? formatRupiah(v.price) : 'Gratis / Stok'}
                  </div>
                </div>
              ))}
              <div className="text-center text-[10px] mt-2">
                <div>Cetak: {formatDateTime(new Date().toISOString())}</div>
                <div>{profile.receiptFooter || 'Terima kasih!'}</div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

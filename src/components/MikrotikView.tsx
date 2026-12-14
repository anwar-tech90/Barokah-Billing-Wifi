import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  Bell,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit2,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  KeyRound,
  Network,
  RefreshCw,
  Router,
  Search,
  Send,
  ShieldAlert,
  Terminal,
  Trash2,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  Customer,
  MikrotikConnectionMode,
  MikrotikCustomerStatus,
  MikrotikLogEntry,
  MikrotikPingEntry,
  MikrotikPppoeSecret,
  MikrotikRouter,
  StatusNotificationEvent,
} from '../types/billing';
import {
  compareRemoteAddress,
  formatDateTimeIndo,
  formatMbps,
  formatMikrotikUptime,
  formatTimeOnlyIndo,
  formatTrafficBytes,
  formatTrafficShort,
} from '../utils/billing';

type ViewMode = 'list' | 'detail';
type TrafficWindow = '6h' | '24h' | '3d' | '7d';
type TopUsageUnit = 'gb' | 'mbps';
type MonitorSource = 'pppoe' | 'customers';

interface MikrotikViewProps {
  authToken: string;
  routers: MikrotikRouter[];
  customers: Customer[];
  notifications: StatusNotificationEvent[];
  autoSyncSeconds: number;
  isSyncing: boolean;
  onAutoSyncChange: (seconds: number) => void;
  onSaveRouterOnly: (router: MikrotikRouter, isEdit: boolean) => void;
  onConnectRouter: (
    router: MikrotikRouter,
    options?: { silent?: boolean; ephemeral?: boolean }
  ) => Promise<boolean>;
  onDeleteRouter: (router: MikrotikRouter) => void;
  onChangeCustomerStatus: (customer: Customer, status: MikrotikCustomerStatus) => void;
  onChangeSecretStatus: (
    router: MikrotikRouter,
    pppoeUsername: string,
    status: MikrotikCustomerStatus
  ) => void;
  onRequestBrowserNotifications: () => void;
  browserNotifPermission: string;
  onShowToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
  onOpenRemoteOnt?: (target: {
    name: string;
    host: string;
    pppoeUsername?: string;
    routerId?: string;
  }) => void;
  onNavigateToCustomers?: (statusFilter: 'Semua' | MikrotikCustomerStatus) => void;
}

const CONNECTION_TYPES: {
  label: string;
  mode: MikrotikConnectionMode;
  defaultPort: number;
}[] = [
  { label: 'VPN Remote (Port API)', mode: 'auto', defaultPort: 8728 },
  { label: 'IP Publik (Port API)', mode: 'api', defaultPort: 8728 },
  { label: 'API-SSL (Port 8729)', mode: 'api-ssl', defaultPort: 8729 },
  { label: 'REST API HTTP (RouterOS v7)', mode: 'rest-http', defaultPort: 80 },
  { label: 'REST API HTTPS (RouterOS v7)', mode: 'rest-https', defaultPort: 443 },
];

function parseAddressInput(
  rawAddress: string,
  fallbackPort = 8728
): { host: string; port: number } {
  const cleaned = rawAddress.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const lastColon = cleaned.lastIndexOf(':');
  if (lastColon > 0 && !cleaned.includes(']')) {
    const p = Number(cleaned.slice(lastColon + 1));
    if (!Number.isNaN(p) && p > 0 && p <= 65535) {
      return { host: cleaned.slice(0, lastColon).trim(), port: p };
    }
  }
  return { host: cleaned, port: fallbackPort };
}

function getSecretStatus(secret: MikrotikPppoeSecret): MikrotikCustomerStatus {
  if (secret.isIsolir) return 'Isolir';
  if (secret.disabled || !secret.online) return 'Non Aktif';
  return 'Aktif';
}

export function MikrotikView({
  authToken,
  routers,
  customers,
  notifications,
  autoSyncSeconds,
  isSyncing,
  onAutoSyncChange,
  onSaveRouterOnly,
  onConnectRouter,
  onDeleteRouter,
  onChangeCustomerStatus,
  onChangeSecretStatus,
  onRequestBrowserNotifications,
  browserNotifPermission,
  onShowToast,
  onOpenRemoteOnt,
  onNavigateToCustomers,
}: MikrotikViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [selectedRouterId, setSelectedRouterId] = useState<string>(
    () => routers[0]?.id ?? ''
  );

  // "Login To My RouterOS" modal state
  const [isAccessModalOpen, setIsAccessModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [connectionLabel, setConnectionLabel] = useState('VPN Remote (Port API)');
  const [address, setAddress] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [routerName, setRouterName] = useState('');
  const [isolirProfile, setIsolirProfile] = useState('isolir');
  const [showPass, setShowPass] = useState(false);

  // "Pasang otomatis ke router" modal
  const [autoInstallOpen, setAutoInstallOpen] = useState(false);
  const [customApiPort, setCustomApiPort] = useState('16638');

  // Option sheet (long-press / Opsi)
  const [optionRouter, setOptionRouter] = useState<MikrotikRouter | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  // Detail View state
  const [cekPppoeResult, setCekPppoeResult] = useState<{
    checkedAt: string;
    totalSecrets: number;
    unregisteredCount: number;
    unregisteredNames: string[];
  } | null>(null);
  const [trafficWindow, setTrafficWindow] = useState<TrafficWindow>('24h');
  const [topUsageUnit, setTopUsageUnit] = useState<TopUsageUnit>('gb');
  const [portsExpanded, setPortsExpanded] = useState(false);
  const [pppoePanelOpen, setPppoePanelOpen] = useState(false);
  const [monitorSource, setMonitorSource] = useState<MonitorSource>('pppoe');
  const [statusFilter, setStatusFilter] = useState<'Semua' | MikrotikCustomerStatus>('Semua');
  const [pppoeSearch, setPppoeSearch] = useState('');

  // Ping & Log router state
  const [pingTarget, setPingTarget] = useState('8.8.8.8');
  const [pingLoading, setPingLoading] = useState(false);
  const [pingResults, setPingResults] = useState<MikrotikPingEntry[] | null>(null);
  const [pingError, setPingError] = useState('');

  const [logsOpen, setLogsOpen] = useState(false);
  const [logsLoading, setLogsLoading] = useState(false);
  const [routerLogs, setRouterLogs] = useState<MikrotikLogEntry[]>([]);
  const [logsError, setLogsError] = useState('');
  const [modalError, setModalError] = useState('');

  const activeRouter = useMemo(() => {
    return routers.find((r) => r.id === selectedRouterId) || routers[0] || null;
  }, [routers, selectedRouterId]);

  const openAddModal = () => {
    setEditingId(null);
    setConnectionLabel('VPN Remote (Port API)');
    setAddress('');
    setUsername('');
    setPassword('');
    setRouterName('');
    setIsolirProfile('isolir');
    setIsAccessModalOpen(true);
  };

  const openEditModal = (r: MikrotikRouter) => {
    setEditingId(r.id);
    setConnectionLabel(r.connectionLabel || 'VPN Remote (Port API)');
    setAddress(`${r.host}:${r.port}`);
    setUsername(r.username);
    setPassword(r.password);
    setRouterName(r.name);
    setIsolirProfile(r.isolirProfile || 'isolir');
    setSelectedRouterId(r.id);
    setIsAccessModalOpen(true);
  };

  const buildRouterPayload = (ephemeral = false): MikrotikRouter | null => {
    const connMeta =
      CONNECTION_TYPES.find((c) => c.label === connectionLabel) || CONNECTION_TYPES[0];
    const { host, port } = parseAddressInput(address, connMeta.defaultPort);
    if (!host || !username.trim()) {
      onShowToast('IP Address RouterOS dan User MikroTik wajib diisi.', 'error');
      return null;
    }

    const existing = editingId ? routers.find((r) => r.id === editingId) : undefined;
    return {
      id: existing ? existing.id : `RTR-${Date.now()}`,
      name: routerName.trim() || existing?.name || host,
      host,
      port,
      mode: connMeta.mode,
      connectionLabel,
      username: username.trim(),
      password,
      isolirProfile: isolirProfile.trim() || 'isolir',
      keepPassword: !ephemeral,
      ephemeral,
      lastSyncAt: existing?.lastSyncAt,
      lastSyncStatus: existing?.lastSyncStatus ?? 'idle',
      lastSyncError: existing?.lastSyncError,
      routerIdentity: existing?.routerIdentity,
      routerVersion: existing?.routerVersion,
      cpuLoad: existing?.cpuLoad,
      ramPercent: existing?.ramPercent,
      storagePercent: existing?.storagePercent,
      freeStorageText: existing?.freeStorageText,
      temperatureC: existing?.temperatureC,
      routerUptime: existing?.routerUptime,
      boardName: existing?.boardName,
      totalSecrets: existing?.totalSecrets,
      onlineCount: existing?.onlineCount,
      activeCount: existing?.activeCount,
      nonActiveCount: existing?.nonActiveCount,
      isolirCount: existing?.isolirCount,
      ispInterfaceName: existing?.ispInterfaceName,
      ispDownloadMbps: existing?.ispDownloadMbps,
      ispUploadMbps: existing?.ispUploadMbps,
      interfaces: existing?.interfaces,
      trafficHistory: existing?.trafficHistory,
      syncedSecrets: existing?.syncedSecrets,
    };
  };

  const handleLoginOnly = async () => {
    setModalError('');
    const payload = buildRouterPayload(true);
    if (!payload) return;
    setSelectedRouterId(payload.id);
    const ok = await onConnectRouter(payload, { ephemeral: true });
    if (ok) {
      setIsAccessModalOpen(false);
      setViewMode('detail');
    } else {
      setModalError('Koneksi gagal. Tutup atau cek detail diagnostik pada kartu router.');
    }
  };

  const handleLoginAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    const payload = buildRouterPayload(false);
    if (!payload) return;
    onSaveRouterOnly(payload, Boolean(editingId));
    setSelectedRouterId(payload.id);
    setEditingId(payload.id);
    const ok = await onConnectRouter(payload, { ephemeral: false });
    if (ok) {
      setIsAccessModalOpen(false);
      setViewMode('detail');
    } else {
      setModalError('Konfigurasi sudah disimpan ke cloud, namun koneksi ke router gagal. Cek log diagnostik di halaman detail.');
    }
  };

  const handleSelectRouterCard = (r: MikrotikRouter) => {
    setSelectedRouterId(r.id);
    setCekPppoeResult(null);
    setPingResults(null);
    setPingError('');
    setLogsOpen(false);
    setRouterLogs([]);
    setViewMode('detail');
    if (r.lastSyncStatus !== 'connected') {
      void onConnectRouter(r);
    }
  };

  const startLongPress = (r: MikrotikRouter) => {
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      setOptionRouter(r);
    }, 480);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const syncedSecrets = activeRouter?.syncedSecrets ?? [];

  const pppoeCounts = useMemo(() => {
    if (!activeRouter) return { total: 0, aktif: 0, nonAktif: 0, isolir: 0 };
    const total = activeRouter.totalSecrets ?? syncedSecrets.length;
    const isolir =
      activeRouter.isolirCount ?? syncedSecrets.filter((s) => s.isIsolir).length;
    const aktif =
      activeRouter.activeCount ??
      activeRouter.onlineCount ??
      syncedSecrets.filter((s) => !s.isIsolir && s.online && !s.disabled).length;
    const nonAktif =
      activeRouter.nonActiveCount ?? Math.max(0, total - aktif - isolir);
    return { total, aktif, nonAktif, isolir };
  }, [activeRouter, syncedSecrets]);

  const customerCounts = useMemo(() => {
    let aktif = 0;
    let nonAktif = 0;
    let isolir = 0;
    for (const c of customers) {
      const st = c.mikrotikStatus ?? 'Aktif';
      if (st === 'Aktif') aktif++;
      else if (st === 'Isolir') isolir++;
      else nonAktif++;
    }
    return {
      total: customers.length,
      aktif,
      nonAktif,
      isolir,
    };
  }, [customers]);

  const renderClickableCustomerCards = () => {
    if (!onNavigateToCustomers) return null;
    const cards: {
      key: 'Semua' | MikrotikCustomerStatus;
      label: string;
      sublabel: string;
      count: number;
      icon: React.ReactNode;
      cardCls: string;
      iconWrapCls: string;
      countCls: string;
    }[] = [
      {
        key: 'Semua',
        label: 'Total Pelanggan',
        sublabel: 'Semua data pelanggan',
        count: customerCounts.total,
        icon: <Users className="w-4 h-4" />,
        cardCls: 'bg-white border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/30',
        iconWrapCls: 'bg-slate-100 text-slate-700',
        countCls: 'text-slate-900',
      },
      {
        key: 'Aktif',
        label: 'Aktif / Online',
        sublabel: 'Koneksi berjalan normal',
        count: customerCounts.aktif,
        icon: <Wifi className="w-4 h-4" />,
        cardCls: 'bg-white border-emerald-200/80 hover:border-emerald-500 hover:bg-emerald-50/40',
        iconWrapCls: 'bg-emerald-50 text-emerald-700',
        countCls: 'text-emerald-700',
      },
      {
        key: 'Non Aktif',
        label: 'Non Aktif / Offline',
        sublabel: 'Belum terhubung',
        count: customerCounts.nonAktif,
        icon: <WifiOff className="w-4 h-4" />,
        cardCls: 'bg-white border-amber-200/80 hover:border-amber-500 hover:bg-amber-50/40',
        iconWrapCls: 'bg-amber-50 text-amber-700',
        countCls: 'text-amber-700',
      },
      {
        key: 'Isolir',
        label: 'Terisolir',
        sublabel: 'Profile isolir aktif',
        count: customerCounts.isolir,
        icon: <ShieldAlert className="w-4 h-4" />,
        cardCls: 'bg-white border-red-200/80 hover:border-red-500 hover:bg-red-50/40',
        iconWrapCls: 'bg-red-50 text-red-700',
        countCls: 'text-red-700',
      },
    ];

    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-emerald-900">
              Jumlah Pelanggan
            </h3>
            <p className="hidden sm:block text-[11px] text-slate-500">
              Klik kartu status untuk membuka daftar pelanggan terfilter secara otomatis
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateToCustomers('Semua')}
            className="text-[11px] sm:text-xs font-semibold text-emerald-800 hover:text-emerald-950 inline-flex items-center gap-1 shrink-0 cursor-pointer"
          >
            Semua Pelanggan
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {cards.map((card) => (
            <button
              key={card.key}
              type="button"
              onClick={() => onNavigateToCustomers(card.key)}
              className={`group rounded-xl p-2.5 sm:p-3 border text-left transition-all duration-150 hover:-translate-y-0.5 hover:shadow-sm cursor-pointer flex flex-col justify-between gap-1 min-h-[64px] sm:min-h-[76px] ${card.cardCls}`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] sm:text-xs font-semibold text-slate-700 truncate">
                  {card.label}
                </span>
                <span
                  className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center shrink-0 ${card.iconWrapCls}`}
                >
                  {card.icon}
                </span>
              </div>
              <div className="flex items-end justify-between gap-1.5">
                <div>
                  <p
                    className={`text-lg sm:text-xl font-extrabold font-mono tabular-nums leading-none ${card.countCls}`}
                  >
                    {card.count}
                  </p>
                  <p className="hidden sm:block text-[10.5px] text-slate-500 mt-0.5">{card.sublabel}</p>
                </div>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-700 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
              </div>
            </button>
          ))}
        </div>
      </div>
    );
  };

  // Read-only check comparing router PPPoE secrets against billing customers (NO auto-import!)
  const handleCheckPppoe = () => {
    if (!activeRouter) return;
    const existingKeys = new Set(
      customers.map((c) => (c.pppoeUsername || c.name || c.id).toLowerCase())
    );
    const unregistered = syncedSecrets
      .filter((s) => s.name && !existingKeys.has(s.name.toLowerCase()))
      .map((s) => s.name);

    setCekPppoeResult({
      checkedAt: new Date().toISOString(),
      totalSecrets: syncedSecrets.length,
      unregisteredCount: unregistered.length,
      unregisteredNames: unregistered,
    });
  };

  // Traffic Chart filtered by time window
  const chartData = useMemo(() => {
    const raw = activeRouter?.trafficHistory ?? [];
    if (raw.length === 0) return [];
    const nowMs = Date.now();
    const windowMs =
      trafficWindow === '6h'
        ? 6 * 3600 * 1000
        : trafficWindow === '24h'
        ? 24 * 3600 * 1000
        : trafficWindow === '3d'
        ? 3 * 24 * 3600 * 1000
        : 7 * 24 * 3600 * 1000;

    return raw
      .filter((pt) => nowMs - new Date(pt.timestamp).getTime() <= windowMs)
      .map((pt) => {
        const d = new Date(pt.timestamp);
        const label = `${String(d.getHours()).padStart(2, '0')}:${String(
          d.getMinutes()
        ).padStart(2, '0')}`;
        return {
          time: label,
          download: pt.downloadMbps,
          upload: pt.uploadMbps,
        };
      });
  }, [activeRouter?.trafficHistory, trafficWindow]);

  // Top Usage ("Pemakaian terbesar")
  const topUsageSecrets = useMemo(() => {
    const list = [...syncedSecrets];
    if (topUsageUnit === 'mbps') {
      return list
        .sort(
          (a, b) =>
            (b.downloadMbps || 0) +
            (b.uploadMbps || 0) -
            ((a.downloadMbps || 0) + (a.uploadMbps || 0))
        )
        .slice(0, 12);
    }
    return list
      .sort((a, b) => (b.totalBytes || 0) - (a.totalBytes || 0))
      .slice(0, 12);
  }, [syncedSecrets, topUsageUnit]);

  const filteredSecrets = useMemo(() => {
    const q = pppoeSearch.toLowerCase().trim();
    return syncedSecrets
      .filter((s) => {
        const st = getSecretStatus(s);
        const matchStatus = statusFilter === 'Semua' || st === statusFilter;
        const matchQuery =
          !q ||
          s.name.toLowerCase().includes(q) ||
          s.profile.toLowerCase().includes(q) ||
          s.address.toLowerCase().includes(q) ||
          (s.remoteAddress && s.remoteAddress.toLowerCase().includes(q));
        return matchStatus && matchQuery;
      })
      .sort((a, b) => {
        const diff = compareRemoteAddress(
          a.remoteAddress || a.address,
          b.remoteAddress || b.address
        );
        return diff !== 0 ? diff : a.name.localeCompare(b.name);
      });
  }, [pppoeSearch, statusFilter, syncedSecrets]);

  const filteredCustomers = useMemo(() => {
    const q = pppoeSearch.toLowerCase().trim();
    return customers
      .filter((c) => {
        const st = c.mikrotikStatus ?? 'Aktif';
        const matchStatus = statusFilter === 'Semua' || st === statusFilter;
        const matchQuery =
          !q ||
          c.name.toLowerCase().includes(q) ||
          c.id.toLowerCase().includes(q) ||
          c.address.toLowerCase().includes(q) ||
          c.whatsapp.toLowerCase().includes(q) ||
          (c.lastIpAddress && c.lastIpAddress.toLowerCase().includes(q)) ||
          (c.pppoeUsername && c.pppoeUsername.toLowerCase().includes(q));
        return matchStatus && matchQuery;
      })
      .sort((a, b) => {
        const diff = compareRemoteAddress(a.lastIpAddress, b.lastIpAddress);
        return diff !== 0 ? diff : a.name.localeCompare(b.name);
      });
  }, [customers, pppoeSearch, statusFilter]);

  const interfacesList = activeRouter?.interfaces ?? [];
  const connectedPortsCount = interfacesList.filter((i) => i.running && !i.disabled).length;

  const handleRunPing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRouter) return;
    setPingError('');
    setPingLoading(true);
    try {
      const res = await fetch('/api/mikrotik/ping', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ router: activeRouter, target: pingTarget.trim() }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        results?: MikrotikPingEntry[];
        error?: string;
      };
      if (!res.ok || !json.ok || !json.results) {
        setPingError(json.error || 'Ping gagal dijalankan.');
        return;
      }
      setPingResults(json.results);
    } catch {
      setPingError('Gagal menghubungi backend untuk ping.');
    } finally {
      setPingLoading(false);
    }
  };

  const handleFetchLogs = async () => {
    if (!activeRouter) return;
    if (logsOpen && routerLogs.length > 0) {
      setLogsOpen(false);
      return;
    }
    setLogsError('');
    setLogsLoading(true);
    setLogsOpen(true);
    try {
      const res = await fetch('/api/mikrotik/logs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ router: activeRouter }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        logs?: MikrotikLogEntry[];
        error?: string;
      };
      if (!res.ok || !json.ok || !json.logs) {
        setLogsError(json.error || 'Gagal mengambil log router.');
        return;
      }
      setRouterLogs(json.logs);
    } catch {
      setLogsError('Gagal menghubungi backend untuk log.');
    } finally {
      setLogsLoading(false);
    }
  };

  const routerCliScript = `/ip service set api disabled=no port=${customApiPort || '16638'}\n/ip service set api-ssl disabled=yes`;

  return (
    <div className="space-y-2.5 sm:space-y-3.5">
      {/* ==================== VIEW 1: LIST MIKROTIKKU ==================== */}
      {viewMode === 'list' && (
        <section className="space-y-2.5 sm:space-y-3">
          <div className="theme-shell-banner text-white rounded-xl px-3 sm:px-4 py-2 sm:py-2.5 flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-bold tracking-tight">
              List Mikrotikku
            </h2>
            {browserNotifPermission !== 'granted' && (
              <button
                type="button"
                onClick={onRequestBrowserNotifications}
                className="min-h-[30px] px-2.5 py-0.5 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Bell className="w-3 h-3" />
                Aktifkan Notif
              </button>
            )}
          </div>

          <div className="theme-shell-banner rounded-xl p-3 sm:p-4 text-white space-y-2 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-lg font-bold tracking-tight">
                  Daftar Mikrotik
                </h3>
                <p className="hidden sm:block mt-0.5 text-xs text-emerald-50/90 leading-relaxed max-w-xl">
                  Anda dapat menambahkan beberapa MikroTik sehingga lebih cepat dalam melihat data.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={openAddModal}
                  className="min-h-[34px] sm:min-h-[38px] px-3.5 sm:px-4 py-1 rounded-full bg-white hover:bg-emerald-50 text-emerald-900 font-bold text-xs tracking-wide shadow-xs transition shrink-0 cursor-pointer theme-keep-light theme-keep-light-text"
                >
                  TAMBAH
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setAutoInstallOpen(true)}
              className="w-full min-h-[34px] sm:min-h-[38px] rounded-lg bg-white hover:bg-emerald-50 text-emerald-900 font-bold text-xs transition shadow-xs cursor-pointer theme-keep-light theme-keep-light-text"
            >
              Pasang otomatis ke router
            </button>
          </div>

          {renderClickableCustomerCards()}

          <div className="flex items-center justify-between px-0.5 text-[11px]">
            <p className="font-medium text-slate-500">Tap tahan untuk opsi.</p>
            <p className="font-medium text-slate-500">
              Sync pelanggan otomatis: <strong className="text-slate-700">Nonaktif</strong>
            </p>
          </div>

          {routers.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-slate-300 p-6 text-center">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto mb-2">
                <Router className="w-5 h-5" />
              </div>
              <p className="text-sm font-bold text-slate-800">Belum Ada Router MikroTik</p>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                Tekan tombol <strong className="text-emerald-800">TAMBAH</strong> di atas untuk mengakses router MikroTik Anda, memantau traffic ISP, kesehatan router, dan status PPPoE.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {routers.map((r) => {
                const isConnected = r.lastSyncStatus === 'connected';
                const isError = r.lastSyncStatus === 'error' || r.lastSyncStatus === 'winbox-only';
                return (
                  <div
                    key={r.id}
                    onMouseDown={() => startLongPress(r)}
                    onMouseUp={cancelLongPress}
                    onMouseLeave={cancelLongPress}
                    onTouchStart={() => startLongPress(r)}
                    onTouchEnd={cancelLongPress}
                    className="bg-white rounded-xl border border-slate-200 hover:border-emerald-300 transition shadow-xs overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectRouterCard(r)}
                      className="w-full p-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h4 className="font-bold text-sm sm:text-base text-slate-900 truncate">
                            {r.name}
                          </h4>
                          {isConnected && (
                            <span className="text-[11px] font-semibold text-emerald-700">
                              · Terhubung
                            </span>
                          )}
                          {isError && (
                            <span className="text-[11px] font-semibold text-red-600">
                              · Gagal
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-mono text-slate-600 mt-0.5 truncate">
                          {r.host}:{r.port}
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>

                    <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-500 truncate">
                        {isConnected && typeof r.cpuLoad === 'number'
                          ? `CPU ${r.cpuLoad}% · PPPoE ${r.activeCount ?? 0}/${r.totalSecrets ?? 0}`
                          : `User: ${r.username}`}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(r)}
                          className="min-h-[28px] px-2.5 py-0.5 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setOptionRouter(r)}
                          className="min-h-[28px] px-2.5 py-0.5 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                        >
                          Opsi
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ==================== VIEW 2: DETAIL ROUTER ==================== */}
      {viewMode === 'detail' && activeRouter && (
        <section className="space-y-2.5 sm:space-y-3">
          {/* TOP BAR */}
          <div className="theme-shell-banner text-white rounded-xl px-3 py-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="Kembali ke List Mikrotikku"
                className="min-h-[36px] min-w-[36px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
              <h2 className="font-bold text-sm sm:text-lg truncate">
                {activeRouter.name}
              </h2>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <select
                aria-label="Interval Auto-Sync"
                value={autoSyncSeconds}
                onChange={(e) => onAutoSyncChange(Number(e.target.value))}
                className="theme-shell-select min-h-[34px] px-2 py-1 rounded-xl bg-white/15 border border-white/20 text-xs font-semibold text-white outline-none cursor-pointer"
              >
                <option value={0} className="text-slate-900">
                  Sync: Manual
                </option>
                <option value={5} className="text-slate-900">
                  Auto: 5 detik
                </option>
                <option value={10} className="text-slate-900">
                  Auto: 10 detik
                </option>
                <option value={30} className="text-slate-900">
                  Auto: 30 detik
                </option>
                <option value={60} className="text-slate-900">
                  Auto: 60 detik
                </option>
              </select>

              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void onConnectRouter(activeRouter)}
                aria-label="Perbarui data router"
                className="min-h-[34px] min-w-[34px] rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {activeRouter.lastSyncError && activeRouter.lastSyncStatus !== 'connected' && (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-xs text-red-900 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <div className="min-w-0 flex-1">
                  <p className="font-bold">Gagal Terhubung ke MikroTik</p>
                  <p className="mt-0.5 break-words">{activeRouter.lastSyncError}</p>
                </div>
              </div>

              {activeRouter.lastSyncDiagnostics && (
                <div className="bg-white/90 border border-red-200/80 rounded-xl p-3 space-y-2 font-mono text-[11px] text-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-red-800">Log Diagnostik Koneksi Router</span>
                    <span className="text-[10px] text-slate-500">
                      {formatDateTimeIndo(activeRouter.lastSyncDiagnostics.timestamp)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                    <p>
                      <span className="text-slate-500">Host/IP:</span>{' '}
                      {activeRouter.lastSyncDiagnostics.host}:{activeRouter.lastSyncDiagnostics.port}
                    </p>
                    <p>
                      <span className="text-slate-500">Mode &amp; User:</span>{' '}
                      {activeRouter.lastSyncDiagnostics.mode} · {activeRouter.lastSyncDiagnostics.username || '-'}
                    </p>
                    <p>
                      <span className="text-slate-500">Status HTTP:</span>{' '}
                      {activeRouter.lastSyncDiagnostics.httpStatus ?? 'TCP/Socket Error'}
                    </p>
                    <p className="truncate">
                      <span className="text-slate-500">Error Asli:</span>{' '}
                      {activeRouter.lastSyncDiagnostics.rawError || activeRouter.lastSyncError}
                    </p>
                  </div>
                  {activeRouter.lastSyncDiagnostics.attempts &&
                    activeRouter.lastSyncDiagnostics.attempts.length > 0 && (
                      <div className="pt-1.5 border-t border-red-100 space-y-1">
                        <p className="text-[10px] font-bold text-slate-600 uppercase">
                          Percobaan Jalur Koneksi ({activeRouter.lastSyncDiagnostics.attempts.length}):
                        </p>
                        {activeRouter.lastSyncDiagnostics.attempts.map((att, idx) => (
                          <div
                            key={idx}
                            className="text-[10px] bg-red-50/70 rounded px-2 py-1 text-red-900 break-all"
                          >
                            [{att.protocol}] {att.host}:{att.port} →{' '}
                            {att.httpStatus ? `HTTP ${att.httpStatus} · ` : ''}
                            {att.rawError} ({att.durationMs}ms)
                          </div>
                        ))}
                      </div>
                    )}
                </div>
              )}
            </div>
          )}

          {/* HERO SUMMARY ROW */}
          <div className="bg-white rounded-xl p-3 sm:p-4 border border-slate-200 space-y-2.5">
            <p className="text-[11px] font-mono text-slate-500">
              {activeRouter.host}:{activeRouter.port}
            </p>

            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5">
              <div className="sm:pr-5 sm:border-r border-slate-200 flex sm:block items-baseline gap-2">
                <p className="text-xs font-semibold text-slate-500">CPU</p>
                <p className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-emerald-700 leading-none sm:mt-0.5">
                  {typeof activeRouter.cpuLoad === 'number'
                    ? `${activeRouter.cpuLoad}%`
                    : '-'}
                </p>
              </div>

              <div className="space-y-0.5 text-xs text-slate-700">
                <p className="font-bold text-slate-900">
                  {activeRouter.boardName || activeRouter.name}
                </p>
                <p className="font-mono text-[11px] text-slate-600">
                  Identity: {activeRouter.routerIdentity || activeRouter.name}
                  {activeRouter.routerVersion ? ` · v${activeRouter.routerVersion}` : ''}
                </p>
                <p className="font-mono text-[11px] text-slate-500">
                  Uptime {formatMikrotikUptime(activeRouter.routerUptime)} · RAM{' '}
                  {typeof activeRouter.ramPercent === 'number'
                    ? `${activeRouter.ramPercent}%`
                    : '-'}
                </p>
              </div>
            </div>

            {/* CEK PPPOE (READ-ONLY CHECK, TIDAK AMBIL DATA OTOMATIS) */}
            <div className="pt-2 border-t border-slate-100 text-center space-y-1.5">
              <p className="text-[11px] sm:text-xs font-medium text-slate-700">
                Cek apakah semua PPPoE sudah diinput ke pelanggan?
              </p>
              <button
                type="button"
                onClick={handleCheckPppoe}
                className="w-full min-h-[38px] rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs tracking-wide transition cursor-pointer"
              >
                CEK PPPOE
              </button>
              {cekPppoeResult && (
                <div className="text-xs font-semibold pt-1">
                  {cekPppoeResult.unregisteredCount === 0 ? (
                    <p className="text-emerald-700">
                      Semua secret PPPoE ({cekPppoeResult.totalSecrets}) sudah jadi pelanggan.
                    </p>
                  ) : (
                    <div className="text-amber-800 space-y-1">
                      <p>
                        {cekPppoeResult.unregisteredCount} dari {cekPppoeResult.totalSecrets} secret PPPoE belum terdaftar di menu Pelanggan (sinkron otomatis ke data pelanggan dinonaktifkan).
                      </p>
                      <p className="font-mono text-[11px] text-slate-600">
                        Belum diinput: {cekPppoeResult.unregisteredNames.slice(0, 8).join(', ')}
                        {cekPppoeResult.unregisteredNames.length > 8
                          ? ` (+${cekPppoeResult.unregisteredNames.length - 8} lainnya)`
                          : ''}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {renderClickableCustomerCards()}

          {/* SISTEM PPPOE (3 KARTU) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-0.5">
              <div>
                <h3 className="text-xs sm:text-sm font-bold text-emerald-900">
                  Sistem PPPoE
                </h3>
                <p className="text-[10.5px] font-mono text-slate-500">
                  Diperbarui {formatTimeOnlyIndo(activeRouter.lastSyncAt)}
                </p>
              </div>
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void onConnectRouter(activeRouter)}
                aria-label="Refresh Sistem PPPoE"
                className="min-h-[34px] min-w-[34px] rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-emerald-700 flex items-center justify-center cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('Semua');
                  setMonitorSource('pppoe');
                  setPppoePanelOpen(true);
                }}
                className="bg-white hover:bg-slate-50 rounded-xl p-2.5 sm:p-3 border border-slate-200 text-center transition cursor-pointer"
              >
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-1">
                  <KeyRound className="w-4 h-4" />
                </div>
                <p className="text-lg sm:text-xl font-extrabold font-mono tabular-nums text-slate-900 leading-none">
                  {pppoeCounts.total}
                </p>
                <p className="text-[10.5px] sm:text-[11px] font-semibold text-slate-600 mt-1">
                  Daftar Secret
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setStatusFilter('Aktif');
                  setMonitorSource('pppoe');
                  setPppoePanelOpen(true);
                }}
                className="bg-white hover:bg-emerald-50/40 rounded-xl p-2.5 sm:p-3 border border-slate-200 text-center transition cursor-pointer"
              >
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto mb-1">
                  <Users className="w-4 h-4" />
                </div>
                <p className="text-lg sm:text-xl font-extrabold font-mono tabular-nums text-emerald-700 leading-none">
                  {pppoeCounts.aktif}
                </p>
                <p className="text-[10.5px] sm:text-[11px] font-semibold text-slate-600 mt-1">
                  Aktif
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setStatusFilter('Non Aktif');
                  setMonitorSource('pppoe');
                  setPppoePanelOpen(true);
                }}
                className="bg-white hover:bg-slate-50 rounded-xl p-2.5 sm:p-3 border border-slate-200 text-center transition cursor-pointer"
              >
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center mx-auto mb-1">
                  <Users className="w-4 h-4" />
                </div>
                <p className="text-lg sm:text-xl font-extrabold font-mono tabular-nums text-slate-800 leading-none">
                  {pppoeCounts.nonAktif + pppoeCounts.isolir}
                </p>
                <p className="text-[10.5px] sm:text-[11px] font-semibold text-slate-600 mt-1">
                  Tidak Aktif
                </p>
              </button>
            </div>
          </div>

          {/* TRAFFIC & KESEHATAN (4 KARTU) */}
          <div className="space-y-1.5">
            <div className="px-0.5 flex flex-wrap items-baseline justify-between gap-1">
              <h3 className="text-xs sm:text-sm font-bold text-emerald-900">
                Traffic &amp; kesehatan
              </h3>
              <p className="text-[10.5px] font-mono text-slate-500">
                {formatTimeOnlyIndo(activeRouter.lastSyncAt)} ·{' '}
                {autoSyncSeconds > 0
                  ? `auto ${autoSyncSeconds}d`
                  : 'manual'}
              </p>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-200">
                <p className="text-[11px] font-semibold text-slate-500">CPU</p>
                <p className="mt-0.5 text-lg sm:text-xl font-extrabold font-mono tabular-nums text-slate-900">
                  {typeof activeRouter.cpuLoad === 'number'
                    ? `${activeRouter.cpuLoad}%`
                    : '-'}
                </p>
              </div>
              <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-200">
                <p className="text-[11px] font-semibold text-slate-500">RAM terpakai</p>
                <p className="mt-0.5 text-lg sm:text-xl font-extrabold font-mono tabular-nums text-slate-900">
                  {typeof activeRouter.ramPercent === 'number'
                    ? `${activeRouter.ramPercent}%`
                    : '-'}
                </p>
              </div>
              <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-200">
                <p className="text-[11px] font-semibold text-slate-500">Storage terpakai</p>
                <p className="mt-0.5 text-lg sm:text-xl font-extrabold font-mono tabular-nums text-slate-900">
                  {typeof activeRouter.storagePercent === 'number'
                    ? `${activeRouter.storagePercent}%`
                    : '-'}
                </p>
                {activeRouter.freeStorageText && (
                  <p className="text-[10px] text-slate-500 mt-0.5 font-mono truncate">
                    {activeRouter.freeStorageText}
                  </p>
                )}
              </div>
              <div className="bg-white rounded-xl p-2.5 sm:p-3 border border-slate-200">
                <p className="text-[11px] font-semibold text-slate-500">Suhu</p>
                <p className="mt-0.5 text-lg sm:text-xl font-extrabold font-mono tabular-nums text-slate-900">
                  {typeof activeRouter.temperatureC === 'number'
                    ? `${activeRouter.temperatureC}°C`
                    : '-'}
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
                  {typeof activeRouter.temperatureC === 'number'
                    ? `CPU ${activeRouter.temperatureC}°C`
                    : 'Sensor N/A'}
                </p>
              </div>
            </div>
          </div>

          {/* TRAFFIC ISP (SESUAI GAMBAR 4) */}
          <div className="bg-white rounded-xl p-3 sm:p-4 border border-slate-200 space-y-2.5">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">Traffic ISP</h3>
              <p className="text-xs text-slate-500">
                Kecepatan saat ini di interface ISP
                {activeRouter.ispInterfaceName ? ` (${activeRouter.ispInterfaceName})` : ''}
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4">
              <p className="text-xs font-medium text-slate-500">
                Semua pelanggan · {pppoeCounts.aktif} sesi
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2">
                <span className="inline-flex items-center gap-1.5 text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-slate-900">
                  <span className="w-2.5 h-1 rounded-full bg-blue-600" />
                  <ArrowDown className="w-4 h-4 text-blue-600" />
                  {formatMbps(activeRouter.ispDownloadMbps)}
                </span>
                <span className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold font-mono tabular-nums text-slate-800">
                  <span className="w-2.5 h-1 rounded-full bg-orange-600" />
                  <ArrowUp className="w-3.5 h-3.5 text-orange-600" />
                  {formatMbps(activeRouter.ispUploadMbps)}
                </span>
              </div>
            </div>
          </div>

          {/* GRAFIK TRAFFIC ISP (SESUAI GAMBAR 4) */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Grafik traffic ISP
            </h3>

            <div className="grid grid-cols-4 gap-2">
              {(
                [
                  { id: '6h', label: '6 jam' },
                  { id: '24h', label: '24 jam' },
                  { id: '3d', label: '3 hari' },
                  { id: '7d', label: '7 hari' },
                ] as { id: TrafficWindow; label: string }[]
              ).map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setTrafficWindow(w.id)}
                  className={`min-h-[38px] rounded-xl text-xs font-bold border transition cursor-pointer ${
                    trafficWindow === w.id
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-4 text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <span className="w-3 h-1 rounded-full bg-blue-600" />
                Unduh
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <span className="w-3 h-1 rounded-full bg-orange-600" />
                Unggah
              </span>
            </div>

            {chartData.length < 2 ? (
              <p className="py-6 text-xs text-slate-500 text-center bg-slate-50 rounded-xl border border-slate-100 px-4">
                Belum cukup riwayat titik grafik. Aktifkan Auto-Sync atau tekan Refresh beberapa kali agar grafik traffic ISP tampil otomatis.
              </p>
            ) : (
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="time" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} unit="M" />
                    <Tooltip
                      formatter={(val: unknown, name: unknown) => [
                        `${Number(val).toFixed(2)} Mbps`,
                        name === 'download' ? 'Unduh' : 'Unggah',
                      ]}
                    />
                    <Area
                      type="monotone"
                      dataKey="download"
                      stroke="#2563eb"
                      fill="#dbeafe"
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="upload"
                      stroke="#ea580c"
                      fill="#ffedd5"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* PEMAKAIAN TERBESAR (SESUAI GAMBAR 4 & 5) */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Pemakaian terbesar
                </h3>
                <p className="text-xs text-slate-500">Sejak sesi tersambung</p>
              </div>

              <div className="inline-flex rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
                <button
                  type="button"
                  onClick={() => setTopUsageUnit('gb')}
                  className={`min-h-[36px] px-3.5 text-xs font-bold cursor-pointer ${
                    topUsageUnit === 'gb'
                      ? 'bg-emerald-100 text-emerald-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  GB
                </button>
                <button
                  type="button"
                  onClick={() => setTopUsageUnit('mbps')}
                  className={`min-h-[36px] px-3.5 text-xs font-bold cursor-pointer ${
                    topUsageUnit === 'mbps'
                      ? 'bg-emerald-100 text-emerald-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Mbps
                </button>
              </div>
            </div>

            {topUsageSecrets.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Belum ada data pemakaian PPPoE tersinkron.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {topUsageSecrets.map((sec, idx) => (
                  <div key={sec.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">
                        <span className="font-mono text-slate-400 mr-2">{idx + 1}.</span>
                        {sec.name}
                      </p>
                      <p className="text-xs font-mono text-slate-500 mt-0.5 pl-6">
                        {topUsageUnit === 'gb'
                          ? `↓ ${formatTrafficShort(sec.downloadBytes)} · ↑ ${formatTrafficShort(
                              sec.uploadBytes
                            )}`
                          : `↓ ${formatMbps(sec.downloadMbps)} · ↑ ${formatMbps(
                              sec.uploadMbps
                            )}`}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums text-sm font-bold text-slate-900 shrink-0">
                      {topUsageUnit === 'gb'
                        ? formatTrafficShort(sec.totalBytes)
                        : formatMbps((sec.downloadMbps || 0) + (sec.uploadMbps || 0))}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* PORT & INTERFACE ACCORDION (SESUAI GAMBAR 5) */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <button
              type="button"
              onClick={() => setPortsExpanded((v) => !v)}
              className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-50/70 transition"
            >
              <div className="flex items-center gap-3">
                <Network className="w-5 h-5 text-emerald-700 shrink-0" />
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900">
                    Port & interface
                  </h3>
                  <p className="text-xs text-slate-500 font-mono">
                    {connectedPortsCount} dari {interfacesList.length} tersambung
                  </p>
                </div>
              </div>
              <ChevronDown
                className={`w-5 h-5 text-slate-500 transition-transform ${
                  portsExpanded ? 'rotate-180' : ''
                }`}
              />
            </button>

            {portsExpanded && (
              <div className="border-t border-slate-100 divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {interfacesList.length === 0 ? (
                  <p className="p-5 text-center text-xs text-slate-500">
                    Tidak ada data interface. Tekan Refresh untuk memuat interface router.
                  </p>
                ) : (
                  interfacesList.map((iface) => (
                    <div
                      key={iface.name}
                      className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              iface.disabled
                                ? 'bg-slate-300'
                                : iface.running
                                ? 'bg-emerald-500'
                                : 'bg-amber-400'
                            }`}
                          />
                          <span className="font-bold text-slate-900 truncate">
                            {iface.name}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            ({iface.type})
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 pl-4 mt-0.5">
                          ↓ {formatTrafficShort(iface.rxBytes)} · ↑ {formatTrafficShort(iface.txBytes)}
                        </p>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-semibold shrink-0 ${
                          iface.disabled
                            ? 'text-slate-400'
                            : iface.running
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {iface.disabled
                          ? 'Disabled'
                          : iface.running
                          ? `${formatMbps(iface.rxMbps)} / ${formatMbps(iface.txMbps)}`
                          : 'No Link'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* PING DARI ROUTER (SESUAI GAMBAR 5) */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                Ping dari router
              </h3>
              <p className="text-xs text-slate-500">
                Cek jalur ke internet atau ke alamat pelanggan
              </p>
            </div>

            <form onSubmit={(e) => void handleRunPing(e)} className="flex gap-2">
              <input
                type="text"
                required
                value={pingTarget}
                onChange={(e) => setPingTarget(e.target.value)}
                placeholder="8.8.8.8"
                className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
              />
              <button
                type="submit"
                disabled={pingLoading}
                className="min-h-[44px] px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {pingLoading ? 'Ping...' : 'Ping'}
              </button>
            </form>

            {pingError && (
              <p className="text-xs text-red-600 font-medium">{pingError}</p>
            )}

            {pingResults && (
              <div className="bg-slate-950 text-emerald-300 rounded-xl p-3 font-mono text-xs space-y-1 overflow-x-auto">
                {pingResults.map((row) => (
                  <div key={row.seq} className="flex items-center justify-between gap-4">
                    <span>
                      seq={row.seq} host={row.host}
                      {row.size ? ` size=${row.size}` : ''}
                      {row.ttl ? ` ttl=${row.ttl}` : ''}
                    </span>
                    <span className={row.status ? 'text-amber-300' : 'text-emerald-300'}>
                      {row.time ? `time=${row.time}` : row.status || 'timeout'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* LOG ROUTER (SESUAI GAMBAR 5) */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Log router
                </h3>
                <p className="text-xs text-slate-500">
                  100 baris terakhir, terbaru di atas
                </p>
              </div>
              <Terminal className="w-4 h-4 text-slate-400" />
            </div>

            <button
              type="button"
              disabled={logsLoading}
              onClick={() => void handleFetchLogs()}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 hover:bg-slate-50 text-emerald-800 font-bold text-xs sm:text-sm transition cursor-pointer"
            >
              {logsLoading
                ? 'Memuat log router...'
                : logsOpen && routerLogs.length > 0
                ? 'Sembunyikan log'
                : 'Tampilkan log'}
            </button>

            {logsError && <p className="text-xs text-red-600 font-medium">{logsError}</p>}

            {logsOpen && routerLogs.length > 0 && (
              <div className="bg-slate-950 text-slate-100 rounded-xl p-3 max-h-80 overflow-y-auto divide-y divide-slate-800 font-mono text-[11px]">
                {routerLogs.map((l) => (
                  <div key={l.id} className="py-1.5 space-y-0.5">
                    <div className="flex items-center justify-between text-slate-400">
                      <span>{l.time}</span>
                      <span className="text-emerald-400">{l.topics}</span>
                    </div>
                    <p className="text-slate-100 break-words">{l.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* PANEL DAFTAR PPPoE & NOTIFIKASI STATUS */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <button
              type="button"
              onClick={() => setPppoePanelOpen((v) => !v)}
              className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Activity className="w-5 h-5 text-emerald-700 shrink-0" />
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900">
                    Detail Secret PPPoE & Kontrol Status
                  </h3>
                  <p className="text-xs text-slate-500">
                    {syncedSecrets.length} secret · Diurutkan sesuai Remote Address · Notifikasi ({notifications.length})
                  </p>
                </div>
              </div>
              <ChevronDown
                className={`w-5 h-5 text-slate-500 transition-transform ${
                  pppoePanelOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {pppoePanelOpen && (
              <div className="border-t border-slate-100 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setMonitorSource('pppoe')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                        monitorSource === 'pppoe'
                          ? 'bg-emerald-800 text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      PPPoE MikroTik ({syncedSecrets.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setMonitorSource('customers')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                        monitorSource === 'customers'
                          ? 'bg-emerald-800 text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      Pelanggan Tagihan ({customers.length})
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
                      {(['Semua', 'Aktif', 'Non Aktif', 'Isolir'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setStatusFilter(st)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                            statusFilter === st
                              ? 'bg-emerald-800 text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                    {onNavigateToCustomers && (
                      <button
                        type="button"
                        onClick={() => onNavigateToCustomers(statusFilter)}
                        className="min-h-[34px] px-3 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        Buka di Pelanggan
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={pppoeSearch}
                    onChange={(e) => setPppoeSearch(e.target.value)}
                    placeholder="Cari username PPPoE / IP / pelanggan..."
                    className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
                  />
                </div>

                {monitorSource === 'pppoe' ? (
                  <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
                    {filteredSecrets.map((sec) => {
                      const st = getSecretStatus(sec);
                      const dlBytes = sec.downloadBytes ?? 0;
                      const ulBytes = sec.uploadBytes ?? 0;
                      const totBytes = sec.totalBytes ?? dlBytes + ulBytes;

                      return (
                        <div key={sec.id} className="py-3.5 space-y-2.5">
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-sm text-slate-900 truncate">
                                  {sec.name}
                                </span>
                                <span
                                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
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
                              <p className="text-xs text-slate-600 font-mono">
                                Profile: {sec.profile || '-'}
                                {sec.remoteAddress || sec.address
                                  ? ` · IP ${sec.remoteAddress || sec.address}`
                                  : ''}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {onOpenRemoteOnt && (sec.remoteAddress || sec.address) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenRemoteOnt({
                                      name: sec.name,
                                      host: (sec.remoteAddress || sec.address || '').split('/')[0],
                                      pppoeUsername: sec.name,
                                      routerId: activeRouter.id,
                                    })
                                  }
                                  className="min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-cyan-200 bg-cyan-50 hover:bg-cyan-100 text-cyan-800 inline-flex items-center gap-1 transition cursor-pointer"
                                >
                                  <Globe className="w-3 h-3" />
                                  Remote ONT
                                </button>
                              )}
                              {(['Aktif', 'Non Aktif', 'Isolir'] as MikrotikCustomerStatus[]).map(
                                (target) => (
                                  <button
                                    key={target}
                                    type="button"
                                    disabled={st === target}
                                    onClick={() =>
                                      onChangeSecretStatus(activeRouter, sec.name, target)
                                    }
                                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer disabled:opacity-40 ${
                                      target === 'Aktif'
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        : target === 'Isolir'
                                        ? 'bg-red-50 text-red-700 border-red-200'
                                        : 'bg-slate-100 text-slate-700 border-slate-200'
                                    }`}
                                  >
                                    {target}
                                  </button>
                                )
                              )}
                            </div>
                          </div>

                          <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 text-xs font-mono text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                            <span>Up: {formatMikrotikUptime(sec.uptime)}</span>
                            <span>Download: {formatTrafficBytes(dlBytes)}</span>
                            <span>Upload: {formatTrafficBytes(ulBytes)}</span>
                            <span>Total: {formatTrafficBytes(totBytes)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
                    {filteredCustomers.map((c) => {
                      const st = c.mikrotikStatus ?? 'Aktif';
                      const matchedSec = syncedSecrets.find(
                        (s) =>
                          s.name.toLowerCase() === (c.pppoeUsername || c.id).toLowerCase()
                      );
                      const dlBytes = matchedSec?.downloadBytes ?? c.usageDownloadBytes ?? 0;
                      const ulBytes = matchedSec?.uploadBytes ?? c.usageUploadBytes ?? 0;
                      const totBytes =
                        matchedSec?.totalBytes ?? c.usageTotalBytes ?? dlBytes + ulBytes;
                      return (
                        <div key={c.id} className="py-3 space-y-2">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div>
                              <p className="font-bold text-sm text-slate-900">{c.name}</p>
                              <p className="text-xs font-mono text-slate-500">
                                PPPoE: {c.pppoeUsername || c.id}
                                {c.lastIpAddress || matchedSec?.remoteAddress
                                  ? ` · IP ${c.lastIpAddress || matchedSec?.remoteAddress}`
                                  : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {(['Aktif', 'Non Aktif', 'Isolir'] as MikrotikCustomerStatus[]).map(
                                (target) => (
                                  <button
                                    key={target}
                                    type="button"
                                    disabled={st === target}
                                    onClick={() => onChangeCustomerStatus(c, target)}
                                    className="min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-200 bg-slate-50 disabled:opacity-40 cursor-pointer"
                                  >
                                    {target}
                                  </button>
                                )
                              )}
                            </div>
                          </div>
                          <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-1.5 text-[11px] font-mono text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                            <span>Unduh: {formatTrafficBytes(dlBytes)}</span>
                            <span>Unggah: {formatTrafficBytes(ulBytes)}</span>
                            <span className="font-semibold text-slate-800">
                              Total: {formatTrafficBytes(totBytes)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {notifications.length > 0 && (
                  <div className="pt-3 border-t border-slate-200">
                    <p className="text-xs font-bold text-slate-700 mb-2">
                      Riwayat Notifikasi Perubahan Status Terbaru
                    </p>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {notifications.slice(0, 15).map((ev) => (
                        <div
                          key={ev.id}
                          className="text-xs flex items-center justify-between gap-2 bg-slate-50 px-3 py-2 rounded-xl"
                        >
                          <span className="truncate">
                            <strong>{ev.customerName}</strong> →{' '}
                            <span
                              className={
                                ev.newStatus === 'Aktif'
                                  ? 'text-emerald-700 font-semibold'
                                  : ev.newStatus === 'Isolir'
                                  ? 'text-red-700 font-semibold'
                                  : 'text-amber-700 font-semibold'
                              }
                            >
                              {ev.newStatus}
                            </span>
                          </span>
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">
                            {formatDateTimeIndo(ev.timestamp)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ==================== MODAL: LOGIN TO MY ROUTEROS (SESUAI GAMBAR 1) ==================== */}
      {isAccessModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-4">
          <div className="bg-[#f1f3f1] rounded-3xl w-full max-w-md border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-6 pt-5 pb-3 flex items-center justify-between">
              <h3 className="text-xl font-bold text-emerald-800 tracking-tight">
                Login To My RouterOS
              </h3>
              <button
                type="button"
                onClick={() => setIsAccessModalOpen(false)}
                aria-label="Tutup modal MikroTik"
                className="min-h-[38px] min-w-[38px] rounded-full bg-white text-slate-500 hover:text-slate-900 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleLoginAndSave(e)}
              className="px-6 pb-6 space-y-3.5 overflow-y-auto"
            >
              {/* Soft green notice box */}
              <div className="bg-emerald-50 border border-emerald-200/70 rounded-2xl p-3.5 text-xs text-slate-700 space-y-1.5 leading-relaxed">
                <p>• Gunakan IP publik murni, atau VPN Remote untuk sinkron</p>
                <p>• Pastikan Port API di MikroTik dalam keadaan ENABLE</p>
                <p>• Kredensial &amp; sesi tersimpan permanen di cloud setelah Login dan Simpan</p>
              </div>

              {modalError && (
                <div className="bg-red-50 border border-red-200 rounded-2xl p-3 text-xs text-red-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{modalError}</span>
                </div>
              )}

              {/* Jenis koneksi */}
              <div className="bg-white rounded-2xl border border-slate-200 px-4 py-2.5">
                <label className="block text-[11px] font-medium text-slate-500 mb-0.5">
                  Jenis koneksi
                </label>
                <select
                  value={connectionLabel}
                  onChange={(e) => setConnectionLabel(e.target.value)}
                  className="w-full bg-transparent text-sm font-medium text-slate-900 outline-none cursor-pointer"
                >
                  {CONNECTION_TYPES.map((ct) => (
                    <option key={ct.label} value={ct.label}>
                      {ct.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* IP Address RouterOS */}
              <div className="bg-white rounded-2xl border border-slate-200 px-4 py-2.5">
                <label className="block text-[11px] font-medium text-slate-500 mb-0.5">
                  IP Address RouterOS
                </label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="id-25.hostddns.us:16638"
                  className="w-full bg-transparent text-sm font-mono text-slate-900 placeholder:text-slate-400 outline-none"
                />
              </div>

              {/* User MikroTik */}
              <div className="bg-white rounded-2xl border border-slate-200 px-4 py-2.5">
                <label className="block text-[11px] font-medium text-slate-500 mb-0.5">
                  User MikroTik
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="user/admin"
                  className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                />
              </div>

              {/* Password MikroTik */}
              <div className="bg-white rounded-2xl border border-slate-200 px-4 py-2.5 relative">
                <label className="block text-[11px] font-medium text-slate-500 mb-0.5">
                  Password MikroTik
                </label>
                <input
                  type={showPass ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••"
                  className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 outline-none pr-8"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {/* Nama Router */}
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2 bg-white rounded-2xl border border-slate-200 px-4 py-2.5">
                  <label className="block text-[11px] font-medium text-slate-500 mb-0.5">
                    Nama Router
                  </label>
                  <input
                    type="text"
                    value={routerName}
                    onChange={(e) => setRouterName(e.target.value)}
                    placeholder="Rb5009ug+sin"
                    className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                  />
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 px-3 py-2.5">
                  <label className="block text-[11px] font-medium text-slate-500 mb-0.5">
                    Profile Isolir
                  </label>
                  <input
                    type="text"
                    value={isolirProfile}
                    onChange={(e) => setIsolirProfile(e.target.value)}
                    placeholder="isolir"
                    className="w-full bg-transparent text-sm font-mono text-slate-900 outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => void handleLoginOnly()}
                  className="min-h-[42px] px-5 rounded-full bg-white hover:bg-slate-50 border border-slate-300 text-emerald-800 font-bold text-xs tracking-wide transition cursor-pointer disabled:opacity-50"
                >
                  LOGIN SAJA
                </button>
              </div>

              <button
                type="submit"
                disabled={isSyncing}
                className="w-full min-h-[48px] rounded-full bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold text-sm tracking-wide inline-flex items-center justify-center gap-2 transition cursor-pointer"
              >
                {isSyncing && <RefreshCw className="w-4 h-4 animate-spin" />}
                LOGIN DAN SIMPAN
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL PASANG OTOMATIS KE ROUTER ==================== */}
      {autoInstallOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-2xl w-full max-w-md border border-slate-200 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HardDrive className="w-5 h-5 text-emerald-700" />
                <h3 className="font-bold text-base text-slate-900">
                  Pasang Otomatis ke Router
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAutoInstallOpen(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Jalankan perintah berikut di Terminal Winbox MikroTik untuk mengaktifkan Port API non-default agar aman dan siap disinkronkan:
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Port API Kustom
              </label>
              <input
                type="number"
                value={customApiPort}
                onChange={(e) => setCustomApiPort(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
              />
            </div>

            <pre className="bg-slate-950 text-emerald-300 rounded-xl p-3.5 text-xs font-mono overflow-x-auto">
              {routerCliScript}
            </pre>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(routerCliScript);
                  onShowToast('Script MikroTik disalin ke clipboard');
                }}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-4 h-4" />
                Salin Script
              </button>
              <button
                type="button"
                onClick={() => {
                  setAutoInstallOpen(false);
                  openAddModal();
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white font-semibold text-xs cursor-pointer"
              >
                Lanjut Login Router
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== OPTION SHEET ("Tap tahan untuk opsi") ==================== */}
      {optionRouter && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm border border-slate-200 shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h4 className="font-bold text-sm text-slate-900">{optionRouter.name}</h4>
                <p className="text-xs font-mono text-slate-500">
                  {optionRouter.host}:{optionRouter.port}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOptionRouter(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-2 space-y-1 text-sm">
              <button
                type="button"
                onClick={() => {
                  const r = optionRouter;
                  setOptionRouter(null);
                  setSelectedRouterId(r.id);
                  setViewMode('detail');
                  void onConnectRouter(r);
                }}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-left font-semibold text-emerald-800 hover:bg-emerald-50 flex items-center gap-2.5 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Hubungkan & Buka Monitoring
              </button>
              <button
                type="button"
                onClick={() => {
                  const r = optionRouter;
                  setOptionRouter(null);
                  openEditModal(r);
                }}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-left font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-2.5 cursor-pointer"
              >
                <Edit2 className="w-4 h-4" />
                Edit Akses MikroTik
              </button>
              <button
                type="button"
                onClick={() => {
                  const r = optionRouter;
                  setOptionRouter(null);
                  onDeleteRouter(r);
                }}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-left font-semibold text-red-700 hover:bg-red-50 flex items-center gap-2.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                Hapus Router
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

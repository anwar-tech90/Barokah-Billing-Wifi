import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Edit2,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  Layers,
  Lock,
  Network,
  Plus,
  RefreshCw,
  RotateCcw,
  Router,
  Search,
  Server,
  ShieldCheck,
  Thermometer,
  Timer,
  Trash2,
  Wifi,
  WifiOff,
  X,
  ZapOff,
} from 'lucide-react';
import type {
  MikrotikRouter,
  OltAccessType,
  OltConnectionMode,
  OltDevice,
  OltOntRecord,
  OltVendor,
  OltVpnType,
} from '../types/billing';
import {
  formatDateTimeIndo,
  formatOfflineDuration,
  formatShortDateIndo,
  formatTimeOnlyIndo,
  resolveOfflineReasonLabel,
} from '../utils/billing';

interface OltViewProps {
  authToken: string;
  oltDevices: OltDevice[];
  routers: MikrotikRouter[];
  syncingOltId: string | null;
  backgroundSyncingOltId?: string | null;
  onSyncOltDevice: (device: OltDevice) => Promise<void>;
  onSaveOltDevice: (device: OltDevice, isEdit: boolean) => void;
  onUpdateOltDevice: (device: OltDevice) => void;
  onDeleteOltDevice: (device: OltDevice) => void;
  onShowToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

const OLT_VENDORS: { id: OltVendor; label: string; tip: string }[] = [
  { id: 'hsgq', label: 'HSGQ EPON / GPON', tip: 'HTTP Web/JSON (Port 80 / port forward VPN) atau Telnet CLI (23)' },
  { id: 'zte', label: 'ZTE (C300 / C320)', tip: 'Disarankan Telnet CLI (Port 23) atau gateway HTTP' },
  { id: 'huawei', label: 'Huawei (MA5600 / MA5800)', tip: 'Disarankan Telnet CLI (Port 23)' },
  { id: 'vsol', label: 'VSOL EPON / GPON', tip: 'HTTP Web/JSON (Port 80) atau Telnet CLI (Port 23)' },
  { id: 'hioso', label: 'HiOSO EPON', tip: 'HTTP Web (Port 80) atau Telnet CLI (Port 23)' },
  { id: 'cdata', label: 'C-Data', tip: 'HTTP Web/JSON (Port 80) atau Telnet CLI (Port 23)' },
  { id: 'generic', label: 'Lainnya / API JSON', tip: 'HTTP/HTTPS JSON API atau Telnet CLI' },
];

const OLT_MODES: { id: OltConnectionMode; label: string; defaultPort: number }[] = [
  { id: 'http', label: 'HTTP Web / JSON API', defaultPort: 80 },
  { id: 'https', label: 'HTTPS Web / JSON API', defaultPort: 443 },
  { id: 'telnet', label: 'Telnet CLI (Port 23)', defaultPort: 23 },
];

const VPN_TYPES: { id: OltVpnType; label: string }[] = [
  { id: 'hostddns', label: 'HostDDNS / VPN Port Forward' },
  { id: 'l2tp', label: 'L2TP / IPSec VPN' },
  { id: 'pptp', label: 'PPTP VPN Tunnel' },
  { id: 'wireguard', label: 'WireGuard VPN' },
  { id: 'sstp', label: 'SSTP VPN' },
  { id: 'openvpn', label: 'OpenVPN Tunnel' },
];

const AUTO_SYNC_OPTIONS: { value: number; label: string; shortLabel: string }[] = [
  { value: 0, label: 'Manual (Klik Sync OLT)', shortLabel: 'Sync: Manual' },
  { value: 5, label: 'Otomatis tiap 5 detik', shortLabel: 'Auto: 5 detik' },
  { value: 10, label: 'Otomatis tiap 10 detik', shortLabel: 'Auto: 10 detik' },
  { value: 30, label: 'Otomatis tiap 30 detik', shortLabel: 'Auto: 30 detik' },
  { value: 60, label: 'Otomatis tiap 1 menit', shortLabel: 'Auto: 1 menit' },
  { value: 300, label: 'Otomatis tiap 5 menit', shortLabel: 'Auto: 5 menit' },
  { value: 600, label: 'Otomatis tiap 10 menit', shortLabel: 'Auto: 10 menit' },
];

type OntFilterCategory = 'Semua' | 'Aktif' | 'Warning' | 'Tidak Aktif';

function classifyOntStatus(ont: OltOntRecord): 'Aktif' | 'Warning' | 'Tidak Aktif' {
  if (ont.status !== 'Aktif') return 'Tidak Aktif';
  if (typeof ont.rxPowerDbm === 'number' && !Number.isNaN(ont.rxPowerDbm) && ont.rxPowerDbm < -25) {
    return 'Warning';
  }
  return 'Aktif';
}

function getRxQualityBadge(rx?: number | null): { label: string; statusText: string; cls: string } {
  if (typeof rx !== 'number' || Number.isNaN(rx)) {
    return {
      label: '-',
      statusText: 'Belum terbaca',
      cls: 'text-slate-600 bg-slate-100 border-slate-200',
    };
  }
  if (rx >= -25) {
    return {
      label: `${rx.toFixed(2)} dBm`,
      statusText: 'Normal',
      cls: 'text-emerald-800 bg-emerald-50 border-emerald-200',
    };
  }
  if (rx >= -27.99) {
    return {
      label: `${rx.toFixed(2)} dBm`,
      statusText: 'Warning',
      cls: 'text-amber-800 bg-amber-50 border-amber-200',
    };
  }
  return {
    label: `${rx.toFixed(2)} dBm`,
    statusText: 'Kritis',
    cls: 'text-red-800 bg-red-50 border-red-200',
  };
}

function formatDistance(meters?: number | null): string {
  if (typeof meters !== 'number' || Number.isNaN(meters) || meters < 0) return '-';
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km (${meters} m)`;
  return `${meters} m`;
}

function getAccessBadgeLabel(olt: OltDevice): string {
  if (olt.accessType === 'vpn-mikrotik') return 'Via VPN MikroTik';
  if (olt.accessType === 'vpn-remote') {
    const vpnLabel = VPN_TYPES.find((v) => v.id === olt.vpnType)?.id.toUpperCase() || 'VPN';
    return `VPN (${vpnLabel})`;
  }
  return 'IP Publik';
}

function getAutoSyncShortLabel(seconds?: number): string {
  const found = AUTO_SYNC_OPTIONS.find((opt) => opt.value === (seconds ?? 0));
  return found ? found.shortLabel : `Auto: ${seconds}d`;
}

function extractRouterWanHost(router: MikrotikRouter): string {
  const raw = String(router.host || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const parts = raw.split(':');
  return parts[0] || raw;
}

export function OltView({
  authToken,
  oltDevices,
  routers,
  syncingOltId,
  backgroundSyncingOltId = null,
  onSyncOltDevice,
  onSaveOltDevice,
  onUpdateOltDevice,
  onDeleteOltDevice,
  onShowToast,
}: OltViewProps) {
  const [selectedOltId, setSelectedOltId] = useState<string>(() => oltDevices[0]?.id ?? '');
  const [viewMode, setViewMode] = useState<'list' | 'detail'>(() =>
    oltDevices.length > 0 ? 'detail' : 'list'
  );
  const [ontBusyId, setOntBusyId] = useState<string | null>(null);
  const [creatingVpnForward, setCreatingVpnForward] = useState(false);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOlt, setEditingOlt] = useState<OltDevice | null>(null);
  const [showGuide, setShowGuide] = useState(true);
  const [name, setName] = useState('');
  const [vendor, setVendor] = useState<OltVendor>('hsgq');
  const [mode, setMode] = useState<OltConnectionMode>('http');
  const [accessType, setAccessType] = useState<OltAccessType>('vpn-remote');
  const [vpnType, setVpnType] = useState<OltVpnType>('hostddns');
  const [vpnRouterId, setVpnRouterId] = useState('');
  const [localHost, setLocalHost] = useState('');
  const [localPort, setLocalPort] = useState('80');
  const [wanForwardPort, setWanForwardPort] = useState('18411');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('80');
  const [autoSyncSeconds, setAutoSyncSeconds] = useState(0);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [notes, setNotes] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    text: string;
    detail?: string;
  } | null>(null);

  // Filter ONT & Reboot confirm
  const [ontSearch, setOntSearch] = useState('');
  const [ontStatusFilter, setOntStatusFilter] = useState<OntFilterCategory>('Semua');
  const [confirmRebootOnt, setConfirmRebootOnt] = useState<OltOntRecord | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeOlt = useMemo(() => {
    return oltDevices.find((o) => o.id === selectedOltId) || oltDevices[0] || null;
  }, [oltDevices, selectedOltId]);

  const selectedVendorInfo = useMemo(
    () => OLT_VENDORS.find((v) => v.id === vendor),
    [vendor]
  );

  const selectedVpnRouter = useMemo(
    () => routers.find((r) => r.id === vpnRouterId) || routers[0] || null,
    [routers, vpnRouterId]
  );

  const openAddModal = () => {
    setEditingOlt(null);
    setShowGuide(true);
    setName('');
    setVendor('hsgq');
    setMode('http');
    setAccessType('vpn-remote');
    setVpnType('hostddns');
    setVpnRouterId(routers[0]?.id || '');
    setLocalHost('');
    setLocalPort('80');
    setWanForwardPort(String(18411 + (oltDevices.length % 50)));
    setHost('');
    setPort('80');
    setAutoSyncSeconds(600);
    setUsername('root');
    setPassword('');
    setNotes('');
    setShowPass(false);
    setTestResult(null);
    setModalOpen(true);
  };

  const openEditModal = (o: OltDevice) => {
    setEditingOlt(o);
    setShowGuide(false);
    setName(o.name);
    setVendor(o.vendor);
    setMode(o.mode);
    setAccessType(o.accessType || 'vpn-remote');
    setVpnType(o.vpnType || 'hostddns');
    setVpnRouterId(o.vpnRouterId || routers[0]?.id || '');
    setLocalHost(o.localHost || '');
    setLocalPort(String(o.localPort || (o.mode === 'https' ? 443 : o.mode === 'telnet' ? 23 : 80)));
    setWanForwardPort(String(o.wanForwardPort || o.port || 18411));
    setHost(o.host);
    setPort(String(o.port));
    setAutoSyncSeconds(o.autoSyncSeconds ?? 0);
    setUsername(o.username);
    setPassword('');
    setNotes(o.notes || '');
    setShowPass(false);
    setTestResult(null);
    setModalOpen(true);
  };

  const handleHostChange = (val: string) => {
    const trimmed = val.trim();
    if (/^https:\/\//i.test(trimmed)) {
      setMode('https');
    } else if (/^http:\/\//i.test(trimmed) && mode === 'telnet') {
      setMode('http');
    }
    const cleaned = trimmed.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    const match = cleaned.match(/^([^:]+):(\d+)$/);
    if (match) {
      setHost(match[1]);
      setPort(match[2]);
    } else if (/^https?:\/\//i.test(trimmed)) {
      setHost(cleaned);
    } else {
      setHost(val);
    }
    setTestResult(null);
  };

  const handleCreateVpnForward = async () => {
    if (!selectedVpnRouter) {
      onShowToast('Belum ada router MikroTik terhubung di menu MikroTik.', 'error');
      return;
    }
    const cleanLocalIp = localHost.trim().split('/')[0];
    if (!cleanLocalIp) {
      onShowToast('Masukkan IP LAN lokal OLT terlebih dahulu (mis. 192.168.10.2).', 'error');
      return;
    }
    const numericWanPort = Number(wanForwardPort);
    const numericLocalPort =
      Number(localPort) || (mode === 'https' ? 443 : mode === 'telnet' ? 23 : 80);
    if (!Number.isInteger(numericWanPort) || numericWanPort < 1024 || numericWanPort > 65535) {
      onShowToast('Port Forward WAN harus antara 1024–65535.', 'error');
      return;
    }

    setCreatingVpnForward(true);
    try {
      const res = await fetch('/api/olt/vpn-forward', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          router: selectedVpnRouter,
          wanPort: numericWanPort,
          oltIp: cleanLocalIp,
          oltPort: numericLocalPort,
          oltLabel: name.trim() || cleanLocalIp,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        wanHost?: string;
        wanPort?: number;
      };
      if (!res.ok || !json.ok) {
        onShowToast(json.error || 'Gagal membuat aturan Port Forward VPN di MikroTik.', 'error');
        return;
      }
      const nextHost = json.wanHost || extractRouterWanHost(selectedVpnRouter);
      const nextPort = String(json.wanPort || numericWanPort);
      setHost(nextHost);
      setPort(nextPort);
      onShowToast(
        `Port Forward VPN dibuat di ${selectedVpnRouter.name}: ${nextHost}:${nextPort} → ${cleanLocalIp}:${numericLocalPort}`
      );
    } catch {
      onShowToast('Gagal menghubungi backend untuk membuat Port Forward MikroTik.', 'error');
    } finally {
      setCreatingVpnForward(false);
    }
  };

  const buildModalOltPayload = (): OltDevice | null => {
    const rawTrimmed = host.trim();
    const resolvedMode: OltConnectionMode = /^https:\/\//i.test(rawTrimmed)
      ? 'https'
      : /^http:\/\//i.test(rawTrimmed) && mode === 'telnet'
      ? 'http'
      : mode;
    const rawClean = rawTrimmed.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    const hostPortMatch = rawClean.match(/^([^:]+):(\d+)$/);
    let cleanHost = hostPortMatch ? hostPortMatch[1] : rawClean;
    let parsedPort =
      Number(port) ||
      (hostPortMatch ? Number(hostPortMatch[2]) : 0) ||
      (resolvedMode === 'https' ? 443 : resolvedMode === 'telnet' ? 23 : 80);

    if (accessType === 'vpn-mikrotik' && !cleanHost && selectedVpnRouter) {
      cleanHost = extractRouterWanHost(selectedVpnRouter);
      if (Number(wanForwardPort) > 0) {
        parsedPort = Number(wanForwardPort);
      }
    }

    if (!cleanHost || !username.trim()) {
      return null;
    }

    const effectivePassword = password.length > 0 ? password : editingOlt?.password || '';

    return {
      ...(editingOlt || {}),
      id: editingOlt ? editingOlt.id : `OLT-${Date.now()}`,
      name: name.trim() || editingOlt?.name || cleanHost,
      vendor,
      host: cleanHost,
      port: parsedPort,
      mode: resolvedMode,
      accessType,
      vpnType: accessType === 'vpn-remote' ? vpnType : undefined,
      vpnRouterId: accessType === 'vpn-mikrotik' ? selectedVpnRouter?.id : undefined,
      localHost: accessType === 'vpn-mikrotik' ? localHost.trim() || undefined : undefined,
      localPort:
        accessType === 'vpn-mikrotik'
          ? Number(localPort) || (resolvedMode === 'https' ? 443 : resolvedMode === 'telnet' ? 23 : 80)
          : undefined,
      wanForwardPort:
        accessType === 'vpn-mikrotik' && Number(wanForwardPort) > 0
          ? Number(wanForwardPort)
          : undefined,
      autoSyncSeconds: Math.max(0, Number(autoSyncSeconds) || 0),
      notes: notes.trim() || undefined,
      username: username.trim(),
      password: effectivePassword,
      keepPassword: true,
      lastSyncStatus: editingOlt?.lastSyncStatus ?? 'idle',
    };
  };

  const handleTestConnection = async () => {
    const payload = buildModalOltPayload();
    if (!payload) {
      onShowToast('Host/URL OLT dan Username wajib diisi sebelum tes koneksi.', 'error');
      return;
    }
    setTestingConn(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/olt/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ olt: payload }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
        model?: string;
        uptime?: string;
        latencyMs?: number;
        diagnostics?: { rawError?: string; httpStatus?: number | null };
      };
      if (!res.ok || !json.ok) {
        const errMsg = json.error || `Gagal login ke OLT (HTTP ${res.status}).`;
        setTestResult({
          ok: false,
          text: errMsg,
          detail: json.diagnostics?.rawError && json.diagnostics.rawError !== errMsg ? json.diagnostics.rawError : undefined,
        });
        return;
      }
      setTestResult({
        ok: true,
        text: json.message || `Berhasil terhubung ke ${payload.host}:${payload.port}.`,
        detail: json.uptime ? `Model: ${json.model || payload.vendor.toUpperCase()} · ${json.uptime}` : undefined,
      });
    } catch {
      setTestResult({
        ok: false,
        text: 'Gagal menghubungi server aplikasi untuk tes koneksi OLT.',
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleSaveAndSync = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = buildModalOltPayload();
    if (!payload) {
      onShowToast('Host/IP OLT dan Username wajib diisi.', 'error');
      return;
    }
    onSaveOltDevice(payload, Boolean(editingOlt));
    setSelectedOltId(payload.id);
    setModalOpen(false);
    setViewMode('detail');
    await onSyncOltDevice(payload);
  };

  const handleChangeActiveAutoSync = (seconds: number) => {
    if (!activeOlt) return;
    const updated: OltDevice = {
      ...activeOlt,
      autoSyncSeconds: seconds,
    };
    onUpdateOltDevice(updated);
    onShowToast(
      seconds > 0
        ? `Sinkron otomatis OLT "${activeOlt.name}" aktif tiap ${seconds >= 60 ? `${seconds / 60} menit` : `${seconds} detik`}.`
        : `Sinkron otomatis OLT "${activeOlt.name}" dimatikan (Manual).`,
      'info'
    );
  };

  const handleSyncAllOlts = async () => {
    for (const dev of oltDevices) {
      await onSyncOltDevice(dev);
    }
  };

  const handleOntAction = async (ont: OltOntRecord, action: 'reboot' | 'refresh') => {
    if (!activeOlt) return;
    setOntBusyId(ont.id);
    try {
      const res = await fetch('/api/olt/ont-action', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          olt: activeOlt,
          action,
          ponPort: ont.ponPort,
          ontIndex: ont.ontIndex,
          ontSn: ont.sn,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        onShowToast(json.error || `Gagal ${action} ONT ${ont.sn}`, 'error');
        return;
      }
      onShowToast(
        action === 'reboot'
          ? `Perintah Reboot ONT ${ont.sn} terkirim ke OLT.`
          : `Status ONT ${ont.sn} diperbarui.`
      );
      if (action === 'refresh') {
        await onSyncOltDevice(activeOlt);
      }
    } catch {
      onShowToast('Gagal mengirim perintah ke perangkat OLT.', 'error');
    } finally {
      setOntBusyId(null);
    }
  };

  const filteredOntList = useMemo(() => {
    const list = activeOlt?.ontList || [];
    const q = ontSearch.toLowerCase().trim();
    return list.filter((ont) => {
      const category = classifyOntStatus(ont);
      const matchStatus = ontStatusFilter === 'Semua' || category === ontStatusFilter;
      const matchQ =
        !q ||
        ont.sn.toLowerCase().includes(q) ||
        ont.customerName.toLowerCase().includes(q) ||
        (ont.pppoeUsername || '').toLowerCase().includes(q) ||
        ont.ponPort.toLowerCase().includes(q);
      return matchStatus && matchQ;
    });
  }, [activeOlt?.ontList, ontSearch, ontStatusFilter]);

  const activePonCount = useMemo(
    () => (activeOlt?.ponPorts || []).filter((p) => p.status === 'Aktif').length,
    [activeOlt?.ponPorts]
  );

  const ontSummary = useMemo(() => {
    const list = activeOlt?.ontList || [];
    let aktif = 0;
    let warning = 0;
    let tidakAktif = 0;
    for (const o of list) {
      const cat = classifyOntStatus(o);
      if (cat === 'Aktif') aktif++;
      else if (cat === 'Warning') warning++;
      else tidakAktif++;
    }
    return {
      total: list.length,
      aktif,
      warning,
      tidakAktif,
    };
  }, [activeOlt?.ontList]);

  useEffect(() => {
    if (ontSummary.tidakAktif === 0) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [ontSummary.tidakAktif]);

  return (
    <div className="space-y-3.5 sm:space-y-5">
      {viewMode === 'list' && (
        <section className="space-y-3 sm:space-y-4">
          <div className="theme-shell-banner text-white rounded-2xl px-3.5 sm:px-5 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Server className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-200 shrink-0" />
              <h2 className="text-sm sm:text-lg font-bold tracking-tight truncate">
                Kontrol &amp; Monitoring OLT
              </h2>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {oltDevices.length > 0 && (
                <button
                  type="button"
                  disabled={Boolean(syncingOltId)}
                  onClick={() => void handleSyncAllOlts()}
                  className="min-h-[36px] px-2.5 sm:px-3 py-1 rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      syncingOltId || backgroundSyncingOltId ? 'animate-spin' : ''
                    }`}
                  />
                  <span className="hidden sm:inline">Sync Semua</span>
                  <span className="sm:hidden">Sync</span>
                </button>
              )}
              <button
                type="button"
                onClick={openAddModal}
                className="min-h-[36px] px-3 sm:px-4 py-1 rounded-xl bg-white text-emerald-900 hover:bg-emerald-50 text-xs font-bold inline-flex items-center gap-1 cursor-pointer theme-keep-light theme-keep-light-text"
              >
                <Plus className="w-4 h-4" />
                <span className="sm:hidden">Tambah</span>
                <span className="hidden sm:inline">Tambah OLT</span>
              </button>
            </div>
          </div>

          {oltDevices.length === 0 ? (
            <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center space-y-3">
              <Server className="w-10 h-10 text-emerald-700 mx-auto" />
              <h3 className="font-bold text-slate-900 text-base">Belum Ada Perangkat OLT</h3>
              <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                Tambahkan perangkat OLT (HSGQ, ZTE, Huawei, VSOL, HiOSO, C-Data) via IP Publik atau VPN Remote untuk memantau CPU, Memori, suhu PON, status PON aktif, redaman RX/TX, serta sinkron otomatis.
              </p>
              <button
                type="button"
                onClick={openAddModal}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Hubungkan Perangkat OLT
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {oltDevices.map((olt) => (
                <div
                  key={olt.id}
                  onClick={() => {
                    setSelectedOltId(olt.id);
                    setViewMode('detail');
                  }}
                  className="bg-white rounded-2xl p-4 border border-slate-200 hover:border-emerald-400 transition cursor-pointer space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-bold text-slate-900 text-base truncate">{olt.name}</h3>
                      <p className="text-xs font-mono text-slate-500 truncate">
                        {olt.vendor.toUpperCase()} · {olt.mode.toUpperCase()} · {olt.host}:{olt.port}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 inline-flex items-center gap-1">
                          <Lock className="w-2.5 h-2.5 text-emerald-700" />
                          {getAccessBadgeLabel(olt)}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded border inline-flex items-center gap-1 ${
                            (olt.autoSyncSeconds ?? 0) > 0
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-50 text-slate-500 border-slate-200'
                          }`}
                        >
                          <Timer className="w-2.5 h-2.5" />
                          {getAutoSyncShortLabel(olt.autoSyncSeconds)}
                        </span>
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-lg border shrink-0 ${
                        olt.lastSyncStatus === 'connected'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : olt.lastSyncStatus === 'error'
                          ? 'bg-red-50 text-red-700 border-red-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {olt.lastSyncStatus === 'connected'
                        ? 'Terhubung'
                        : olt.lastSyncStatus === 'error'
                        ? 'Gagal'
                        : 'Siap'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-xl p-2.5 text-xs">
                    <div>
                      <span className="text-[11px] text-slate-500 block">CPU</span>
                      <span className="font-bold font-mono text-slate-900">
                        {typeof olt.cpuPercent === 'number' ? `${olt.cpuPercent}%` : '-'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">Memori</span>
                      <span className="font-bold font-mono text-slate-900">
                        {typeof olt.memoryPercent === 'number' ? `${olt.memoryPercent}%` : '-'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">Suhu</span>
                      <span className="font-bold font-mono text-slate-900">
                        {typeof olt.temperatureC === 'number' ? `${olt.temperatureC}°C` : '-'}
                      </span>
                    </div>
                  </div>

                  <div
                    className="flex items-center justify-end gap-2 pt-1 border-t border-slate-100"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      disabled={syncingOltId === olt.id}
                      onClick={() => void onSyncOltDevice(olt)}
                      className="min-h-[34px] px-3 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          syncingOltId === olt.id || backgroundSyncingOltId === olt.id
                            ? 'animate-spin'
                            : ''
                        }`}
                      />
                      Sync
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(olt)}
                      className="min-h-[34px] px-3 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteOltDevice(olt)}
                      className="min-h-[34px] px-3 rounded-lg text-red-600 hover:bg-red-50 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {viewMode === 'detail' && activeOlt && (
        <section className="space-y-3 sm:space-y-4">
          {/* Header Bar */}
          <div className="theme-shell-banner text-white rounded-2xl px-3 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className="min-h-[34px] min-w-[34px] rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm sm:text-base font-bold truncate">{activeOlt.name}</h2>
                  <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded bg-white/15 text-emerald-50 shrink-0">
                    <Lock className="w-2.5 h-2.5" />
                    {getAccessBadgeLabel(activeOlt)}
                  </span>
                </div>
                <p className="text-[11px] font-mono text-emerald-100 truncate">
                  {activeOlt.vendor.toUpperCase()} · {activeOlt.host}:{activeOlt.port} ({activeOlt.mode.toUpperCase()})
                  {(activeOlt.autoSyncSeconds ?? 0) > 0
                    ? ` · Auto-Sync ${activeOlt.autoSyncSeconds}d`
                    : ''}
                  {syncingOltId === activeOlt.id || backgroundSyncingOltId === activeOlt.id
                    ? ' · Menyinkronkan...'
                    : activeOlt.lastAutoSyncError
                    ? ` · Sync tertunda: ${activeOlt.lastAutoSyncError}`
                    : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {oltDevices.length > 1 && (
                <select
                  value={activeOlt.id}
                  onChange={(e) => setSelectedOltId(e.target.value)}
                  className="theme-shell-select min-h-[34px] px-2 py-1 rounded-xl bg-white/15 border border-white/20 text-xs font-semibold text-white outline-none cursor-pointer"
                >
                  {oltDevices.map((d) => (
                    <option key={d.id} value={d.id} className="text-slate-900">
                      {d.name}
                    </option>
                  ))}
                </select>
              )}

              {/* Menu Sinkron Otomatis */}
              <select
                aria-label="Interval Sinkron Otomatis OLT"
                value={activeOlt.autoSyncSeconds ?? 0}
                onChange={(e) => handleChangeActiveAutoSync(Number(e.target.value))}
                className="theme-shell-select min-h-[34px] px-2 py-1 rounded-xl bg-white/15 border border-white/20 text-xs font-semibold text-white outline-none cursor-pointer"
              >
                {AUTO_SYNC_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} className="text-slate-900">
                    {opt.shortLabel}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => openEditModal(activeOlt)}
                className="min-h-[34px] px-2.5 py-1 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Edit</span>
              </button>
              <button
                type="button"
                aria-busy={syncingOltId === activeOlt.id || backgroundSyncingOltId === activeOlt.id}
                onClick={() => void onSyncOltDevice(activeOlt)}
                className="min-h-[34px] px-2.5 sm:px-3 py-1 rounded-xl bg-white text-emerald-900 hover:bg-emerald-50 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer theme-keep-light theme-keep-light-text"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    syncingOltId === activeOlt.id || backgroundSyncingOltId === activeOlt.id
                      ? 'animate-spin'
                      : ''
                  }`}
                />
                Sync OLT
              </button>
            </div>
          </div>

          {/* Diagnostics on failure (only shown when no cached connected data exists; otherwise existing cards stay uninterrupted) */}
          {activeOlt.lastSyncError &&
            activeOlt.lastSyncStatus === 'error' &&
            (activeOlt.ontList?.length ?? 0) === 0 &&
            (activeOlt.ponPorts?.length ?? 0) === 0 && (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-xs text-red-900 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <div>
                    <p className="font-bold">Gagal Terhubung ke OLT</p>
                    <p className="mt-0.5">{activeOlt.lastSyncError}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openEditModal(activeOlt)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-red-200 text-red-800 font-semibold text-[11px] hover:bg-red-100 shrink-0 cursor-pointer"
                >
                  Cek Konfigurasi / VPN
                </button>
              </div>
              {activeOlt.lastSyncDiagnostics && (
                <div className="bg-white/90 border border-red-200 rounded-xl p-3 font-mono text-[11px] space-y-1">
                  <p>
                    Target: {activeOlt.lastSyncDiagnostics.mode.toUpperCase()} {activeOlt.lastSyncDiagnostics.host}:{activeOlt.lastSyncDiagnostics.port} · User: {activeOlt.lastSyncDiagnostics.username}
                  </p>
                  <p>
                    Status HTTP: {activeOlt.lastSyncDiagnostics.httpStatus ?? '-'} · Pesan: {activeOlt.lastSyncDiagnostics.rawError}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Core OLT Resource Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
            <div className="bg-white rounded-2xl p-3 sm:p-4 border border-slate-200">
              <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-slate-500">
                <span>Penggunaan CPU</span>
                <Cpu className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-700" />
              </div>
              <p className="mt-1 text-xl sm:text-2xl font-extrabold font-mono text-slate-900">
                {typeof activeOlt.cpuPercent === 'number' ? `${activeOlt.cpuPercent}%` : '-'}
              </p>
              <p className="text-[10px] sm:text-[11px] text-slate-400 mt-0.5 truncate">
                Sync {formatTimeOnlyIndo(activeOlt.lastSyncAt)}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-3 sm:p-4 border border-slate-200">
              <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-slate-500">
                <span>Memori</span>
                <HardDrive className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-700" />
              </div>
              <p className="mt-1 text-xl sm:text-2xl font-extrabold font-mono text-slate-900">
                {typeof activeOlt.memoryPercent === 'number' ? `${activeOlt.memoryPercent}%` : '-'}
              </p>
              <p className="text-[10px] sm:text-[11px] text-slate-400 mt-0.5 truncate">
                Uptime: {activeOlt.uptime || '-'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-3 sm:p-4 border border-slate-200">
              <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-slate-500">
                <span>Port PON Aktif</span>
                <Network className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-700" />
              </div>
              <p className="mt-1 text-xl sm:text-2xl font-extrabold font-mono text-emerald-800">
                {activePonCount} / {(activeOlt.ponPorts || []).length}
              </p>
              <p className="text-[10px] sm:text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums truncate">
                On: {ontSummary.aktif + ontSummary.warning} · Warn: {ontSummary.warning} · Mati: {ontSummary.tidakAktif}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-3 sm:p-4 border border-slate-200">
              <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-slate-500">
                <span>Suhu OLT</span>
                <Thermometer className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-600" />
              </div>
              <p className="mt-1 text-xl sm:text-2xl font-extrabold font-mono text-slate-900">
                {typeof activeOlt.temperatureC === 'number' ? `${activeOlt.temperatureC}°C` : '-'}
              </p>
              <p className="text-[10px] sm:text-[11px] text-slate-500 mt-0.5 truncate">
                {typeof activeOlt.temperatureC === 'number' && activeOlt.temperatureC >= 65
                  ? 'Suhu tinggi — cek fan'
                  : 'Suhu normal'}
              </p>
            </div>
          </div>

          {/* PON Port Status Strip */}
          {(activeOlt.ponPorts || []).length > 0 && (
            <div className="bg-white rounded-2xl p-3 sm:p-4 border border-slate-200 space-y-2">
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-emerald-700" />
                Status Port PON &amp; Suhu Modul Optik
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2">
                {(activeOlt.ponPorts || []).map((pon) => (
                  <div
                    key={pon.portName}
                    className={`rounded-xl p-2 sm:p-2.5 border text-xs ${
                      pon.status === 'Aktif'
                        ? 'bg-emerald-50/50 border-emerald-200'
                        : 'bg-red-50/50 border-red-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-bold">
                      <span className="font-mono text-slate-900">{pon.portName}</span>
                      <span
                        className={pon.status === 'Aktif' ? 'text-emerald-700' : 'text-red-700'}
                      >
                        {pon.status}
                      </span>
                    </div>
                    <p className="text-[10px] sm:text-[11px] text-slate-600 font-mono mt-0.5 truncate">
                      ONT: {pon.onlineOntCount}/{pon.totalOntCount}
                      {typeof pon.txPowerDbm === 'number' ? ` · TX ${pon.txPowerDbm}` : ''}
                      {typeof pon.temperatureC === 'number' ? ` · ${pon.temperatureC}°C` : ''}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Daftar Data ONT */}
          <div className="bg-white rounded-2xl p-3 sm:p-5 border border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Daftar ONT Terdaftar{' '}
                  <span className="font-mono tabular-nums theme-accent-text">
                    ({filteredOntList.length}/{ontSummary.total})
                  </span>
                </h3>
                <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
                  Klik kategori ringkasan di bawah untuk memfilter ONT normal, redaman tinggi (&lt; -25 dBm), atau non-aktif.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={ontSearch}
                  onChange={(e) => setOntSearch(e.target.value)}
                  placeholder="Cari SN / pelanggan / PON..."
                  className="w-full min-h-[40px] pl-9 pr-8 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm outline-none focus:bg-white focus:border-emerald-700 transition"
                />
                {ontSearch && (
                  <button
                    type="button"
                    aria-label="Hapus pencarian ONT"
                    onClick={() => setOntSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[28px] min-w-[28px] rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Kartu Filter Ringkasan Klasifikasi ONT */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5">
              <button
                type="button"
                onClick={() => setOntStatusFilter('Semua')}
                aria-pressed={ontStatusFilter === 'Semua'}
                className={`rounded-xl p-2.5 sm:p-3.5 border text-left transition cursor-pointer flex flex-col justify-between gap-1.5 min-h-[72px] sm:min-h-[84px] ${
                  ontStatusFilter === 'Semua'
                    ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                    : 'bg-white text-slate-900 border-slate-200 hover:border-slate-400 hover:bg-slate-50/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-semibold ${
                      ontStatusFilter === 'Semua' ? 'text-slate-200' : 'text-slate-600'
                    }`}
                  >
                    Semua ONT
                  </span>
                  <span
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      ontStatusFilter === 'Semua'
                        ? 'bg-white/15 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    <Layers className="w-4 h-4" />
                  </span>
                </div>
                <div>
                  <p className="text-2xl font-extrabold font-mono tabular-nums leading-none">
                    {ontSummary.total}
                  </p>
                  <p
                    className={`text-[11px] mt-1 ${
                      ontStatusFilter === 'Semua' ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    Total unit terdaftar
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setOntStatusFilter('Aktif')}
                aria-pressed={ontStatusFilter === 'Aktif'}
                className={`rounded-xl p-3.5 border text-left transition cursor-pointer flex flex-col justify-between gap-2 min-h-[88px] ${
                  ontStatusFilter === 'Aktif'
                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                    : 'bg-emerald-50/50 text-emerald-950 border-emerald-200 hover:bg-emerald-50 hover:border-emerald-400'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-semibold ${
                      ontStatusFilter === 'Aktif' ? 'text-emerald-100' : 'text-emerald-900'
                    }`}
                  >
                    ONT Aktif
                  </span>
                  <span
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      ontStatusFilter === 'Aktif'
                        ? 'bg-white/20 text-white'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </span>
                </div>
                <div>
                  <p className="text-2xl font-extrabold font-mono tabular-nums leading-none">
                    {ontSummary.aktif}
                  </p>
                  <p
                    className={`text-[11px] mt-1 ${
                      ontStatusFilter === 'Aktif' ? 'text-emerald-100' : 'text-emerald-700'
                    }`}
                  >
                    Online · Redaman normal
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setOntStatusFilter('Warning')}
                aria-pressed={ontStatusFilter === 'Warning'}
                className={`rounded-xl p-3.5 border text-left transition cursor-pointer flex flex-col justify-between gap-2 min-h-[88px] ${
                  ontStatusFilter === 'Warning'
                    ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                    : 'bg-amber-50/50 text-amber-950 border-amber-200 hover:bg-amber-50 hover:border-amber-400'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-semibold ${
                      ontStatusFilter === 'Warning' ? 'text-amber-50' : 'text-amber-900'
                    }`}
                  >
                    Redaman Tinggi
                  </span>
                  <span
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      ontStatusFilter === 'Warning'
                        ? 'bg-white/20 text-white'
                        : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4" />
                  </span>
                </div>
                <div>
                  <p className="text-2xl font-extrabold font-mono tabular-nums leading-none">
                    {ontSummary.warning}
                  </p>
                  <p
                    className={`text-[11px] mt-1 ${
                      ontStatusFilter === 'Warning' ? 'text-amber-50' : 'text-amber-800'
                    }`}
                  >
                    RX &lt; -25 dBm (Warning)
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setOntStatusFilter('Tidak Aktif')}
                aria-pressed={ontStatusFilter === 'Tidak Aktif'}
                className={`rounded-xl p-3.5 border text-left transition cursor-pointer flex flex-col justify-between gap-2 min-h-[88px] ${
                  ontStatusFilter === 'Tidak Aktif'
                    ? 'bg-red-600 text-white border-red-600 shadow-xs'
                    : 'bg-red-50/50 text-red-950 border-red-200 hover:bg-red-50 hover:border-red-400'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-semibold ${
                      ontStatusFilter === 'Tidak Aktif' ? 'text-red-50' : 'text-red-900'
                    }`}
                  >
                    Non-Aktif / Offline
                  </span>
                  <span
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      ontStatusFilter === 'Tidak Aktif'
                        ? 'bg-white/20 text-white'
                        : 'bg-red-100 text-red-700'
                    }`}
                  >
                    <WifiOff className="w-4 h-4" />
                  </span>
                </div>
                <div>
                  <p className="text-2xl font-extrabold font-mono tabular-nums leading-none">
                    {ontSummary.tidakAktif}
                  </p>
                  <p
                    className={`text-[11px] mt-1 ${
                      ontStatusFilter === 'Tidak Aktif' ? 'text-red-50' : 'text-red-700'
                    }`}
                  >
                    LOS / Power Off / Mati
                  </p>
                </div>
              </button>
            </div>

            {filteredOntList.length === 0 ? (
              <div className="py-10 px-4 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-500 space-y-2">
                {ontSummary.total === 0 ? (
                  <>
                    <p className="font-semibold text-slate-700">
                      Belum ada data ONT untuk ditampilkan.
                    </p>
                    <p>
                      Tekan <strong>Sync OLT</strong> atau aktifkan <strong>Auto-Sync</strong> di atas untuk menarik data ONT langsung dari perangkat OLT Anda.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold text-slate-700">
                      Tidak ada ONT pada kategori &ldquo;{ontStatusFilter}&rdquo;
                      {ontSearch ? ` untuk pencarian "${ontSearch}"` : ''}.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setOntStatusFilter('Semua');
                        setOntSearch('');
                      }}
                      className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold text-xs cursor-pointer"
                    >
                      Tampilkan Semua ONT
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredOntList.map((ont) => {
                  const category = classifyOntStatus(ont);
                  const rxBadge = getRxQualityBadge(ont.rxPowerDbm);
                  const isBusy = ontBusyId === ont.id;
                  const isOntOffline = ont.status !== 'Aktif';
                  const offlineTimestamp = ont.offlineSinceAt || ont.lastInactiveAt;
                  const offlineTimeOnly = formatTimeOnlyIndo(offlineTimestamp);
                  const offlineDateShort = formatShortDateIndo(offlineTimestamp);
                  const offlineDuration = formatOfflineDuration(offlineTimestamp, nowMs);
                  const reasonInfo = isOntOffline
                    ? resolveOfflineReasonLabel({
                        reason: ont.inactiveReason,
                        rawReason: ont.rawInactiveReason,
                        ontStatus: ont.status,
                        rxPowerDbm: ont.rxPowerDbm,
                      })
                    : null;
                  const cardToneClass =
                    category === 'Warning'
                      ? 'border-amber-200 bg-amber-50/25 hover:bg-amber-50/50'
                      : category === 'Tidak Aktif'
                      ? 'border-red-200 bg-red-50/20 hover:bg-red-50/40'
                      : 'border-slate-200 bg-white hover:bg-slate-50/70';

                  return (
                    <div
                      key={ont.id}
                      className={`rounded-xl border p-3.5 sm:p-4 space-y-2.5 transition ${cardToneClass}`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                                category === 'Aktif'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : category === 'Warning'
                                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                                  : 'bg-red-50 text-red-700 border-red-200'
                              }`}
                            >
                              {category === 'Aktif' ? (
                                <Wifi className="w-3 h-3" />
                              ) : category === 'Warning' ? (
                                <AlertTriangle className="w-3 h-3" />
                              ) : (
                                <WifiOff className="w-3 h-3" />
                              )}
                              {category === 'Warning'
                                ? 'Online · Redaman Tinggi'
                                : isOntOffline
                                ? 'Offline'
                                : 'Aktif'}
                            </span>

                            {reasonInfo && (
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                                  reasonInfo.category === 'power'
                                    ? 'bg-amber-100/90 text-amber-950 border-amber-300'
                                    : reasonInfo.category === 'los'
                                    ? 'bg-red-100/90 text-red-900 border-red-300'
                                    : 'bg-slate-100 text-slate-800 border-slate-300'
                                }`}
                              >
                                {reasonInfo.category === 'power' ? (
                                  <ZapOff className="w-3 h-3 shrink-0" />
                                ) : reasonInfo.category === 'los' ? (
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                ) : (
                                  <WifiOff className="w-3 h-3 shrink-0" />
                                )}
                                {reasonInfo.label}
                              </span>
                            )}

                            <span className="font-bold text-sm text-slate-900 truncate">
                              {ont.customerName}
                            </span>
                          </div>
                          <p className="text-xs font-mono text-slate-600 mt-1 break-all">
                            PON {ont.ponPort} · ONT #{ont.ontIndex} · SN {ont.sn}
                            {ont.pppoeUsername ? ` · PPPoE ${ont.pppoeUsername}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleOntAction(ont, 'refresh')}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                            Cek
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmRebootOnt(ont)}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-xs font-semibold text-amber-900 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Reboot ONT
                          </button>
                        </div>
                      </div>

                      {isOntOffline && reasonInfo && (
                        <div className="rounded-lg bg-red-50/80 border border-red-200/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="inline-flex items-center gap-1 font-mono font-bold text-red-900">
                              <Clock className="w-3 h-3 text-red-700 shrink-0" />
                              Jam Offline: {offlineTimeOnly}
                              {offlineDateShort ? ` (${offlineDateShort})` : ''}
                            </span>
                            {offlineDuration && (
                              <span className="font-semibold text-red-700">
                                · Durasi {offlineDuration}
                              </span>
                            )}
                          </div>
                          <span className="font-semibold text-slate-800">
                            Alasan: {reasonInfo.label}
                          </span>
                        </div>
                      )}

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px] pt-2 border-t border-slate-200/70">
                        <div>
                          <span className="text-slate-500 block">Redaman RX</span>
                          <span
                            className={`inline-flex items-center gap-1 mt-0.5 font-mono tabular-nums font-bold px-1.5 py-0.5 rounded border ${rxBadge.cls}`}
                          >
                            {rxBadge.label}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">TX Optik</span>
                          <span className="font-mono tabular-nums font-bold text-slate-800 inline-block mt-1">
                            {typeof ont.txPowerDbm === 'number'
                              ? `${ont.txPowerDbm.toFixed(2)} dBm`
                              : '-'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Jarak ke OLT</span>
                          <span className="font-mono tabular-nums font-bold text-slate-800 inline-block mt-1">
                            {formatDistance(ont.distanceMeters)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">
                            {ont.status === 'Aktif' ? 'Terakhir Aktif' : 'Jam Offline (HH:mm:ss)'}
                          </span>
                          {ont.status === 'Aktif' ? (
                            <span className="font-mono text-slate-700 block truncate mt-1">
                              {formatDateTimeIndo(ont.lastActiveAt)}
                            </span>
                          ) : (
                            <div className="mt-0.5">
                              <span className="font-mono tabular-nums font-bold text-red-800 block">
                                {offlineTimeOnly}
                              </span>
                              <span className="text-[10px] text-slate-500 block truncate">
                                {offlineDateShort || '-'}
                                {offlineDuration ? ` · ${offlineDuration}` : ''}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Modal Tambah / Edit Perangkat OLT */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Server className="w-5 h-5 text-emerald-700" />
                <h3 className="font-bold text-base text-slate-900">
                  {editingOlt ? 'Edit Perangkat OLT' : 'Tambah Perangkat OLT'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[36px] min-w-[36px] rounded-xl text-slate-400 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveAndSync(e)}
              className="p-5 space-y-3.5 overflow-y-auto"
            >
              {/* Cara Input Data OLT */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowGuide((v) => !v)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-xs font-bold text-emerald-900 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-emerald-700" />
                    Cara Input Data OLT &amp; Akses VPN
                  </span>
                  {showGuide ? (
                    <ChevronUp className="w-4 h-4 text-emerald-700 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-emerald-700 shrink-0" />
                  )}
                </button>
                {showGuide && (
                  <div className="px-3.5 pb-3 pt-1 border-t border-emerald-200/70 text-[11px] text-emerald-950 space-y-1.5 leading-relaxed">
                    <p>
                      <strong>1. Pilih Merk &amp; Protokol:</strong> Untuk{' '}
                      <strong>HSGQ / VSOL / HiOSO / C-Data</strong> gunakan{' '}
                      <span className="font-mono">HTTP Web / JSON API</span> (port{' '}
                      <span className="font-mono">80</span> / port forward VPN) atau{' '}
                      <span className="font-mono">Telnet CLI (23)</span>. Untuk{' '}
                      <strong>ZTE / Huawei</strong> disarankan <span className="font-mono">Telnet CLI (23)</span>.
                    </p>
                    <p>
                      <strong>2. Pilih Metode Akses (Langsung atau VPN):</strong>
                      <br />• <strong>Via VPN Remote:</strong> isi host DDNS/VPN dan port forward
                      (contoh: <span className="font-mono">id-23.hostddns.us</span> + Port{' '}
                      <span className="font-mono">18411</span> atau IP VPN seperti{' '}
                      <span className="font-mono">10.8.0.x</span>).
                      <br />• <strong>Via VPN MikroTik:</strong> jika OLT hanya punya IP LAN lokal
                      (mis. <span className="font-mono">192.168.10.2</span>) di belakang MikroTik,
                      pilih router MikroTik lalu klik <strong>Buat Port Forward di MikroTik</strong>.
                    </p>
                    <p>
                      <strong>3. Username, Password &amp; Sinkron Otomatis:</strong> masukkan akun
                      admin OLT lalu pilih interval <strong>Sinkron Otomatis</strong> jika ingin data
                      CPU/PON/ONT ter-update berkala.
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Perangkat OLT
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Anwar-OLT / OLT Pusat"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Merk / Vendor OLT
                  </label>
                  <select
                    value={vendor}
                    onChange={(e) => setVendor(e.target.value as OltVendor)}
                    className="w-full min-h-[42px] px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-emerald-700 cursor-pointer"
                  >
                    {OLT_VENDORS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Protokol Koneksi
                  </label>
                  <select
                    value={mode}
                    onChange={(e) => {
                      const nextMode = e.target.value as OltConnectionMode;
                      setMode(nextMode);
                      const found = OLT_MODES.find((m) => m.id === nextMode);
                      if (found) {
                        setLocalPort(String(found.defaultPort));
                        if (accessType === 'direct') {
                          setPort(String(found.defaultPort));
                        }
                      }
                    }}
                    className="w-full min-h-[42px] px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-emerald-700 cursor-pointer"
                  >
                    {OLT_MODES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedVendorInfo && (
                <p className="text-[11px] text-slate-500 -mt-1.5">
                  Tip {selectedVendorInfo.label}: {selectedVendorInfo.tip}
                </p>
              )}

              {/* Akses via VPN / Jalur Koneksi */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <label className="block text-xs font-bold text-slate-800">
                  Metode Akses Jaringan &amp; VPN
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAccessType('direct')}
                    className={`min-h-[36px] px-2 py-1.5 rounded-lg text-[11px] font-semibold border inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                      accessType === 'direct'
                        ? 'bg-emerald-800 text-white border-emerald-800'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Globe className="w-3 h-3 shrink-0" />
                    <span className="truncate">IP Publik</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAccessType('vpn-remote')}
                    className={`min-h-[36px] px-2 py-1.5 rounded-lg text-[11px] font-semibold border inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                      accessType === 'vpn-remote'
                        ? 'bg-emerald-800 text-white border-emerald-800'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Lock className="w-3 h-3 shrink-0" />
                    <span className="truncate">Via VPN Remote</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAccessType('vpn-mikrotik')}
                    className={`min-h-[36px] px-2 py-1.5 rounded-lg text-[11px] font-semibold border inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                      accessType === 'vpn-mikrotik'
                        ? 'bg-emerald-800 text-white border-emerald-800'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Router className="w-3 h-3 shrink-0" />
                    <span className="truncate">Via VPN MikroTik</span>
                  </button>
                </div>

                {accessType === 'vpn-remote' && (
                  <div className="space-y-1.5 pt-1">
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Jenis Tunnel VPN Remote
                    </label>
                    <select
                      value={vpnType}
                      onChange={(e) => setVpnType(e.target.value as OltVpnType)}
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700 cursor-pointer"
                    >
                      {VPN_TYPES.map((vt) => (
                        <option key={vt.id} value={vt.id}>
                          {vt.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-500">
                      Masukkan Host DDNS/VPN &amp; Port Forward di bawah (mis.{' '}
                      <span className="font-mono">id-23.hostddns.us</span> port{' '}
                      <span className="font-mono">18411</span> atau IP VPN).
                    </p>
                  </div>
                )}

                {accessType === 'vpn-mikrotik' && (
                  <div className="space-y-2 pt-1">
                    {routers.length === 0 ? (
                      <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900">
                        Belum ada router MikroTik tersimpan. Tambahkan router MikroTik di menu{' '}
                        <strong>MikroTik</strong> terlebih dahulu, atau gunakan tab{' '}
                        <strong>Via VPN Remote</strong>.
                      </div>
                    ) : (
                      <>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Router MikroTik VPN Gateway
                          </label>
                          <select
                            value={selectedVpnRouter?.id || ''}
                            onChange={(e) => setVpnRouterId(e.target.value)}
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700 cursor-pointer"
                          >
                            {routers.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name} ({r.host})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <div className="col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              IP LAN Lokal OLT
                            </label>
                            <input
                              type="text"
                              value={localHost}
                              onChange={(e) => setLocalHost(e.target.value)}
                              placeholder="192.168.10.2"
                              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-emerald-700"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Port Lokal
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={65535}
                              value={localPort}
                              onChange={(e) => setLocalPort(e.target.value)}
                              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-emerald-700"
                            />
                          </div>
                        </div>

                        <div className="flex items-end gap-2">
                          <div className="w-28 shrink-0">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Port WAN NAT
                            </label>
                            <input
                              type="number"
                              min={1024}
                              max={65535}
                              value={wanForwardPort}
                              onChange={(e) => setWanForwardPort(e.target.value)}
                              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-emerald-700"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={creatingVpnForward}
                            onClick={() => void handleCreateVpnForward()}
                            className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            {creatingVpnForward
                              ? 'Membuat Rule NAT...'
                              : 'Buat Port Forward di MikroTik'}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {accessType === 'direct'
                      ? 'Alamat Web / IP Publik OLT *'
                      : 'Alamat Web / Host VPN / DDNS OLT *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={host}
                    onChange={(e) => handleHostChange(e.target.value)}
                    placeholder={
                      accessType === 'direct'
                        ? 'http://103.xxx.xxx.xxx:80'
                        : 'http://id-23.hostddns.us:18411'
                    }
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">
                    Bisa langsung tempel URL seperti <span className="font-mono">http://id-23.hostddns.us:18411</span>
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Port *</label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    required
                    value={port}
                    onChange={(e) => {
                      setPort(e.target.value);
                      setTestResult(null);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Username OLT *
                  </label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      setTestResult(null);
                    }}
                    placeholder="root / admin / zte"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password OLT
                  </label>
                  <div className="relative">
                    <input
                      type={showPass ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setTestResult(null);
                      }}
                      placeholder={editingOlt ? 'Kosongkan bila tidak diganti' : '••••••'}
                      className="w-full min-h-[42px] pl-3 pr-9 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {editingOlt && (
                    <p className="text-[10px] text-slate-500 mt-1">
                      Kosongkan bila tidak ingin mengubah sandi OLT tersimpan.
                    </p>
                  )}
                </div>
              </div>

              {/* Menu Sinkron Otomatis di Modal */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Sinkron Otomatis OLT
                  </label>
                  <select
                    value={autoSyncSeconds}
                    onChange={(e) => setAutoSyncSeconds(Number(e.target.value))}
                    className="w-full min-h-[42px] px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-emerald-700 cursor-pointer"
                  >
                    {AUTO_SYNC_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Catatan Lokasi / VPN (Opsional)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Mis: POP Utara · Tunnel VPN"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-600">
                Aplikasi membaca status OLT &amp; daftar ONU secara aman (read-only) tanpa mengubah nama ONU di perangkat OLT.
              </div>

              {testResult && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs space-y-0.5 ${
                    testResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  <p className="font-bold">{testResult.text}</p>
                  {testResult.detail && (
                    <p className="text-[11px] font-mono opacity-85">{testResult.detail}</p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={testingConn || Boolean(syncingOltId)}
                  onClick={() => void handleTestConnection()}
                  className="w-full min-h-[44px] rounded-xl border border-emerald-700 bg-white hover:bg-emerald-50 disabled:opacity-50 text-emerald-800 font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${testingConn ? 'animate-spin' : ''}`} />
                  {testingConn ? 'Menguji Login...' : 'Tes Koneksi / Login'}
                </button>

                <button
                  type="submit"
                  disabled={testingConn || Boolean(syncingOltId)}
                  className="w-full min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 text-white font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {syncingOltId && <RefreshCw className="w-4 h-4 animate-spin" />}
                  Simpan &amp; Hubungkan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Reboot ONT */}
      {confirmRebootOnt && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-t-3xl sm:rounded-2xl w-full max-w-sm border border-amber-200 p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-800">
                <RotateCcw className="w-5 h-5 shrink-0" />
                <h3 className="font-bold text-base">Konfirmasi Reboot ONT</h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmRebootOnt(null)}
                className="min-h-[36px] min-w-[36px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-950 space-y-1">
              <p className="font-bold">{confirmRebootOnt.customerName}</p>
              <p className="font-mono text-[11px]">
                PON {confirmRebootOnt.ponPort} · ONT #{confirmRebootOnt.ontIndex} · SN{' '}
                {confirmRebootOnt.sn}
              </p>
              <p className="text-amber-900 pt-1">
                Koneksi internet pelanggan akan terputus sementara (±1–2 menit) saat modem ONT melakukan restart.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmRebootOnt(null)}
                className="flex-1 min-h-[44px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = confirmRebootOnt;
                  setConfirmRebootOnt(null);
                  void handleOntAction(target, 'reboot');
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs cursor-pointer"
              >
                Ya, Reboot ONT
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

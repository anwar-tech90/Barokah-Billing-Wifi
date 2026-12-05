import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Cpu,
  Edit2,
  Eye,
  EyeOff,
  HardDrive,
  Network,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Thermometer,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  OltConnectionMode,
  OltDevice,
  OltOntRecord,
  OltVendor,
} from '../types/billing';
import { formatDateTimeIndo, formatTimeOnlyIndo } from '../utils/billing';

interface OltViewProps {
  authToken: string;
  oltDevices: OltDevice[];
  onSaveOltDevice: (device: OltDevice, isEdit: boolean) => void;
  onUpdateOltDevice: (device: OltDevice) => void;
  onDeleteOltDevice: (device: OltDevice) => void;
  onShowToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

const OLT_VENDORS: { id: OltVendor; label: string }[] = [
  { id: 'zte', label: 'ZTE (C300 / C320)' },
  { id: 'huawei', label: 'Huawei (MA5600 / MA5800)' },
  { id: 'vsol', label: 'VSOL EPON / GPON' },
  { id: 'hioso', label: 'HiOSO EPON' },
  { id: 'cdata', label: 'C-Data' },
  { id: 'generic', label: 'Lainnya / API JSON' },
];

const OLT_MODES: { id: OltConnectionMode; label: string; defaultPort: number }[] = [
  { id: 'http', label: 'HTTP Web / JSON API', defaultPort: 80 },
  { id: 'https', label: 'HTTPS Web / JSON API', defaultPort: 443 },
  { id: 'telnet', label: 'Telnet CLI (Port 23)', defaultPort: 23 },
];

function getRxQualityBadge(rx?: number | null): { label: string; cls: string } {
  if (typeof rx !== 'number' || Number.isNaN(rx)) {
    return { label: '-', cls: 'text-slate-500 bg-slate-100 border-slate-200' };
  }
  if (rx >= -25) {
    return { label: `${rx.toFixed(2)} dBm`, cls: 'text-emerald-800 bg-emerald-50 border-emerald-200' };
  }
  if (rx >= -27.99) {
    return { label: `${rx.toFixed(2)} dBm`, cls: 'text-amber-800 bg-amber-50 border-amber-200' };
  }
  return { label: `${rx.toFixed(2)} dBm`, cls: 'text-red-800 bg-red-50 border-red-200' };
}

function formatDistance(meters?: number | null): string {
  if (typeof meters !== 'number' || Number.isNaN(meters) || meters < 0) return '-';
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km (${meters} m)`;
  return `${meters} m`;
}

export function OltView({
  authToken,
  oltDevices,
  onSaveOltDevice,
  onUpdateOltDevice,
  onDeleteOltDevice,
  onShowToast,
}: OltViewProps) {
  const [selectedOltId, setSelectedOltId] = useState<string>(() => oltDevices[0]?.id ?? '');
  const [viewMode, setViewMode] = useState<'list' | 'detail'>(() =>
    oltDevices.length > 0 ? 'detail' : 'list'
  );
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [ontBusyId, setOntBusyId] = useState<string | null>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOlt, setEditingOlt] = useState<OltDevice | null>(null);
  const [name, setName] = useState('');
  const [vendor, setVendor] = useState<OltVendor>('zte');
  const [mode, setMode] = useState<OltConnectionMode>('http');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('80');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  // Filter ONT
  const [ontSearch, setOntSearch] = useState('');
  const [ontStatusFilter, setOntStatusFilter] = useState<'Semua' | 'Aktif' | 'Tidak Aktif'>('Semua');

  const activeOlt = useMemo(() => {
    return oltDevices.find((o) => o.id === selectedOltId) || oltDevices[0] || null;
  }, [oltDevices, selectedOltId]);

  const openAddModal = () => {
    setEditingOlt(null);
    setName('');
    setVendor('zte');
    setMode('http');
    setHost('');
    setPort('80');
    setUsername('');
    setPassword('');
    setModalOpen(true);
  };

  const openEditModal = (o: OltDevice) => {
    setEditingOlt(o);
    setName(o.name);
    setVendor(o.vendor);
    setMode(o.mode);
    setHost(o.host);
    setPort(String(o.port));
    setUsername(o.username);
    setPassword(o.password || '');
    setModalOpen(true);
  };

  const syncOltDevice = async (device: OltDevice) => {
    setSyncingId(device.id);
    try {
      const res = await fetch('/api/olt/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ olt: device }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        diagnostics?: OltDevice['lastSyncDiagnostics'];
        syncedAt?: string;
        cpuPercent?: number | null;
        memoryPercent?: number | null;
        temperatureC?: number | null;
        uptime?: string;
        ponPorts?: OltDevice['ponPorts'];
        ontList?: OltOntRecord[];
      };

      const nowIso = json.syncedAt || new Date().toISOString();
      if (!res.ok || !json.ok) {
        const updated: OltDevice = {
          ...device,
          lastSyncAt: nowIso,
          lastSyncStatus: 'error',
          lastSyncError: json.error || `Gagal sinkronisasi OLT (HTTP ${res.status})`,
          lastSyncDiagnostics: json.diagnostics,
        };
        onUpdateOltDevice(updated);
        onShowToast(updated.lastSyncError || 'Gagal terhubung ke OLT', 'error');
        return;
      }

      // Preserve existing timestamps & merge last active / inactive timestamps
      const prevOntMap = new Map((device.ontList || []).map((x) => [x.id, x]));
      const nextOntList: OltOntRecord[] = (json.ontList || []).map((item) => {
        const prev = prevOntMap.get(item.id);
        let lastActiveAt = item.lastActiveAt || prev?.lastActiveAt;
        let lastInactiveAt = item.lastInactiveAt || prev?.lastInactiveAt;
        if (item.status === 'Aktif') {
          lastActiveAt = nowIso;
        } else {
          lastInactiveAt = lastInactiveAt || nowIso;
        }
        return {
          ...item,
          lastActiveAt,
          lastInactiveAt,
        };
      });

      const updated: OltDevice = {
        ...device,
        lastSyncAt: nowIso,
        lastSyncStatus: 'connected',
        lastSyncError: undefined,
        lastSyncDiagnostics: undefined,
        cpuPercent: json.cpuPercent ?? null,
        memoryPercent: json.memoryPercent ?? null,
        temperatureC: json.temperatureC ?? null,
        uptime: json.uptime || device.uptime,
        ponPorts: Array.isArray(json.ponPorts) ? json.ponPorts : [],
        ontList: nextOntList,
      };
      onUpdateOltDevice(updated);
      onShowToast(`OLT "${device.name}" berhasil disinkronkan.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghubungi server untuk OLT';
      onUpdateOltDevice({
        ...device,
        lastSyncAt: new Date().toISOString(),
        lastSyncStatus: 'error',
        lastSyncError: msg,
      });
      onShowToast(msg, 'error');
    } finally {
      setSyncingId(null);
    }
  };

  const handleSaveAndSync = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanHost = host.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (!cleanHost || !username.trim()) {
      onShowToast('Host/IP OLT dan Username wajib diisi.', 'error');
      return;
    }
    const portNum = Number(port) || (mode === 'https' ? 443 : mode === 'telnet' ? 23 : 80);
    const payload: OltDevice = {
      ...(editingOlt || {}),
      id: editingOlt ? editingOlt.id : `OLT-${Date.now()}`,
      name: name.trim() || editingOlt?.name || cleanHost,
      vendor,
      host: cleanHost,
      port: portNum,
      mode,
      username: username.trim(),
      password,
      keepPassword: true,
      lastSyncStatus: editingOlt?.lastSyncStatus ?? 'idle',
    };
    onSaveOltDevice(payload, Boolean(editingOlt));
    setSelectedOltId(payload.id);
    setModalOpen(false);
    setViewMode('detail');
    await syncOltDevice(payload);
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
        await syncOltDevice(activeOlt);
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
      const matchStatus = ontStatusFilter === 'Semua' || ont.status === ontStatusFilter;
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
    const aktif = list.filter((o) => o.status === 'Aktif').length;
    return {
      total: list.length,
      aktif,
      tidakAktif: list.length - aktif,
    };
  }, [activeOlt?.ontList]);

  return (
    <div className="space-y-5">
      {viewMode === 'list' && (
        <section className="space-y-4">
          <div className="bg-emerald-800 text-white rounded-2xl px-5 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Server className="w-5 h-5 text-emerald-200" />
              <h2 className="text-base sm:text-lg font-bold tracking-tight">
                Kontrol &amp; Monitoring OLT
              </h2>
            </div>
            <button
              type="button"
              onClick={openAddModal}
              className="min-h-[38px] px-4 py-1.5 rounded-xl bg-white text-emerald-900 hover:bg-emerald-50 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Tambah OLT
            </button>
          </div>

          {oltDevices.length === 0 ? (
            <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center space-y-3">
              <Server className="w-10 h-10 text-emerald-700 mx-auto" />
              <h3 className="font-bold text-slate-900 text-base">Belum Ada Perangkat OLT</h3>
              <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                Tambahkan perangkat OLT (ZTE, Huawei, VSOL, HiOSO, C-Data) untuk memantau CPU, Memori, suhu PON, status PON aktif, serta redaman optik RX/TX, jarak, dan status ONT pelanggan.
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
                    <div>
                      <h3 className="font-bold text-slate-900 text-base">{olt.name}</h3>
                      <p className="text-xs font-mono text-slate-500">
                        {olt.vendor.toUpperCase()} · {olt.mode.toUpperCase()} · {olt.host}:{olt.port}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-lg border ${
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
        <section className="space-y-4">
          {/* Header Bar */}
          <div className="bg-emerald-800 text-white rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className="min-h-[36px] min-w-[36px] rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold truncate">{activeOlt.name}</h2>
                <p className="text-[11px] font-mono text-emerald-100 truncate">
                  {activeOlt.vendor.toUpperCase()} · {activeOlt.host}:{activeOlt.port} ({activeOlt.mode.toUpperCase()})
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {oltDevices.length > 1 && (
                <select
                  value={activeOlt.id}
                  onChange={(e) => setSelectedOltId(e.target.value)}
                  className="min-h-[36px] px-2.5 py-1 rounded-xl bg-white/15 border border-white/20 text-xs font-semibold text-white outline-none cursor-pointer"
                >
                  {oltDevices.map((d) => (
                    <option key={d.id} value={d.id} className="text-slate-900">
                      {d.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => openEditModal(activeOlt)}
                className="min-h-[36px] px-3 py-1 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
                Edit
              </button>
              <button
                type="button"
                disabled={syncingId === activeOlt.id}
                onClick={() => void syncOltDevice(activeOlt)}
                className="min-h-[36px] px-3 py-1 rounded-xl bg-white text-emerald-900 hover:bg-emerald-50 disabled:opacity-50 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncingId === activeOlt.id ? 'animate-spin' : ''}`}
                />
                Sync OLT
              </button>
            </div>
          </div>

          {/* Diagnostics on failure */}
          {activeOlt.lastSyncError && activeOlt.lastSyncStatus === 'error' && (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-xs text-red-900 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <div>
                  <p className="font-bold">Gagal Terhubung ke OLT</p>
                  <p className="mt-0.5">{activeOlt.lastSyncError}</p>
                </div>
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
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Penggunaan CPU</span>
                <Cpu className="w-4 h-4 text-emerald-700" />
              </div>
              <p className="mt-1.5 text-2xl font-extrabold font-mono text-slate-900">
                {typeof activeOlt.cpuPercent === 'number' ? `${activeOlt.cpuPercent}%` : '-'}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Sync {formatTimeOnlyIndo(activeOlt.lastSyncAt)}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Penggunaan Memori</span>
                <HardDrive className="w-4 h-4 text-emerald-700" />
              </div>
              <p className="mt-1.5 text-2xl font-extrabold font-mono text-slate-900">
                {typeof activeOlt.memoryPercent === 'number' ? `${activeOlt.memoryPercent}%` : '-'}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Uptime: {activeOlt.uptime || '-'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Port PON Aktif</span>
                <Network className="w-4 h-4 text-emerald-700" />
              </div>
              <p className="mt-1.5 text-2xl font-extrabold font-mono text-emerald-800">
                {activePonCount} / {(activeOlt.ponPorts || []).length}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                ONT Aktif: {ontSummary.aktif} · Mati: {ontSummary.tidakAktif}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Suhu Perangkat / PON</span>
                <Thermometer className="w-4 h-4 text-amber-600" />
              </div>
              <p className="mt-1.5 text-2xl font-extrabold font-mono text-slate-900">
                {typeof activeOlt.temperatureC === 'number' ? `${activeOlt.temperatureC}°C` : '-'}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {typeof activeOlt.temperatureC === 'number' && activeOlt.temperatureC >= 65
                  ? 'Suhu tinggi — cek fan/pendingin'
                  : 'Kondisi suhu normal'}
              </p>
            </div>
          </div>

          {/* PON Port Status Strip */}
          {(activeOlt.ponPorts || []).length > 0 && (
            <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-emerald-700" />
                Status Port PON &amp; Suhu Modul Optik
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(activeOlt.ponPorts || []).map((pon) => (
                  <div
                    key={pon.portName}
                    className={`rounded-xl p-3 border text-xs ${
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
                    <p className="text-[11px] text-slate-600 font-mono mt-1">
                      ONT: {pon.onlineOntCount}/{pon.totalOntCount}
                      {typeof pon.txPowerDbm === 'number' ? ` · TX ${pon.txPowerDbm} dBm` : ''}
                      {typeof pon.temperatureC === 'number' ? ` · ${pon.temperatureC}°C` : ''}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Daftar Data ONT */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Daftar ONT Terdaftar ({filteredOntList.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Redaman optik RX/TX (dBm), jarak ke OLT, penyebab non-aktif (LOS / Power Off), dan riwayat aktif/tidak aktif.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={ontSearch}
                    onChange={(e) => setOntSearch(e.target.value)}
                    placeholder="Cari SN / pelanggan / PON..."
                    className="min-h-[38px] pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
                  />
                </div>
                <select
                  value={ontStatusFilter}
                  onChange={(e) =>
                    setOntStatusFilter(e.target.value as 'Semua' | 'Aktif' | 'Tidak Aktif')
                  }
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-emerald-700 cursor-pointer"
                >
                  <option value="Semua">Semua ({ontSummary.total})</option>
                  <option value="Aktif">Aktif ({ontSummary.aktif})</option>
                  <option value="Tidak Aktif">Tidak Aktif ({ontSummary.tidakAktif})</option>
                </select>
              </div>
            </div>

            {filteredOntList.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-500 space-y-1">
                <p className="font-semibold text-slate-700">
                  Belum ada data ONT untuk ditampilkan.
                </p>
                <p>
                  Tekan <strong>Sync OLT</strong> untuk menarik data ONT langsung dari perangkat OLT Anda.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredOntList.map((ont) => {
                  const rxBadge = getRxQualityBadge(ont.rxPowerDbm);
                  const isBusy = ontBusyId === ont.id;
                  return (
                    <div
                      key={ont.id}
                      className="rounded-xl border border-slate-200 p-3.5 space-y-2 hover:bg-slate-50/70 transition"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                                ont.status === 'Aktif'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-red-50 text-red-700 border-red-200'
                              }`}
                            >
                              {ont.status === 'Aktif' ? (
                                <Wifi className="w-3 h-3" />
                              ) : (
                                <WifiOff className="w-3 h-3" />
                              )}
                              {ont.status}
                            </span>
                            {ont.status === 'Tidak Aktif' && ont.inactiveReason && ont.inactiveReason !== '-' && (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                                Penyebab: {ont.inactiveReason}
                              </span>
                            )}
                            <span className="font-bold text-sm text-slate-900">
                              {ont.customerName}
                            </span>
                          </div>
                          <p className="text-xs font-mono text-slate-500 mt-0.5">
                            PON {ont.ponPort} · ONT #{ont.ontIndex} · SN {ont.sn}
                            {ont.pppoeUsername ? ` · PPPoE ${ont.pppoeUsername}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleOntAction(ont, 'refresh')}
                            className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                            Cek
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleOntAction(ont, 'reboot')}
                            className="min-h-[32px] px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-xs font-semibold text-amber-900 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Reboot ONT
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] pt-1 border-t border-slate-100">
                        <div>
                          <span className="text-slate-500 block">Redaman RX</span>
                          <span
                            className={`inline-block mt-0.5 font-mono font-bold px-1.5 py-0.5 rounded border ${rxBadge.cls}`}
                          >
                            {rxBadge.label}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">TX Optik</span>
                          <span className="font-mono font-bold text-slate-800">
                            {typeof ont.txPowerDbm === 'number' ? `${ont.txPowerDbm.toFixed(2)} dBm` : '-'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Jarak ke OLT</span>
                          <span className="font-mono font-bold text-slate-800">
                            {formatDistance(ont.distanceMeters)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Terakhir Aktif / Mati</span>
                          <span className="font-mono text-slate-700 block truncate">
                            {ont.status === 'Aktif'
                              ? `Aktif: ${formatDateTimeIndo(ont.lastActiveAt)}`
                              : `Mati: ${formatDateTimeIndo(ont.lastInactiveAt)}`}
                          </span>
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
          <div className="bg-white rounded-2xl w-full max-w-md border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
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
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Perangkat OLT
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="OLT Server Pusat ZTE"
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
                      if (found) setPort(String(found.defaultPort));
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

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    IP Publik / Host OLT *
                  </label>
                  <input
                    type="text"
                    required
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="103.xxx.xxx.xxx"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Port *</label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    required
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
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
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin / zte"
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
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••"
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
                </div>
              </div>

              <button
                type="submit"
                disabled={Boolean(syncingId)}
                className="w-full min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {syncingId && <RefreshCw className="w-4 h-4 animate-spin" />}
                Simpan &amp; Hubungkan ke Cloud
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

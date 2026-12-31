import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  Edit2,
  Plus,
  RefreshCw,
  Router,
  Search,
  ShieldAlert,
  Trash2,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import type { MikrotikPppProfile, MikrotikRouter, WifiPackage } from '../types/billing';
import { formatRupiah } from '../utils/billing';

interface PackagesViewProps {
  authToken: string;
  packages: WifiPackage[];
  routers: MikrotikRouter[];
  onSavePackage: (pkg: WifiPackage, isEdit: boolean) => void;
  onDeletePackage: (id: string) => void;
  onShowToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
  onBackToDashboard?: () => void;
}

type ServiceType = 'pppoe' | 'hotspot' | 'both';

function formatServiceTypeLabel(serviceType?: ServiceType): string {
  switch (serviceType) {
    case 'hotspot':
      return 'Hotspot';
    case 'both':
      return 'PPPoE & Hotspot';
    default:
      return 'PPPoE';
  }
}

function compactSpeedLabel(pkg: WifiPackage): string {
  const down = (pkg.downloadSpeed || '').trim();
  const up = (pkg.uploadSpeed || '').trim();
  const shorten = (raw: string) =>
    raw
      .replace(/\s*mbps\s*/gi, 'M')
      .replace(/\s*kbps\s*/gi, 'K')
      .replace(/\s+/g, '');
  if (down && up) {
    return `${shorten(up)}/${shorten(down)}`;
  }
  if (down || up) {
    return shorten(down || up);
  }
  const fallback = (pkg.speed || '').trim();
  if (!fallback || fallback === '-') return '';
  return shorten(fallback.replace(/\s*\/\s*/g, '/'));
}

function formatPackageCompactMeta(pkg: WifiPackage): string {
  const parts: string[] = [];
  const limit = compactSpeedLabel(pkg);
  if (limit) parts.push(limit);
  if (pkg.pppoeProfile && pkg.pppoeProfile.trim()) {
    parts.push(pkg.pppoeProfile.trim());
  }
  if (pkg.serviceType === 'hotspot') {
    parts.push('Hotspot');
  } else if (pkg.serviceType === 'both') {
    parts.push('PPPoE & Hotspot');
  }
  return parts.length > 0 ? parts.join(' · ') : 'Belum ada detail limit/profil';
}

export function PackagesView({
  authToken,
  packages,
  routers,
  onSavePackage,
  onDeletePackage,
  onShowToast,
  onBackToDashboard,
}: PackagesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [serviceFilter, setServiceFilter] = useState<'all' | ServiceType>('all');
  const [selectedPkg, setSelectedPkg] = useState<WifiPackage | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingPkg, setEditingPkg] = useState<WifiPackage | null>(null);

  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [serviceType, setServiceType] = useState<ServiceType>('pppoe');
  const [downloadSpeed, setDownloadSpeed] = useState('');
  const [uploadSpeed, setUploadSpeed] = useState('');
  const [burstLimit, setBurstLimit] = useState('');
  const [pppoeProfile, setPppoeProfile] = useState('');
  const [isolirProfile, setIsolirProfile] = useState('');
  const [description, setDescription] = useState('');

  const [selectedRouterId, setSelectedRouterId] = useState(() => routers[0]?.id ?? '');
  const [routerProfiles, setRouterProfiles] = useState<MikrotikPppProfile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(false);

  const openAdd = () => {
    setEditingPkg(null);
    setName('');
    setPrice('');
    setServiceType('pppoe');
    setDownloadSpeed('');
    setUploadSpeed('');
    setBurstLimit('');
    setPppoeProfile('');
    setIsolirProfile('');
    setDescription('');
    setModalOpen(true);
  };

  const openEdit = (pkg: WifiPackage) => {
    setSelectedPkg(null);
    setConfirmDeleteId(null);
    setEditingPkg(pkg);
    setName(pkg.name);
    setPrice(pkg.price !== undefined && pkg.price !== null ? String(pkg.price) : '0');
    setServiceType(pkg.serviceType || 'pppoe');
    setDownloadSpeed(pkg.downloadSpeed || pkg.speed || '');
    setUploadSpeed(pkg.uploadSpeed || '');
    setBurstLimit(pkg.burstLimit || '');
    setPppoeProfile(pkg.pppoeProfile || '');
    setIsolirProfile(pkg.isolirProfile || '');
    setDescription(pkg.description || '');
    setModalOpen(true);
  };

  const handleLoadMikrotikProfiles = async () => {
    const router = routers.find((r) => r.id === selectedRouterId) || routers[0];
    if (!router) {
      onShowToast('Tambahkan router MikroTik terlebih dahulu untuk memuat profil PPPoE.', 'warning');
      return;
    }
    setLoadingProfiles(true);
    try {
      const res = await fetch('/api/mikrotik/profiles', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ router }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        profiles?: MikrotikPppProfile[];
        error?: string;
      };
      if (!res.ok || !json.ok || !json.profiles) {
        onShowToast(json.error || 'Gagal memuat profil PPPoE dari MikroTik.', 'error');
        return;
      }
      setRouterProfiles(json.profiles);
      onShowToast(`${json.profiles.length} profil PPPoE dimuat dari ${router.name}`);
    } catch {
      onShowToast('Tidak dapat menghubungi server untuk memuat profil PPPoE.', 'error');
    } finally {
      setLoadingProfiles(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const rawPriceDigits = String(price ?? '').replace(/[^0-9]/g, '');
    const parsedPrice = rawPriceDigits ? Math.max(0, Number(rawPriceDigits) || 0) : 0;
    const cleanDown = downloadSpeed.trim();
    const cleanUp = uploadSpeed.trim();

    if (!cleanName) {
      onShowToast('Nama Paket wajib diisi.', 'error');
      return;
    }

    const speedSummary =
      cleanDown && cleanUp && cleanDown.toLowerCase() !== cleanUp.toLowerCase()
        ? `${cleanDown} / ${cleanUp}`
        : cleanDown || cleanUp || '-';

    const nextPkg: WifiPackage = {
      id: editingPkg ? editingPkg.id : `PKG-${Date.now()}`,
      name: cleanName,
      price: parsedPrice,
      speed: speedSummary,
      serviceType,
      downloadSpeed: cleanDown || undefined,
      uploadSpeed: cleanUp || undefined,
      burstLimit: burstLimit.trim() || undefined,
      pppoeProfile: pppoeProfile.trim() || undefined,
      isolirProfile: isolirProfile.trim() || undefined,
      description: description.trim() || undefined,
    };

    onSavePackage(nextPkg, Boolean(editingPkg));
    setModalOpen(false);
  };

  const handleConfirmDelete = (pkgId: string) => {
    onDeletePackage(pkgId);
    setConfirmDeleteId(null);
    setSelectedPkg(null);
  };

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return packages.filter((p) => {
      const pService = p.serviceType || 'pppoe';
      if (serviceFilter !== 'all' && pService !== serviceFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.speed.toLowerCase().includes(q) ||
        (p.pppoeProfile && p.pppoeProfile.toLowerCase().includes(q)) ||
        (p.burstLimit && p.burstLimit.toLowerCase().includes(q)) ||
        (p.isolirProfile && p.isolirProfile.toLowerCase().includes(q)) ||
        (p.description && p.description.toLowerCase().includes(q))
      );
    });
  }, [packages, searchQuery, serviceFilter]);

  return (
    <div className="space-y-3 pb-24 sm:pb-20">
      {/* Compact Header & Search */}
      <div className="bg-white rounded-2xl p-3 sm:p-4 border border-slate-200 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {onBackToDashboard && (
              <button
                type="button"
                onClick={onBackToDashboard}
                aria-label="Kembali ke Dashboard"
                className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 inline-flex items-center justify-center transition cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <h2 className="font-bold text-sm sm:text-base text-slate-900 truncate">
                Paket WiFi
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500 tabular-nums">
                {packages.length} paket terdaftar · Ketuk baris untuk detail spesifikasi
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'pppoe', label: 'PPPoE' },
                { id: 'hotspot', label: 'Hotspot' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setServiceFilter(opt.id)}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition whitespace-nowrap cursor-pointer ${
                  serviceFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama paket, limit, atau profil..."
            className="w-full min-h-[40px] pl-9 pr-8 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:bg-white focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Hapus pencarian"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Compact Row Card List */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl p-8 sm:p-10 text-center border border-slate-200 space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
            <Wifi className="w-5 h-5" />
          </div>
          <p className="text-sm font-bold text-slate-800">
            {packages.length === 0 ? 'Belum Ada Paket WiFi' : 'Paket Tidak Ditemukan'}
          </p>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            {packages.length === 0
              ? 'Tambahkan paket WiFi lengkap dengan harga, limit kecepatan, burst, profil MikroTik, dan isolir.'
              : 'Tidak ada paket yang cocok dengan filter atau kata kunci pencarian.'}
          </p>
          {packages.length === 0 ? (
            <button
              type="button"
              onClick={openAdd}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Buat Paket Pertama
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setServiceFilter('all');
              }}
              className="min-h-[38px] px-4 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
            >
              Reset Pencarian
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
          {filtered.map((pkg) => (
            <button
              key={pkg.id}
              type="button"
              onClick={() => {
                setConfirmDeleteId(null);
                setSelectedPkg(pkg);
              }}
              className="w-full min-h-[62px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 active:bg-emerald-50/40 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-700"
            >
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-sm text-slate-900 truncate">{pkg.name}</p>
                <p className="text-xs text-slate-500 font-mono truncate mt-0.5">
                  {formatPackageCompactMeta(pkg)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="text-right">
                  <span className="text-sm font-bold font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                    {formatRupiah(pkg.price)}
                  </span>
                  <span className="hidden sm:inline text-[11px] text-slate-400 font-normal">
                    /bln
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Floating Add Button */}
      <button
        type="button"
        onClick={openAdd}
        className="fixed right-4 bottom-20 lg:right-8 lg:bottom-7 z-30 min-h-[46px] px-4 py-2.5 rounded-full bg-emerald-800 hover:bg-emerald-900 text-white text-xs sm:text-sm font-semibold shadow-lg shadow-emerald-950/20 inline-flex items-center gap-1.5 transition active:scale-95 cursor-pointer whitespace-nowrap"
      >
        <Plus className="w-4 h-4 shrink-0" />
        <span>Tambah Paket</span>
      </button>

      {/* Package Detail Modal */}
      {selectedPkg && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            setSelectedPkg(null);
            setConfirmDeleteId(null);
          }}
        >
          <div
            className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] overflow-y-auto space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">
                  Detail Spesifikasi · {formatServiceTypeLabel(selectedPkg.serviceType)}
                </p>
                <h3 className="font-bold text-lg text-slate-900 mt-0.5 truncate">
                  {selectedPkg.name}
                </h3>
                <p className="text-xl font-extrabold font-mono tabular-nums text-emerald-800 mt-1">
                  {formatRupiah(selectedPkg.price)}
                  <span className="text-xs font-normal text-slate-500"> /bulan</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedPkg(null);
                  setConfirmDeleteId(null);
                }}
                aria-label="Tutup detail"
                className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-slate-100 border-y border-slate-100 text-xs">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-500 inline-flex items-center gap-1.5">
                  <Wifi className="w-3.5 h-3.5 text-slate-400" />
                  Jenis Layanan
                </span>
                <span className="font-semibold text-slate-900">
                  {formatServiceTypeLabel(selectedPkg.serviceType)}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-500 inline-flex items-center gap-1.5">
                  <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                  Limit Download
                </span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {selectedPkg.downloadSpeed || selectedPkg.speed || '-'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-500 inline-flex items-center gap-1.5">
                  <ArrowUp className="w-3.5 h-3.5 text-orange-600" />
                  Limit Upload
                </span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {selectedPkg.uploadSpeed || selectedPkg.speed || '-'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-500 inline-flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-amber-600" />
                  Burst Limit
                </span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {selectedPkg.burstLimit || 'Tidak diatur'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-500 inline-flex items-center gap-1.5">
                  <Router className="w-3.5 h-3.5 text-emerald-700" />
                  Profil MikroTik
                </span>
                <span className="font-mono font-semibold text-emerald-800 truncate max-w-[55%]">
                  {selectedPkg.pppoeProfile || 'Belum ditautkan'}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-500 inline-flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-red-600" />
                  Profil Isolir
                </span>
                <span className="font-mono font-semibold text-slate-900 truncate max-w-[55%]">
                  {selectedPkg.isolirProfile || 'Ikuti default workspace'}
                </span>
              </div>
            </div>

            {selectedPkg.description && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-500">Catatan / Deskripsi</p>
                <p className="text-xs text-slate-700 leading-relaxed">{selectedPkg.description}</p>
              </div>
            )}

            {confirmDeleteId === selectedPkg.id ? (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-2.5">
                <p className="text-xs font-semibold text-red-900">
                  Hapus paket &ldquo;{selectedPkg.name}&rdquo;? Pelanggan lama tetap tersimpan, namun paket tidak lagi muncul di pilihan baru.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="flex-1 min-h-[38px] rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirmDelete(selectedPkg.id)}
                    className="flex-1 min-h-[38px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Ya, Hapus
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => openEdit(selectedPkg)}
                  className="flex-1 min-h-[42px] px-4 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  Edit Paket
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(selectedPkg.id)}
                  className="min-h-[42px] px-4 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">
                {editingPkg ? 'Edit Paket WiFi' : 'Tambah Paket WiFi'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Tutup form"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Paket
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Contoh: Paket Smart"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Harga Bulanan (Rp)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    placeholder="150000"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono tabular-nums outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-700 mb-1">
                  Jenis Layanan
                </span>
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl">
                  {(
                    [
                      { id: 'pppoe', label: 'PPPoE' },
                      { id: 'hotspot', label: 'Hotspot' },
                      { id: 'both', label: 'Keduanya' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setServiceType(opt.id)}
                      className={`min-h-[34px] rounded-lg text-xs font-semibold transition cursor-pointer ${
                        serviceType === opt.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Limit Download
                  </label>
                  <input
                    type="text"
                    required
                    value={downloadSpeed}
                    onChange={(e) => setDownloadSpeed(e.target.value)}
                    placeholder="Contoh: 5M"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Limit Upload
                  </label>
                  <input
                    type="text"
                    value={uploadSpeed}
                    onChange={(e) => setUploadSpeed(e.target.value)}
                    placeholder="Contoh: 5M"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Burst Limit (Opsional)
                  </label>
                  <input
                    type="text"
                    value={burstLimit}
                    onChange={(e) => setBurstLimit(e.target.value)}
                    placeholder="Contoh: 10M/10M"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Profil Isolir (Opsional)
                  </label>
                  <input
                    type="text"
                    value={isolirProfile}
                    onChange={(e) => setIsolirProfile(e.target.value)}
                    placeholder="Default workspace"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Router className="w-3.5 h-3.5 text-emerald-700" />
                    Profil PPPoE / Hotspot MikroTik
                  </label>
                  {routers.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      {routers.length > 1 && (
                        <select
                          value={selectedRouterId}
                          onChange={(e) => setSelectedRouterId(e.target.value)}
                          className="min-h-[32px] px-2 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700 outline-none"
                        >
                          {routers.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      )}
                      <button
                        type="button"
                        disabled={loadingProfiles}
                        onClick={() => void handleLoadMikrotikProfiles()}
                        className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-slate-300 text-emerald-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${loadingProfiles ? 'animate-spin' : ''}`}
                        />
                        {loadingProfiles ? 'Memuat...' : 'Ambil Profil Router'}
                      </button>
                    </div>
                  )}
                </div>

                {routerProfiles.length > 0 && (
                  <select
                    value={routerProfiles.some((rp) => rp.name === pppoeProfile) ? pppoeProfile : ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPppoeProfile(val);
                      const found = routerProfiles.find((rp) => rp.name === val);
                      if (found?.rateLimit && !downloadSpeed.trim()) {
                        const parts = found.rateLimit.split('/');
                        if (parts.length >= 2) {
                          setUploadSpeed(parts[0]);
                          setDownloadSpeed(parts[1]);
                        }
                      }
                    }}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-mono text-slate-800 outline-none focus:border-emerald-700"
                  >
                    <option value="">-- Pilih dari profil MikroTik ({routerProfiles.length}) --</option>
                    {routerProfiles.map((rp) => (
                      <option key={rp.id} value={rp.name}>
                        {rp.name}
                        {rp.rateLimit ? ` (${rp.rateLimit})` : ''}
                      </option>
                    ))}
                  </select>
                )}

                <input
                  type="text"
                  value={pppoeProfile}
                  onChange={(e) => setPppoeProfile(e.target.value)}
                  placeholder="Nama profil di MikroTik (mis: 5Mb atau 10M)"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono outline-none focus:border-emerald-700"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Deskripsi Paket (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Cocok untuk rumah 2-4 perangkat, unlimited tanpa FUP."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              <div className="pt-2 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-sm font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[42px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-semibold cursor-pointer"
                >
                  {editingPkg ? 'Simpan Perubahan' : 'Simpan Paket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

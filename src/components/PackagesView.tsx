import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Edit2,
  Plus,
  RefreshCw,
  Router,
  Search,
  Trash2,
  Wifi,
  X,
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
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPkg, setEditingPkg] = useState<WifiPackage | null>(null);

  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [downloadSpeed, setDownloadSpeed] = useState('');
  const [uploadSpeed, setUploadSpeed] = useState('');
  const [pppoeProfile, setPppoeProfile] = useState('');
  const [description, setDescription] = useState('');

  const [selectedRouterId, setSelectedRouterId] = useState(() => routers[0]?.id ?? '');
  const [routerProfiles, setRouterProfiles] = useState<MikrotikPppProfile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(false);

  const openAdd = () => {
    setEditingPkg(null);
    setName('');
    setPrice('');
    setDownloadSpeed('');
    setUploadSpeed('');
    setPppoeProfile('');
    setDescription('');
    setModalOpen(true);
  };

  const openEdit = (pkg: WifiPackage) => {
    setEditingPkg(pkg);
    setName(pkg.name);
    setPrice(pkg.price !== undefined && pkg.price !== null ? String(pkg.price) : '0');
    setDownloadSpeed(pkg.downloadSpeed || pkg.speed || '');
    setUploadSpeed(pkg.uploadSpeed || '');
    setPppoeProfile(pkg.pppoeProfile || '');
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
      downloadSpeed: cleanDown || undefined,
      uploadSpeed: cleanUp || undefined,
      pppoeProfile: pppoeProfile.trim() || undefined,
      description: description.trim() || undefined,
    };

    onSavePackage(nextPkg, Boolean(editingPkg));
    setModalOpen(false);
  };

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return packages;
    return packages.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.speed.toLowerCase().includes(q) ||
        (p.pppoeProfile && p.pppoeProfile.toLowerCase().includes(q)) ||
        (p.description && p.description.toLowerCase().includes(q))
    );
  }, [packages, searchQuery]);

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="bg-white rounded-2xl p-3 sm:p-4 border border-slate-200 space-y-2.5 sm:space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-bold text-sm sm:text-base text-slate-900 truncate">
              Paket Internet ({packages.length})
            </h2>
            <p className="hidden sm:block text-xs text-slate-500 mt-0.5">
              Atur paket WiFi beserta kecepatan Upload/Download dan hubungkan ke Profil PPPoE MikroTik.
            </p>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {onBackToDashboard && (
              <button
                type="button"
                onClick={onBackToDashboard}
                className="min-h-[38px] px-2.5 sm:px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Kembali ke Dashboard</span>
              </button>
            )}
            <button
              type="button"
              onClick={openAdd}
              className="min-h-[38px] px-3 sm:px-4 py-1.5 rounded-xl theme-btn-primary text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs transition whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span className="sm:hidden">Tambah</span>
              <span className="hidden sm:inline">Tambah Paket</span>
            </button>
          </div>
        </div>

        <div className="relative w-full max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama paket, profil PPPoE, atau deskripsi..."
            className="w-full min-h-[42px] pl-10 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:bg-white focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 transition"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl p-10 text-center border border-slate-200 space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
            <Wifi className="w-6 h-6" />
          </div>
          <p className="text-sm font-bold text-slate-800">
            {packages.length === 0 ? 'Belum Ada Daftar Paket' : 'Paket Tidak Ditemukan'}
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {packages.length === 0
              ? 'Tambahkan paket WiFi lengkap dengan harga, kecepatan Upload/Download, dan profil PPPoE MikroTik agar muncul saat tambah pelanggan dan di portal klien.'
              : 'Tidak ada paket yang cocok dengan kata kunci pencarian.'}
          </p>
          {packages.length === 0 && (
            <button
              type="button"
              onClick={openAdd}
              className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Buat Paket Pertama
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filtered.map((pkg) => (
            <article
              key={pkg.id}
              className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-bold text-base text-slate-900 truncate">{pkg.name}</h3>
                    <p className="text-lg font-extrabold font-mono tabular-nums text-emerald-800 mt-0.5">
                      {formatRupiah(pkg.price)}
                      <span className="text-xs font-normal text-slate-500">/bulan</span>
                    </p>
                  </div>
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                    <Wifi className="w-4 h-4" />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs">
                  <div>
                    <span className="text-[11px] text-slate-500 flex items-center gap-1">
                      <ArrowDown className="w-3 h-3 text-blue-600" />
                      Download
                    </span>
                    <p className="font-bold text-slate-900 mt-0.5 truncate">
                      {pkg.downloadSpeed || pkg.speed || '-'}
                    </p>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 flex items-center gap-1">
                      <ArrowUp className="w-3 h-3 text-orange-600" />
                      Upload
                    </span>
                    <p className="font-bold text-slate-900 mt-0.5 truncate">
                      {pkg.uploadSpeed || pkg.speed || '-'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 text-xs">
                  <Router className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span className="text-slate-500">Profil MikroTik:</span>
                  <span className="font-mono font-semibold text-emerald-800 truncate">
                    {pkg.pppoeProfile || 'Belum ditautkan'}
                  </span>
                </div>

                {pkg.description && (
                  <p className="text-xs text-slate-600 leading-relaxed line-clamp-3">
                    {pkg.description}
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => openEdit(pkg)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => onDeletePackage(pkg.id)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">
                {editingPkg ? 'Edit Paket Internet' : 'Tambah Paket Internet'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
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
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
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
                    placeholder="0 atau 150000"
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Kecepatan Download
                  </label>
                  <input
                    type="text"
                    required
                    value={downloadSpeed}
                    onChange={(e) => setDownloadSpeed(e.target.value)}
                    placeholder="Contoh: 10 Mbps"
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Kecepatan Upload
                  </label>
                  <input
                    type="text"
                    value={uploadSpeed}
                    onChange={(e) => setUploadSpeed(e.target.value)}
                    placeholder="Contoh: 5 Mbps"
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                    <Router className="w-3.5 h-3.5 text-emerald-700" />
                    Profil PPPoE MikroTik
                  </label>
                  {routers.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      {routers.length > 1 && (
                        <select
                          value={selectedRouterId}
                          onChange={(e) => setSelectedRouterId(e.target.value)}
                          className="min-h-[32px] px-2 rounded-lg border border-emerald-200 bg-white text-[11px] font-medium text-slate-700 outline-none"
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
                        className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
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
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-emerald-200 bg-white text-xs font-mono text-slate-800 outline-none focus:border-emerald-700"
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
                  placeholder="Nama profil PPPoE di MikroTik (mis: 10M atau Full)"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono outline-none focus:border-emerald-700"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Deskripsi Paket
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Contoh: Cocok untuk keluarga 4-6 perangkat, streaming HD lancar & unlimited tanpa FUP."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              <div className="pt-2 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-sm font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-semibold cursor-pointer"
                >
                  {editingPkg ? 'Simpan Perubahan Paket' : 'Simpan Paket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

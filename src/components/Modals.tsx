import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Banknote,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  ContactRound,
  Eye,
  EyeOff,
  RefreshCw,
  Router,
  Search,
  ShieldAlert,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import type {
  ActivationStatus,
  ActivityLogEntry,
  ConfirmDialogState,
  Customer,
  MikrotikCustomerStatus,
  MikrotikPppProfile,
  MikrotikRouter,
  PaymentMethod,
  PaymentMethodLabels,
  ReceiptExtraFeeItem,
  StatusNotificationEvent,
  WifiPackage,
} from '../types/billing';
import {
  normalizeExtraFees,
  numberToTerbilangIndo,
  parseRupiahInput,
} from '../utils/officialReceipt';
import {
  formatClientSpeedRate,
  formatDateTimeIndo,
  formatDateTimeWIB,
  formatFirstBillingPeriodLabel,
  formatMikrotikUptime,
  formatRupiah,
  formatTanggalLengkap,
  formatTrafficBytes,
  getDefaultFirstBillingDate,
  getMonthYearLabel,
  getPaymentMethodLabel,
  getTodayISO,
  getUsagePeriod,
  METODE_PEMBAYARAN,
  normalizePhoneFromContact,
} from '../utils/billing';
import {
  buildNotificationSemanticKey,
  deduplicateNotificationItems,
  DEFAULT_NOTIFICATION_SOUND_PREFS,
  hasOfficialCustomerCode,
  isNotificationActivity,
  NOTIFICATION_SOUND_OPTIONS,
  type NotificationSoundPrefs,
  type NotificationSoundTone,
} from '../utils/notificationSound';

/* ================= CUSTOMER FORM MODAL ================= */
interface CustomerFormModalProps {
  isOpen: boolean;
  authToken: string;
  editingCustomer: Customer | null;
  suggestedId: string;
  routers: MikrotikRouter[];
  packages: WifiPackage[];
  isKasirFieldRestricted?: boolean;
  onClose: () => void;
  onSave: (
    data: Customer,
    previousId?: string,
    mikrotikOptions?: { syncToMikrotik: boolean; previousPppoeUsername?: string }
  ) => Promise<string | null>;
}

export function CustomerFormModal({
  isOpen,
  authToken,
  editingCustomer,
  suggestedId,
  routers,
  packages,
  isKasirFieldRestricted = false,
  onClose,
  onSave,
}: CustomerFormModalProps) {
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [packageName, setPackageName] = useState('');
  const [monthlyFee, setMonthlyFee] = useState('');
  const [pppoeUsername, setPppoeUsername] = useState('');
  const [pppoePassword, setPppoePassword] = useState('');
  const [showPppoePass, setShowPppoePass] = useState(false);
  const [pppoeProfile, setPppoeProfile] = useState('');
  const [localAddress, setLocalAddress] = useState('');
  const [remoteAddress, setRemoteAddress] = useState('');
  const [routerId, setRouterId] = useState('');
  const [mikrotikStatus, setMikrotikStatus] = useState<MikrotikCustomerStatus>('Aktif');
  const [firstBillingDate, setFirstBillingDate] = useState('');
  const [installationDate, setInstallationDate] = useState('');
  const [installationFee, setInstallationFee] = useState('0');
  const [activationStatus, setActivationStatus] = useState<ActivationStatus>('Menunggu');
  const [syncToMikrotik, setSyncToMikrotik] = useState(false);
  const [routerProfiles, setRouterProfiles] = useState<MikrotikPppProfile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [contactHint, setContactHint] = useState('');
  const [pickingContact, setPickingContact] = useState(false);
  const [liveUsage, setLiveUsage] = useState<{
    downloadBytes: number;
    uploadBytes: number;
    totalBytes: number;
    downloadMbps: number;
    uploadMbps: number;
    updatedAt?: string;
  }>({
    downloadBytes: 0,
    uploadBytes: 0,
    totalBytes: 0,
    downloadMbps: 0,
    uploadMbps: 0,
  });

  // Prevent background cloud/router sync re-renders from wiping local form state while typing
  const wasOpenRef = useRef(false);
  const loadedTargetKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      loadedTargetKeyRef.current = null;
      return;
    }

    const targetKey = editingCustomer ? `edit:${editingCustomer.id}` : 'new';
    const shouldInitialize = !wasOpenRef.current || loadedTargetKeyRef.current !== targetKey;

    if (!shouldInitialize) {
      // Only sync real-time usage preview passively without overwriting any user form inputs
      if (editingCustomer) {
        const dl = editingCustomer.usageDownloadBytes ?? 0;
        const ul = editingCustomer.usageUploadBytes ?? 0;
        setLiveUsage({
          downloadBytes: dl,
          uploadBytes: ul,
          totalBytes: editingCustomer.usageTotalBytes ?? dl + ul,
          downloadMbps: editingCustomer.usageDownloadMbps ?? 0,
          uploadMbps: editingCustomer.usageUploadMbps ?? 0,
          updatedAt: editingCustomer.usageUpdatedAt,
        });
      }
      return;
    }

    wasOpenRef.current = true;
    loadedTargetKeyRef.current = targetKey;
    setFormError('');
    setContactHint('');
    setRouterProfiles([]);
    setShowPppoePass(false);
    setSaving(false);

    if (editingCustomer) {
      setId(editingCustomer.id);
      setName(editingCustomer.name);
      setAddress(editingCustomer.address);
      setWhatsapp(editingCustomer.whatsapp);
      setPackageName(editingCustomer.packageName);
      setMonthlyFee(String(editingCustomer.monthlyFee));
      setPppoeUsername(editingCustomer.pppoeUsername ?? '');
      setPppoePassword(editingCustomer.pppoePassword ?? '');
      setPppoeProfile(editingCustomer.pppoeProfile ?? '');
      setLocalAddress(editingCustomer.localAddress ?? '');
      setRemoteAddress(editingCustomer.remoteAddress ?? editingCustomer.lastIpAddress ?? '');
      setRouterId(editingCustomer.routerId ?? routers[0]?.id ?? '');
      setMikrotikStatus(editingCustomer.mikrotikStatus ?? 'Aktif');
      setFirstBillingDate(editingCustomer.firstBillingDate ?? '');
      setInstallationDate(editingCustomer.installationDate ?? '');
      setInstallationFee(
        typeof editingCustomer.installationFee === 'number' &&
          Number.isFinite(editingCustomer.installationFee) &&
          editingCustomer.installationFee >= 0
          ? String(Math.round(editingCustomer.installationFee))
          : '0'
      );
      setActivationStatus(editingCustomer.activationStatus ?? 'Menunggu');
      setSyncToMikrotik(false);
      const dl = editingCustomer.usageDownloadBytes ?? 0;
      const ul = editingCustomer.usageUploadBytes ?? 0;
      setLiveUsage({
        downloadBytes: dl,
        uploadBytes: ul,
        totalBytes: editingCustomer.usageTotalBytes ?? dl + ul,
        downloadMbps: editingCustomer.usageDownloadMbps ?? 0,
        uploadMbps: editingCustomer.usageUploadMbps ?? 0,
        updatedAt: editingCustomer.usageUpdatedAt,
      });
    } else {
      setId(suggestedId);
      setName('');
      setAddress('');
      setWhatsapp('');
      setPackageName('');
      setMonthlyFee('');
      setPppoeUsername('');
      setPppoePassword('');
      setPppoeProfile('');
      setLocalAddress('');
      setRemoteAddress('');
      setRouterId(routers[0]?.id ?? '');
      setMikrotikStatus('Aktif');
      setFirstBillingDate(getDefaultFirstBillingDate());
      setInstallationDate('');
      setInstallationFee('0');
      setActivationStatus('Menunggu');
      setSyncToMikrotik(Boolean(routers[0]?.id));
      setLiveUsage({
        downloadBytes: 0,
        uploadBytes: 0,
        totalBytes: 0,
        downloadMbps: 0,
        uploadMbps: 0,
      });
    }
  }, [isOpen, editingCustomer, suggestedId, routers]);

  if (!isOpen) return null;

  const handlePickPhoneContact = async () => {
    setContactHint('');
    const nav = navigator as Navigator & {
      contacts?: {
        select: (
          properties: string[],
          options?: { multiple?: boolean }
        ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
      };
    };

    if (!nav.contacts || typeof nav.contacts.select !== 'function') {
      setContactHint(
        'Akses kontak HP langsung tersedia saat membuka aplikasi dari Chrome Android / aplikasi yang sudah diinstal di HP.'
      );
      return;
    }

    setPickingContact(true);
    try {
      const picked = await nav.contacts.select(['name', 'tel'], { multiple: false });
      const first = picked?.[0];
      if (!first) return;
      const rawTel = first.tel?.[0] || '';
      const rawName = first.name?.[0] || '';
      const cleanTel = normalizePhoneFromContact(rawTel);
      if (cleanTel) {
        setWhatsapp(cleanTel);
      } else {
        setContactHint('Kontak yang dipilih tidak memiliki nomor telepon.');
      }
      if (!isKasirFieldRestricted && !name.trim() && rawName.trim()) {
        setName(rawName.trim());
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('frame') || msg.toLowerCase().includes('top-level')) {
        setContactHint(
          'Browser memblokir akses kontak di mode pratinjau. Buka langsung URL aplikasi atau instal sebagai aplikasi Android.'
        );
      } else if (!msg.toLowerCase().includes('abort')) {
        setContactHint('Tidak dapat membuka daftar kontak HP. Pastikan izin kontak diizinkan.');
      }
    } finally {
      setPickingContact(false);
    }
  };

  const handleLoadProfilesFromRouter = async () => {
    if (isKasirFieldRestricted) return;
    const selectedRouter = routers.find((r) => r.id === routerId);
    if (!selectedRouter) {
      setFormError('Pilih Router MikroTik terlebih dahulu.');
      return;
    }
    setFormError('');
    setLoadingProfiles(true);
    try {
      const res = await fetch('/api/mikrotik/profiles', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ router: selectedRouter }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        profiles?: MikrotikPppProfile[];
        error?: string;
      };
      if (!res.ok || !json.ok || !json.profiles) {
        setFormError(json.error || 'Gagal mengambil profil PPPoE dari MikroTik.');
        return;
      }
      setRouterProfiles(json.profiles);
      if (!pppoeProfile && json.profiles[0]?.name) {
        setPppoeProfile(json.profiles[0].name);
      }
    } catch {
      setFormError('Gagal menghubungi server untuk mengambil profil MikroTik.');
    } finally {
      setLoadingProfiles(false);
    }
  };

  const handleSelectPackage = (pkgId: string) => {
    if (isKasirFieldRestricted) return;
    const found = packages.find((p) => p.id === pkgId);
    if (found) {
      setPackageName(found.speed ? `${found.name} (${found.speed})` : found.name);
      setMonthlyFee(String(found.price));
      if (found.pppoeProfile) {
        setPppoeProfile(found.pppoeProfile);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (isKasirFieldRestricted && editingCustomer) {
      setSaving(true);
      try {
        const errorMsg = await onSave(
          {
            ...editingCustomer,
            address: address.trim(),
            whatsapp: whatsapp.trim(),
          },
          editingCustomer.id,
          { syncToMikrotik: false }
        );
        if (errorMsg) setFormError(errorMsg);
      } finally {
        setSaving(false);
      }
      return;
    }

    const trimmedId = id.trim();
    const trimmedName = name.trim();
    if (!trimmedId || !trimmedName) {
      setFormError('ID dan Nama Pelanggan wajib diisi.');
      return;
    }

    const rawFeeDigits = String(monthlyFee ?? '').replace(/[^0-9]/g, '');
    const parsedFee = rawFeeDigits ? Math.max(0, Number(rawFeeDigits) || 0) : 0;

    if (syncToMikrotik) {
      if (!routerId) {
        setFormError('Pilih Router MikroTik terlebih dahulu untuk sinkronisasi ke MikroTik.');
        return;
      }
      if (!pppoeUsername.trim()) {
        setFormError('Username PPPoE wajib diisi jika ingin langsung simpan ke MikroTik.');
        return;
      }
    }

    setSaving(true);
    try {
      const parsedInstallFeeRaw = Number(installationFee);
      const parsedInstallFee =
        Number.isFinite(parsedInstallFeeRaw) && parsedInstallFeeRaw >= 0
          ? Math.round(parsedInstallFeeRaw)
          : 0;
      const errorMsg = await onSave(
        {
          id: trimmedId,
          supabaseId: editingCustomer?.supabaseId,
          name: trimmedName,
          address: address.trim(),
          whatsapp: whatsapp.trim(),
          packageName: packageName.trim(),
          monthlyFee: parsedFee,
          pppoeUsername: pppoeUsername.trim() || undefined,
          pppoePassword: pppoePassword.trim() || undefined,
          pppoeProfile: pppoeProfile.trim() || undefined,
          localAddress: localAddress.trim() || undefined,
          remoteAddress: remoteAddress.trim() || undefined,
          routerId: routerId || undefined,
          mikrotikStatus,
          firstBillingDate: firstBillingDate.trim() || undefined,
          installationDate: installationDate.trim() || undefined,
          installationFee: parsedInstallFee,
          activationStatus,
          previousPppoeProfile: editingCustomer?.previousPppoeProfile,
          lastStatusAt: editingCustomer?.lastStatusAt ?? new Date().toISOString(),
          lastIpAddress: remoteAddress.trim() || editingCustomer?.lastIpAddress,
          lastUptime: editingCustomer?.lastUptime,
          usageDownloadBytes: liveUsage.downloadBytes,
          usageUploadBytes: liveUsage.uploadBytes,
          usageTotalBytes: liveUsage.totalBytes,
          usageDownloadMbps: liveUsage.downloadMbps,
          usageUploadMbps: liveUsage.uploadMbps,
          usageUpdatedAt: liveUsage.updatedAt,
        },
        editingCustomer?.id,
        {
          syncToMikrotik: Boolean(syncToMikrotik && routerId && pppoeUsername.trim()),
          previousPppoeUsername: editingCustomer?.pppoeUsername,
        }
      );

      if (errorMsg) {
        setFormError(errorMsg);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-modal-title"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
        <div className="w-10 h-1 bg-slate-200 rounded-full mx-auto mb-3 sm:hidden" />
        <div className="flex items-center justify-between mb-4">
          <h3 id="customer-modal-title" className="font-bold text-base text-slate-900">
            {isKasirFieldRestricted
              ? 'Ubah Alamat & Nomor HP Pelanggan'
              : editingCustomer
              ? 'Edit Data Pelanggan'
              : 'Tambah Pelanggan Baru'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          {isKasirFieldRestricted && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium px-3 py-2.5 rounded-xl leading-snug">
              Mode Kasir / Penagihan: Anda hanya dapat mengubah <strong>Alamat</strong> dan{' '}
              <strong>Nomor HP / WhatsApp</strong> pelanggan.
            </div>
          )}

          {formError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-medium px-3 py-2 rounded-xl flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* REAL-TIME DATA USAGE & UPTIME (SYNCED VIA MIKROTIK) */}
          {editingCustomer && (
            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Pemakaian Data &amp; Uptime (Sinkron MikroTik)</span>
                </p>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-emerald-200 text-[11px] font-mono font-semibold text-emerald-800">
                  <Clock className="w-3 h-3 shrink-0" />
                  Uptime:{' '}
                  {editingCustomer.lastUptime
                    ? formatMikrotikUptime(editingCustomer.lastUptime)
                    : editingCustomer.mikrotikStatus === 'Aktif'
                    ? '-'
                    : 'Offline'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="bg-white rounded-lg border border-emerald-100 px-2.5 py-1.5">
                  <span className="text-[10px] text-slate-500 block">Unduh</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatTrafficBytes(liveUsage.downloadBytes)}
                  </span>
                </div>
                <div className="bg-white rounded-lg border border-emerald-100 px-2.5 py-1.5">
                  <span className="text-[10px] text-slate-500 block">Unggah</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatTrafficBytes(liveUsage.uploadBytes)}
                  </span>
                </div>
                <div className="bg-white rounded-lg border border-emerald-100 px-2.5 py-1.5">
                  <span className="text-[10px] text-slate-500 block">Total</span>
                  <span className="font-mono font-bold text-emerald-800">
                    {formatTrafficBytes(liveUsage.totalBytes)}
                  </span>
                </div>
              </div>
              <p className="text-[11px] font-mono text-emerald-900 flex flex-wrap justify-between gap-1">
                <span>
                  {formatClientSpeedRate(liveUsage.downloadMbps)} unduh ·{' '}
                  {formatClientSpeedRate(liveUsage.uploadMbps)} unggah
                </span>
                {liveUsage.updatedAt && (
                  <span className="text-emerald-700">
                    Update {formatDateTimeIndo(liveUsage.updatedAt)}
                  </span>
                )}
              </p>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                No. Registrasi / ID
              </label>
              <input
                type="text"
                required
                disabled={isKasirFieldRestricted}
                value={id}
                onChange={(e) => setId(e.target.value)}
                placeholder="BRK-001"
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono font-medium text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 disabled:bg-slate-100 disabled:text-slate-500"
              />
              {editingCustomer &&
                editingCustomer.supabaseId &&
                id === editingCustomer.supabaseId && (
                  <p className="text-[10px] text-amber-700 mt-0.5 leading-tight">
                    Belum ada kode, isi manual (mis. BRK-001).
                  </p>
                )}
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nama Pelanggan
              </label>
              <input
                type="text"
                required
                disabled={isKasirFieldRestricted}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Khoirimah"
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Alamat
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Contoh: Jl. Melati RT 02 / RW 01"
              className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Nomor WhatsApp / HP
            </label>
            <div className="flex items-stretch gap-2">
              <input
                type="tel"
                required
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                placeholder="Contoh: 085233334444"
                className="flex-1 min-w-0 min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20"
              />
              <button
                type="button"
                disabled={pickingContact}
                onClick={() => void handlePickPhoneContact()}
                title="Ambil nomor dari Kontak HP"
                className="min-h-[44px] px-3.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer disabled:opacity-60"
              >
                <ContactRound className="w-4 h-4 shrink-0" />
                <span>{pickingContact ? 'Membuka...' : 'Kontak HP'}</span>
              </button>
            </div>
            {contactHint && (
              <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-1.5 leading-snug">
                {contactHint}
              </p>
            )}
          </div>

          {packages.length > 0 && !isKasirFieldRestricted && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Pilih dari Daftar Paket WiFi
              </label>
              <select
                defaultValue=""
                onChange={(e) => handleSelectPackage(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800 outline-none focus:border-emerald-700"
              >
                <option value="" disabled>
                  -- Pilih paket tersimpan --
                </option>
                {packages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.speed}) — {formatRupiah(p.price)}
                    {p.pppoeProfile ? ` · Profil: ${p.pppoeProfile}` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Paket / Kecepatan WiFi
              </label>
              <input
                type="text"
                required={!isKasirFieldRestricted}
                disabled={isKasirFieldRestricted}
                value={packageName}
                onChange={(e) => setPackageName(e.target.value)}
                placeholder="Contoh: 10 Mbps"
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tagihan Bulanan (Rp)
              </label>
              <input
                type="number"
                inputMode="numeric"
                disabled={isKasirFieldRestricted}
                min={0}
                value={monthlyFee}
                onChange={(e) => setMonthlyFee(e.target.value)}
                placeholder="0 atau 150000"
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
          </div>

          {!isKasirFieldRestricted && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Tanggal / Periode Tagihan Pertama
                </label>
                <span className="text-[11px] font-semibold text-emerald-800">
                  Mulai periode: {formatFirstBillingPeriodLabel(firstBillingDate)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={firstBillingDate}
                  onChange={(e) => setFirstBillingDate(e.target.value)}
                  className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-sm font-mono text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20"
                />
                {firstBillingDate && (
                  <button
                    type="button"
                    onClick={() => setFirstBillingDate('')}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-600 cursor-pointer"
                  >
                    Tagih Sekarang
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-500 leading-snug">
                Pelanggan baru otomatis dijadwalkan mulai ditagih bulan depan agar tidak tercatat belum bayar pada bulan pemasangan.
              </p>
            </div>
          )}

          {/* AKTIVASI PEMASANGAN AWAL (3 field minimal) */}
          {!isKasirFieldRestricted && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
              <p className="text-xs font-semibold text-slate-700">
                Aktivasi Pemasangan Awal
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Tanggal Pasang
                  </label>
                  <input
                    type="date"
                    value={installationDate}
                    onChange={(e) => setInstallationDate(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-mono text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Biaya Awal (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    value={installationFee}
                    onChange={(e) => setInstallationFee(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-mono text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Status Aktivasi
                  </label>
                  <select
                    value={activationStatus}
                    onChange={(e) => setActivationStatus(e.target.value as ActivationStatus)}
                    className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20"
                  >
                    <option value="Menunggu">Menunggu</option>
                    <option value="Aktif">Aktif</option>
                    <option value="Gratis">Gratis</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* INTEGRASI MIKROTIK LANGSUNG (terkunci untuk Kasir murni) */}
          {!isKasirFieldRestricted && (
            <div className="pt-2.5 border-t border-slate-100 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                  <Router className="w-3.5 h-3.5 text-emerald-700" />
                  Koneksi &amp; Secret PPPoE MikroTik
                </p>
                {routerId && (
                  <button
                    type="button"
                    disabled={loadingProfiles}
                    onClick={() => void handleLoadProfilesFromRouter()}
                    className="min-h-[30px] px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingProfiles ? 'animate-spin' : ''}`} />
                    {loadingProfiles ? 'Memuat...' : 'Ambil Profil'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Username PPPoE
                  </label>
                  <input
                    type="text"
                    value={pppoeUsername}
                    onChange={(e) => setPppoeUsername(e.target.value)}
                    placeholder="Contoh: khoirimah"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 outline-none focus:border-emerald-700"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password PPPoE
                  </label>
                  <div className="relative">
                    <input
                      type={showPppoePass ? 'text' : 'password'}
                      value={pppoePassword}
                      onChange={(e) => setPppoePassword(e.target.value)}
                      placeholder={editingCustomer ? 'Kosongkan jika tetap' : 'Default: 123456'}
                      className="w-full min-h-[42px] px-3 pr-10 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 outline-none focus:border-emerald-700"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPppoePass((v) => !v)}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPppoePass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Router MikroTik
                  </label>
                  <select
                    value={routerId}
                    onChange={(e) => setRouterId(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 outline-none focus:border-emerald-700"
                  >
                    <option value="">Tidak terhubung router</option>
                    {routers.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.host})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Profil PPPoE MikroTik
                  </label>
                  {routerProfiles.length > 0 ? (
                    <select
                      value={pppoeProfile}
                      onChange={(e) => setPppoeProfile(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-mono text-slate-800 outline-none focus:border-emerald-700"
                    >
                      <option value="">-- Pilih profil --</option>
                      {routerProfiles.map((rp) => (
                        <option key={rp.id} value={rp.name}>
                          {rp.name}
                          {rp.rateLimit ? ` (${rp.rateLimit})` : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={pppoeProfile}
                      onChange={(e) => setPppoeProfile(e.target.value)}
                      placeholder="Contoh: Full / 10M"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 outline-none focus:border-emerald-700"
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Local Address PPPoE (Opsional)
                  </label>
                  <input
                    type="text"
                    value={localAddress}
                    onChange={(e) => setLocalAddress(e.target.value)}
                    placeholder="Contoh: 192.168.33.1"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 outline-none focus:border-emerald-700"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Remote Address PPPoE (Opsional)
                  </label>
                  <input
                    type="text"
                    value={remoteAddress}
                    onChange={(e) => setRemoteAddress(e.target.value)}
                    placeholder="Contoh: 192.168.33.101"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Status MikroTik Saat Ini
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['Aktif', 'Non Aktif', 'Isolir'] as MikrotikCustomerStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setMikrotikStatus(st)}
                      className={`min-h-[38px] rounded-xl text-xs font-semibold border transition cursor-pointer ${
                        mikrotikStatus === st
                          ? st === 'Aktif'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : st === 'Isolir'
                            ? 'bg-red-600 text-white border-red-600'
                            : 'bg-slate-700 text-white border-slate-700'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {routerId && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncToMikrotik}
                    onChange={(e) => setSyncToMikrotik(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                  />
                  <span className="text-xs text-emerald-950 leading-snug">
                    <strong className="block">
                      Langsung simpan / update ke MikroTik PPPoE Secret
                    </strong>
                    <span className="text-[11px] text-emerald-800/80">
                      Hanya menulis Username, Password, Profil, Local Address, dan Remote Address ke router MikroTik. Data No. HP &amp; Alamat disimpan manual di aplikasi saja.
                    </span>
                  </span>
                </label>
              )}
            </div>
          )}

          <div className="pt-2 flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-sm font-semibold transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 min-h-[44px] bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white font-semibold py-2.5 px-5 rounded-xl text-sm shadow-sm transition cursor-pointer"
            >
              {saving
                ? syncToMikrotik
                  ? 'Menyimpan & Sinkron MikroTik...'
                  : 'Menyimpan...'
                : 'Simpan Pelanggan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ================= PAYMENT MODAL ================= */
interface PaymentModalProps {
  target: Customer | null;
  selectedMonth: number;
  selectedYear: number;
  paymentMethodLabels?: PaymentMethodLabels;
  onClose: () => void;
  onConfirm: (
    method: PaymentMethod,
    paidDate: string,
    extraFees?: ReceiptExtraFeeItem[]
  ) => void;
}

export function PaymentModal({
  target,
  selectedMonth,
  selectedYear,
  paymentMethodLabels,
  onClose,
  onConfirm,
}: PaymentModalProps) {
  const [method, setMethod] = useState<PaymentMethod>('Transfer BRI');
  const [paidDate, setPaidDate] = useState(getTodayISO());
  const [isConfirming, setIsConfirming] = useState(false);
  const [showExtraFees, setShowExtraFees] = useState(false);
  const [extraFees, setExtraFees] = useState<
    [ReceiptExtraFeeItem, ReceiptExtraFeeItem, ReceiptExtraFeeItem]
  >([
    { label: '', period: '', amount: 0 },
    { label: '', period: '', amount: 0 },
    { label: '', period: '', amount: 0 },
  ]);

  const usage = getUsagePeriod(selectedMonth, selectedYear);
  const defaultPeriodLabel = getMonthYearLabel(usage.month, usage.year);

  useEffect(() => {
    if (target) {
      setMethod('Transfer BRI');
      setPaidDate(getTodayISO());
      setIsConfirming(false);
      setShowExtraFees(false);
      setExtraFees([
        { label: '', period: defaultPeriodLabel, amount: 0 },
        { label: '', period: defaultPeriodLabel, amount: 0 },
        { label: '', period: defaultPeriodLabel, amount: 0 },
      ]);
    }
  }, [target, defaultPeriodLabel]);

  if (!target) return null;

  const packageFee = parseRupiahInput(target.monthlyFee);
  const activeExtras = normalizeExtraFees(extraFees);
  const extrasTotal = activeExtras.reduce((sum, item) => sum + parseRupiahInput(item.amount), 0);
  const grandTotal = packageFee + extrasTotal;

  const handleExtraFeeChange = (idx: 0 | 1 | 2, patch: Partial<ReceiptExtraFeeItem>) => {
    setExtraFees((prev) => {
      const next: [ReceiptExtraFeeItem, ReceiptExtraFeeItem, ReceiptExtraFeeItem] = [
        { ...prev[0] },
        { ...prev[1] },
        { ...prev[2] },
      ];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isConfirming) return;
    setIsConfirming(true);
    onConfirm(method, paidDate, activeExtras.length > 0 ? activeExtras : undefined);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-modal-title"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
        <div className="w-10 h-1 bg-slate-200 rounded-full mx-auto mb-3 sm:hidden" />
        <div className="flex items-center justify-between mb-4">
          <h3 id="payment-modal-title" className="font-bold text-base text-slate-900">
            Konfirmasi Pembayaran
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 mb-4 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-sm text-emerald-950">{target.name}</span>
            <span className="font-mono text-xs text-emerald-800">{target.id}</span>
          </div>
          <p className="text-xs text-emerald-800">
            Pemakaian Bulan:{' '}
            <strong className="font-semibold">{defaultPeriodLabel}</strong>
          </p>
          <p className="text-xs text-emerald-800">
            Tagihan Paket WiFi:{' '}
            <strong className="font-bold font-mono tabular-nums text-sm text-emerald-950">
              {formatRupiah(packageFee)}
            </strong>
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">
              Pilih Tipe Pembayaran
            </label>
            <div className="space-y-2">
              {METODE_PEMBAYARAN.map((m, idx) => (
                <label
                  key={m}
                  className={`flex items-center justify-between min-h-[44px] px-3.5 py-2.5 rounded-xl border cursor-pointer transition ${
                    method === m
                      ? 'bg-emerald-50 border-emerald-700 text-emerald-950 font-semibold'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="text-sm">
                    {idx + 1}. {getPaymentMethodLabel(m, paymentMethodLabels)}
                  </span>
                  <input
                    type="radio"
                    name="payMethod"
                    checked={method === m}
                    onChange={() => setMethod(m)}
                    className="accent-emerald-700 w-4 h-4"
                  />
                </label>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Tanggal Diterima
            </label>
            <input
              type="date"
              required
              value={paidDate}
              onChange={(e) => setPaidDate(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20"
            />
            <p className="text-xs text-slate-500 mt-1.5">
              Tampil di kuitansi:{' '}
              <strong className="text-slate-700">{formatTanggalLengkap(paidDate)}</strong>
            </p>
          </div>

          {/* 3 Optional Extra Fee Slots */}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowExtraFees((v) => !v)}
              className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="text-xs font-bold text-slate-800">
                Biaya Tambahan Opsional (maks. 3 baris)
                {activeExtras.length > 0 && (
                  <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                    {activeExtras.length} aktif
                  </span>
                )}
              </span>
              <span className="text-[11px] font-semibold text-emerald-700">
                {showExtraFees ? 'Sembunyikan' : 'Tambah'}
              </span>
            </button>

            {showExtraFees && (
              <div className="p-3 space-y-2.5 border-t border-slate-200 bg-white">
                {([0, 1, 2] as const).map((idx) => {
                  const slot = extraFees[idx];
                  return (
                    <div
                      key={idx}
                      className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2"
                    >
                      <p className="text-[10.5px] font-bold text-slate-600">
                        Biaya Tambahan #{idx + 1} (opsional)
                      </p>
                      <input
                        type="text"
                        value={slot.label}
                        onChange={(e) => handleExtraFeeChange(idx, { label: e.target.value })}
                        placeholder="Deskripsi (mis. Kabel drop / Jasa tarik / Router)"
                        className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={slot.period}
                          onChange={(e) => handleExtraFeeChange(idx, { period: e.target.value })}
                          placeholder={`Periode opsional (${defaultPeriodLabel})`}
                          className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                        />
                        <input
                          type="number"
                          min={0}
                          step={500}
                          value={slot.amount > 0 ? slot.amount : ''}
                          onChange={(e) =>
                            handleExtraFeeChange(idx, {
                              amount: parseRupiahInput(e.target.value),
                            })
                          }
                          placeholder="Nominal Rp"
                          className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-emerald-700"
                        />
                      </div>
                    </div>
                  );
                })}
                <p className="text-[11px] text-slate-500">
                  Baris yang kosong atau bernilai Rp 0 otomatis tidak ditampilkan di kuitansi resmi.
                </p>
              </div>
            )}
          </div>

          {/* Live Subtotal, Total & Terbilang */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1 text-xs">
            <div className="flex items-center justify-between text-slate-600">
              <span>Subtotal Kuitansi ({1 + activeExtras.length} baris)</span>
              <span className="font-mono tabular-nums">{formatRupiah(grandTotal)}</span>
            </div>
            <div className="flex items-center justify-between text-slate-900 font-bold text-sm pt-1 border-t border-slate-200">
              <span>Total Pembayaran</span>
              <span className="font-mono tabular-nums text-emerald-800">
                {formatRupiah(grandTotal)}
              </span>
            </div>
            <p className="text-[11px] italic text-slate-600 pt-0.5">
              Terbilang: {numberToTerbilangIndo(grandTotal)}
            </p>
          </div>

          <button
            type="submit"
            disabled={isConfirming}
            className="w-full min-h-[48px] bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold py-3 px-6 rounded-xl text-sm shadow-sm flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {isConfirming ? 'Menyimpan...' : 'Simpan & Tandai Lunas'}
          </button>
        </form>
      </div>
    </div>
  );
}

/* ================= QUICK PAY PICKER MODAL (BAYAR CEPAT) ================= */
interface QuickPayModalProps {
  isOpen: boolean;
  unpaidCustomers: Customer[];
  onClose: () => void;
  onSelectCustomer: (customer: Customer) => void;
}

export function QuickPayModal({
  isOpen,
  unpaidCustomers,
  onClose,
  onSelectCustomer,
}: QuickPayModalProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (isOpen) setQuery('');
  }, [isOpen]);

  if (!isOpen) return null;

  const q = query.toLowerCase().trim();
  const filtered = unpaidCustomers.filter(
    (c) =>
      !q ||
      c.name.toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q) ||
      c.whatsapp.includes(q)
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 shadow-xl border border-slate-200 max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="font-bold text-base text-slate-900">Bayar Cepat</h3>
            <p className="text-xs text-slate-500">
              Pilih pelanggan yang belum lunas pada periode berjalan
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative mb-3">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama atau ID pelanggan..."
            className="w-full min-h-[42px] pl-10 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm outline-none focus:bg-white focus:border-emerald-700"
          />
        </div>

        <div className="overflow-y-auto divide-y divide-slate-100 flex-1">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              {unpaidCustomers.length === 0
                ? 'Semua pelanggan sudah lunas atau data pelanggan masih kosong.'
                : 'Pelanggan tidak ditemukan.'}
            </p>
          ) : (
            filtered.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  onClose();
                  onSelectCustomer(c);
                }}
                className="w-full py-3 px-2 flex items-center justify-between gap-3 hover:bg-emerald-50/70 rounded-xl text-left transition cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-sm text-slate-900 truncate">{c.name}</p>
                  <p className="text-xs text-slate-500">
                    {c.id} · {c.packageName}
                  </p>
                </div>
                <span className="font-mono tabular-nums text-xs font-bold text-emerald-800 shrink-0">
                  {formatRupiah(c.monthlyFee)}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/* ================= NOTIFICATIONS MODAL (SUPABASE REALTIME ACTIVITY & SOUND) ================= */
interface NotificationDrawerModalProps {
  isOpen: boolean;
  events: StatusNotificationEvent[];
  activities?: ActivityLogEntry[];
  readIds?: Set<string>;
  soundPrefs?: NotificationSoundPrefs;
  counts: {
    total: number;
    aktif: number;
    nonAktif: number;
    isolir: number;
  };
  onClose: () => void;
  onMarkAllRead: () => void;
  onClearAll?: () => void;
  onChangeSoundPrefs?: (next: NotificationSoundPrefs) => void;
  onTestSound?: (tone?: NotificationSoundTone) => void;
}

type UnifiedNotifItem = {
  id: string;
  title: string;
  subtitle: string;
  timestamp: string;
  unread: boolean;
  tone: 'success' | 'danger' | 'warning' | 'payment' | 'neutral';
  semanticKey: string;
  preferKeep?: boolean;
};

export function NotificationDrawerModal({
  isOpen,
  events,
  activities = [],
  readIds,
  soundPrefs = DEFAULT_NOTIFICATION_SOUND_PREFS,
  counts,
  onClose,
  onMarkAllRead,
  onClearAll,
  onChangeSoundPrefs,
  onTestSound,
}: NotificationDrawerModalProps) {
  if (!isOpen) return null;

  const isIdRead = (id: string, fallbackRead?: boolean) =>
    readIds ? readIds.has(id) : Boolean(fallbackRead);

  const rawItems: UnifiedNotifItem[] = [];

  const notifActivities = activities.filter(isNotificationActivity);
  for (const act of notifActivities) {
    const actLower = (act.action || '').toLowerCase();
    const detailLower = (act.detail || '').toLowerCase();
    let tone: UnifiedNotifItem['tone'] = 'neutral';
    if (actLower.includes('pembayaran lunas') || (act.category === 'payment' && actLower.includes('lunas'))) {
      tone = 'payment';
    } else if (actLower.includes('isolir') && !actLower.includes('buka')) {
      tone = 'danger';
    } else if (actLower.includes('buka isolir') || detailLower.includes('→ aktif')) {
      tone = 'success';
    } else if (detailLower.includes('→ non aktif') || detailLower.includes('offline') || detailLower.includes('los')) {
      tone = 'warning';
    } else if (detailLower.includes('→ isolir')) {
      tone = 'danger';
    }
    rawItems.push({
      id: act.id,
      title: act.action,
      subtitle: act.detail,
      timestamp: act.timestamp,
      unread: !isIdRead(act.id, false),
      tone,
      semanticKey: buildNotificationSemanticKey({
        title: act.action,
        subtitle: act.detail,
      }),
      preferKeep: hasOfficialCustomerCode(`${act.action} ${act.detail}`),
    });
  }

  for (const ev of events) {
    rawItems.push({
      id: ev.id,
      title: `${ev.customerName}${ev.pppoeUsername || ev.customerId ? ` (${ev.pppoeUsername || ev.customerId})` : ''}`,
      subtitle: `${ev.prevStatus ? `${ev.prevStatus} → ` : 'Status: '}${ev.newStatus}${
        ev.routerName ? ` · ${ev.routerName}` : ''
      }`,
      timestamp: ev.timestamp,
      unread: !isIdRead(ev.id, ev.read),
      tone:
        ev.newStatus === 'Aktif'
          ? 'success'
          : ev.newStatus === 'Isolir'
          ? 'danger'
          : 'warning',
      semanticKey: buildNotificationSemanticKey({
        customerId: ev.customerId,
        customerName: ev.customerName,
        pppoeUsername: ev.pppoeUsername,
        prevStatus: ev.prevStatus,
        newStatus: ev.newStatus,
      }),
      preferKeep: hasOfficialCustomerCode(`${ev.customerName} ${ev.customerId}`),
    });
  }

  const items = deduplicateNotificationItems(rawItems, 15000, 50);
  const unreadCount = items.filter((it) => it.unread).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-4 sm:p-5 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-sm sm:text-base text-slate-900 truncate">
                Notifikasi Realtime
              </h3>
              <p className="text-[11px] text-slate-500">
                {unreadCount > 0 ? `${unreadCount} belum dibaca · ` : ''}Zona waktu WIB (Asia/Jakarta)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel notifikasi"
            className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Ringkasan Jumlah Pelanggan */}
        <div className="grid grid-cols-4 gap-2 mb-3 text-center">
          <div className="bg-slate-50 border border-slate-200 rounded-xl py-2 px-1">
            <p className="text-[11px] text-slate-500">Total</p>
            <p className="font-mono tabular-nums font-bold text-sm text-slate-900">
              {counts.total}
            </p>
          </div>
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl py-2 px-1">
            <p className="text-[11px] text-emerald-700">Aktif</p>
            <p className="font-mono tabular-nums font-bold text-sm text-emerald-700">
              {counts.aktif}
            </p>
          </div>
          <div className="bg-amber-50 border border-amber-200 rounded-xl py-2 px-1">
            <p className="text-[11px] text-amber-700">Non Aktif</p>
            <p className="font-mono tabular-nums font-bold text-sm text-amber-800">
              {counts.nonAktif}
            </p>
          </div>
          <div className="bg-red-50 border border-red-200 rounded-xl py-2 px-1">
            <p className="text-[11px] text-red-700">Isolir</p>
            <p className="font-mono tabular-nums font-bold text-sm text-red-700">
              {counts.isolir}
            </p>
          </div>
        </div>

        {/* Pengaturan Suara Notifikasi (Web Audio API) */}
        {onChangeSoundPrefs && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 sm:p-3 mb-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  onChangeSoundPrefs({ ...soundPrefs, enabled: !soundPrefs.enabled })
                }
                className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                  soundPrefs.enabled
                    ? 'bg-emerald-700 text-white border-emerald-800 hover:bg-emerald-800'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {soundPrefs.enabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                <span>
                  Suara Notifikasi: {soundPrefs.enabled ? 'Aktif' : 'Bisu'}
                </span>
              </button>

              {onTestSound && (
                <button
                  type="button"
                  onClick={() => onTestSound(soundPrefs.tone)}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg text-xs font-semibold bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Tes Suara</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 shrink-0 mr-0.5">
                Nada:
              </span>
              {NOTIFICATION_SOUND_OPTIONS.map((opt) => {
                const active = soundPrefs.tone === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      onChangeSoundPrefs({ ...soundPrefs, tone: opt.id });
                      onTestSound?.(opt.id);
                    }}
                    title={opt.description}
                    className={`flex-1 min-h-[30px] rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                      active
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between mb-2 text-xs gap-2">
          <span className="text-slate-500 font-medium truncate">
            Riwayat Status &amp; Pembayaran
          </span>
          <div className="flex items-center gap-2.5 shrink-0">
            {items.length > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Tandai Semua Dibaca</span>
              </button>
            )}
            {onClearAll && events.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="text-red-600 font-semibold hover:underline cursor-pointer"
              >
                Bersihkan
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 border-t border-slate-100">
          {items.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              Belum ada notifikasi perubahan status pelanggan atau pembayaran lunas.
            </p>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className={`py-3 px-2 flex items-start justify-between gap-3 ${
                  item.unread ? 'bg-emerald-50/50' : ''
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                      item.tone === 'payment'
                        ? 'bg-blue-100 text-blue-700'
                        : item.tone === 'success'
                        ? 'bg-emerald-100 text-emerald-700'
                        : item.tone === 'danger'
                        ? 'bg-red-100 text-red-700'
                        : item.tone === 'warning'
                        ? 'bg-amber-100 text-amber-700'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {item.tone === 'payment' ? (
                      <Banknote className="w-4 h-4" />
                    ) : item.tone === 'success' ? (
                      <Wifi className="w-4 h-4" />
                    ) : item.tone === 'danger' ? (
                      <ShieldAlert className="w-4 h-4" />
                    ) : (
                      <Clock className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {item.unread && (
                        <span
                          className="w-2 h-2 rounded-full bg-emerald-600 shrink-0"
                          aria-label="Belum dibaca"
                        />
                      )}
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {item.title}
                      </p>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5 leading-snug break-words">
                      {item.subtitle}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 mt-1">
                      {formatDateTimeWIB(item.timestamp)}
                    </p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/* ================= CONFIRM DIALOG MODAL ================= */
interface ConfirmDialogModalProps {
  dialog: ConfirmDialogState;
  onClose: () => void;
}

export function ConfirmDialogModal({ dialog, onClose }: ConfirmDialogModalProps) {
  if (!dialog.isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4 no-print"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="bg-white w-full max-w-sm rounded-2xl p-5 shadow-xl border border-slate-200">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              dialog.variant === 'danger'
                ? 'bg-red-50 text-red-600'
                : 'bg-amber-50 text-amber-600'
            }`}
          >
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 id="confirm-dialog-title" className="font-bold text-sm text-slate-900">
              {dialog.title}
            </h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">{dialog.message}</p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold transition cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => {
              dialog.onConfirm();
              onClose();
            }}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-white text-xs font-semibold transition cursor-pointer ${
              dialog.variant === 'danger'
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-amber-600 hover:bg-amber-700'
            }`}
          >
            {dialog.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

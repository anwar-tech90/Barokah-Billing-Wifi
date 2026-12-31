import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  MessageCircle,
  QrCode,
  Share2,
  Smartphone,
  Wifi,
  X,
} from 'lucide-react';
import type { BusinessProfile, HotspotVoucher } from '../types/billing';
import { formatRupiah } from '../utils/billing';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface HotspotAppModalProps {
  voucher: HotspotVoucher;
  profile: BusinessProfile;
  authToken: string;
  onClose: () => void;
  onTokenSaved?: (voucherId: string, portalToken: string) => void;
  onShowToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

function normalizePhone62(raw?: string): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

function formatExpiryLabel(iso?: string): string {
  if (!iso) return 'Tanpa batas waktu';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Tanpa batas waktu';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getEffectiveStatus(v: HotspotVoucher): { label: string; cls: string } {
  const isExpired =
    Boolean(v.expiresAt) &&
    !Number.isNaN(new Date(v.expiresAt!).getTime()) &&
    new Date(v.expiresAt!).getTime() <= Date.now();
  const isIsolated =
    Boolean(v.isIsolated) || /isolir|expired|habis|suspend/i.test(v.profile || '');

  if (v.disabled || v.status === 'Nonaktif') {
    return { label: 'Nonaktif', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
  }
  if (isIsolated) {
    return { label: 'Terisolir', cls: 'bg-red-50 text-red-700 border-red-200' };
  }
  if (isExpired) {
    return { label: 'Habis', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
  if (v.status === 'Online') {
    return { label: 'Online', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  }
  return { label: 'Aktif', cls: 'bg-blue-50 text-blue-700 border-blue-200' };
}

export function HotspotAppModal({
  voucher,
  profile,
  authToken,
  onClose,
  onTokenSaved,
  onShowToast,
}: HotspotAppModalProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [portalPath, setPortalPath] = useState(
    voucher.portalToken ? `/hotspot-portal/${voucher.portalToken}` : ''
  );
  const [loadingLink, setLoadingLink] = useState(!voucher.portalToken);
  const [linkError, setLinkError] = useState('');

  const [showStatus, setShowStatus] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [showWa, setShowWa] = useState(true);

  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [installing, setInstalling] = useState(false);

  const statusMeta = useMemo(() => getEffectiveStatus(voucher), [voucher]);
  const businessName = (profile.businessName || '').trim() || 'Hotspot WiFi';
  const adminWaNormalized = useMemo(() => normalizePhone62(profile.adminWa), [profile.adminWa]);
  const customerWaNormalized = useMemo(
    () => normalizePhone62(voucher.customerPhone),
    [voucher.customerPhone]
  );

  useEffect(() => {
    if (voucher.portalToken) {
      setPortalPath(`/hotspot-portal/${voucher.portalToken}`);
      setLoadingLink(false);
      return;
    }
    let cancelled = false;
    setLoadingLink(true);
    setLinkError('');
    void (async () => {
      try {
        const res = await fetch('/api/hotspot/users/portal-link', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          credentials: 'include',
          body: JSON.stringify({
            id: voucher.id,
            username: voucher.username,
            profile: voucher.profile,
            durationLabel: voucher.durationLabel,
            price: voucher.price,
            status: voucher.status,
            expiresAt: voucher.expiresAt,
            isIsolated: voucher.isIsolated,
            customerPhone: voucher.customerPhone,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          portalToken?: string;
          portalPath?: string;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !json.ok || !json.portalPath) {
          setLinkError(json.error || 'Gagal menyiapkan link portal user.');
          return;
        }
        setPortalPath(json.portalPath);
        if (json.portalToken && onTokenSaved) {
          onTokenSaved(voucher.id, json.portalToken);
        }
      } catch {
        if (!cancelled) setLinkError('Tidak dapat terhubung ke server untuk membuat link portal.');
      } finally {
        if (!cancelled) setLoadingLink(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authToken, onTokenSaved, voucher]);

  const portalUrl = useMemo(() => {
    if (!portalPath) return '';
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const qs = `?s=${showStatus ? '1' : '0'}&p=${showPrice ? '1' : '0'}&w=${showWa ? '1' : '0'}`;
    return `${origin}${portalPath}${qs}`;
  }, [portalPath, showPrice, showStatus, showWa]);

  useEffect(() => {
    if (!portalUrl) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(portalUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [portalUrl]);

  const waHref = useMemo(() => {
    if (!portalUrl) return '';
    const message = [
      `Halo! Berikut link Portal WiFi Hotspot *${businessName}* untuk akun Anda:`,
      `Username: *${voucher.username}*`,
      showPrice ? `Paket: ${voucher.profile}` : '',
      showStatus ? `Masa Aktif: ${formatExpiryLabel(voucher.expiresAt)}` : '',
      '',
      portalUrl,
      '',
      'Buka link lalu pilih "Tambahkan ke Layar Utama" agar seperti aplikasi.',
    ]
      .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
      .join('\n');
    const encoded = encodeURIComponent(message);
    return customerWaNormalized
      ? `https://wa.me/${customerWaNormalized}?text=${encoded}`
      : `https://wa.me/?text=${encoded}`;
  }, [businessName, customerWaNormalized, portalUrl, showPrice, showStatus, voucher]);

  const handleCopyLink = async () => {
    if (!portalUrl) return;
    try {
      await navigator.clipboard.writeText(portalUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
      onShowToast('Link portal user disalin.', 'success');
    } catch {
      onShowToast('Gagal menyalin link portal.', 'error');
    }
  };

  const handleNativeShare = async () => {
    if (!portalUrl) return;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${businessName} — ${voucher.username}`,
          text: `Link Portal WiFi Hotspot untuk ${voucher.username}`,
          url: portalUrl,
        });
        return;
      } catch {
        // User cancelled or unsupported — fall back to copy
      }
    }
    await handleCopyLink();
  };

  const handleInstallShortcut = async () => {
    if (isInstallable) {
      setInstalling(true);
      try {
        const ok = await install();
        if (ok) {
          onShowToast('Aplikasi berhasil dipasang ke layar utama.', 'success');
        } else {
          setShowGuide(true);
        }
      } finally {
        setInstalling(false);
      }
      return;
    }
    setShowGuide((prev) => !prev);
  };

  const handleDownloadShortcutJson = () => {
    if (!portalUrl) return;
    const payload = {
      type: 'abrizam-hotspot-portal-shortcut',
      version: 1,
      generatedAt: new Date().toISOString(),
      businessName,
      username: voucher.username,
      profile: voucher.profile,
      status: statusMeta.label,
      durationLabel: voucher.durationLabel,
      ...(showPrice ? { price: voucher.price } : {}),
      ...(showStatus ? { expiresAt: voucher.expiresAt || null } : {}),
      ...(showWa && adminWaNormalized ? { adminWa: adminWaNormalized } : {}),
      portalUrl,
      displayOptions: {
        showStatus,
        showPrice,
        showWa,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `portal-hotspot-${voucher.username.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onShowToast('File shortcut JSON berhasil diunduh.', 'success');
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl theme-accent-soft border flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">
                Buat App / Portal User
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Web App Shortcut ringan untuk pelanggan Hotspot
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal Buat App"
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* App Card Preview */}
          <div className="rounded-2xl overflow-hidden border border-slate-200 shadow-sm">
            <div className="bg-gradient-to-br from-slate-900 via-blue-900 to-indigo-900 p-4 text-white">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-white p-1.5 shadow-md shrink-0 flex items-center justify-center">
                  {profile.logoUrl ? (
                    <img
                      src={profile.logoUrl}
                      alt={businessName}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <Wifi className="w-6 h-6 text-slate-500" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold text-blue-100 truncate">
                    {businessName}
                  </p>
                  <p className="text-base font-mono font-extrabold truncate">
                    {voucher.username}
                  </p>
                  <div className="flex items-center gap-1.5 mt-1">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold bg-white/15 px-2 py-0.5 rounded-full">
                      <Wifi className="w-3 h-3" />
                      {voucher.profile}
                    </span>
                    {showStatus && (
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusMeta.cls}`}
                      >
                        {statusMeta.label}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-slate-50 px-4 py-3 space-y-1.5 text-xs">
              {showStatus && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Masa Aktif</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {formatExpiryLabel(voucher.expiresAt)}
                  </span>
                </div>
              )}
              {showPrice && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Paket / Harga</span>
                  <span className="font-semibold text-slate-900 text-right tabular-nums">
                    {voucher.durationLabel || '-'} ·{' '}
                    {voucher.price > 0 ? formatRupiah(voucher.price) : 'Gratis / -'}
                  </span>
                </div>
              )}
              {showWa && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Kontak Admin WA</span>
                  <span className="font-semibold text-emerald-700">
                    {adminWaNormalized || 'Belum diatur'}
                  </span>
                </div>
              )}
              {!showStatus && !showPrice && !showWa && (
                <p className="text-[11px] text-slate-500 text-center py-1">
                  Semua informasi detail disembunyikan.
                </p>
              )}
            </div>
          </div>

          {/* Display Toggles */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-slate-700">Konten yang Tampil di Portal</p>
            <div className="grid grid-cols-1 gap-1.5">
              {[
                { label: 'Status & Masa Aktif', checked: showStatus, set: setShowStatus },
                { label: 'Info Paket / Harga', checked: showPrice, set: setShowPrice },
                { label: 'Kontak Admin WA', checked: showWa, set: setShowWa },
              ].map((item) => (
                <label
                  key={item.label}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-white cursor-pointer hover:bg-slate-50 transition"
                >
                  <span className="text-xs font-semibold text-slate-800">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={item.checked}
                    onChange={(e) => item.set(e.target.checked)}
                    className="w-4 h-4 accent-blue-700 cursor-pointer"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Portal Link & QR */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5">
                <QrCode className="w-4 h-4 text-blue-700" />
                Link & QR Portal User
              </span>
              {portalUrl && (
                <a
                  href={portalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
                >
                  <span>Buka</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            {loadingLink ? (
              <div className="py-6 flex flex-col items-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Menyiapkan link portal aman...</span>
              </div>
            ) : linkError ? (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-2.5">
                {linkError}
              </p>
            ) : (
              <>
                {qrDataUrl && (
                  <div className="flex justify-center">
                    <div className="p-2 bg-white rounded-2xl border border-slate-200 shadow-sm">
                      <img
                        src={qrDataUrl}
                        alt={`QR Portal ${voucher.username}`}
                        className="w-36 h-36 block"
                      />
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    readOnly
                    value={portalUrl}
                    aria-label="URL Portal User Hotspot"
                    className="flex-1 min-w-0 min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] font-mono text-slate-700 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyLink()}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Disalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Salin</span>
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Primary Actions */}
          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {portalUrl ? (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[42px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>
                    {customerWaNormalized ? 'Kirim Link ke WA' : 'Bagikan via WA'}
                  </span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="min-h-[42px] px-3 py-2 rounded-xl bg-emerald-600/50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 opacity-60 cursor-not-allowed"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>Kirim Link ke WA</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleNativeShare()}
                disabled={!portalUrl}
                className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Share2 className="w-4 h-4 text-blue-700 shrink-0" />
                <span>Bagikan Link</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleInstallShortcut()}
              disabled={installing}
              className="theme-btn-primary w-full min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {isInstalled ? (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Sudah Terpasang · Lihat Panduan User</span>
                </>
              ) : (
                <>
                  <Smartphone className="w-4 h-4" />
                  <span>
                    {installing
                      ? 'Membuka Installer...'
                      : isInstallable
                        ? 'Pasang ke Layar Utama'
                        : 'Pasang ke Layar Utama (Panduan)'}
                  </span>
                </>
              )}
            </button>

            {showGuide && (
              <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-[11px] text-blue-950 space-y-1 leading-relaxed">
                <p className="font-bold">
                  Cara Pasang Shortcut {isIOS ? 'di iPhone / iPad (Safari)' : 'di Android / Desktop'}:
                </p>
                {isIOS ? (
                  <p>
                    1. Buka link portal user di Safari.<br />
                    2. Ketuk tombol <strong>Bagikan</strong> (kotak dengan panah ke atas).<br />
                    3. Pilih <strong>Tambahkan ke Layar Utama</strong> lalu ketuk <strong>Tambah</strong>.
                  </p>
                ) : (
                  <p>
                    1. Buka link portal user di Chrome / Edge.<br />
                    2. Ketuk menu titik tiga (⋮) di pojok kanan atas.<br />
                    3. Pilih <strong>Tambahkan ke layar utama</strong> / <strong>Install aplikasi</strong>.
                  </p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleDownloadShortcutJson}
              disabled={!portalUrl}
              className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>Unduh Shortcut / JSON</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

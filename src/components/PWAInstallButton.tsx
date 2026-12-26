import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'topbar' | 'login';
  className?: string;
}

export function PWAInstallButton({
  variant = 'sidebar',
  className = '',
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  const handlePrimaryClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setGuideOpen(true);
  };

  const handleCopyUrl = async () => {
    if (!currentOrigin) return;
    try {
      await navigator.clipboard.writeText(currentOrigin);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard failure in restricted iframes
    }
  };

  // Hide install trigger on topbar/login when already running inside installed standalone app
  if (isInstalled && variant !== 'sidebar') {
    return null;
  }

  return (
    <>
      {variant === 'sidebar' && (
        <button
          type="button"
          onClick={() => void handlePrimaryClick()}
          className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-800/80 hover:bg-emerald-700 text-emerald-50 text-xs font-semibold flex items-center gap-2.5 transition cursor-pointer ${className}`}
        >
          <Smartphone className="w-4 h-4 shrink-0 text-emerald-300" />
          <span className="truncate">
            {isInstallable ? 'Install Aplikasi Android' : 'Pasang Android / APK'}
          </span>
        </button>
      )}

      {variant === 'topbar' && (
        <button
          type="button"
          onClick={() => void handlePrimaryClick()}
          aria-label="Pasang Aplikasi Android"
          className={`min-h-[38px] px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap shrink-0 cursor-pointer ${className}`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>{isInstallable ? 'Install App' : 'APK'}</span>
        </button>
      )}

      {variant === 'login' && (
        <button
          type="button"
          onClick={() => void handlePrimaryClick()}
          className={`w-full min-h-[42px] px-4 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 text-xs font-semibold inline-flex items-center justify-center gap-2 transition cursor-pointer ${className}`}
        >
          <Smartphone className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>
            {isInstallable
              ? 'Install Aplikasi ke HP Android'
              : 'Pasang di Android / Buat File APK'}
          </span>
        </button>
      )}

      {guideOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 text-left">
          <div className="bg-white text-slate-900 w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4 text-emerald-700" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-slate-900">
                    Pasang di Android & Export APK
                  </h3>
                  <p className="text-xs text-slate-500">
                    {isInstalled
                      ? 'Aplikasi sudah terpasang di perangkat ini.'
                      : 'Instalasi cepat tanpa kehilangan akses server & MikroTik'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInstallable && (
              <button
                type="button"
                onClick={() => void install()}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Install Sekarang (WebAPK Android)
              </button>
            )}

            <div className="space-y-3 text-xs text-slate-700">
              {isIOS ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                  <p className="font-bold text-slate-900">Pasang di iPhone / iPad (Safari)</p>
                  <p>1. Ketuk tombol <strong>Bagikan (Share)</strong> di Safari.</p>
                  <p>2. Pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.</p>
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-1.5">
                  <p className="font-bold text-emerald-950">
                    Cara 1: Install Langsung di HP Android (1 Klik)
                  </p>
                  <p>1. Buka link aplikasi ini menggunakan <strong>Google Chrome</strong> di HP Android.</p>
                  <p>2. Ketuk menu titik tiga <strong>(⋮)</strong> di kanan atas Chrome.</p>
                  <p>
                    3. Pilih <strong>Install aplikasi</strong> / <strong>Tambahkan ke layar utama</strong>.
                    Android otomatis memasangnya seperti aplikasi native (WebAPK) lengkap dengan ikon Abrizam Billing.
                  </p>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                <p className="font-bold text-slate-900">
                  Cara 2: Download File .APK Siap Instal (PWABuilder)
                </p>
                <p className="text-slate-600 leading-relaxed">
                  Gunakan URL aplikasi publik (<strong>Shared App URL</strong>) agar file <code className="font-mono">.apk</code> tetap terhubung ke server &amp; MikroTik:
                </p>
                {currentOrigin && (
                  <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                    <span className="font-mono text-[11px] text-slate-700 truncate flex-1">
                      {currentOrigin}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl()}
                      className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      {copiedUrl ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-700" />
                          Disalin
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Salin
                        </>
                      )}
                    </button>
                  </div>
                )}
                <p className="text-slate-600 leading-relaxed">
                  Tempel URL publik aplikasi di <strong>pwabuilder.com</strong>, lalu pilih{' '}
                  <strong>Package for Stores → Android → Generate Package</strong> untuk mengunduh file{' '}
                  <code className="font-mono">.apk</code>.
                </p>
                <a
                  href={
                    currentOrigin
                      ? `https://www.pwabuilder.com/reportcard?site=${encodeURIComponent(currentOrigin)}`
                      : 'https://www.pwabuilder.com/'
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Buka PWABuilder
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-16 lg:bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white shadow-lg no-print"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Mode Offline — Koneksi internet terputus</span>
    </div>
  );
}

import { useEffect, useState } from 'react';
import {
  APP_BUNDLED_LOGO_URL,
  APP_NAME,
  resolveAppLogoDisplayUrl,
} from '../config/branding';

export interface AppLogoProps {
  src?: string | null;
  alt?: string;
  className?: string;
  imgClassName?: string;
  fallbackClassName?: string;
  monogram?: string;
  /**
   * Jika true (untuk data tenant/workspace), logo kosong atau gagal dimuat
   * akan menampilkan placeholder transparan/netral — bukan logo default aplikasi.
   */
  allowEmptyPlaceholder?: boolean;
  placeholderText?: string;
}

/**
 * Komponen logo terpusat:
 * - Untuk app-shell (splash/login), default memakai `APP_BUNDLED_LOGO_URL`.
 * - Untuk tenant/workspace (`allowEmptyPlaceholder`), jika `src` kosong/gagal muat
 *   akan tampil placeholder netral transparan agar tidak membocorkan logo default/tenant lain.
 */
export function AppLogo({
  src,
  alt = APP_NAME,
  className = 'w-10 h-10 rounded-xl bg-white p-0.5 overflow-hidden flex items-center justify-center shrink-0',
  imgClassName = 'w-full h-full object-contain',
  fallbackClassName = 'text-[10px] font-bold text-slate-400 select-none',
  monogram,
  allowEmptyPlaceholder = false,
  placeholderText,
}: AppLogoProps) {
  const trimmedRaw = typeof src === 'string' ? src.trim() : '';
  const targetSrc = allowEmptyPlaceholder ? trimmedRaw : resolveAppLogoDisplayUrl(src);
  const isCustomRemote = allowEmptyPlaceholder
    ? Boolean(targetSrc)
    : targetSrc !== APP_BUNDLED_LOGO_URL;
  const [readyCustomSrc, setReadyCustomSrc] = useState<string>('');

  useEffect(() => {
    if (!isCustomRemote || !targetSrc) {
      setReadyCustomSrc('');
      return;
    }
    let cancelled = false;
    const probe = new Image();
    probe.referrerPolicy = 'no-referrer';
    probe.onload = () => {
      if (!cancelled && probe.naturalWidth > 0) {
        setReadyCustomSrc(targetSrc);
      }
    };
    probe.onerror = () => {
      if (!cancelled) {
        setReadyCustomSrc('');
      }
    };
    probe.src = targetSrc;
    return () => {
      cancelled = true;
    };
  }, [isCustomRemote, targetSrc]);

  if (allowEmptyPlaceholder) {
    const activeTenantSrc = isCustomRemote && readyCustomSrc === targetSrc ? targetSrc : '';
    const label = (placeholderText || monogram || '').trim();
    return (
      <div className={className} role="img" aria-label={alt}>
        {activeTenantSrc ? (
          <img
            src={activeTenantSrc}
            alt=""
            aria-hidden="true"
            decoding="sync"
            loading="eager"
            className={`block ${imgClassName}`}
          />
        ) : label ? (
          <span className={fallbackClassName}>{label.slice(0, 2).toUpperCase()}</span>
        ) : (
          <span className="w-full h-full rounded-[inherit] border border-dashed border-slate-300/80 bg-transparent" aria-hidden="true" />
        )}
      </div>
    );
  }

  const activeSrc =
    isCustomRemote && readyCustomSrc === targetSrc ? targetSrc : APP_BUNDLED_LOGO_URL;

  return (
    <div className={className} role="img" aria-label={alt}>
      <img
        src={activeSrc}
        alt=""
        aria-hidden="true"
        decoding="sync"
        loading="eager"
        className={`block ${imgClassName}`}
      />
    </div>
  );
}


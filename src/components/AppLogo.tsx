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
}

/**
 * Komponen logo terpusat dengan satu elemen `<img>` yang selalu valid:
 * - Logo default langsung memakai `APP_BUNDLED_LOGO_URL` (PNG inline hasil bundling)
 *   sehingga tampil instan sejak frame pertama tanpa kotak kosong maupun teks placeholder.
 * - Jika `src` adalah URL kustom, logo bundled tetap tampil sampai gambar kustom selesai
 *   dimuat di latar belakang via `new Image()`; jika gagal, tetap tampil logo bundled.
 */
export function AppLogo({
  src,
  alt = APP_NAME,
  className = 'w-10 h-10 rounded-xl bg-white p-0.5 overflow-hidden flex items-center justify-center shrink-0',
  imgClassName = 'w-full h-full object-contain',
}: AppLogoProps) {
  const targetSrc = resolveAppLogoDisplayUrl(src);
  const isCustomRemote = targetSrc !== APP_BUNDLED_LOGO_URL;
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

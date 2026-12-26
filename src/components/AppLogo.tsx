import { useEffect, useState } from 'react';
import { APP_LOGO_MONOGRAM, APP_LOGO_URL, APP_NAME, resolveAppLogoUrl } from '../config/branding';

export interface AppLogoProps {
  src?: string | null;
  alt?: string;
  className?: string;
  imgClassName?: string;
  fallbackClassName?: string;
  monogram?: string;
}

/**
 * Komponen logo terpusat dengan fallback bertingkat yang aman:
 * 1) `src` kustom (jika ada & valid)
 * 2) `APP_LOGO_URL` default dari `src/config/branding.ts`
 * 3) Emblem monogram bersih (tanpa ikon gambar rusak atau teks bertumpuk)
 */
export function AppLogo({
  src,
  alt = `Logo ${APP_NAME}`,
  className = 'w-10 h-10 rounded-xl bg-white p-0.5 overflow-hidden flex items-center justify-center shrink-0',
  imgClassName = 'w-full h-full object-contain',
  fallbackClassName = 'w-full h-full rounded-[inherit] bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-950 text-emerald-50 font-bold text-xs tracking-tight flex items-center justify-center select-none',
  monogram = APP_LOGO_MONOGRAM,
}: AppLogoProps) {
  const primarySrc = resolveAppLogoUrl(src);
  const [stage, setStage] = useState<'primary' | 'default' | 'monogram'>('primary');

  useEffect(() => {
    setStage('primary');
  }, [primarySrc]);

  const activeSrc = stage === 'primary' ? primarySrc : APP_LOGO_URL;

  const handleError = () => {
    if (stage === 'primary' && primarySrc !== APP_LOGO_URL) {
      setStage('default');
    } else {
      setStage('monogram');
    }
  };

  return (
    <div className={className}>
      {stage === 'monogram' ? (
        <span className={fallbackClassName} role="img" aria-label={alt}>
          {monogram}
        </span>
      ) : (
        <img
          src={activeSrc}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={handleError}
          className={imgClassName}
        />
      )}
    </div>
  );
}

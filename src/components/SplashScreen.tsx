import { APP_NAME, APP_TAGLINE } from '../config/branding';
import { AppLogo } from './AppLogo';

interface SplashScreenProps {
  visible: boolean;
  exiting: boolean;
  logoUrl?: string;
  brandName?: string;
  subtitle?: string;
}

export function SplashScreen({
  visible,
  exiting,
  logoUrl,
  brandName = APP_NAME,
  subtitle = 'Menyiapkan aplikasi...',
}: SplashScreenProps) {
  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Memuat ${brandName}`}
      className={`fixed inset-0 z-[100] flex items-center justify-center p-6 overflow-hidden transition-all duration-300 ease-out ${
        exiting ? 'opacity-0 scale-[1.015] pointer-events-none' : 'opacity-100 scale-100'
      }`}
      style={{
        background:
          'radial-gradient(circle at 22% 18%, rgba(16, 185, 129, 0.24), transparent 46%), radial-gradient(circle at 82% 84%, rgba(5, 150, 105, 0.22), transparent 48%), linear-gradient(145deg, #022c22 0%, #064e3b 52%, #042f2e 100%)',
      }}
    >
      {/* Subtle ambient glow accents */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-emerald-400/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -right-24 w-80 h-80 rounded-full bg-teal-300/15 blur-3xl"
      />

      {/* Soft-elevated glass card */}
      <div className="relative w-full max-w-[320px] rounded-3xl bg-white/92 backdrop-blur-xl border border-white/50 shadow-[0_24px_64px_-16px_rgba(2,44,34,0.55)] px-7 py-9 flex flex-col items-center text-center">
        {/* Animated logo emblem slot with non-overlapping ring & pulse */}
        <div className="relative w-24 h-24 mb-5 flex items-center justify-center shrink-0">
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-[28px] border border-emerald-500/25 splash-pulse-ring"
          />
          <svg
            aria-hidden="true"
            viewBox="0 0 100 100"
            className="absolute -inset-1.5 w-[calc(100%+12px)] h-[calc(100%+12px)] splash-ring-spin pointer-events-none"
          >
            <circle
              cx="50"
              cy="50"
              r="46"
              fill="none"
              stroke="rgba(16,185,129,0.16)"
              strokeWidth="2.2"
            />
            <circle
              cx="50"
              cy="50"
              r="46"
              fill="none"
              stroke="#059669"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeDasharray="68 225"
            />
          </svg>
          <AppLogo
            src={logoUrl}
            alt={`Logo ${brandName}`}
            className="relative w-20 h-20 rounded-2xl bg-white shadow-md ring-1 ring-emerald-900/5 p-1 flex items-center justify-center overflow-hidden"
            imgClassName="w-full h-full object-contain rounded-xl"
            fallbackClassName="w-full h-full rounded-xl bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-950 text-emerald-50 font-bold text-2xl tracking-tight flex items-center justify-center select-none"
          />
        </div>

        {/* Clean stacked title & tagline (zero collision) */}
        <h1 className="text-xl font-bold tracking-tight text-slate-900 leading-tight">
          {brandName}
        </h1>
        <p className="text-[11.5px] font-medium text-slate-500 mt-1 leading-snug">
          {APP_TAGLINE}
        </p>

        {/* Smooth shimmer progress bar */}
        <div className="w-full max-w-[180px] h-1.5 rounded-full bg-emerald-950/8 overflow-hidden mt-6 relative">
          <div className="absolute inset-y-0 w-1/2 rounded-full bg-gradient-to-r from-emerald-600/30 via-emerald-500 to-teal-400 splash-shimmer" />
        </div>

        <p className="text-[11px] text-slate-400 mt-3 font-medium tracking-wide">
          {subtitle}
        </p>
      </div>
    </div>
  );
}

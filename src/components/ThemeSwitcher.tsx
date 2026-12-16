import { useEffect, useRef, useState } from 'react';
import { Check, Moon, Palette, Sun } from 'lucide-react';
import {
  APP_THEMES,
  getThemeDefinition,
  type AppThemeId,
} from '../utils/themes';

interface ThemeSwitcherButtonProps {
  themeId: AppThemeId;
  onChangeTheme: (id: AppThemeId) => void;
  variant?: 'topbar' | 'header';
}

export function ThemeSwitcherButton({
  themeId,
  onChangeTheme,
  variant = 'header',
}: ThemeSwitcherButtonProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const current = getThemeDefinition(themeId);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [open]);

  const isTopbar = variant === 'topbar';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Ubah Tema Warna (${current.name})`}
        title={`Tema: ${current.name}`}
        className={
          isTopbar
            ? 'min-h-[38px] px-2.5 py-1.5 rounded-xl bg-white/12 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer'
            : 'min-h-[38px] px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer'
        }
      >
        <Palette className="w-3.5 h-3.5 shrink-0" />
        <span
          className="w-2.5 h-2.5 rounded-full border border-white/60 shrink-0"
          style={{ backgroundColor: current.swatches.accent }}
        />
        <span className="hidden sm:inline truncate max-w-[100px]">{current.name}</span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-68 max-h-[76vh] overflow-y-auto bg-white rounded-2xl border border-slate-200 shadow-xl p-2 z-50 space-y-1 text-left"
        >
          <div className="px-2.5 py-1.5 border-b border-slate-100 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Pilih Tema Warna
            </span>
            <span className="text-[10px] font-medium text-slate-400">
              {APP_THEMES.length} tema
            </span>
          </div>

          {APP_THEMES.map((theme) => {
            const active = theme.id === themeId;
            return (
              <button
                key={theme.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  onChangeTheme(theme.id);
                  setOpen(false);
                }}
                className={`w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left transition cursor-pointer ${
                  active
                    ? 'theme-accent-soft border font-semibold'
                    : 'hover:bg-slate-50 text-slate-800 border border-transparent'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-lg overflow-hidden border border-slate-300/60 flex shrink-0">
                    <span
                      className="w-1/2 h-full"
                      style={{ backgroundColor: theme.swatches.shell }}
                    />
                    <span
                      className="w-1/2 h-full flex items-center justify-center"
                      style={{ backgroundColor: theme.swatches.bg }}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: theme.swatches.accent }}
                      />
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate flex items-center gap-1">
                      <span>{theme.name}</span>
                      {theme.isDark ? (
                        <Moon className="w-3 h-3 text-slate-400 shrink-0" />
                      ) : (
                        <Sun className="w-3 h-3 text-amber-500 shrink-0" />
                      )}
                    </p>
                    <p className="text-[10px] text-slate-500 truncate">{theme.subtitle}</p>
                  </div>
                </div>
                {active && <Check className="w-4 h-4 theme-accent-text shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface ThemeSelectorGridProps {
  themeId: AppThemeId;
  onChangeTheme: (id: AppThemeId) => void;
}

export function ThemeSelectorGrid({
  themeId,
  onChangeTheme,
}: ThemeSelectorGridProps) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
      {APP_THEMES.map((theme) => {
        const active = theme.id === themeId;
        return (
          <button
            key={theme.id}
            type="button"
            onClick={() => onChangeTheme(theme.id)}
            aria-pressed={active}
            className={`rounded-xl p-2.5 border text-left transition cursor-pointer flex flex-col justify-between gap-2 ${
              active
                ? 'theme-accent-soft border-2 shadow-xs'
                : 'bg-white hover:bg-slate-50 border-slate-200'
            }`}
          >
            {/* Mini theme UI preview */}
            <div
              className="w-full h-10 rounded-lg border border-slate-300/60 overflow-hidden flex"
              style={{ backgroundColor: theme.swatches.bg }}
            >
              <div
                className="w-3.5 h-full shrink-0"
                style={{ backgroundColor: theme.swatches.shell }}
              />
              <div className="flex-1 p-1.5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="h-1.5 w-8 rounded-full"
                    style={{ backgroundColor: theme.swatches.accent }}
                  />
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: theme.swatches.accent }}
                  />
                </div>
                <div
                  className="h-3 rounded border border-slate-400/20"
                  style={{ backgroundColor: theme.swatches.surface }}
                />
              </div>
            </div>

            <div className="flex items-start justify-between gap-1.5">
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 truncate">{theme.name}</p>
                <p className="text-[10px] text-slate-500 truncate">
                  {theme.id === 'solar-grid'
                    ? 'Semi-Gelap'
                    : theme.isDark
                    ? 'Mode Gelap'
                    : 'Mode Terang'}
                </p>
              </div>
              {active && (
                <span className="w-4 h-4 rounded-full theme-btn-primary flex items-center justify-center shrink-0 mt-0.5">
                  <Check className="w-2.5 h-2.5 text-white" />
                </span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}

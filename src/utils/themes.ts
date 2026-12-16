export type AppThemeId =
  | 'emerald-light'
  | 'dark-teal'
  | 'navy-corporate'
  | 'dark-slate'
  | 'indigo-modern'
  | 'cyber-cyan'
  | 'plasma-violet'
  | 'solar-grid';

export interface AppThemeDefinition {
  id: AppThemeId;
  name: string;
  subtitle: string;
  isDark: boolean;
  metaThemeColor: string;
  chartActiveColor: string;
  chartMutedColor: string;
  chartGridColor: string;
  chartTickColor: string;
  swatches: {
    bg: string;
    surface: string;
    shell: string;
    accent: string;
  };
}

export const THEME_STORAGE_KEY = 'barokahnet_theme_id';
export const DEFAULT_THEME_ID: AppThemeId = 'emerald-light';

export const APP_THEMES: AppThemeDefinition[] = [
  {
    id: 'emerald-light',
    name: 'Hijau Emerald',
    subtitle: 'Default · Terang & Segar',
    isDark: false,
    metaThemeColor: '#064e3b',
    chartActiveColor: '#065f46',
    chartMutedColor: '#6ee7b7',
    chartGridColor: '#e2e8f0',
    chartTickColor: '#475569',
    swatches: {
      bg: '#f8fafc',
      surface: '#ffffff',
      shell: '#022c22',
      accent: '#065f46',
    },
  },
  {
    id: 'dark-teal',
    name: 'Dark Teal',
    subtitle: 'Gelap Modern · Teal',
    isDark: true,
    metaThemeColor: '#071519',
    chartActiveColor: '#14b8a6',
    chartMutedColor: '#115e59',
    chartGridColor: '#1e3a42',
    chartTickColor: '#94a3b8',
    swatches: {
      bg: '#081216',
      surface: '#0f1f24',
      shell: '#061317',
      accent: '#0d9488',
    },
  },
  {
    id: 'navy-corporate',
    name: 'Biru Navy',
    subtitle: 'Korporat · Bersih',
    isDark: false,
    metaThemeColor: '#0f172a',
    chartActiveColor: '#1e40af',
    chartMutedColor: '#93c5fd',
    chartGridColor: '#e2e8f0',
    chartTickColor: '#475569',
    swatches: {
      bg: '#f1f5f9',
      surface: '#ffffff',
      shell: '#0f172a',
      accent: '#1e40af',
    },
  },
  {
    id: 'dark-slate',
    name: 'Dark Slate',
    subtitle: 'Mode Malam Klasik',
    isDark: true,
    metaThemeColor: '#020617',
    chartActiveColor: '#38bdf8',
    chartMutedColor: '#334155',
    chartGridColor: '#334155',
    chartTickColor: '#94a3b8',
    swatches: {
      bg: '#0b1120',
      surface: '#162032',
      shell: '#020617',
      accent: '#0284c7',
    },
  },
  {
    id: 'indigo-modern',
    name: 'Ungu Indigo',
    subtitle: 'Modern · Elegan',
    isDark: false,
    metaThemeColor: '#1e1b4b',
    chartActiveColor: '#4338ca',
    chartMutedColor: '#a5b4fc',
    chartGridColor: '#e2e8f0',
    chartTickColor: '#475569',
    swatches: {
      bg: '#f5f6ff',
      surface: '#ffffff',
      shell: '#1e1b4b',
      accent: '#4338ca',
    },
  },
  {
    id: 'cyber-cyan',
    name: 'Cyber Cyan',
    subtitle: 'Mode Gelap · Cyber & Network',
    isDark: true,
    metaThemeColor: '#07111A',
    chartActiveColor: '#00F0FF',
    chartMutedColor: '#133C55',
    chartGridColor: '#1A344D',
    chartTickColor: '#A5D8EA',
    swatches: {
      bg: '#07111A',
      surface: '#0D1B2A',
      shell: '#050D14',
      accent: '#00F0FF',
    },
  },
  {
    id: 'plasma-violet',
    name: 'Plasma Violet',
    subtitle: 'Mode Gelap · Cyberpunk Tech',
    isDark: true,
    metaThemeColor: '#0E0A1A',
    chartActiveColor: '#B042FF',
    chartMutedColor: '#4A1D6B',
    chartGridColor: '#2E2252',
    chartTickColor: '#C4B5FD',
    swatches: {
      bg: '#0E0A1A',
      surface: '#17122B',
      shell: '#0A0714',
      accent: '#B042FF',
    },
  },
  {
    id: 'solar-grid',
    name: 'Solar Grid',
    subtitle: 'Semi-Gelap · Tactical Tech Amber',
    isDark: true,
    metaThemeColor: '#1E242E',
    chartActiveColor: '#FFB800',
    chartMutedColor: '#7A5414',
    chartGridColor: '#463F34',
    chartTickColor: '#E5D3B3',
    swatches: {
      bg: '#1E242E',
      surface: '#28303D',
      shell: '#161B23',
      accent: '#FFB800',
    },
  },
];

export function getThemeDefinition(id?: string | null): AppThemeDefinition {
  return APP_THEMES.find((t) => t.id === id) ?? APP_THEMES[0];
}

export function getStoredThemeId(): AppThemeId {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw && APP_THEMES.some((t) => t.id === raw)) {
      return raw as AppThemeId;
    }
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_THEME_ID;
}

export function saveThemeId(id: AppThemeId): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // Ignore storage write errors
  }
}

export function applyThemeToDocument(id: AppThemeId): AppThemeDefinition {
  const def = getThemeDefinition(id);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.setAttribute('data-theme', def.id);
    if (def.isDark) {
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
    } else {
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', def.metaThemeColor);
    }
  }
  return def;
}

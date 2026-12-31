import bundledAppLogo from '../assets/abrizam-billing-logo.png?inline';

/**
 * Konfigurasi branding terpusat untuk Abrizam Billing.
 *
 * Untuk mengganti logo default aplikasi secara menyeluruh (splash screen, login,
 * navbar, sidebar, portal pelanggan, dan fallback kuitansi):
 * 1. Timpa file `src/assets/abrizam-billing-logo.png` DAN `public/abrizam-billing-logo.png`, ATAU
 * 2. Taruh file baru di `public/` + `src/assets/` lalu perbarui import & `APP_LOGO_URL` (beserta query `?v=`) di bawah.
 *
 * Aset ikon favicon, PWA, dan preview share link (`og:image` / `twitter:image`):
 * - `public/favicon.ico` & `public/abrizam-billing-favicon.png` (64x64)
 * - `public/abrizam-billing-touch-icon.png` & `public/apple-touch-icon.png` (180x180)
 * - `public/abrizam-billing-icon-192.png` & `public/pwa-192x192.png` (192x192)
 * - `public/abrizam-billing-icon-512.png` & `public/pwa-512x512.png` (512x512)
 * - `public/abrizam-billing-maskable-512.png` & `public/pwa-maskable-512x512.png` (512x512)
 * - `public/abrizam-billing-og.png` (1200x630)
 */
export const APP_NAME = 'Abrizam Billing';
export const APP_SHORT_NAME = 'Abrizam Billing';
export const APP_TAGLINE = 'Sistem Manajemen & Tagihan WIFI';
export const APP_DESCRIPTION =
  'Sistem pencatatan tagihan WiFi bulanan Abrizam Billing dengan pengingat & kuitansi WhatsApp serta monitoring MikroTik.';

export const APP_LOGO_URL = '/abrizam-billing-logo.png?v=2';
export const APP_BUNDLED_LOGO_URL: string = bundledAppLogo;
export const APP_OG_IMAGE_URL = '/abrizam-billing-og.png?v=2';
export const APP_LOGO_MONOGRAM = 'AB';

const LEGACY_DEFAULT_BRAND_NAMES = new Set([
  'barokah.net',
  'barokahnet',
  'barokah net',
  'pt. link data sumber barokah',
  'pt link data sumber barokah',
]);

export function isLegacyDefaultLogoUrl(raw?: string | null): boolean {
  const clean = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!clean) return false;
  return (
    clean.includes('logo_barokah') ||
    clean === '/logo-abrizam.svg' ||
    clean === '/assets/aistudio/abrizam_billing_377a0d7d.png'
  );
}

export function isDefaultAppLogoUrl(raw?: string | null): boolean {
  const clean = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!clean || isLegacyDefaultLogoUrl(clean)) return true;
  const normalizedPath = clean.split('?')[0];
  return (
    clean === APP_LOGO_URL.toLowerCase() ||
    normalizedPath === '/abrizam-billing-logo.png' ||
    raw === APP_BUNDLED_LOGO_URL
  );
}

export function resolveAppLogoUrl(raw?: string | null): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  if (!clean || isLegacyDefaultLogoUrl(clean)) return APP_LOGO_URL;
  return clean;
}

/**
 * Mengembalikan URL siap-render yang selalu memakai aset logo bundled
 * untuk logo default agar tampil instan tanpa flash teks alt saat refresh/loading.
 */
export function resolveAppLogoDisplayUrl(raw?: string | null): string {
  if (isDefaultAppLogoUrl(raw)) return APP_BUNDLED_LOGO_URL;
  return (raw || '').trim();
}

export function resolveAppBrandName(raw?: string | null): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  if (!clean || LEGACY_DEFAULT_BRAND_NAMES.has(clean.toLowerCase())) {
    return APP_NAME;
  }
  return clean;
}

/**
 * Sanitasi khusus data tenant (workspace): tidak pernah memaksa nilai kosong
 * menjadi logo/nama Abrizam Billing. Hanya menghapus nilai legacy default lama.
 */
export function sanitizeTenantLogoUrl(raw?: string | null): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  if (!clean || isLegacyDefaultLogoUrl(clean)) return '';
  return clean;
}

export function sanitizeTenantBrandName(raw?: string | null): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  if (!clean || LEGACY_DEFAULT_BRAND_NAMES.has(clean.toLowerCase())) return '';
  return clean;
}


import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  User,
  UserPlus,
  Wifi,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import type {
  ApprovedAdminSummary,
  CustomerPortalData,
  CustomerProviderSummary,
  SelectableRole,
} from '../types/billing';
import { APP_LOGO_URL, APP_NAME, APP_TAGLINE, resolveAppBrandName, resolveAppLogoUrl } from '../config/branding';
import { ADMIN_WA } from '../utils/billing';
import { AppLogo } from './AppLogo';
import { SELECTABLE_ROLE_META, SUPER_ADMIN_EMAIL } from '../utils/rbac';
import {
  fetchApprovedAdmins,
  signInWithSupabaseEmail,
  signUpWithSupabaseEmail,
  translateSupabaseError,
  verifyParentAdminEmail,
} from '../services/supabaseCloud';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallButton';

interface LoginScreenProps {
  isCheckingAuth: boolean;
  authBannerError?: string;
  onClearAuthBannerError?: () => void;
  onSupabaseAuthSuccess: (session: Session) => void;
  onCustomerAuthSuccess: (token: string, portal: CustomerPortalData) => void;
}

type AuthTab = 'login' | 'register' | 'customer';

interface PublicBranding {
  businessName: string;
  adminWa: string;
  logoUrl: string;
}

export function LoginScreen({
  isCheckingAuth,
  authBannerError,
  onClearAuthBannerError,
  onSupabaseAuthSuccess,
  onCustomerAuthSuccess,
}: LoginScreenProps) {
  const [tab, setTab] = useState<AuthTab>('login');
  const [branding, setBranding] = useState<PublicBranding>({
    businessName: APP_NAME,
    adminWa: ADMIN_WA,
    logoUrl: APP_LOGO_URL,
  });

  const [approvedAdmins, setApprovedAdmins] = useState<ApprovedAdminSummary[]>([]);
  const [providers, setProviders] = useState<CustomerProviderSummary[]>([]);
  const [selectedProviderWsId, setSelectedProviderWsId] = useState<string>(() => {
    try {
      return typeof localStorage !== 'undefined'
        ? localStorage.getItem('barokah_customer_provider_ws') || ''
        : '';
    } catch {
      return '';
    }
  });

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [brandingRes, admins, providersRes] = await Promise.all([
          fetch('/api/branding').catch(() => null),
          fetchApprovedAdmins(),
          fetch('/api/customer/providers').catch(() => null),
        ]);
        if (active && admins.length > 0) {
          setApprovedAdmins(admins);
        }
        if (providersRes) {
          const pJson = (await providersRes.json().catch(() => ({}))) as {
            ok?: boolean;
            providers?: CustomerProviderSummary[];
          };
          if (active && providersRes.ok && pJson.ok && Array.isArray(pJson.providers)) {
            setProviders(pJson.providers);
            const urlParams =
              typeof window !== 'undefined'
                ? new URLSearchParams(window.location.search)
                : null;
            const queryProvider = (
              urlParams?.get('provider') ||
              urlParams?.get('usaha') ||
              ''
            )
              .trim()
              .toLowerCase();
            if (queryProvider) {
              const matchedByUrl = pJson.providers.find(
                (p) =>
                  p.workspaceId.toLowerCase() === queryProvider ||
                  p.businessName.toLowerCase() === queryProvider
              );
              if (matchedByUrl) {
                setSelectedProviderWsId(matchedByUrl.workspaceId);
                setTab('customer');
              }
            } else {
              setSelectedProviderWsId((prev) => {
                if (prev && pJson.providers!.some((p) => p.workspaceId === prev)) {
                  return prev;
                }
                if (pJson.providers!.length === 1) {
                  return pJson.providers![0].workspaceId;
                }
                return '';
              });
            }
          }
        }
        if (brandingRes) {
          const json = (await brandingRes.json()) as {
            ok?: boolean;
            businessName?: string;
            adminWa?: string;
            logoUrl?: string;
          };
          if (active && brandingRes.ok && json.ok) {
            setBranding({
              businessName: resolveAppBrandName(json.businessName),
              adminWa: json.adminWa || ADMIN_WA,
              logoUrl: resolveAppLogoUrl(json.logoUrl),
            });
          }
        }
      } catch {
        // Use defaults silently
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (tab !== 'register') return;
    let active = true;
    void fetchApprovedAdmins().then((admins) => {
      if (active) setApprovedAdmins(admins);
    });
    return () => {
      active = false;
    };
  }, [tab]);

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [selectedRoles, setSelectedRoles] = useState<SelectableRole[]>(['admin']);
  const [parentAdminEmail, setParentAdminEmail] = useState('');
  const [parentCheckState, setParentCheckState] = useState<{
    status: 'idle' | 'checking' | 'valid' | 'invalid';
    message?: string;
  }>({ status: 'idle' });
  const [pppoeUsername, setPppoeUsername] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [diagnosticHint, setDiagnosticHint] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const isOwnerEmail = email.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
  const requiresParentAdmin = !isOwnerEmail && !selectedRoles.includes('admin');

  const toggleRole = (role: SelectableRole) => {
    setSelectedRoles((prev) => {
      if (prev.includes(role)) {
        if (prev.length === 1) return prev; // Minimal 1 peran dipilih
        return prev.filter((r) => r !== role);
      }
      return [...prev, role];
    });
  };

  const handleCheckParentAdmin = async (candidateEmail?: string) => {
    const target = (candidateEmail ?? parentAdminEmail).trim();
    if (!target) {
      setParentCheckState({ status: 'idle' });
      return;
    }
    setParentCheckState({ status: 'checking' });
    try {
      const res = await verifyParentAdminEmail(target);
      if (res.valid && res.admin) {
        setParentCheckState({
          status: 'valid',
          message: `Terhubung ke Admin: ${res.admin.businessName} (${res.admin.email})`,
        });
      } else {
        setParentCheckState({
          status: 'invalid',
          message: res.error || 'Email Admin induk belum terdaftar atau belum disetujui.',
        });
      }
    } catch {
      setParentCheckState({
        status: 'invalid',
        message: 'Gagal memverifikasi email Admin induk.',
      });
    }
  };

  const resetMessages = () => {
    setError('');
    setDiagnosticHint('');
    setSuccessMessage('');
    onClearAuthBannerError?.();
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!email.trim() || !password) {
      setError('Email dan password wajib diisi.');
      return;
    }

    setSubmitting(true);
    try {
      const { session } = await signInWithSupabaseEmail(email, password);
      if (!session) {
        setError('Sesi tidak aktif. Pastikan email Anda sudah terverifikasi.');
        return;
      }
      onSupabaseAuthSuccess(session);
    } catch (err) {
      setError(translateSupabaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!displayName.trim()) {
      setError('Nama lengkap atau nama usaha wajib diisi.');
      return;
    }
    if (!email.trim()) {
      setError('Alamat email wajib diisi.');
      return;
    }
    if (selectedRoles.length === 0) {
      setError('Pilih minimal satu peran akun.');
      return;
    }
    if (requiresParentAdmin && !parentAdminEmail.trim()) {
      setError('Pendaftaran Teknisi / Kasir wajib mencantumkan Email Admin Induk yang sudah disetujui.');
      return;
    }
    if (password.length < 6) {
      setError('Password minimal 6 karakter.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await signUpWithSupabaseEmail({
        email,
        password,
        displayName,
        whatsapp,
        roles: selectedRoles,
        parentAdminEmail: requiresParentAdmin ? parentAdminEmail.trim() : undefined,
      });

      if (result.session) {
        onSupabaseAuthSuccess(result.session);
        return;
      }

      if (result.needsEmailConfirmation) {
        setSuccessMessage(
          requiresParentAdmin
            ? `Pendaftaran untuk ${email.trim()} berhasil! Cek email Anda untuk verifikasi dan tunggu persetujuan Admin Induk (${parentAdminEmail.trim()}).`
            : `Pendaftaran untuk ${email.trim()} berhasil! Cek email Anda untuk verifikasi dan tunggu persetujuan Super Admin.`
        );
        setPassword('');
        setConfirmPassword('');
        setTab('login');
      } else {
        setSuccessMessage(
          requiresParentAdmin
            ? 'Akun berhasil didaftarkan! Tunggu persetujuan Admin Induk Anda lalu masuk.'
            : 'Akun berhasil didaftarkan! Tunggu persetujuan Super Admin lalu masuk.'
        );
        setPassword('');
        setConfirmPassword('');
        setTab('login');
      }
    } catch (err) {
      setError(translateSupabaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const selectedProvider =
    providers.find((p) => p.workspaceId === selectedProviderWsId) ||
    (providers.length === 1 ? providers[0] : undefined);

  const activeBranding: PublicBranding =
    tab === 'customer' && selectedProvider
      ? {
          businessName: resolveAppBrandName(selectedProvider.businessName),
          adminWa: selectedProvider.adminWa,
          logoUrl: resolveAppLogoUrl(selectedProvider.logoUrl),
        }
      : branding;

  const handleCustomerLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (providers.length > 1 && !selectedProvider) {
      setError('Pilih nama usaha / provider WiFi Anda terlebih dahulu.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/customer-login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          workspaceId: selectedProvider?.workspaceId || '',
          businessName: selectedProvider?.businessName || '',
          pppoeUsername: pppoeUsername.trim(),
          phone: customerPhone.trim(),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        token?: string;
        portal?: CustomerPortalData;
        error?: string;
        diagnostics?: { reasonCode?: string; hint?: string };
      };
      if (!res.ok || !json.ok || !json.token || !json.portal) {
        setError(json.error || 'User PPPoE atau No. HP pelanggan tidak cocok.');
        setDiagnosticHint(json.diagnostics?.hint || '');
        return;
      }
      if (selectedProvider?.workspaceId) {
        try {
          localStorage.setItem('barokah_customer_provider_ws', selectedProvider.workspaceId);
        } catch {
          // ignore storage failure
        }
      }
      onCustomerAuthSuccess(json.token, json.portal);
    } catch {
      setError('Tidak dapat terhubung ke server.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-emerald-950 via-emerald-900 to-emerald-800 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md bg-white rounded-2xl border border-emerald-400/20 shadow-xl overflow-hidden">
        <div className="bg-white px-6 pt-6 pb-5 text-center border-b border-slate-200/80 flex flex-col items-center">
          <AppLogo
            src={activeBranding.logoUrl}
            alt={`Logo ${activeBranding.businessName}`}
            className="w-24 h-24 rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/80 p-1 flex items-center justify-center overflow-hidden mb-3 shrink-0"
            imgClassName="w-full h-full object-contain rounded-xl"
            fallbackClassName="w-full h-full rounded-xl bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-950 text-emerald-50 font-bold text-2xl tracking-tight flex items-center justify-center select-none"
          />
          <h1 className="text-xl font-bold tracking-tight text-slate-900 leading-tight">
            {activeBranding.businessName}
          </h1>
          <p className="text-xs text-slate-500 mt-1 leading-snug max-w-[280px]">
            {tab === 'customer' && selectedProvider
              ? `Portal Pelanggan WiFi · ${selectedProvider.businessName}`
              : APP_TAGLINE}
          </p>
        </div>

        <div className="p-6">
          {isCheckingAuth ? (
            <div className="py-10 flex flex-col items-center justify-center gap-3.5">
              <div className="w-full max-w-[160px] h-1.5 rounded-full bg-emerald-950/10 overflow-hidden relative">
                <div className="absolute inset-y-0 w-1/2 rounded-full bg-gradient-to-r from-emerald-600/30 via-emerald-500 to-teal-400 splash-shimmer" />
              </div>
              <p className="text-xs font-medium text-slate-500">Menyiapkan aplikasi...</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setTab('login');
                    resetMessages();
                  }}
                  className={`min-h-[40px] px-1 rounded-lg text-[11px] sm:text-xs font-bold transition cursor-pointer ${
                    tab === 'login'
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Masuk
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('register');
                    resetMessages();
                  }}
                  className={`min-h-[40px] px-1 rounded-lg text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                    tab === 'register'
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>Daftar</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('customer');
                    resetMessages();
                  }}
                  className={`min-h-[40px] px-1 rounded-lg text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                    tab === 'customer'
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Wifi className="w-3.5 h-3.5 shrink-0" />
                  <span>Pelanggan</span>
                </button>
              </div>

              {(error || authBannerError) && (
                <div
                  role="alert"
                  className="mb-4 bg-red-50 border border-red-200 text-red-700 text-xs font-medium px-3.5 py-2.5 rounded-xl flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                  <div className="min-w-0 space-y-1">
                    <span className="block">{error || authBannerError}</span>
                    {diagnosticHint && error && (
                      <span className="block text-[11px] text-red-600/90 font-normal leading-snug">
                        Petunjuk: {diagnosticHint}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {successMessage && (
                <div
                  role="status"
                  className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium px-3.5 py-2.5 rounded-xl flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                  <span>{successMessage}</span>
                </div>
              )}

              {tab === 'login' ? (
                <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-700" />
                    <span>
                      Masuk dengan akun Email Anda. Data pelanggan, tagihan, dan log tersinkronisasi di semua perangkat.
                    </span>
                  </div>

                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="nama@email.com"
                        required
                        className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 outline-none transition"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-password"
                        type={showPass ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Masukkan password"
                        required
                        className="w-full min-h-[44px] pl-10 pr-11 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 outline-none transition"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={showPass ? 'Sembunyikan password' : 'Tampilkan password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg transition cursor-pointer"
                      >
                        {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[46px] bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white font-semibold py-2.5 px-6 rounded-xl shadow-sm transition active:scale-[0.99] text-sm cursor-pointer"
                  >
                    {submitting ? 'Memproses...' : 'Masuk ke Aplikasi'}
                  </button>
                </form>
              ) : tab === 'register' ? (
                <form onSubmit={(e) => void handleRegister(e)} className="space-y-3">
                  <div>
                    <label
                      htmlFor="reg-name"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Nama Lengkap / Nama Usaha
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="reg-name"
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Contoh: Abrizam Billing"
                        required
                        className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-email"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Alamat Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="reg-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="nama@email.com"
                        required
                        className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-wa"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      No. WhatsApp (Opsional)
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="reg-wa"
                        type="tel"
                        value={whatsapp}
                        onChange={(e) => setWhatsapp(e.target.value)}
                        placeholder="085233334444"
                        className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                      />
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Pilih Peran Akun (Bisa pilih lebih dari satu)
                    </span>
                    <div className="space-y-1.5">
                      {SELECTABLE_ROLE_META.map((roleMeta) => {
                        const checked = selectedRoles.includes(roleMeta.id);
                        return (
                          <label
                            key={roleMeta.id}
                            className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition cursor-pointer ${
                              checked
                                ? 'bg-emerald-50/70 border-emerald-500 text-emerald-950'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRole(roleMeta.id)}
                              className="mt-0.5 w-4 h-4 accent-emerald-800 rounded cursor-pointer shrink-0"
                            />
                            <div className="min-w-0">
                              <span className="block text-xs font-bold leading-tight">
                                {roleMeta.label}
                              </span>
                              <span className="block text-[11px] text-slate-500 mt-0.5 leading-snug">
                                {roleMeta.description}
                              </span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {requiresParentAdmin && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                        <Building2 className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>Akun Admin Induk (Wajib untuk Teknisi / Kasir)</span>
                      </div>

                      {approvedAdmins.length > 0 && (
                        <div>
                          <label
                            htmlFor="reg-parent-select"
                            className="block text-[11px] font-semibold text-slate-700 mb-1"
                          >
                            Pilih Admin Terdaftar & Disetujui
                          </label>
                          <select
                            id="reg-parent-select"
                            value={
                              approvedAdmins.some(
                                (a) => a.email.toLowerCase() === parentAdminEmail.trim().toLowerCase()
                              )
                                ? parentAdminEmail.trim()
                                : ''
                            }
                            onChange={(e) => {
                              const picked = e.target.value;
                              setParentAdminEmail(picked);
                              if (picked) {
                                void handleCheckParentAdmin(picked);
                              } else {
                                setParentCheckState({ status: 'idle' });
                              }
                            }}
                            className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-emerald-700"
                          >
                            <option value="">-- Pilih atau ketik email Admin di bawah --</option>
                            {approvedAdmins.map((adm) => (
                              <option key={adm.id} value={adm.email}>
                                {adm.businessName} — {adm.email}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor="reg-parent-email"
                          className="block text-[11px] font-semibold text-slate-700 mb-1"
                        >
                          Email Google / Akun Admin Induk
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            id="reg-parent-email"
                            type="email"
                            value={parentAdminEmail}
                            onChange={(e) => {
                              setParentAdminEmail(e.target.value);
                              setParentCheckState({ status: 'idle' });
                            }}
                            placeholder="admin.induk@gmail.com"
                            required={requiresParentAdmin}
                            className="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                          />
                          <button
                            type="button"
                            onClick={() => void handleCheckParentAdmin()}
                            disabled={parentCheckState.status === 'checking' || !parentAdminEmail.trim()}
                            className="min-h-[40px] px-3 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-[11px] font-semibold shrink-0 cursor-pointer"
                          >
                            {parentCheckState.status === 'checking' ? 'Cek...' : 'Cek Admin'}
                          </button>
                        </div>
                      </div>

                      {parentCheckState.message && (
                        <p
                          className={`text-[11px] font-semibold ${
                            parentCheckState.status === 'valid'
                              ? 'text-emerald-700'
                              : 'text-red-700'
                          }`}
                        >
                          {parentCheckState.message}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="reg-pass"
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Password
                      </label>
                      <input
                        id="reg-pass"
                        type={showPass ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Min 6 karakter"
                        required
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="reg-confirm"
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Ulangi Password
                      </label>
                      <input
                        id="reg-confirm"
                        type={showPass ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Ulangi password"
                        required
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                      />
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 leading-relaxed">
                    {requiresParentAdmin
                      ? 'Akun Teknisi / Kasir akan terhubung ke data usaha Admin Induk setelah disetujui oleh Admin tersebut atau Super Admin.'
                      : 'Akun Admin memiliki ruang usaha tersendiri dan akan aktif setelah disetujui oleh Super Admin.'}
                  </p>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[46px] bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white font-semibold py-2.5 px-6 rounded-xl shadow-sm transition text-sm cursor-pointer"
                  >
                    {submitting ? 'Mendaftarkan Akun...' : 'Daftar Akun Baru'}
                  </button>
                </form>
              ) : (
                <form onSubmit={(e) => void handleCustomerLogin(e)} className="space-y-4">
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900">
                    Masuk ke portal pelanggan sesuai nama usaha / provider WiFi Anda untuk melihat tagihan, metode bayar Bank/QRIS, pemakaian internet, dan lapor gangguan.
                  </div>

                  {providers.length > 0 && (
                    <div>
                      <label
                        htmlFor="customer-provider"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Nama Usaha / Provider WiFi
                      </label>
                      <div className="relative">
                        <Building2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <select
                          id="customer-provider"
                          value={selectedProvider?.workspaceId || ''}
                          required={providers.length > 1}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSelectedProviderWsId(val);
                            try {
                              if (val) {
                                localStorage.setItem('barokah_customer_provider_ws', val);
                              }
                            } catch {
                              // ignore
                            }
                            resetMessages();
                          }}
                          className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-900 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 outline-none transition"
                        >
                          {providers.length > 1 && (
                            <option value="">-- Pilih Nama Usaha WiFi Anda --</option>
                          )}
                          {providers.map((prov) => (
                            <option key={prov.workspaceId} value={prov.workspaceId}>
                              {prov.businessName}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="customer-pppoe"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Username PPPoE
                    </label>
                    <div className="relative">
                      <Wifi className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="customer-pppoe"
                        type="text"
                        value={pppoeUsername}
                        onChange={(e) => setPppoeUsername(e.target.value)}
                        placeholder="Contoh: sulton"
                        required
                        className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 outline-none transition"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="customer-phone"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Nomor HP / WhatsApp Terdaftar
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="customer-phone"
                        type="tel"
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        placeholder="Contoh: 085233334444"
                        required
                        className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-600/20 outline-none transition"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[46px] bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white font-semibold py-2.5 px-6 rounded-xl shadow-sm transition active:scale-[0.99] text-sm cursor-pointer"
                  >
                    {submitting ? 'Memeriksa Data...' : 'Masuk Portal Pelanggan'}
                  </button>
                </form>
              )}

              <div className="pt-4 mt-4 border-t border-slate-100 space-y-3">
                <PWAInstallButton variant="login" />
                <div className="text-center text-xs text-slate-500 flex items-center justify-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Admin WA: {activeBranding.adminWa}</span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      <OfflineIndicator />
    </div>
  );
}

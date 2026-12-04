import React, { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cloud,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  User,
  UserPlus,
  Wifi,
} from 'lucide-react';
import type { CustomerPortalData } from '../types/billing';
import { ADMIN_WA, DEFAULT_LOGO_URL } from '../utils/billing';
import { supabase } from '../services/supabaseClient';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallButton';

interface LoginScreenProps {
  isCheckingAuth: boolean;
  onSupabaseAuthSuccess: (session: Session) => void;
  onCustomerAuthSuccess: (token: string, portal: CustomerPortalData) => void;
}

type AuthTab = 'login' | 'register' | 'customer';

interface PublicBranding {
  businessName: string;
  adminWa: string;
  logoUrl: string;
}

function mapSupabaseAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'Email atau password tidak sesuai. Silakan periksa kembali.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Email belum dikonfirmasi. Cek kotak masuk / folder Spam email Anda dan klik tautan konfirmasi.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'Email ini sudah terdaftar. Silakan login menggunakan tab Masuk.';
  }
  if (lower.includes('password should be at least')) {
    return 'Password minimal 6 karakter.';
  }
  if (lower.includes('unable to validate email')) {
    return 'Format alamat email tidak valid.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.';
  }
  return message || 'Terjadi kesalahan autentikasi Supabase.';
}

export function LoginScreen({
  isCheckingAuth,
  onSupabaseAuthSuccess,
  onCustomerAuthSuccess,
}: LoginScreenProps) {
  const [tab, setTab] = useState<AuthTab>('login');
  const [branding, setBranding] = useState<PublicBranding>({
    businessName: 'Barokah.Net',
    adminWa: ADMIN_WA,
    logoUrl: DEFAULT_LOGO_URL,
  });

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/branding');
        const json = (await res.json()) as {
          ok?: boolean;
          businessName?: string;
          adminWa?: string;
          logoUrl?: string;
        };
        if (active && res.ok && json.ok) {
          setBranding({
            businessName: json.businessName || 'Barokah.Net',
            adminWa: json.adminWa || ADMIN_WA,
            logoUrl: json.logoUrl || DEFAULT_LOGO_URL,
          });
        }
      } catch {
        // Use defaults silently
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pppoeUsername, setPppoeUsername] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [needsConfirmationEmail, setNeedsConfirmationEmail] = useState('');
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const resetMessages = () => {
    setError('');
    setSuccessMessage('');
  };

  const handleSupabaseLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setNeedsConfirmationEmail('');
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Email dan password wajib diisi.');
      return;
    }

    setSubmitting(true);
    try {
      const { data, error: authErr } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (authErr) {
        const msg = mapSupabaseAuthError(authErr.message);
        if (authErr.message.toLowerCase().includes('email not confirmed')) {
          setNeedsConfirmationEmail(cleanEmail);
        }
        setError(msg);
        return;
      }

      if (!data.session) {
        setError('Sesi login belum aktif. Pastikan email Anda sudah terkonfirmasi.');
        return;
      }

      onSupabaseAuthSuccess(data.session);
    } catch {
      setError('Tidak dapat terhubung ke layanan Supabase Auth.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSupabaseRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setNeedsConfirmationEmail('');

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = displayName.trim();
    const cleanBiz = businessName.trim() || 'Barokah.Net';

    if (!cleanName) {
      setError('Nama lengkap wajib diisi.');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Masukkan alamat email yang valid.');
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
      const { data, error: signUpErr } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo:
            typeof window !== 'undefined' ? window.location.origin : undefined,
          data: {
            display_name: cleanName,
            business_name: cleanBiz,
          },
        },
      });

      if (signUpErr) {
        setError(mapSupabaseAuthError(signUpErr.message));
        return;
      }

      if (data.session) {
        onSupabaseAuthSuccess(data.session);
        return;
      }

      if (data.user) {
        setNeedsConfirmationEmail(cleanEmail);
        setSuccessMessage(
          `Pendaftaran berhasil untuk ${cleanEmail}! Silakan cek kotak masuk atau folder Spam email Anda dan klik tautan verifikasi, lalu masuk di tab Login.`
        );
        setPassword('');
        setConfirmPassword('');
        setTab('login');
      } else {
        setError('Pendaftaran belum selesai. Silakan coba lagi.');
      }
    } catch {
      setError('Tidak dapat terhubung ke layanan Supabase Auth.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendConfirmation = async () => {
    const targetEmail = (needsConfirmationEmail || email).trim().toLowerCase();
    if (!targetEmail) return;
    setResending(true);
    resetMessages();
    try {
      const { error: resendErr } = await supabase.auth.resend({
        type: 'signup',
        email: targetEmail,
        options: {
          emailRedirectTo:
            typeof window !== 'undefined' ? window.location.origin : undefined,
        },
      });
      if (resendErr) {
        setError(mapSupabaseAuthError(resendErr.message));
      } else {
        setSuccessMessage(
          `Email verifikasi baru telah dikirim ke ${targetEmail}. Cek Inbox atau Spam.`
        );
      }
    } catch {
      setError('Gagal mengirim ulang email verifikasi.');
    } finally {
      setResending(false);
    }
  };

  const handleCustomerLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/customer-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pppoeUsername: pppoeUsername.trim(),
          phone: customerPhone.trim(),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        token?: string;
        portal?: CustomerPortalData;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.token || !json.portal) {
        setError(json.error || 'User PPPoE atau No. HP pelanggan tidak cocok.');
        return;
      }
      onCustomerAuthSuccess(json.token, json.portal);
    } catch {
      setError('Tidak dapat terhubung ke server portal pelanggan.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-emerald-950 via-emerald-900 to-emerald-800 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md bg-white rounded-2xl border border-emerald-400/20 shadow-xl overflow-hidden">
        <div className="bg-[#f5f6f7] px-6 pt-5 pb-4 text-center border-b border-slate-200">
          <img
            src={branding.logoUrl || DEFAULT_LOGO_URL}
            alt={`Logo ${branding.businessName}`}
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.src = DEFAULT_LOGO_URL;
            }}
            className="w-20 h-20 mx-auto object-contain rounded-xl mb-2"
          />
          <h1 className="text-xl font-bold tracking-tight text-emerald-950">
            {branding.businessName}
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Tagihan WiFi &amp; Monitoring MikroTik · Supabase Cloud
          </p>
        </div>

        <div className="p-6">
          {isCheckingAuth ? (
            <div className="py-10 text-center space-y-2">
              <RefreshCw className="w-5 h-5 text-emerald-700 animate-spin mx-auto" />
              <p className="text-xs text-slate-500">
                Memeriksa sesi akun Supabase...
              </p>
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

              {error && (
                <div
                  role="alert"
                  className="mb-4 bg-red-50 border border-red-200 text-red-700 text-xs font-medium px-3.5 py-2.5 rounded-xl space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                    <span>{error}</span>
                  </div>
                  {needsConfirmationEmail && (
                    <button
                      type="button"
                      disabled={resending}
                      onClick={() => void handleResendConfirmation()}
                      className="text-[11px] font-bold text-red-800 underline hover:no-underline cursor-pointer disabled:opacity-60"
                    >
                      {resending
                        ? 'Mengirim ulang email...'
                        : 'Kirim Ulang Email Verifikasi'}
                    </button>
                  )}
                </div>
              )}

              {successMessage && (
                <div
                  role="status"
                  className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium px-3.5 py-2.5 rounded-xl space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700 mt-0.5" />
                    <span>{successMessage}</span>
                  </div>
                  {needsConfirmationEmail && (
                    <button
                      type="button"
                      disabled={resending}
                      onClick={() => void handleResendConfirmation()}
                      className="text-[11px] font-bold text-emerald-900 underline hover:no-underline cursor-pointer disabled:opacity-60"
                    >
                      {resending
                        ? 'Mengirim ulang email...'
                        : 'Belum masuk? Kirim Ulang Email Verifikasi'}
                    </button>
                  )}
                </div>
              )}

              {tab === 'login' ? (
                <form onSubmit={(e) => void handleSupabaseLogin(e)} className="space-y-4">
                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Email Akun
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

                  <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 px-3 py-2 text-[11px] text-emerald-900 flex items-center gap-2">
                    <Cloud className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>
                      Data pelanggan, tagihan, transaksi &amp; aktivitas otomatis sinkron lintas HP &amp; laptop sesuai akun Anda.
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[46px] bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white font-semibold py-2.5 px-6 rounded-xl shadow-sm transition active:scale-[0.99] text-sm cursor-pointer"
                  >
                    {submitting ? 'Memproses...' : 'Masuk ke Aplikasi'}
                  </button>

                  <p className="text-center text-xs text-slate-500">
                    Belum punya akun?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setTab('register');
                        resetMessages();
                      }}
                      className="font-bold text-emerald-800 hover:underline cursor-pointer"
                    >
                      Daftar Akun Baru
                    </button>
                  </p>
                </form>
              ) : tab === 'register' ? (
                <form onSubmit={(e) => void handleSupabaseRegister(e)} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="reg-name"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Nama Lengkap
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="reg-name"
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Contoh: Ahmad Saiful"
                        required
                        className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-business"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Nama Usaha WiFi (Opsional)
                    </label>
                    <div className="relative">
                      <Building2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="reg-business"
                        type="text"
                        value={businessName}
                        onChange={(e) => setBusinessName(e.target.value)}
                        placeholder="Contoh: Barokah.Net"
                        className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-email"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Email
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

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="reg-password"
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Password
                      </label>
                      <input
                        id="reg-password"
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

                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showPass}
                      onChange={(e) => setShowPass(e.target.checked)}
                      className="w-3.5 h-3.5 accent-emerald-700 rounded cursor-pointer"
                    />
                    <span>Tampilkan password</span>
                  </label>

                  <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 leading-relaxed">
                    Setiap akun tersimpan di cloud Supabase terpisah berdasarkan <span className="font-mono font-semibold">user_id</span> sehingga data pelanggan, tagihan, transaksi, dan log aktivitas Anda tidak akan tercampur dengan akun lain.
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
                    Masuk sebagai pelanggan WiFi untuk melihat tagihan, metode bayar Bank/QRIS, pemakaian internet, dan lapor gangguan.
                  </div>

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
                  <span>Supabase Cloud Auth · Data Terisolasi per Akun</span>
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

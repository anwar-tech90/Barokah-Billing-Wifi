import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MessageCircle,
  Phone,
  User,
  Users,
  Wifi,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import type {
  CustomerPortalData,
  CustomerProviderSummary,
  SelectableRole,
  SubscriptionPlanType,
  SubscriptionSettings,
} from '../types/billing';
import abrizamSymbol from '../assets/abrizam-symbol.png?inline';
import { APP_LOGO_URL, APP_NAME, APP_TAGLINE, resolveAppBrandName, resolveAppLogoUrl } from '../config/branding';
import { ADMIN_WA, formatRupiah, normalizePhoneForWA } from '../utils/billing';
import { AppLogo } from './AppLogo';
import { SELECTABLE_ROLE_META, SUPER_ADMIN_EMAIL } from '../utils/rbac';
import {
  clearAuthRecoveryUrlParams,
  DEFAULT_SUBSCRIPTION_SETTINGS_CLIENT,
  fetchPublicSubscriptionSettings,
  sendSupabasePasswordReset,
  signInWithSupabaseEmail,
  signOutSupabase,
  signUpWithSupabaseEmail,
  translateSupabaseError,
  updateSupabaseRecoveryPassword,
  verifyParentAdminEmail,
} from '../services/supabaseCloud';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallButton';

interface LoginScreenProps {
  isCheckingAuth: boolean;
  authBannerError?: string;
  recoveryState?: 'none' | 'active' | 'expired';
  recoveryError?: string;
  onExitRecovery?: () => void;
  onClearAuthBannerError?: () => void;
  onSupabaseAuthSuccess: (session: Session) => void;
  onCustomerAuthSuccess: (token: string, portal: CustomerPortalData) => void;
}

type AuthTab = 'login' | 'register' | 'customer' | 'forgot' | 'recovery';

const RESET_COOLDOWN_STORAGE_KEY = 'abrizam_reset_cooldown_until';
const RESET_COOLDOWN_SECONDS = 60;
const RESET_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface PublicBranding {
  businessName: string;
  adminWa: string;
  logoUrl: string;
}

export function LoginScreen({
  isCheckingAuth,
  authBannerError,
  recoveryState = 'none',
  recoveryError = '',
  onExitRecovery,
  onClearAuthBannerError,
  onSupabaseAuthSuccess,
  onCustomerAuthSuccess,
}: LoginScreenProps) {
  const [tab, setTab] = useState<AuthTab>(recoveryState !== 'none' ? 'recovery' : 'login');
  const [branding, setBranding] = useState<PublicBranding>({
    businessName: APP_NAME,
    adminWa: ADMIN_WA,
    logoUrl: APP_LOGO_URL,
  });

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
        const [brandingRes, providersRes] = await Promise.all([
          fetch('/api/branding').catch(() => null),
          fetch('/api/customer/providers').catch(() => null),
        ]);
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

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [selectedRoles, setSelectedRoles] = useState<SelectableRole[]>(['admin']);
  const [subscriptionSettings, setSubscriptionSettings] = useState<SubscriptionSettings>(
    DEFAULT_SUBSCRIPTION_SETTINGS_CLIENT
  );
  const [selectedSubPlan, setSelectedSubPlan] = useState<SubscriptionPlanType>('monthly');
  const [paidRegNotice, setPaidRegNotice] = useState<{
    planLabel: string;
    price: number;
    waHref: string;
    waNumber: string;
  } | null>(null);
  const [parentAdminEmail, setParentAdminEmail] = useState('');
  const [parentAdminId, setParentAdminId] = useState('');
  const [parentCheckState, setParentCheckState] = useState<{
    status: 'idle' | 'checking' | 'valid' | 'invalid';
    message?: string;
  }>({ status: 'idle' });
  const [pppoeUsername, setPppoeUsername] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmNewPass, setShowConfirmNewPass] = useState(false);
  const [localRecoveryExpired, setLocalRecoveryExpired] = useState(false);
  const [resetCooldown, setResetCooldown] = useState<number>(() => {
    try {
      if (typeof localStorage === 'undefined') return 0;
      const until = Number(localStorage.getItem(RESET_COOLDOWN_STORAGE_KEY) || '0');
      if (!Number.isFinite(until) || until <= Date.now()) return 0;
      return Math.ceil((until - Date.now()) / 1000);
    } catch {
      return 0;
    }
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [diagnosticHint, setDiagnosticHint] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  useEffect(() => {
    if (recoveryState !== 'none') {
      setTab('recovery');
      setLocalRecoveryExpired(recoveryState === 'expired');
    }
  }, [recoveryState]);

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResetCooldown((prev) => {
        if (prev <= 1) {
          try {
            localStorage.removeItem(RESET_COOLDOWN_STORAGE_KEY);
          } catch {
            // ignore
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resetCooldown]);

  const startResetCooldown = () => {
    const until = Date.now() + RESET_COOLDOWN_SECONDS * 1000;
    try {
      localStorage.setItem(RESET_COOLDOWN_STORAGE_KEY, String(until));
    } catch {
      // ignore
    }
    setResetCooldown(RESET_COOLDOWN_SECONDS);
  };

  useEffect(() => {
    let active = true;
    void fetchPublicSubscriptionSettings().then(({ settings }) => {
      if (!active) return;
      setSubscriptionSettings(settings);
      setSelectedSubPlan((prev) => {
        if (prev === 'free' && !settings.allowFreeRegistration) return 'monthly';
        return prev;
      });
    });
    return () => {
      active = false;
    };
  }, [tab]);

  const isOwnerEmail = email.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
  const requiresParentAdmin = !isOwnerEmail && !selectedRoles.includes('admin');
  const showAdminSubscriptionPlans = !isOwnerEmail && !requiresParentAdmin;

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
    const target = (candidateEmail ?? parentAdminEmail).replace(/\s+/g, '').trim().toLowerCase();
    if (!target) {
      setParentAdminId('');
      setParentCheckState({
        status: 'invalid',
        message: 'Email Admin Induk tidak ditemukan atau belum disetujui di cloud.',
      });
      return { valid: false as const, adminId: '' };
    }
    setParentAdminEmail(target);
    setParentCheckState({ status: 'checking' });
    try {
      const res = await verifyParentAdminEmail(target);
      if (res.valid && res.admin) {
        const displayHint = res.admin.maskedEmail || res.admin.displayName;
        setParentAdminId(res.admin.id || '');
        setParentCheckState({
          status: 'valid',
          message: `Terhubung ke Admin Induk: ${res.admin.businessName} (${displayHint})`,
        });
        return { valid: true as const, adminId: res.admin.id || '' };
      }
      setParentAdminId('');
      setParentCheckState({
        status: 'invalid',
        message: res.error || 'Email Admin Induk tidak ditemukan atau belum disetujui di cloud.',
      });
      return { valid: false as const, adminId: '' };
    } catch {
      setParentAdminId('');
      setParentCheckState({
        status: 'invalid',
        message: 'Email Admin Induk tidak ditemukan atau belum disetujui di cloud.',
      });
      return { valid: false as const, adminId: '' };
    }
  };

  const resetMessages = () => {
    setError('');
    setDiagnosticHint('');
    setSuccessMessage('');
    setPaidRegNotice(null);
    onClearAuthBannerError?.();
  };

  const looksLikePhone = (raw: string): boolean => {
    const clean = raw.trim();
    if (!clean || clean.includes('@')) return false;
    const digits = clean.replace(/\D/g, '');
    return digits.length >= 8 && /^[+\d\s\-()]+$/.test(clean);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    const rawIdentifier = email.trim();
    if (!rawIdentifier) {
      setError('Email atau nomor telepon wajib diisi.');
      return;
    }

    // Jika input berisi nomor WA/telepon, arahkan ke alur portal pelanggan yang sudah ada
    if (looksLikePhone(rawIdentifier)) {
      setCustomerPhone(rawIdentifier);
      setTab('customer');
      setSuccessMessage(
        'Nomor WA terdeteksi. Silakan lengkapi Username PPPoE Anda untuk melihat tagihan.'
      );
      return;
    }

    if (!rawIdentifier.includes('@')) {
      setError('Masukkan alamat email yang valid atau nomor WA pelanggan (contoh: 085233334444).');
      return;
    }

    if (!password) {
      setError('Password wajib diisi.');
      return;
    }

    setSubmitting(true);
    try {
      const { session } = await signInWithSupabaseEmail(rawIdentifier, password);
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

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (resetCooldown > 0) return;

    const targetEmail = email.trim().toLowerCase();
    setEmail(targetEmail);
    if (!targetEmail || !RESET_EMAIL_REGEX.test(targetEmail)) {
      setError('Masukkan alamat email yang valid (contoh: nama@domain.com).');
      return;
    }

    setSubmitting(true);
    try {
      await sendSupabasePasswordReset(targetEmail);
      startResetCooldown();
      setSuccessMessage(
        'Jika email tersebut terdaftar, link reset password telah dikirim. Periksa kotak masuk atau folder spam email Anda.'
      );
    } catch (err) {
      const msg = translateSupabaseError(err);
      const lower = msg.toLowerCase();
      if (lower.includes('format alamat email') || lower.includes('email yang valid')) {
        setError('Masukkan alamat email yang valid (contoh: nama@domain.com).');
      } else if (lower.includes('terlalu banyak percobaan') || lower.includes('rate limit')) {
        startResetCooldown();
        setError(msg);
      } else if (lower.includes('koneksi internet') || lower.includes('network')) {
        setError(msg);
      } else {
        // Keep response neutral to avoid revealing whether an email is registered.
        startResetCooldown();
        setSuccessMessage(
          'Jika email tersebut terdaftar, link reset password telah dikirim. Periksa kotak masuk atau folder spam email Anda.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleExitRecoveryFlow = async (nextTab: 'login' | 'forgot', shouldSignOut = true) => {
    resetMessages();
    clearAuthRecoveryUrlParams();
    setNewPassword('');
    setConfirmNewPassword('');
    setLocalRecoveryExpired(false);
    if (shouldSignOut) {
      await signOutSupabase().catch(() => {});
    }
    onExitRecovery?.();
    setTab(nextTab);
  };

  const handleUpdateRecoveryPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (newPassword.length < 6) {
      setError('Password baru minimal 6 karakter.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }
    setSubmitting(true);
    try {
      await updateSupabaseRecoveryPassword(newPassword);
      clearAuthRecoveryUrlParams();
      await signOutSupabase().catch(() => {});
      setNewPassword('');
      setConfirmNewPassword('');
      setLocalRecoveryExpired(false);
      onExitRecovery?.();
      setTab('login');
      setSuccessMessage(
        'Password berhasil diperbarui. Silakan masuk menggunakan password baru Anda.'
      );
    } catch (err) {
      const msg = translateSupabaseError(err);
      const lower = msg.toLowerCase();
      if (
        lower.includes('auth session missing') ||
        lower.includes('sesi login telah berakhir') ||
        lower.includes('kedaluwarsa') ||
        lower.includes('expired') ||
        lower.includes('invalid')
      ) {
        clearAuthRecoveryUrlParams();
        setLocalRecoveryExpired(true);
        setError(
          'Link reset password sudah kedaluwarsa atau tidak valid. Silakan minta link reset baru.'
        );
      } else {
        setError(msg);
      }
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
    const normalizedParentEmail = parentAdminEmail.replace(/\s+/g, '').trim().toLowerCase();
    if (requiresParentAdmin && !normalizedParentEmail) {
      setParentCheckState({
        status: 'invalid',
        message: 'Email Admin Induk tidak ditemukan atau belum disetujui di cloud.',
      });
      setError('Email Admin Induk tidak ditemukan atau belum disetujui di cloud.');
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
      let verifiedParentId = parentAdminId;
      if (requiresParentAdmin) {
        const check = await handleCheckParentAdmin(normalizedParentEmail);
        if (!check.valid) {
          setError('Email Admin Induk tidak ditemukan atau belum disetujui di cloud.');
          return;
        }
        verifiedParentId = check.adminId;
      }

      const chosenPlan: SubscriptionPlanType | undefined = showAdminSubscriptionPlans
        ? selectedSubPlan === 'free' && !subscriptionSettings.allowFreeRegistration
          ? 'monthly'
          : selectedSubPlan
        : undefined;

      const result = await signUpWithSupabaseEmail({
        email,
        password,
        displayName,
        whatsapp,
        roles: selectedRoles,
        parentAdminEmail: requiresParentAdmin ? normalizedParentEmail : undefined,
        parentAdminId: requiresParentAdmin ? verifiedParentId || undefined : undefined,
        subscriptionPlan: chosenPlan,
      });

      if (result.session) {
        onSupabaseAuthSuccess(result.session);
        return;
      }

      const isFreeAdminSignup = chosenPlan === 'free' && subscriptionSettings.allowFreeRegistration;
      const isPaidAdminSignup = chosenPlan === 'monthly' || chosenPlan === 'yearly';

      if (isPaidAdminSignup) {
        const planLabel = chosenPlan === 'yearly' ? 'Paket Tahunan' : 'Paket Bulanan';
        const price =
          chosenPlan === 'yearly'
            ? subscriptionSettings.yearlyPrice
            : subscriptionSettings.monthlyPrice;
        const waRaw = subscriptionSettings.paymentWaNumber || activeBranding.adminWa;
        const waClean = normalizePhoneForWA(waRaw);
        const waText = encodeURIComponent(
          `Halo Super Admin, saya baru mendaftar Admin Induk di ${activeBranding.businessName}.\n` +
            `Nama: ${displayName.trim()}\n` +
            `Email: ${email.trim().toLowerCase()}\n` +
            `Paket: ${planLabel} (${formatRupiah(price)})\n` +
            `Mohon info pembayaran & aktivasi akun. Terima kasih.`
        );
        setPaidRegNotice({
          planLabel,
          price,
          waNumber: waRaw,
          waHref: waClean ? `https://wa.me/${waClean}?text=${waText}` : '',
        });
      }

      if (result.needsEmailConfirmation) {
        setSuccessMessage(
          requiresParentAdmin
            ? `Pendaftaran untuk ${email.trim()} berhasil! Cek email Anda untuk verifikasi dan tunggu persetujuan Admin Induk (${parentAdminEmail.trim()}).`
            : isFreeAdminSignup
            ? `Pendaftaran Admin (Gratis / Trial) berhasil! Cek email Anda untuk verifikasi dan tunggu persetujuan Super Admin.`
            : isPaidAdminSignup
            ? `Pendaftaran Admin (${chosenPlan === 'yearly' ? 'Paket Tahunan' : 'Paket Bulanan'}) berhasil! Cek email Anda untuk verifikasi dan hubungi Super Admin via WhatsApp untuk konfirmasi pembayaran & aktivasi.`
            : `Pendaftaran untuk ${email.trim()} berhasil! Cek email Anda untuk verifikasi dan tunggu persetujuan Super Admin.`
        );
        setPassword('');
        setConfirmPassword('');
        setTab('login');
      } else {
        setSuccessMessage(
          requiresParentAdmin
            ? 'Akun berhasil didaftarkan! Tunggu persetujuan Admin Induk Anda lalu masuk.'
            : isFreeAdminSignup
            ? 'Akun Admin (Gratis / Trial) berhasil didaftarkan! Tunggu persetujuan Super Admin lalu masuk.'
            : isPaidAdminSignup
            ? 'Akun berhasil didaftarkan dan menunggu aktivasi pembayaran. Hubungi Super Admin via WhatsApp untuk konfirmasi.'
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

  const showCustomCustomerLogo =
    tab === 'customer' &&
    Boolean(selectedProvider) &&
    activeBranding.logoUrl !== APP_LOGO_URL;

  const normalizedAdminWa = normalizePhoneForWA(activeBranding.adminWa || ADMIN_WA);
  const adminWaHref = normalizedAdminWa
    ? `https://wa.me/${normalizedAdminWa}?text=${encodeURIComponent(
        `Halo Admin ${activeBranding.businessName}, saya membutuhkan bantuan masuk aplikasi.`
      )}`
    : '';
  const footerBrandLabel = activeBranding.businessName
    .replace(/\s+billing$/i, '')
    .trim()
    .toUpperCase();

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#0f172a] via-[#172554] to-[#1e3a8a] flex flex-col items-center justify-center px-4 py-8 sm:p-6">
      <div className="w-full max-w-[396px] sm:max-w-[416px] flex flex-col items-center">
        {/* Top Hero Branding directly on navy-corporate gradient */}
        <div className="flex flex-col items-center text-center mb-7">
          {showCustomCustomerLogo ? (
            <AppLogo
              src={activeBranding.logoUrl}
              alt={activeBranding.businessName}
              className="w-[88px] h-[88px] rounded-[24px] bg-white p-2 shadow-[0_14px_34px_-10px_rgba(2,6,23,0.65)] flex items-center justify-center overflow-hidden mb-4 shrink-0"
              imgClassName="w-full h-full object-contain rounded-2xl"
            />
          ) : (
            <div
              className="w-[88px] h-[88px] rounded-[24px] bg-white p-2.5 shadow-[0_14px_34px_-10px_rgba(2,6,23,0.65)] flex items-center justify-center mb-4 shrink-0"
              role="img"
              aria-label={activeBranding.businessName}
            >
              <img
                src={abrizamSymbol}
                alt=""
                aria-hidden="true"
                decoding="sync"
                loading="eager"
                className="block w-full h-full object-contain"
              />
            </div>
          )}
          <h1 className="text-[26px] font-bold tracking-tight text-white leading-tight">
            {activeBranding.businessName}
          </h1>
          <p className="text-[13.5px] font-medium text-[#bfdbfe]/90 mt-1 leading-snug max-w-[300px]">
            {tab === 'customer' && selectedProvider
              ? `Portal Pelanggan WiFi · ${selectedProvider.businessName}`
              : APP_TAGLINE}
          </p>
        </div>

        {/* Main Rounded Card */}
        <div className="w-full bg-white rounded-[28px] shadow-[0_24px_60px_-16px_rgba(2,6,23,0.6)] border border-white/10 overflow-hidden">
          <div className="px-6 sm:px-7 pt-7 pb-6">
            {isCheckingAuth ? (
              <div className="py-10 flex flex-col items-center justify-center gap-3.5">
                <div className="w-full max-w-[160px] h-1.5 rounded-full bg-slate-200 overflow-hidden relative">
                  <div className="absolute inset-y-0 w-1/2 rounded-full bg-gradient-to-r from-[#1e40af]/30 via-[#1e40af] to-[#3b82f6] splash-shimmer" />
                </div>
                <p className="text-xs font-medium text-slate-500">Menyiapkan aplikasi...</p>
              </div>
            ) : (
              <>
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
                    className="mb-4 bg-[#eff6ff] border border-[#bfdbfe] text-[#1e3a8a] text-xs font-medium px-3.5 py-2.5 rounded-xl space-y-2"
                  >
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0 text-[#1e40af] mt-0.5" />
                      <span>{successMessage}</span>
                    </div>
                    {paidRegNotice && (
                      <div className="pt-2 border-t border-[#bfdbfe] space-y-1.5">
                        <p className="text-[11px] text-[#1e3a8a]/90">
                          Pilihan: <strong>{paidRegNotice.planLabel}</strong> ·{' '}
                          <strong>{formatRupiah(paidRegNotice.price)}</strong>
                        </p>
                        {paidRegNotice.waHref && (
                          <a
                            href={paidRegNotice.waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center gap-1.5 w-full min-h-[38px] px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition"
                          >
                            <MessageCircle className="w-4 h-4 shrink-0" />
                            <span>Konfirmasi Pembayaran via WA ({paidRegNotice.waNumber})</span>
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {tab === 'login' ? (
                  <div>
                    <div className="mb-5">
                      <h2 className="text-[22px] font-bold tracking-tight text-slate-900 leading-tight">
                        Masuk ke Akun
                      </h2>
                      <p className="text-[13px] text-slate-500 mt-1">
                        Kelola pelanggan dan jaringan Anda.
                      </p>
                    </div>

                    <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
                      <div>
                        <label
                          htmlFor="login-identifier"
                          className="block text-[13px] font-semibold text-slate-800 mb-1.5"
                        >
                          Username / Email
                        </label>
                        <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_12px_-3px_rgba(37,99,235,0.35)] focus-within:shadow-[0_4px_18px_-2px_rgba(124,58,237,0.42)] transition-shadow">
                          <div className="relative rounded-[10.5px] bg-white">
                            <User className="w-[18px] h-[18px] text-[#2563EB] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="login-identifier"
                              type="text"
                              autoComplete="username"
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              placeholder="Masukkan username atau email"
                              required
                              className="w-full min-h-[46px] pl-11 pr-3.5 py-2.5 rounded-[10.5px] border-0 bg-white text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                            />
                          </div>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="login-password"
                          className="block text-[13px] font-semibold text-slate-800 mb-1.5"
                        >
                          Password
                        </label>
                        <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_12px_-3px_rgba(37,99,235,0.35)] focus-within:shadow-[0_4px_18px_-2px_rgba(124,58,237,0.42)] transition-shadow">
                          <div className="relative rounded-[10.5px] bg-white">
                            <Lock className="w-[18px] h-[18px] text-[#2563EB] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="login-password"
                              type={showPass ? 'text' : 'password'}
                              autoComplete="current-password"
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              placeholder="Masukkan password"
                              className="w-full min-h-[46px] pl-11 pr-11 py-2.5 rounded-[10.5px] border-0 bg-white text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPass((v) => !v)}
                              aria-label={showPass ? 'Sembunyikan password' : 'Tampilkan password'}
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-[#2563EB]/75 hover:text-[#1D4ED8] rounded-lg transition cursor-pointer"
                            >
                              {showPass ? (
                                <EyeOff className="w-[18px] h-[18px]" />
                              ) : (
                                <Eye className="w-[18px] h-[18px]" />
                              )}
                            </button>
                          </div>
                        </div>
                        <div className="flex justify-end mt-2">
                          <button
                            type="button"
                            onClick={() => {
                              resetMessages();
                              setTab('forgot');
                            }}
                            className="text-[12.5px] font-semibold text-[#1e40af] hover:text-[#1e3a8a] transition cursor-pointer"
                          >
                            Lupa Password?
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={submitting}
                        className="w-full min-h-[48px] bg-[#1e40af] hover:bg-[#1e3a8a] disabled:opacity-60 text-white font-semibold py-3 px-6 rounded-xl shadow-[0_8px_20px_-8px_rgba(30,64,175,0.65)] transition active:scale-[0.99] text-[15px] flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span>{submitting ? 'Memproses...' : 'Masuk'}</span>
                        {!submitting && <ArrowRight className="w-[18px] h-[18px]" />}
                      </button>
                    </form>

                    {/* Divider */}
                    <div className="flex items-center gap-3 my-4">
                      <span className="flex-1 h-px bg-slate-200/80" />
                      <span className="text-xs font-medium text-slate-400">atau</span>
                      <span className="flex-1 h-px bg-slate-200/80" />
                    </div>

                    {/* Secondary Customer Access Button */}
                    <button
                      type="button"
                      onClick={() => {
                        resetMessages();
                        if (looksLikePhone(email)) {
                          setCustomerPhone(email.trim());
                        }
                        setTab('customer');
                      }}
                      className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-white hover:bg-[#eff6ff] border border-slate-200 hover:border-[#bfdbfe] text-[#1e40af] flex items-center justify-center gap-2 text-[14px] font-semibold transition cursor-pointer"
                    >
                      <Users className="w-[18px] h-[18px] shrink-0" />
                      <span>Akses Pelanggan</span>
                    </button>

                    {/* Register Prompt */}
                    <p className="mt-5 text-center text-[13px] text-slate-500">
                      Belum punya akun?{' '}
                      <button
                        type="button"
                        onClick={() => {
                          resetMessages();
                          setTab('register');
                        }}
                        className="font-semibold text-[#1e40af] hover:text-[#1e3a8a] hover:underline transition cursor-pointer"
                      >
                        Daftar
                      </button>
                    </p>

                    {/* Simplified Footer */}
                    <div className="mt-4 pt-3.5 border-t border-slate-100 flex flex-col items-center gap-2 text-center">
                      {adminWaHref ? (
                        <a
                          href={adminWaHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#1e40af] hover:text-[#1e3a8a] transition"
                        >
                          <MessageCircle className="w-4 h-4 shrink-0" />
                          <span>Hubungi kami</span>
                        </a>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#1e40af]">
                          <MessageCircle className="w-4 h-4 shrink-0" />
                          <span>Hubungi kami</span>
                        </span>
                      )}
                      <p className="text-[11.5px] font-medium tracking-wide text-slate-500">
                        ADMIN {footerBrandLabel} · {activeBranding.adminWa}
                      </p>
                    </div>
                  </div>
              ) : tab === 'recovery' ? (
                localRecoveryExpired || recoveryState === 'expired' ? (
                  <div className="space-y-4">
                    <div className="pb-1">
                      <button
                        type="button"
                        onClick={() => void handleExitRecoveryFlow('login', true)}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-[13px] font-bold shadow-[0_8px_20px_-6px_rgba(37,99,235,0.58)] active:scale-[0.98] transition cursor-pointer"
                      >
                        <ArrowLeft className="w-4 h-4 stroke-[2.5] shrink-0" />
                        <span>Kembali ke Halaman Awal</span>
                      </button>
                    </div>

                    <div>
                      <h2 className="text-[20px] font-bold tracking-tight text-slate-900 leading-tight">
                        Link Reset Tidak Valid
                      </h2>
                      <p className="text-[13px] text-slate-500 mt-1 leading-relaxed">
                        {recoveryError ||
                          'Link reset password sudah kedaluwarsa atau tidak valid. Silakan minta link reset baru.'}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleExitRecoveryFlow('forgot', true)}
                      className="w-full min-h-[48px] bg-[#1e40af] hover:bg-[#1e3a8a] text-white font-semibold py-3 px-6 rounded-xl shadow-sm transition text-sm cursor-pointer"
                    >
                      Minta Link Reset Baru
                    </button>
                  </div>
                ) : (
                  <form onSubmit={(e) => void handleUpdateRecoveryPassword(e)} className="space-y-4">
                    <div className="pb-1">
                      <button
                        type="button"
                        onClick={() => void handleExitRecoveryFlow('login', true)}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-[13px] font-bold shadow-[0_8px_20px_-6px_rgba(37,99,235,0.58)] active:scale-[0.98] transition cursor-pointer"
                      >
                        <ArrowLeft className="w-4 h-4 stroke-[2.5] shrink-0" />
                        <span>Kembali ke Halaman Awal</span>
                      </button>
                    </div>

                    <div>
                      <h2 className="text-[20px] font-bold tracking-tight text-slate-900 leading-tight">
                        Buat Password Baru
                      </h2>
                      <p className="text-[13px] text-slate-500 mt-1">
                        Masukkan password baru minimal 6 karakter untuk akun Anda.
                      </p>
                    </div>

                    <div>
                      <label
                        htmlFor="recovery-new-password"
                        className="block text-[13px] font-semibold text-slate-800 mb-1.5"
                      >
                        Password Baru
                      </label>
                      <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_12px_-3px_rgba(37,99,235,0.35)] focus-within:shadow-[0_4px_18px_-2px_rgba(124,58,237,0.42)] transition-shadow">
                        <div className="relative rounded-[10.5px] bg-white">
                          <Lock className="w-[18px] h-[18px] text-[#2563EB] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="recovery-new-password"
                            type={showNewPass ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            placeholder="Minimal 6 karakter"
                            required
                            minLength={6}
                            className="w-full min-h-[46px] pl-11 pr-11 py-2.5 rounded-[10.5px] border-0 bg-white text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowNewPass((prev) => !prev)}
                            className="p-1.5 text-slate-400 hover:text-[#2563EB] absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                            aria-label={showNewPass ? 'Sembunyikan password' : 'Lihat password'}
                          >
                            {showNewPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="recovery-confirm-password"
                        className="block text-[13px] font-semibold text-slate-800 mb-1.5"
                      >
                        Ulangi Password
                      </label>
                      <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_12px_-3px_rgba(37,99,235,0.35)] focus-within:shadow-[0_4px_18px_-2px_rgba(124,58,237,0.42)] transition-shadow">
                        <div className="relative rounded-[10.5px] bg-white">
                          <Lock className="w-[18px] h-[18px] text-[#2563EB] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="recovery-confirm-password"
                            type={showConfirmNewPass ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={confirmNewPassword}
                            onChange={(e) => setConfirmNewPassword(e.target.value)}
                            placeholder="Ketik ulang password baru"
                            required
                            minLength={6}
                            className="w-full min-h-[46px] pl-11 pr-11 py-2.5 rounded-[10.5px] border-0 bg-white text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowConfirmNewPass((prev) => !prev)}
                            className="p-1.5 text-slate-400 hover:text-[#2563EB] absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                            aria-label={showConfirmNewPass ? 'Sembunyikan password' : 'Lihat password'}
                          >
                            {showConfirmNewPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full min-h-[48px] bg-[#1e40af] hover:bg-[#1e3a8a] disabled:opacity-60 text-white font-semibold py-3 px-6 rounded-xl shadow-sm transition text-sm cursor-pointer"
                    >
                      {submitting ? 'Menyimpan...' : 'Simpan Password Baru'}
                    </button>
                  </form>
                )
              ) : tab === 'forgot' ? (
                <form onSubmit={(e) => void handleForgotPassword(e)} className="space-y-4">
                  <div className="pb-1">
                    <button
                      type="button"
                      onClick={() => {
                        resetMessages();
                        setTab('login');
                      }}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-[13px] font-bold shadow-[0_8px_20px_-6px_rgba(37,99,235,0.58)] active:scale-[0.98] transition cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4 stroke-[2.5] shrink-0" />
                      <span>Kembali ke Halaman Awal</span>
                    </button>
                  </div>

                  <div>
                    <h2 className="text-[20px] font-bold tracking-tight text-slate-900 leading-tight">
                      Lupa Password?
                    </h2>
                    <p className="text-[13px] text-slate-500 mt-1 leading-relaxed">
                      Masukkan email akun Anda. Link reset password akan dikirim ke alamat email terdaftar.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="forgot-email"
                      className="block text-[13px] font-semibold text-slate-800 mb-1.5"
                    >
                      Email Akun
                    </label>
                    <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_12px_-3px_rgba(37,99,235,0.35)] focus-within:shadow-[0_4px_18px_-2px_rgba(124,58,237,0.42)] transition-shadow">
                      <div className="relative rounded-[10.5px] bg-white">
                        <Mail className="w-[18px] h-[18px] text-[#2563EB] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="forgot-email"
                          type="email"
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="email@anda.com"
                          required
                          className="w-full min-h-[46px] pl-11 pr-3.5 py-2.5 rounded-[10.5px] border-0 bg-white text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || resetCooldown > 0}
                    className="w-full min-h-[48px] bg-[#1e40af] hover:bg-[#1e3a8a] disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold py-3 px-6 rounded-xl shadow-sm transition text-sm cursor-pointer"
                  >
                    {submitting
                      ? 'Mengirim...'
                      : resetCooldown > 0
                      ? `Kirim ulang dalam ${resetCooldown} detik`
                      : 'Kirim Link Reset'}
                  </button>

                  <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-3 text-[11.5px] text-slate-600 leading-relaxed space-y-1.5">
                    <p>
                      <span className="font-semibold text-slate-800">Teknisi / Kasir:</span>{' '}
                      Jika tidak menerima email atau lupa email akun, hubungi Admin Induk Anda.
                    </p>
                    <p>
                      <span className="font-semibold text-slate-800">Pelanggan:</span>{' '}
                      Gunakan menu{' '}
                      <button
                        type="button"
                        onClick={() => {
                          resetMessages();
                          setTab('customer');
                        }}
                        className="font-semibold text-[#1e40af] hover:underline cursor-pointer"
                      >
                        Akses Pelanggan
                      </button>{' '}
                      atau WhatsApp admin ({activeBranding.adminWa}).
                    </p>
                  </div>
                </form>
              ) : tab === 'register' ? (
                <form onSubmit={(e) => void handleRegister(e)} className="space-y-3.5">
                  <div className="pb-2">
                    <button
                      type="button"
                      onClick={() => {
                        resetMessages();
                        setTab('login');
                      }}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-[13.5px] font-bold shadow-[0_8px_20px_-6px_rgba(37,99,235,0.6)] active:scale-[0.98] transition cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4 stroke-[2.5] shrink-0" />
                      <span>Kembali ke Halaman Awal</span>
                    </button>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-name"
                      className="block text-xs font-semibold text-slate-800 mb-1.5"
                    >
                      Nama Lengkap / Nama Usaha
                    </label>
                    <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_12px_-3px_rgba(37,99,235,0.35)] focus-within:shadow-[0_4px_18px_-2px_rgba(124,58,237,0.42)] transition-shadow">
                      <div className="relative rounded-[10.5px] bg-white">
                        <User className="w-[17px] h-[17px] text-[#2563EB] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="reg-name"
                          type="text"
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder="Contoh: Abrizam Billing"
                          required
                          className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-[10.5px] border-0 bg-white text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-email"
                      className="block text-xs font-semibold text-slate-800 mb-1.5"
                    >
                      Alamat Email
                    </label>
                    <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_12px_-3px_rgba(37,99,235,0.35)] focus-within:shadow-[0_4px_18px_-2px_rgba(124,58,237,0.42)] transition-shadow">
                      <div className="relative rounded-[10.5px] bg-white">
                        <Mail className="w-[17px] h-[17px] text-[#2563EB] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="reg-email"
                          type="email"
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="nama@email.com"
                          required
                          className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-[10.5px] border-0 bg-white text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reg-wa"
                      className="block text-xs font-semibold text-slate-800 mb-1.5"
                    >
                      No. WhatsApp (Opsional)
                    </label>
                    <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_12px_-3px_rgba(37,99,235,0.3)] focus-within:shadow-[0_4px_18px_-2px_rgba(124,58,237,0.4)] transition-shadow">
                      <div className="relative rounded-[10.5px] bg-white">
                        <Phone className="w-[17px] h-[17px] text-[#2563EB] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="reg-wa"
                          type="tel"
                          value={whatsapp}
                          onChange={(e) => setWhatsapp(e.target.value)}
                          placeholder="085233334444"
                          className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-[10.5px] border-0 bg-white text-sm font-mono text-slate-900 placeholder:text-slate-400 outline-none"
                        />
                      </div>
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
                                ? 'bg-blue-50/70 border-blue-500 text-slate-900'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRole(roleMeta.id)}
                              className="mt-0.5 w-4 h-4 accent-[#1e40af] rounded cursor-pointer shrink-0"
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

                  {showAdminSubscriptionPlans && (
                    <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          Pilih Paket Langganan Admin
                        </span>
                        <span className="text-[10px] font-semibold text-[#1e40af] bg-white border border-blue-200 px-2 py-0.5 rounded-full">
                          Admin Induk
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition cursor-pointer ${
                            selectedSubPlan === 'monthly'
                              ? 'bg-white border-[#2563EB] shadow-[0_2px_10px_-3px_rgba(37,99,235,0.3)]'
                              : 'bg-white/80 border-slate-200 hover:bg-white'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="radio"
                              name="admin-sub-plan"
                              value="monthly"
                              checked={selectedSubPlan === 'monthly'}
                              onChange={() => setSelectedSubPlan('monthly')}
                              className="w-4 h-4 accent-[#1e40af] shrink-0 cursor-pointer"
                            />
                            <div className="min-w-0">
                              <span className="block text-xs font-bold text-slate-900">
                                Paket Bulanan
                              </span>
                              <span className="block text-[10.5px] text-slate-500">
                                Aktif 30 hari · Aktivasi manual via WA
                              </span>
                            </div>
                          </div>
                          <span className="text-xs font-bold text-[#1e40af] shrink-0">
                            {formatRupiah(subscriptionSettings.monthlyPrice)}
                            <span className="text-[10px] font-medium text-slate-500">/bln</span>
                          </span>
                        </label>

                        <label
                          className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition cursor-pointer ${
                            selectedSubPlan === 'yearly'
                              ? 'bg-white border-[#2563EB] shadow-[0_2px_10px_-3px_rgba(37,99,235,0.3)]'
                              : 'bg-white/80 border-slate-200 hover:bg-white'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="radio"
                              name="admin-sub-plan"
                              value="yearly"
                              checked={selectedSubPlan === 'yearly'}
                              onChange={() => setSelectedSubPlan('yearly')}
                              className="w-4 h-4 accent-[#1e40af] shrink-0 cursor-pointer"
                            />
                            <div className="min-w-0">
                              <span className="block text-xs font-bold text-slate-900">
                                Paket Tahunan
                              </span>
                              <span className="block text-[10.5px] text-slate-500">
                                Aktif 1 tahun · Aktivasi manual via WA
                              </span>
                            </div>
                          </div>
                          <span className="text-xs font-bold text-[#1e40af] shrink-0">
                            {formatRupiah(subscriptionSettings.yearlyPrice)}
                            <span className="text-[10px] font-medium text-slate-500">/thn</span>
                          </span>
                        </label>

                        {subscriptionSettings.allowFreeRegistration && (
                          <label
                            className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition cursor-pointer ${
                              selectedSubPlan === 'free'
                                ? 'bg-emerald-50 border-emerald-500 shadow-[0_2px_10px_-3px_rgba(16,185,129,0.25)]'
                                : 'bg-white/80 border-slate-200 hover:bg-white'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="radio"
                                name="admin-sub-plan"
                                value="free"
                                checked={selectedSubPlan === 'free'}
                                onChange={() => setSelectedSubPlan('free')}
                                className="w-4 h-4 accent-emerald-600 shrink-0 cursor-pointer"
                              />
                              <div className="min-w-0">
                                <span className="block text-xs font-bold text-emerald-900">
                                  Gratis / Trial
                                </span>
                                <span className="block text-[10.5px] text-emerald-700">
                                  {subscriptionSettings.freeTrialPermanent
                                    ? 'Gratis permanen · Menunggu persetujuan Super Admin'
                                    : `Trial ${subscriptionSettings.freeTrialDays} hari · Menunggu persetujuan Super Admin`}
                                </span>
                              </div>
                            </div>
                            <span className="text-xs font-bold text-emerald-700 shrink-0">
                              Rp 0
                            </span>
                          </label>
                        )}
                      </div>

                      {(selectedSubPlan === 'monthly' || selectedSubPlan === 'yearly') && (
                        <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-900 leading-relaxed">
                          Setelah mendaftar, hubungi Super Admin via WhatsApp{' '}
                          <strong className="font-mono">
                            {subscriptionSettings.paymentWaNumber || activeBranding.adminWa}
                          </strong>{' '}
                          untuk konfirmasi pembayaran dan aktivasi paket.
                        </div>
                      )}
                    </div>
                  )}

                  {requiresParentAdmin && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                        <Building2 className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>Akun Admin Induk (Wajib untuk Teknisi / Kasir)</span>
                      </div>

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
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            value={parentAdminEmail}
                            onChange={(e) => {
                              const clean = e.target.value.replace(/\s+/g, '').toLowerCase();
                              setParentAdminEmail(clean);
                              setParentAdminId('');
                              setParentCheckState({ status: 'idle' });
                            }}
                            placeholder="contoh: admin.induk@gmail.com"
                            required={requiresParentAdmin}
                            className="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-[#1e40af]"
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

                      <p className="text-[11px] leading-relaxed text-amber-900/90">
                        Ketik alamat email Admin Induk secara manual dan lengkap (huruf kecil, tanpa spasi). Akun Teknisi/Kasir hanya bisa didaftarkan jika email Admin Induk sudah terdaftar dan disetujui di database cloud.
                      </p>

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
                        className="block text-xs font-semibold text-slate-800 mb-1.5"
                      >
                        Password
                      </label>
                      <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_10px_-3px_rgba(37,99,235,0.3)] focus-within:shadow-[0_4px_16px_-2px_rgba(124,58,237,0.4)] transition-shadow">
                        <div className="relative rounded-[10.5px] bg-white">
                          <Lock className="w-4 h-4 text-[#2563EB] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-pass"
                            type={showPass ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Min 6 karakter"
                            required
                            className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-[10.5px] border-0 bg-white text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                          />
                        </div>
                      </div>
                    </div>
                    <div>
                      <label
                        htmlFor="reg-confirm"
                        className="block text-xs font-semibold text-slate-800 mb-1.5"
                      >
                        Ulangi Password
                      </label>
                      <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_10px_-3px_rgba(37,99,235,0.3)] focus-within:shadow-[0_4px_16px_-2px_rgba(124,58,237,0.4)] transition-shadow">
                        <div className="relative rounded-[10.5px] bg-white">
                          <Lock className="w-4 h-4 text-[#2563EB] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-confirm"
                            type={showPass ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="Ulangi password"
                            required
                            className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-[10.5px] border-0 bg-white text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                          />
                        </div>
                      </div>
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
                    className="w-full min-h-[46px] bg-[#1e40af] hover:bg-[#1e3a8a] disabled:opacity-60 text-white font-semibold py-2.5 px-6 rounded-xl shadow-sm transition text-sm cursor-pointer"
                  >
                    {submitting ? 'Mendaftarkan Akun...' : 'Daftar Akun Baru'}
                  </button>

                  <div className="pt-3 mt-3 border-t border-slate-100 space-y-2">
                    <PWAInstallButton variant="login" />
                    <p className="text-center text-xs text-slate-500">
                      Admin WA: {activeBranding.adminWa}
                    </p>
                  </div>
                </form>
              ) : (
                <form onSubmit={(e) => void handleCustomerLogin(e)} className="space-y-4">
                  <div className="pb-1">
                    <button
                      type="button"
                      onClick={() => {
                        resetMessages();
                        setTab('login');
                      }}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#1D4ED8] hover:to-[#1E40AF] text-white text-[13px] font-bold shadow-[0_8px_20px_-6px_rgba(37,99,235,0.58)] active:scale-[0.98] transition cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4 stroke-[2.5] shrink-0" />
                      <span>Kembali ke Halaman Awal</span>
                    </button>
                  </div>

                  <div className="rounded-xl bg-[#eff6ff] border border-[#bfdbfe] px-3.5 py-2.5 text-xs text-[#1e3a8a]">
                    Masuk ke portal pelanggan sesuai nama usaha / provider WiFi Anda untuk melihat tagihan, metode bayar Bank/QRIS, pemakaian internet, dan lapor gangguan.
                  </div>

                  {providers.length > 0 && (
                    <div>
                      <label
                        htmlFor="customer-provider"
                        className="block text-xs font-semibold text-slate-800 mb-1.5"
                      >
                        Nama Usaha / Provider WiFi
                      </label>
                      <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_12px_-3px_rgba(37,99,235,0.35)] focus-within:shadow-[0_4px_18px_-2px_rgba(124,58,237,0.42)] transition-shadow">
                        <div className="relative rounded-[10.5px] bg-white">
                          <Building2 className="w-[17px] h-[17px] text-[#2563EB] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                            className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-[10.5px] border-0 bg-white text-sm font-semibold text-slate-900 outline-none"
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
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="customer-pppoe"
                      className="block text-xs font-semibold text-slate-800 mb-1.5"
                    >
                      Username PPPoE
                    </label>
                    <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_12px_-3px_rgba(37,99,235,0.35)] focus-within:shadow-[0_4px_18px_-2px_rgba(124,58,237,0.42)] transition-shadow">
                      <div className="relative rounded-[10.5px] bg-white">
                        <Wifi className="w-[17px] h-[17px] text-[#2563EB] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="customer-pppoe"
                          type="text"
                          value={pppoeUsername}
                          onChange={(e) => setPppoeUsername(e.target.value)}
                          placeholder="Contoh: sulton"
                          required
                          className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-[10.5px] border-0 bg-white text-sm font-mono text-slate-900 placeholder:text-slate-400 outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="customer-phone"
                      className="block text-xs font-semibold text-slate-800 mb-1.5"
                    >
                      Nomor HP / WhatsApp Terdaftar
                    </label>
                    <div className="p-[1.5px] rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] shadow-[0_2px_12px_-3px_rgba(37,99,235,0.35)] focus-within:shadow-[0_4px_18px_-2px_rgba(124,58,237,0.42)] transition-shadow">
                      <div className="relative rounded-[10.5px] bg-white">
                        <Phone className="w-[17px] h-[17px] text-[#2563EB] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="customer-phone"
                          type="tel"
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          placeholder="Contoh: 085233334444"
                          required
                          className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-[10.5px] border-0 bg-white text-sm font-mono text-slate-900 placeholder:text-slate-400 outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[46px] bg-[#1e40af] hover:bg-[#1e3a8a] disabled:opacity-60 text-white font-semibold py-2.5 px-6 rounded-xl shadow-sm transition active:scale-[0.99] text-sm cursor-pointer"
                  >
                    {submitting ? 'Memeriksa Data...' : 'Masuk Portal Pelanggan'}
                  </button>

                  <div className="pt-3 mt-3 border-t border-slate-100 space-y-2">
                    <PWAInstallButton variant="login" />
                    <p className="text-center text-xs text-slate-500">
                      Admin WA: {activeBranding.adminWa}
                    </p>
                  </div>
                </form>
              )}
            </>
          )}
          </div>
        </div>
      </div>
      <OfflineIndicator />
    </div>
  );
}

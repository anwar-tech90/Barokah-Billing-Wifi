import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CalendarRange,
  CheckCircle2,
  ChevronRight,
  Cloud,
  CloudOff,
  Coins,
  Copy,
  Edit2,
  Eye,
  EyeOff,
  FileText,
  Globe,
  ImageIcon,
  KeyRound,
  LogOut,
  MessageCircle,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Router,
  ShieldCheck,
  Ticket,
  Trash2,
  Upload,
  Users,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  AuthUser,
  BusinessProfile,
  Customer,
  ExpenseRecord,
  MikrotikRouter,
  RoleTag,
  StatusNotificationEvent,
  SupportTicket,
  WifiPackage,
} from '../types/billing';
import {
  BULAN_INDO,
  DEFAULT_LOGO_URL,
  formatDateTimeIndo,
  formatRupiah,
  getMonthYearLabel,
  getTodayISO,
  getUsagePeriod,
} from '../utils/billing';
import { supabase } from '../services/supabaseClient';
import type { CloudSyncState } from '../services/supabaseData';

export type AccountModalType =
  | null
  | 'profile'
  | 'branding'
  | 'period'
  | 'packages'
  | 'whatsapp'
  | 'expenses'
  | 'tickets'
  | 'credentials'
  | 'users'
  | 'cloud';

interface AccountViewProps {
  currentUser: AuthUser;
  authToken: string;
  profile: BusinessProfile;
  selectedMonth: number;
  selectedYear: number;
  packages: WifiPackage[];
  expenses: ExpenseRecord[];
  tickets: SupportTicket[];
  activities: ActivityLogEntry[];
  routers?: MikrotikRouter[];
  canAccessRemoteOnt?: boolean;
  cloudSyncState: CloudSyncState;
  onSyncNow: () => void;
  onUpdateProfile: (next: BusinessProfile) => void;
  onChangeBillingPeriod: (month: number, year: number) => void;
  onAddPackage: (pkg: WifiPackage) => void;
  onDeletePackage: (id: string) => void;
  onAddExpense: (exp: ExpenseRecord) => void;
  onDeleteExpense: (id: string) => void;
  onAddTicket: (t: SupportTicket) => void;
  onToggleTicketStatus: (id: string) => void;
  onDeleteTicket: (id: string) => void;
  onCredentialsUpdated: (token: string, user: AuthUser) => void;
  onIsolirStateChanged?: (
    customers: Customer[],
    notifications?: StatusNotificationEvent[]
  ) => void;
  onShowToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
  onGoToMikrotik: () => void;
  onGoToRemoteOnt: () => void;
  onGoToPackages?: () => void;
  onGoToDeposits?: () => void;
  onLogout: () => void;
  initialModal?: AccountModalType;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

async function resizeImageFileToDataUrl(
  file: File,
  maxSide: number,
  label: string
): Promise<string> {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error(`Format ${label} harus PNG, JPG, atau WEBP.`);
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Ukuran file gambar maksimal 5 MB.');
  }

  return await new Promise<string>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error(`Gagal memproses gambar ${label}.`));
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/png', 0.92);
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch {
        URL.revokeObjectURL(objectUrl);
        reject(new Error(`Gagal mengonversi gambar ${label}.`));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('File gambar tidak valid.'));
    };
    img.src = objectUrl;
  });
}

async function processLogoImageFile(file: File): Promise<string> {
  return resizeImageFileToDataUrl(file, 256, 'logo');
}

async function processQrisImageFile(file: File): Promise<string> {
  return resizeImageFileToDataUrl(file, 512, 'QRIS');
}

export function AccountView({
  currentUser,
  authToken,
  profile,
  selectedMonth,
  selectedYear,
  packages,
  expenses,
  tickets,
  activities,
  routers = [],
  canAccessRemoteOnt,
  cloudSyncState,
  onSyncNow,
  onUpdateProfile,
  onChangeBillingPeriod,
  onAddPackage,
  onDeletePackage,
  onAddExpense,
  onDeleteExpense,
  onAddTicket,
  onToggleTicketStatus,
  onDeleteTicket,
  onCredentialsUpdated,
  onIsolirStateChanged,
  onShowToast,
  onGoToMikrotik,
  onGoToRemoteOnt,
  onGoToPackages,
  onGoToDeposits,
  onLogout,
  initialModal = null,
}: AccountViewProps) {
  const [activeModal, setActiveModal] = useState<AccountModalType>(initialModal);

  // Profile & branding form
  const [formProfile, setFormProfile] = useState<BusinessProfile>(profile);
  const [logoUploading, setLogoUploading] = useState(false);
  const [qrisUploading, setQrisUploading] = useState(false);

  // Billing period + Auto-Isolir form
  const [periodMonth, setPeriodMonth] = useState(selectedMonth);
  const [periodYear, setPeriodYear] = useState(selectedYear);
  const [periodStartDay, setPeriodStartDay] = useState(profile.dueStartDay ?? 1);
  const [periodDueDay, setPeriodDueDay] = useState(profile.dueDay);
  const [periodToleranceDays, setPeriodToleranceDays] = useState(
    profile.lateToleranceDays ?? 3
  );
  const [periodAutoIsolir, setPeriodAutoIsolir] = useState(
    Boolean(profile.autoIsolirEnabled)
  );
  const [periodIsolirProfile, setPeriodIsolirProfile] = useState(
    profile.isolirProfile || 'isolir'
  );
  const [isolirRunning, setIsolirRunning] = useState(false);
  const [firewallLoading, setFirewallLoading] = useState(false);
  const [firewallAppHost, setFirewallAppHost] = useState(() =>
    typeof window !== 'undefined' ? window.location.hostname : ''
  );
  const [selectedFirewallRouterId, setSelectedFirewallRouterId] = useState(
    routers[0]?.id || ''
  );
  const [firewallScript, setFirewallScript] = useState('');
  const [firewallNotice, setFirewallNotice] = useState('');

  // Package form
  const [pkgName, setPkgName] = useState('');
  const [pkgSpeed, setPkgSpeed] = useState('');
  const [pkgPrice, setPkgPrice] = useState('');

  // Expense form
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState('Bandwidth / ISP');
  const [expCustomCategory, setExpCustomCategory] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(getTodayISO());

  // Ticket form
  const [ticketCustomer, setTicketCustomer] = useState('');
  const [ticketIssue, setTicketIssue] = useState('');

  // Credentials form (Change username / password / Google Cloud email)
  const [credDisplayName, setCredDisplayName] = useState(currentUser.displayName);
  const [credUsername, setCredUsername] = useState(currentUser.username);
  const [credGoogleEmail, setCredGoogleEmail] = useState(currentUser.googleEmail || '');
  const [credCurrentPassword, setCredCurrentPassword] = useState('');
  const [credNewPassword, setCredNewPassword] = useState('');
  const [credConfirmPassword, setCredConfirmPassword] = useState('');
  const [credError, setCredError] = useState('');
  const [credSaving, setCredSaving] = useState(false);

  // Admin & Super Admin User Management
  const [usersList, setUsersList] = useState<AuthUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, boolean>>({});
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [editingUserTarget, setEditingUserTarget] = useState<AuthUser | null>(null);
  const [editUserDisplayName, setEditUserDisplayName] = useState('');
  const [editUserUsername, setEditUserUsername] = useState('');
  const [editUserWhatsapp, setEditUserWhatsapp] = useState('');
  const [editUserGoogleEmail, setEditUserGoogleEmail] = useState('');
  const [editUserRoles, setEditUserRoles] = useState<RoleTag[]>(['teknisi']);
  const [editUserStatus, setEditUserStatus] = useState<'pending' | 'approved' | 'rejected'>('approved');
  const [editUserNewPassword, setEditUserNewPassword] = useState('');
  const [editUserError, setEditUserError] = useState('');
  const [editUserSaving, setEditUserSaving] = useState(false);

  const loadAdminUsers = async () => {
    if (currentUser.role !== 'admin' || currentUser.authProvider === 'supabase') return;
    setLoadingUsers(true);
    try {
      const res = await fetch('/api/admin/users', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const json = (await res.json()) as { ok?: boolean; users?: AuthUser[] };
      if (res.ok && json.ok && json.users) {
        setUsersList(json.users);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setLoadingUsers(false);
    }
  };

  useEffect(() => {
    if (currentUser.role === 'admin' && currentUser.authProvider !== 'supabase') {
      void loadAdminUsers();
    }
  }, [currentUser.role, currentUser.authProvider]);

  const openProfileModal = () => {
    setFormProfile({
      ...profile,
      logoUrl: profile.logoUrl || DEFAULT_LOGO_URL,
      dueStartDay: profile.dueStartDay ?? 1,
    });
    setActiveModal('profile');
  };

  const openBrandingModal = () => {
    setFormProfile({
      ...profile,
      logoUrl: profile.logoUrl || DEFAULT_LOGO_URL,
      dueStartDay: profile.dueStartDay ?? 1,
    });
    setActiveModal('branding');
  };

  const openPeriodModal = () => {
    setPeriodMonth(selectedMonth);
    setPeriodYear(selectedYear);
    setPeriodStartDay(profile.dueStartDay ?? 1);
    setPeriodDueDay(profile.dueDay);
    setPeriodToleranceDays(profile.lateToleranceDays ?? 3);
    setPeriodAutoIsolir(Boolean(profile.autoIsolirEnabled));
    setPeriodIsolirProfile(profile.isolirProfile || 'isolir');
    setSelectedFirewallRouterId((prev) => prev || routers[0]?.id || '');
    setFirewallNotice('');
    setFirewallScript('');
    setActiveModal('period');
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoUploading(true);
    try {
      const dataUrl = await processLogoImageFile(file);
      setFormProfile((prev) => ({ ...prev, logoUrl: dataUrl }));
      onShowToast('Preview logo siap, klik Simpan untuk menerapkan');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal membaca gambar logo', 'error');
    } finally {
      setLogoUploading(false);
    }
  };

  const handleQrisFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setQrisUploading(true);
    try {
      const dataUrl = await processQrisImageFile(file);
      setFormProfile((prev) => ({ ...prev, qrisUrl: dataUrl }));
      onShowToast('Preview QRIS siap, klik Simpan untuk menerapkan ke portal pelanggan');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal membaca gambar QRIS', 'error');
    } finally {
      setQrisUploading(false);
    }
  };

  const openCredentialsModal = () => {
    setCredDisplayName(currentUser.displayName);
    setCredUsername(currentUser.username);
    setCredGoogleEmail(currentUser.googleEmail || '');
    setCredCurrentPassword('');
    setCredNewPassword('');
    setCredConfirmPassword('');
    setCredError('');
    setActiveModal('credentials');
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setCredError('');
    if (credNewPassword && credNewPassword.length < 6) {
      setCredError('Password baru minimal 6 karakter.');
      return;
    }
    if (credNewPassword && credNewPassword !== credConfirmPassword) {
      setCredError('Konfirmasi password baru tidak sesuai.');
      return;
    }

    setCredSaving(true);
    try {
      if (currentUser.authProvider === 'supabase') {
        const updatePayload: { password?: string; data?: Record<string, string> } = {
          data: {
            display_name: credDisplayName.trim() || currentUser.displayName,
            business_name: profile.businessName,
          },
        };
        if (credNewPassword) {
          updatePayload.password = credNewPassword;
        }
        const { data: sbData, error: sbErr } = await supabase.auth.updateUser(updatePayload);
        if (sbErr) {
          setCredError(sbErr.message || 'Gagal memperbarui akun Supabase.');
          return;
        }
        const updatedDisplayName =
          String(sbData.user?.user_metadata?.display_name || credDisplayName).trim() ||
          currentUser.displayName;
        onCredentialsUpdated(authToken, {
          ...currentUser,
          displayName: updatedDisplayName,
        });
        onShowToast(
          credNewPassword
            ? 'Nama profil & password Supabase berhasil diperbarui'
            : 'Nama profil akun berhasil diperbarui'
        );
        setActiveModal(null);
        return;
      }

      const res = await fetch('/api/auth/credentials', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          currentPassword: credCurrentPassword,
          newUsername: credUsername.trim(),
          newDisplayName: credDisplayName.trim(),
          newPassword: credNewPassword || undefined,
          newGoogleEmail: currentUser.role === 'admin' ? credGoogleEmail.trim() : undefined,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        token?: string;
        user?: AuthUser;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.token || !json.user) {
        setCredError(json.error || 'Gagal memperbarui akun.');
        return;
      }
      onCredentialsUpdated(json.token, json.user);
      onShowToast('Username, password & cloud akun berhasil diperbarui');
      setActiveModal(null);
    } catch {
      setCredError('Gagal menghubungi server.');
    } finally {
      setCredSaving(false);
    }
  };

  const openEditUserModal = (u: AuthUser) => {
    setEditingUserTarget(u);
    setEditUserDisplayName(u.displayName);
    setEditUserUsername(u.username);
    setEditUserWhatsapp(u.whatsapp || '');
    setEditUserGoogleEmail(u.googleEmail || '');
    const initialRoles: RoleTag[] =
      u.roles && u.roles.length > 0 ? u.roles : u.role === 'admin' ? ['admin'] : ['teknisi'];
    setEditUserRoles(initialRoles);
    setEditUserStatus(u.status);
    setEditUserNewPassword('');
    setEditUserError('');
  };

  const toggleEditUserRole = (tag: RoleTag) => {
    setEditUserRoles((prev) =>
      prev.includes(tag) ? prev.filter((r) => r !== tag) : [...prev, tag]
    );
  };

  const handleSaveEditedUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUserTarget) return;
    setEditUserError('');

    if (editUserRoles.length === 0) {
      setEditUserError('Pilih minimal satu peran untuk user ini.');
      return;
    }
    if (editUserNewPassword && editUserNewPassword.length < 6) {
      setEditUserError('Password baru minimal 6 karakter.');
      return;
    }

    setEditUserSaving(true);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(editingUserTarget.id)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          username: editUserUsername.trim(),
          displayName: editUserDisplayName.trim(),
          whatsapp: editUserWhatsapp.trim(),
          googleEmail: editUserGoogleEmail.trim(),
          roles: editUserRoles,
          status: editUserStatus,
          newPassword: editUserNewPassword || undefined,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setEditUserError(json.error || 'Gagal menyimpan perubahan user.');
        return;
      }
      onShowToast(`Data akun @${editUserUsername.trim()} diperbarui`);
      setEditingUserTarget(null);
      await loadAdminUsers();
    } catch {
      setEditUserError('Gagal menghubungi server.');
    } finally {
      setEditUserSaving(false);
    }
  };

  const handleUserAction = async (
    userId: string,
    action: 'approve' | 'reject' | 'delete'
  ) => {
    try {
      const url =
        action === 'delete'
          ? `/api/admin/users/${encodeURIComponent(userId)}`
          : `/api/admin/users/${encodeURIComponent(userId)}/${action}`;
      const res = await fetch(url, {
        method: action === 'delete' ? 'DELETE' : 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        onShowToast(json.error || 'Gagal memproses permintaan user', 'error');
        return;
      }
      setConfirmDeleteUserId(null);
      onShowToast(
        action === 'approve'
          ? 'User disetujui dan sekarang dapat masuk'
          : action === 'reject'
          ? 'Pendaftaran user ditolak'
          : 'Akses user dihapus',
        action === 'approve' ? 'success' : 'info'
      );
      await loadAdminUsers();
    } catch {
      onShowToast('Gagal menghubungi server', 'error');
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onShowToast(`${label} disalin`);
    } catch {
      onShowToast(`Gagal menyalin ${label}`, 'warning');
    }
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const startDay = Math.min(28, Math.max(1, Number(formProfile.dueStartDay) || 1));
    const endDay = Math.min(28, Math.max(startDay, Number(formProfile.dueDay) || 5));
    const bankLabel = formProfile.bankMethodLabel?.trim() || 'Transfer BRI';
    const ewalletLabel = formProfile.ewalletMethodLabel?.trim() || 'Transfer Dana';
    const cashLabel = formProfile.cashMethodLabel?.trim() || 'Tunai';
    onUpdateProfile({
      ...formProfile,
      adminWa: formProfile.adminWa.trim() || '085230807992',
      logoUrl: formProfile.logoUrl || DEFAULT_LOGO_URL,
      bankMethodLabel: bankLabel,
      ewalletMethodLabel: ewalletLabel,
      cashMethodLabel: cashLabel,
      dueStartDay: startDay,
      dueDay: endDay,
    });
    setActiveModal(null);
  };

  const handleSavePeriod = (e: React.FormEvent) => {
    e.preventDefault();
    const startDay = Math.min(28, Math.max(1, Number(periodStartDay) || 1));
    const endDay = Math.min(28, Math.max(startDay, Number(periodDueDay) || 5));
    const tolerance = Math.min(28, Math.max(0, Number(periodToleranceDays) || 0));
    const isolirProf = periodIsolirProfile.trim() || 'isolir';
    onChangeBillingPeriod(periodMonth, periodYear);
    onUpdateProfile({
      ...profile,
      dueStartDay: startDay,
      dueDay: endDay,
      lateToleranceDays: tolerance,
      autoIsolirEnabled: periodAutoIsolir,
      isolirProfile: isolirProf,
    });
    setActiveModal(null);
  };

  const handleRunAutoIsolirNow = async () => {
    const startDay = Math.min(28, Math.max(1, Number(periodStartDay) || 1));
    const endDay = Math.min(28, Math.max(startDay, Number(periodDueDay) || 5));
    const tolerance = Math.min(28, Math.max(0, Number(periodToleranceDays) || 0));
    const isolirProf = periodIsolirProfile.trim() || 'isolir';

    setIsolirRunning(true);
    try {
      const updatedProfile: BusinessProfile = {
        ...profile,
        dueStartDay: startDay,
        dueDay: endDay,
        lateToleranceDays: tolerance,
        autoIsolirEnabled: periodAutoIsolir,
        isolirProfile: isolirProf,
      };
      onUpdateProfile(updatedProfile);
      await fetch('/api/workspace', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ profile: updatedProfile }),
      });

      const res = await fetch('/api/mikrotik/run-auto-isolir', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ force: true }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        isolatedCount?: number;
        cutoffDay?: number;
        customers?: Customer[];
        notifications?: StatusNotificationEvent[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        onShowToast(json.error || 'Gagal menjalankan cek isolir otomatis', 'error');
        return;
      }
      if (Array.isArray(json.customers) && onIsolirStateChanged) {
        onIsolirStateChanged(json.customers, json.notifications);
      }
      const count = json.isolatedCount || 0;
      onShowToast(
        count > 0
          ? `${count} pelanggan terlambat berhasil di-isolir otomatis (batas Tgl ${json.cutoffDay})`
          : `Tidak ada pelanggan yang melewati batas toleransi (Tgl ${json.cutoffDay})`,
        count > 0 ? 'warning' : 'info'
      );
    } catch {
      onShowToast('Gagal menghubungi server untuk cek isolir', 'error');
    } finally {
      setIsolirRunning(false);
    }
  };

  const handleInstallIsolirFirewallRules = async () => {
    const targetRouter =
      routers.find((r) => r.id === selectedFirewallRouterId) || routers[0];
    setFirewallLoading(true);
    setFirewallNotice('');
    try {
      const res = await fetch('/api/mikrotik/setup-isolir-rules', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          router: targetRouter,
          appHost: firewallAppHost.trim(),
          isolirProfile: periodIsolirProfile.trim() || 'isolir',
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        appliedCount?: number;
        script?: string;
        message?: string;
        error?: string;
      };
      if (json.script) {
        setFirewallScript(json.script);
      }
      if (res.ok && json.ok) {
        setFirewallNotice(
          json.message ||
            'Rule firewall Walled Garden isolir (WhatsApp & Aplikasi) berhasil diterapkan ke MikroTik.'
        );
        onShowToast('Rule firewall isolir diterapkan ke MikroTik');
      } else {
        setFirewallNotice(
          json.error ||
            'Router tidak terjangkau langsung — silakan salin & tempel script RouterOS di bawah ini ke Terminal MikroTik.'
        );
      }
    } catch {
      setFirewallNotice('Gagal menghubungi server untuk memasang rule firewall isolir.');
    } finally {
      setFirewallLoading(false);
    }
  };

  const handleCreatePackage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pkgName.trim() || !pkgSpeed.trim()) return;
    onAddPackage({
      id: `PKG-${Date.now()}`,
      name: pkgName.trim(),
      speed: pkgSpeed.trim(),
      price: Number(pkgPrice) || 0,
    });
    setPkgName('');
    setPkgSpeed('');
    setPkgPrice('');
  };

  const handleCreateExpense = (e: React.FormEvent) => {
    e.preventDefault();
    if (!expTitle.trim()) return;
    const finalCategory =
      expCategory === 'Lainnya'
        ? expCustomCategory.trim() || 'Lainnya'
        : expCategory;
    onAddExpense({
      id: `EXP-${Date.now()}`,
      title: expTitle.trim(),
      category: finalCategory,
      amount: Number(expAmount) || 0,
      date: expDate,
    });
    setExpTitle('');
    setExpAmount('');
    if (expCategory === 'Lainnya') {
      setExpCustomCategory('');
    }
  };

  const handleCreateTicket = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketCustomer.trim() || !ticketIssue.trim()) return;
    onAddTicket({
      id: `TKT-${Date.now()}`,
      customerName: ticketCustomer.trim(),
      issue: ticketIssue.trim(),
      status: 'Terbuka',
      createdAt: new Date().toISOString(),
    });
    setTicketCustomer('');
    setTicketIssue('');
  };

  const pendingUsersCount = usersList.filter((u) => u.status === 'pending').length;
  const dueStartDay = profile.dueStartDay ?? 1;
  const logoSrc = profile.logoUrl || DEFAULT_LOGO_URL;
  const isAdmin = currentUser.role === 'admin';
  const isSuperAdmin = Boolean(currentUser.isSuperAdmin);
  const userRoles: RoleTag[] =
    currentUser.roles && currentUser.roles.length > 0
      ? currentUser.roles
      : isAdmin
      ? ['admin']
      : ['teknisi', 'kasir'];
  const canAccessMikrotik = isAdmin || userRoles.includes('teknisi');
  const effectiveCanRemoteOnt =
    canAccessRemoteOnt ?? (isAdmin || userRoles.includes('teknisi') || userRoles.includes('kasir'));
  const visibleActivities = isSuperAdmin
    ? activities
    : activities.filter((a) => a.category !== 'auth');
  const formatRoleTag = (tag: RoleTag) =>
    tag === 'admin' ? 'Admin' : tag === 'teknisi' ? 'Teknisi' : 'Kasir / Penagihan';

  const isSupabaseUser = currentUser.authProvider === 'supabase';
  const menuItems = [
    {
      title: 'Supabase Cloud & Riwayat Aktivitas',
      subtitle: `${currentUser.email || currentUser.username} · ${
        cloudSyncState.status === 'synced'
          ? 'Tersinkron otomatis lintas perangkat'
          : cloudSyncState.status === 'syncing'
          ? 'Sedang menyinkronkan...'
          : cloudSyncState.status === 'offline'
          ? 'Mode offline'
          : 'Perlu sinkronisasi ulang'
      } · ${visibleActivities.length} aktivitas`,
      icon: Cloud,
      iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      onClick: () => setActiveModal('cloud'),
      badge: 0,
    },
    ...(onGoToDeposits && !isSupabaseUser
      ? [
          {
            title: 'Setoran Kasir ke Admin',
            subtitle: 'Kelola saldo tertahan di kasir & konfirmasi setoran ke kas admin',
            icon: Coins,
            iconBg: 'bg-amber-50 text-amber-700 border-amber-200',
            onClick: onGoToDeposits,
            badge: 0,
          },
        ]
      : []),
    {
      title: isSupabaseUser ? 'Profil Akun & Ubah Password' : 'Ubah Username & Password',
      subtitle: isSupabaseUser
        ? 'Perbarui nama tampilan & password akun Supabase Anda'
        : isAdmin
        ? 'Kelola username, nama akun, email Google Cloud & password'
        : 'Kelola username, nama akun, dan password login Anda',
      icon: KeyRound,
      iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      onClick: openCredentialsModal,
      badge: 0,
    },
    ...(effectiveCanRemoteOnt
      ? [
          {
            title: 'Remote Router / ONT Klien',
            subtitle: 'Akses modem/router klien & port forward dst-nat',
            icon: Globe,
            iconBg: 'bg-blue-50 text-blue-700 border-blue-200',
            onClick: onGoToRemoteOnt,
            badge: 0,
          },
        ]
      : []),
    ...(isAdmin && !isSupabaseUser
      ? [
          {
            title: isSuperAdmin
              ? 'Kelola Admin, Password & Persetujuan User'
              : 'Persetujuan Teknisi & Kasir (Admin)',
            subtitle: isSuperAdmin
              ? 'Setujui admin baru, lihat user/password admin & kelola akses user'
              : 'Setujui user Teknisi & Kasir yang terhubung ke Google Cloud Anda',
            icon: Users,
            iconBg: 'bg-blue-50 text-blue-700 border-blue-200',
            onClick: () => {
              void loadAdminUsers();
              setActiveModal('users');
            },
            badge: pendingUsersCount,
          },
        ]
      : []),
    ...(isAdmin
      ? [
          {
            title: 'Logo, Metode Bayar, Bank & QRIS',
            subtitle: `Logo usaha, Admin WA (${profile.adminWa}), edit metode bayar, bank & QRIS`,
            icon: ImageIcon,
            iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            onClick: openBrandingModal,
            badge: 0,
          },
          {
            title: 'Edit Periode Tagihan',
            subtitle: `${getMonthYearLabel(selectedMonth, selectedYear)} · Jatuh tempo Tgl ${dueStartDay}–${profile.dueDay}`,
            icon: CalendarRange,
            iconBg: 'bg-blue-50 text-blue-700 border-blue-200',
            onClick: openPeriodModal,
            badge: 0,
          },
          {
            title: 'Profil Usaha Lengkap',
            subtitle: 'Nama WiFi, logo, QRIS, metode bayar, WA admin, bank, footer struk',
            icon: FileText,
            iconBg: 'bg-amber-50 text-amber-600 border-amber-200',
            onClick: openProfileModal,
            badge: 0,
          },
          {
            title: 'Daftar Paket WiFi',
            subtitle: `Paket harga (boleh Rp 0), Upload/Download, profil PPPoE MikroTik & deskripsi`,
            icon: Coins,
            iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            onClick: () => (onGoToPackages ? onGoToPackages() : setActiveModal('packages')),
            badge: packages.length,
          },
        ]
      : []),
    {
      title: 'WhatsApp',
      subtitle: 'Template pengingat & kuitansi lunas via wa.me',
      icon: MessageCircle,
      iconBg: 'bg-green-50 text-green-600 border-green-200',
      onClick: () => setActiveModal('whatsapp'),
      badge: 0,
    },
    ...(canAccessMikrotik
      ? [
          {
            title: 'MikroTik',
            subtitle: 'Daftar router, PPPoE, dan monitoring traffic',
            icon: Router,
            iconBg: 'bg-blue-50 text-blue-600 border-blue-200',
            onClick: onGoToMikrotik,
            badge: 0,
          },
        ]
      : []),
    {
      title: 'Pembukuan & Pengeluaran',
      subtitle: 'Catat pengeluaran operasional untuk hitung laba bersih',
      icon: BookOpen,
      iconBg: 'bg-teal-50 text-teal-700 border-teal-200',
      onClick: () => setActiveModal('expenses'),
      badge: 0,
    },
    {
      title: 'Tiket Gangguan',
      subtitle: 'Catat keluhan dan progres perbaikan pelanggan',
      icon: Ticket,
      iconBg: 'bg-slate-100 text-slate-700 border-slate-200',
      onClick: () => setActiveModal('tickets'),
      badge: 0,
    },
  ];

  return (
    <div className="space-y-4">
      {/* PROFILE CARD */}
      <section className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <img
            src={logoSrc}
            alt={`Logo ${profile.businessName}`}
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.src = DEFAULT_LOGO_URL;
            }}
            className="w-14 h-14 rounded-xl border border-slate-200 bg-slate-50 object-contain p-1 shrink-0"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                {currentUser.displayName}
              </h2>
              {isSuperAdmin && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-800 text-white inline-flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3" />
                  Super Admin
                </span>
              )}
              {userRoles.map((tag) => (
                <span
                  key={tag}
                  className={`text-xs font-semibold px-2 py-0.5 rounded-md border ${
                    tag === 'admin'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : tag === 'teknisi'
                      ? 'bg-blue-50 text-blue-800 border-blue-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {formatRoleTag(tag)}
                </span>
              ))}
            </div>
            <p className="text-xs sm:text-sm text-slate-600 font-mono truncate mt-0.5">
              {currentUser.email || `@${currentUser.username}`}
              {isSupabaseUser
                ? ' · Supabase Cloud'
                : currentUser.googleEmail
                ? ` · Google: ${currentUser.googleEmail}`
                : ` · ${currentUser.workspaceId}`}
            </p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-emerald-700 mt-0.5">
              <span>WA Admin: {profile.adminWa}</span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span>
                Periode Tgl {dueStartDay}–{profile.dueDay}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveModal('cloud')}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
          >
            <Cloud className="w-3.5 h-3.5" />
            Cloud & Aktivitas
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={openBrandingModal}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Logo & Metode
            </button>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Keluar
          </button>
        </div>
      </section>

      {/* ADMIN PENDING APPROVAL BANNER */}
      {currentUser.role === 'admin' && pendingUsersCount > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-amber-900">
              {pendingUsersCount} User Baru Menunggu Persetujuan
            </p>
            <p className="text-xs text-amber-800 mt-0.5">
              User yang baru mendaftar belum bisa login sebelum Anda menyetujuinya.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void loadAdminUsers();
              setActiveModal('users');
            }}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0 cursor-pointer"
          >
            Tinjau User
          </button>
        </div>
      )}

      {/* SECTION USAHA & PENGATURAN */}
      <section className="space-y-2.5">
        <h3 className="text-sm font-bold text-emerald-900 px-1">Akun, Usaha & Pengaturan</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {menuItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.title}
                type="button"
                onClick={item.onClick}
                className="bg-white hover:bg-emerald-50/40 rounded-2xl p-4 border border-slate-200 flex items-center justify-between gap-3 text-left transition cursor-pointer"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${item.iconBg}`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-bold text-sm text-slate-900">{item.title}</p>
                      {item.badge > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold font-mono">
                          {item.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">{item.subtitle}</p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            );
          })}
        </div>
      </section>

      {/* MODAL UBAH USERNAME & PASSWORD */}
      {activeModal === 'credentials' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">Ubah Username & Password</h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveCredentials(e)} className="space-y-3.5">
              {credError && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-medium px-3 py-2 rounded-xl flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{credError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Tampilan
                </label>
                <input
                  type="text"
                  required
                  value={credDisplayName}
                  onChange={(e) => setCredDisplayName(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              {!isSupabaseUser && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Username Baru
                  </label>
                  <input
                    type="text"
                    required
                    value={credUsername}
                    onChange={(e) => setCredUsername(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              )}

              {isSupabaseUser && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email Terdaftar (Supabase Auth)
                  </label>
                  <input
                    type="email"
                    disabled
                    value={currentUser.email || currentUser.username}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-100 text-slate-500 text-sm font-mono outline-none"
                  />
                </div>
              )}

              {isAdmin && !isSupabaseUser && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email Akun Google Cloud Utama
                  </label>
                  <input
                    type="email"
                    value={credGoogleEmail}
                    onChange={(e) => setCredGoogleEmail(e.target.value)}
                    placeholder="contoh: usaha@gmail.com"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Email Google ini digunakan Teknisi &amp; Kasir saat mendaftar ke cloud usaha Anda.
                  </p>
                </div>
              )}

              {!isSupabaseUser && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password Saat Ini (Wajib untuk konfirmasi)
                  </label>
                  <input
                    type="password"
                    required
                    value={credCurrentPassword}
                    onChange={(e) => setCredCurrentPassword(e.target.value)}
                    placeholder="Masukkan password saat ini"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password Baru (Kosongkan jika tidak diubah)
                </label>
                <input
                  type="password"
                  value={credNewPassword}
                  onChange={(e) => setCredNewPassword(e.target.value)}
                  placeholder="Minimal 6 karakter"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              {credNewPassword && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Konfirmasi Password Baru
                  </label>
                  <input
                    type="password"
                    required
                    value={credConfirmPassword}
                    onChange={(e) => setCredConfirmPassword(e.target.value)}
                    placeholder="Ulangi password baru"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={credSaving}
                className="w-full min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {credSaving ? 'Menyimpan...' : 'Simpan Perubahan Akun'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MODAL MANAJEMEN USER & ADMIN */}
      {activeModal === 'users' && currentUser.role === 'admin' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="font-bold text-base text-slate-900">
                  {isSuperAdmin
                    ? 'Kelola Semua Admin, Password & Persetujuan User'
                    : 'Persetujuan Teknisi & Kasir Cloud Anda'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isSuperAdmin
                    ? 'Setujui admin baru, lihat/salin username & password admin terdaftar, serta edit atau hapus akses.'
                    : 'Kelola teknisi dan kasir/penagihan yang terhubung ke akun Google Cloud Anda.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingUserTarget(null);
                  setConfirmDeleteUserId(null);
                  setActiveModal(null);
                }}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editingUserTarget ? (
              <form
                onSubmit={(e) => void handleSaveEditedUser(e)}
                className="flex-1 overflow-y-auto space-y-3.5 pr-0.5"
              >
                <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      Edit Akun: @{editingUserTarget.username}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {editingUserTarget.role === 'admin' ? 'Admin Cloud Usaha' : 'Teknisi / Kasir'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingUserTarget(null)}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-2.5 py-1 rounded-lg border border-slate-200 bg-white cursor-pointer"
                  >
                    Kembali ke Daftar
                  </button>
                </div>

                {editUserError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-medium px-3 py-2 rounded-xl flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{editUserError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Lengkap
                    </label>
                    <input
                      type="text"
                      required
                      value={editUserDisplayName}
                      onChange={(e) => setEditUserDisplayName(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Username
                    </label>
                    <input
                      type="text"
                      required
                      value={editUserUsername}
                      onChange={(e) => setEditUserUsername(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nomor WhatsApp
                    </label>
                    <input
                      type="text"
                      value={editUserWhatsapp}
                      onChange={(e) => setEditUserWhatsapp(e.target.value)}
                      placeholder="085233334444"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Email Akun Google Cloud
                    </label>
                    <input
                      type="email"
                      value={editUserGoogleEmail}
                      onChange={(e) => setEditUserGoogleEmail(e.target.value)}
                      placeholder="akun@gmail.com"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                    />
                  </div>
                </div>

                {!editingUserTarget.isSuperAdmin && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Peran Akses (Bisa pilih lebih dari satu)
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(
                        [
                          ...(isSuperAdmin ? (['admin'] as RoleTag[]) : []),
                          'teknisi',
                          'kasir',
                        ] as RoleTag[]
                      ).map((tag) => {
                        const checked = editUserRoles.includes(tag);
                        return (
                          <label
                            key={tag}
                            className={`flex items-center gap-2 min-h-[40px] px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                              checked
                                ? 'bg-emerald-50 border-emerald-700 text-emerald-900'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleEditUserRole(tag)}
                              className="accent-emerald-700 w-4 h-4"
                            />
                            <span>{formatRoleTag(tag)}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Status Persetujuan
                    </label>
                    <select
                      value={editUserStatus}
                      onChange={(e) =>
                        setEditUserStatus(
                          e.target.value as 'pending' | 'approved' | 'rejected'
                        )
                      }
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                    >
                      <option value="approved">Disetujui (Aktif)</option>
                      <option value="pending">Menunggu Persetujuan</option>
                      <option value="rejected">Ditolak / Nonaktif</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Password Baru (Opsional, min 6 karakter)
                    </label>
                    <input
                      type="text"
                      value={editUserNewPassword}
                      onChange={(e) => setEditUserNewPassword(e.target.value)}
                      placeholder="Kosongkan jika tidak diubah"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                    />
                  </div>
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setEditingUserTarget(null)}
                    className="min-h-[42px] px-4 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={editUserSaving}
                    className="flex-1 min-h-[42px] rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                  >
                    {editUserSaving ? 'Menyimpan...' : 'Simpan Perubahan User'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {loadingUsers ? (
                  <p className="py-8 text-center text-xs text-slate-500">Memuat daftar user...</p>
                ) : usersList.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">Belum ada user terdaftar.</p>
                ) : (
                  usersList.map((u) => {
                    const uRoles: RoleTag[] =
                      u.roles && u.roles.length > 0
                        ? u.roles
                        : u.role === 'admin'
                        ? ['admin']
                        : ['teknisi'];
                    const canRevealAdminPass =
                      isSuperAdmin && u.role === 'admin' && !u.isSuperAdmin;
                    const isPassVisible = Boolean(revealedPasswords[u.id]);
                    const canModify =
                      !u.isSuperAdmin &&
                      u.id !== currentUser.id &&
                      (isSuperAdmin || u.role !== 'admin');

                    return (
                      <div
                        key={u.id}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-sm text-slate-900">
                              {u.displayName}
                            </span>
                            <span className="text-xs font-mono text-slate-500">@{u.username}</span>
                            {u.isSuperAdmin && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-800 text-white">
                                Super Admin
                              </span>
                            )}
                            {uRoles.map((tag) => (
                              <span
                                key={tag}
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md border ${
                                  tag === 'admin'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : tag === 'teknisi'
                                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                {formatRoleTag(tag)}
                              </span>
                            ))}
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
                                u.status === 'approved'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : u.status === 'rejected'
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {u.status === 'approved'
                                ? 'Disetujui'
                                : u.status === 'rejected'
                                ? 'Ditolak'
                                : 'Menunggu'}
                            </span>
                          </div>

                          <p className="text-[11px] font-mono text-slate-500">
                            Daftar: {formatDateTimeIndo(u.createdAt)}
                            {u.whatsapp ? ` · WA ${u.whatsapp}` : ''}
                            {u.googleEmail ? ` · Google ${u.googleEmail}` : ''}
                          </p>

                          {u.cloudStats && (
                            <p className="text-[11px] font-mono text-emerald-700">
                              Cloud: {u.cloudStats.customersCount} Pelanggan ·{' '}
                              {u.cloudStats.paymentsCount} Pembayaran ·{' '}
                              {u.cloudStats.activitiesCount} Aktivitas
                            </p>
                          )}

                          {canRevealAdminPass && (
                            <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-700">
                                <span>
                                  User: <strong>{u.username}</strong>
                                </span>
                                <span>
                                  Password:{' '}
                                  {u.adminPassword ? (
                                    <strong>
                                      {isPassVisible
                                        ? u.adminPassword
                                        : '•'.repeat(Math.max(6, u.adminPassword.length))}
                                    </strong>
                                  ) : (
                                    <span className="text-amber-700">
                                      Belum tersimpan — atur ulang via Edit
                                    </span>
                                  )}
                                </span>
                              </div>
                              {u.adminPassword && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRevealedPasswords((prev) => ({
                                        ...prev,
                                        [u.id]: !prev[u.id],
                                      }))
                                    }
                                    aria-label={isPassVisible ? 'Sembunyikan password' : 'Lihat password'}
                                    className="px-2 py-1 rounded bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {isPassVisible ? (
                                      <EyeOff className="w-3 h-3" />
                                    ) : (
                                      <Eye className="w-3 h-3" />
                                    )}
                                    <span>{isPassVisible ? 'Tutup' : 'Lihat'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleCopyText(
                                        `${u.username} / ${u.adminPassword}`,
                                        'Kredensial admin'
                                      )
                                    }
                                    className="px-2 py-1 rounded bg-white border border-slate-200 text-emerald-700 hover:bg-emerald-50 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Copy className="w-3 h-3" />
                                    <span>Salin</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {canModify && (
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {u.status !== 'approved' && (
                              <button
                                type="button"
                                onClick={() => void handleUserAction(u.id, 'approve')}
                                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Setujui
                              </button>
                            )}
                            {u.status === 'pending' && (
                              <button
                                type="button"
                                onClick={() => void handleUserAction(u.id, 'reject')}
                                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Tolak
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditUserModal(u)}
                              aria-label={`Edit ${u.username}`}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            {confirmDeleteUserId === u.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleUserAction(u.id, 'delete')}
                                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                                >
                                  Yakin Hapus
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUserId(null)}
                                  className="min-h-[34px] px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(u.id)}
                                aria-label={`Hapus ${u.username}`}
                                className="min-h-[34px] px-2 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL UBAH LOGO USAHA, REKENING BANK & QRIS PORTAL PELANGGAN */}
      {activeModal === 'branding' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">
                Logo, Pembayaran Bank & QRIS
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-4">
                <img
                  src={formProfile.logoUrl || DEFAULT_LOGO_URL}
                  alt="Preview Logo Usaha"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.src = DEFAULT_LOGO_URL;
                  }}
                  className="w-16 h-16 rounded-xl border border-slate-200 bg-white object-contain p-1 shrink-0"
                />
                <div className="flex-1 min-w-0 space-y-2">
                  <p className="text-xs font-semibold text-slate-800">
                    Logo Usaha (PNG / JPG / WEBP)
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{logoUploading ? 'Memproses...' : 'Upload Logo'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => void handleLogoFileChange(e)}
                        className="sr-only"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setFormProfile((prev) => ({ ...prev, logoUrl: DEFAULT_LOGO_URL }))
                      }
                      className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Default
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Usaha / WiFi
                </label>
                <input
                  type="text"
                  required
                  value={formProfile.businessName}
                  onChange={(e) =>
                    setFormProfile({
                      ...formProfile,
                      businessName: e.target.value,
                      waBrandName: e.target.value,
                    })
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nomor WhatsApp Admin
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="tel"
                    required
                    value={formProfile.adminWa}
                    onChange={(e) =>
                      setFormProfile({ ...formProfile, adminWa: e.target.value })
                    }
                    placeholder="085230807992"
                    className="w-full min-h-[42px] pl-10 pr-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/50 space-y-3">
                <p className="text-xs font-bold text-emerald-900">
                  Label Metode Pembayaran (Dashboard &amp; Kasir)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nama Bank / Metode 1
                    </label>
                    <input
                      type="text"
                      value={formProfile.bankMethodLabel ?? 'Transfer BRI'}
                      onChange={(e) =>
                        setFormProfile({ ...formProfile, bankMethodLabel: e.target.value })
                      }
                      placeholder="Transfer BRI"
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nama E-Wallet / Metode 2
                    </label>
                    <input
                      type="text"
                      value={formProfile.ewalletMethodLabel ?? 'Transfer Dana'}
                      onChange={(e) =>
                        setFormProfile({ ...formProfile, ewalletMethodLabel: e.target.value })
                      }
                      placeholder="Transfer Dana"
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Metode 3 (Tunai)
                    </label>
                    <input
                      type="text"
                      value={formProfile.cashMethodLabel ?? 'Tunai'}
                      onChange={(e) =>
                        setFormProfile({ ...formProfile, cashMethodLabel: e.target.value })
                      }
                      placeholder="Tunai"
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/50 space-y-3">
                <p className="text-xs font-bold text-emerald-900">
                  Pembayaran Transfer Bank (Portal Pelanggan)
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nama Bank
                    </label>
                    <input
                      type="text"
                      value={formProfile.bankName ?? 'BRI'}
                      onChange={(e) =>
                        setFormProfile({ ...formProfile, bankName: e.target.value })
                      }
                      placeholder="BRI"
                      className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nomor Rekening
                    </label>
                    <input
                      type="text"
                      value={formProfile.bankAccountNumber ?? ''}
                      onChange={(e) =>
                        setFormProfile({ ...formProfile, bankAccountNumber: e.target.value })
                      }
                      placeholder="Contoh: 648801005108508"
                      className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-mono outline-none focus:border-emerald-700"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Atas Nama Rekening (a.n.)
                  </label>
                  <input
                    type="text"
                    value={formProfile.bankAccountHolder ?? ''}
                    onChange={(e) =>
                      setFormProfile({ ...formProfile, bankAccountHolder: e.target.value })
                    }
                    placeholder="Contoh: AHMAD SAIFUL ANWAR"
                    className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-4">
                {formProfile.qrisUrl ? (
                  <img
                    src={formProfile.qrisUrl}
                    alt="Preview QRIS"
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-xl border border-slate-200 bg-white object-contain p-1 shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-xl border border-dashed border-slate-300 bg-white text-slate-400 flex items-center justify-center shrink-0">
                    <QrCode className="w-7 h-7" />
                  </div>
                )}
                <div className="flex-1 min-w-0 space-y-2">
                  <p className="text-xs font-semibold text-slate-800">
                    Gambar QRIS Pembayaran
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{qrisUploading ? 'Memproses...' : 'Upload QRIS'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => void handleQrisFileChange(e)}
                        className="sr-only"
                      />
                    </label>
                    {formProfile.qrisUrl && (
                      <button
                        type="button"
                        onClick={() => setFormProfile((prev) => ({ ...prev, qrisUrl: '' }))}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-red-50 border border-slate-200 text-red-600 text-xs font-semibold cursor-pointer"
                      >
                        Hapus
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-semibold cursor-pointer"
              >
                Simpan Pengaturan Portal & Branding
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MODAL EDIT PERIODE TAGIHAN & ISOLIR OTOMATIS */}
      {activeModal === 'period' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">
                Edit Periode Tagihan &amp; Isolir Otomatis
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSavePeriod} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Bulan Tagihan
                  </label>
                  <select
                    value={periodMonth}
                    onChange={(e) => setPeriodMonth(Number(e.target.value))}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold outline-none focus:border-emerald-700"
                  >
                    {BULAN_INDO.map((bln, idx) => (
                      <option key={bln} value={idx + 1}>
                        {bln}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tahun
                  </label>
                  <input
                    type="number"
                    min={2020}
                    max={2099}
                    value={periodYear}
                    onChange={(e) => setPeriodYear(Number(e.target.value) || new Date().getFullYear())}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono font-semibold outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tgl Mulai Bayar (1–28)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={28}
                    value={periodStartDay}
                    onChange={(e) => setPeriodStartDay(Number(e.target.value) || 1)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Batas Tanggal Bayar (1–28)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={28}
                    value={periodDueDay}
                    onChange={(e) => setPeriodDueDay(Number(e.target.value) || 5)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              {/* AUTO ISOLIR & TOLERANSI */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      Fitur Isolir Otomatis MikroTik
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Otomatis pindah ke profil isolir jika lewat toleransi, dan otomatis nyala kembali saat dikonfirmasi Lunas.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPeriodAutoIsolir((v) => !v)}
                    className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer shrink-0 ${
                      periodAutoIsolir
                        ? 'bg-emerald-800 border-emerald-800 text-white'
                        : 'bg-white border-slate-300 text-slate-600'
                    }`}
                  >
                    {periodAutoIsolir ? 'Aktif' : 'Nonaktif'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Toleransi Keterlambatan (Hari)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={28}
                      value={periodToleranceDays}
                      onChange={(e) =>
                        setPeriodToleranceDays(Math.max(0, Math.min(28, Number(e.target.value) || 0)))
                      }
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-sm font-mono outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Profil PPPoE Isolir MikroTik
                    </label>
                    <input
                      type="text"
                      value={periodIsolirProfile}
                      onChange={(e) => setPeriodIsolirProfile(e.target.value)}
                      placeholder="isolir"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-mono outline-none focus:border-emerald-700"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isolirRunning}
                  onClick={() => void handleRunAutoIsolirNow()}
                  className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  {isolirRunning
                    ? 'Memeriksa Keterlambatan & MikroTik...'
                    : 'Jalankan Cek Isolir Otomatis Sekarang'}
                </button>
              </div>

              {/* WALLED GARDEN WHATSAPP + APP ONLY */}
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 space-y-2.5">
                <div>
                  <p className="text-xs font-bold text-blue-950">
                    Rule Firewall Isolir (Hanya WhatsApp &amp; Aplikasi Ini)
                  </p>
                  <p className="text-[11px] text-blue-800 mt-0.5">
                    Saat pelanggan di-isolir, seluruh internet diblokir kecuali akses WhatsApp dan portal tagihan aplikasi ini.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Host / Domain Aplikasi
                    </label>
                    <input
                      type="text"
                      value={firewallAppHost}
                      onChange={(e) => setFirewallAppHost(e.target.value)}
                      placeholder="app.barokahnet.id"
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-mono outline-none focus:border-blue-600"
                    />
                  </div>
                  {routers.length > 0 && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Router MikroTik Tujuan
                      </label>
                      <select
                        value={selectedFirewallRouterId}
                        onChange={(e) => setSelectedFirewallRouterId(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-blue-600"
                      >
                        {routers.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} ({r.host})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={firewallLoading}
                  onClick={() => void handleInstallIsolirFirewallRules()}
                  className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  {firewallLoading
                    ? 'Memasang Rule Firewall MikroTik...'
                    : 'Pasang Rule Firewall Isolir (WA & App) ke MikroTik'}
                </button>

                {firewallNotice && (
                  <p className="text-[11px] text-blue-900 bg-white border border-blue-200 rounded-lg px-2.5 py-2">
                    {firewallNotice}
                  </p>
                )}

                {firewallScript && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-700">
                        Script RouterOS Terminal:
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(firewallScript, 'Script Firewall Isolir')}
                        className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-blue-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        Salin Script
                      </button>
                    </div>
                    <pre className="p-2.5 rounded-lg bg-slate-900 text-emerald-300 text-[10px] font-mono overflow-x-auto max-h-36">
                      {firewallScript}
                    </pre>
                  </div>
                )}
              </div>

              {(() => {
                const usage = getUsagePeriod(periodMonth, periodYear);
                const effStart = Math.min(28, Math.max(1, periodStartDay));
                const effEnd = Math.min(28, Math.max(effStart, periodDueDay));
                const cutoffDay = Math.min(31, effEnd + Math.max(0, periodToleranceDays));
                return (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-950 space-y-1">
                    <p className="font-semibold">
                      Periode Bayar: {getMonthYearLabel(periodMonth, periodYear)} (Tgl{' '}
                      {effStart}–{effEnd})
                    </p>
                    <p className="text-emerald-800">
                      Pemakaian WiFi: {getMonthYearLabel(usage.month, usage.year)} · Toleransi{' '}
                      {periodToleranceDays} hari (Isolir otomatis{' '}
                      {periodAutoIsolir ? `aktif mulai lewat Tgl ${cutoffDay}` : 'nonaktif'}).
                    </p>
                  </div>
                );
              })()}

              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-semibold cursor-pointer"
              >
                Simpan Periode &amp; Aturan Isolir
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PROFIL USAHA */}
      {activeModal === 'profile' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">Profil Usaha</h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveProfile} className="space-y-3.5">
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-3">
                <img
                  src={formProfile.logoUrl || DEFAULT_LOGO_URL}
                  alt="Preview Logo"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.src = DEFAULT_LOGO_URL;
                  }}
                  className="w-12 h-12 rounded-lg border border-slate-200 bg-white object-contain p-0.5 shrink-0"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <label className="min-h-[34px] px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{logoUploading ? 'Memproses...' : 'Ubah Logo'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleLogoFileChange(e)}
                      className="sr-only"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setFormProfile((prev) => ({ ...prev, logoUrl: DEFAULT_LOGO_URL }))
                    }
                    className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Aplikasi / Usaha
                </label>
                <input
                  type="text"
                  value={formProfile.businessName}
                  onChange={(e) =>
                    setFormProfile({ ...formProfile, businessName: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Usaha di Pesan & Kuitansi WA
                </label>
                <input
                  type="text"
                  value={formProfile.waBrandName}
                  onChange={(e) =>
                    setFormProfile({ ...formProfile, waBrandName: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nomor WA Admin
                </label>
                <input
                  type="text"
                  value={formProfile.adminWa}
                  onChange={(e) =>
                    setFormProfile({ ...formProfile, adminWa: e.target.value })
                  }
                  placeholder="085230807992"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tgl Mulai (1–28)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={28}
                    value={formProfile.dueStartDay ?? 1}
                    onChange={(e) =>
                      setFormProfile({
                        ...formProfile,
                        dueStartDay: Number(e.target.value) || 1,
                      })
                    }
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Batas Tanggal (1–28)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={28}
                    value={formProfile.dueDay}
                    onChange={(e) =>
                      setFormProfile({
                        ...formProfile,
                        dueDay: Number(e.target.value) || 5,
                      })
                    }
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Bank
                  </label>
                  <input
                    type="text"
                    value={formProfile.bankName ?? 'BRI'}
                    onChange={(e) =>
                      setFormProfile({ ...formProfile, bankName: e.target.value })
                    }
                    placeholder="BRI"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nomor Rekening
                  </label>
                  <input
                    type="text"
                    value={formProfile.bankAccountNumber ?? ''}
                    onChange={(e) =>
                      setFormProfile({ ...formProfile, bankAccountNumber: e.target.value })
                    }
                    placeholder="Contoh: 648801005108508"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Atas Nama Rekening (a.n.)
                </label>
                <input
                  type="text"
                  value={formProfile.bankAccountHolder ?? ''}
                  onChange={(e) =>
                    setFormProfile({ ...formProfile, bankAccountHolder: e.target.value })
                  }
                  placeholder="Contoh: AHMAD SAIFUL ANWAR"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-3">
                {formProfile.qrisUrl ? (
                  <img
                    src={formProfile.qrisUrl}
                    alt="Preview QRIS"
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-lg border border-slate-200 bg-white object-contain p-0.5 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg border border-dashed border-slate-300 bg-white text-slate-400 flex items-center justify-center shrink-0">
                    <QrCode className="w-5 h-5" />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <label className="min-h-[34px] px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{qrisUploading ? 'Memproses...' : 'Upload QRIS'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleQrisFileChange(e)}
                      className="sr-only"
                    />
                  </label>
                  {formProfile.qrisUrl && (
                    <button
                      type="button"
                      onClick={() => setFormProfile((prev) => ({ ...prev, qrisUrl: '' }))}
                      className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-red-50 border border-slate-200 text-red-600 text-xs font-semibold cursor-pointer"
                    >
                      Hapus QRIS
                    </button>
                  )}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/40 space-y-2.5">
                <p className="text-xs font-bold text-emerald-900">
                  Label Metode Pembayaran (Bisa Diedit)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nama Bank / Metode 1
                    </label>
                    <input
                      type="text"
                      value={formProfile.bankMethodLabel ?? 'Transfer BRI'}
                      onChange={(e) =>
                        setFormProfile({ ...formProfile, bankMethodLabel: e.target.value })
                      }
                      placeholder="Transfer BRI"
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nama E-Wallet / Metode 2
                    </label>
                    <input
                      type="text"
                      value={formProfile.ewalletMethodLabel ?? 'Transfer Dana'}
                      onChange={(e) =>
                        setFormProfile({ ...formProfile, ewalletMethodLabel: e.target.value })
                      }
                      placeholder="Transfer Dana"
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Metode 3
                    </label>
                    <input
                      type="text"
                      value={formProfile.cashMethodLabel ?? 'Tunai'}
                      onChange={(e) =>
                        setFormProfile({ ...formProfile, cashMethodLabel: e.target.value })
                      }
                      placeholder="Tunai"
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Catatan Bank / Metode Pembayaran
                </label>
                <input
                  type="text"
                  value={formProfile.bankInfo}
                  onChange={(e) =>
                    setFormProfile({ ...formProfile, bankInfo: e.target.value })
                  }
                  placeholder="Transfer BRI / Dana / Tunai"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Footer Kuitansi WhatsApp
                </label>
                <input
                  type="text"
                  value={formProfile.receiptFooter}
                  onChange={(e) =>
                    setFormProfile({ ...formProfile, receiptFooter: e.target.value })
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-semibold cursor-pointer"
              >
                Simpan Pengaturan
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PAKET WIFI */}
      {activeModal === 'packages' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">Paket WiFi & Tagihan</h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreatePackage} className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-4">
              <input
                type="text"
                required
                value={pkgName}
                onChange={(e) => setPkgName(e.target.value)}
                placeholder="Nama (mis: Hemat)"
                className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
              />
              <input
                type="text"
                required
                value={pkgSpeed}
                onChange={(e) => setPkgSpeed(e.target.value)}
                placeholder="Kecepatan (10 Mbps)"
                className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
              />
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min={0}
                  value={pkgPrice}
                  onChange={(e) => setPkgPrice(e.target.value)}
                  placeholder="Harga Rp (0 boleh kosong)"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono outline-none focus:border-emerald-700"
                />
                <button
                  type="submit"
                  className="min-h-[40px] px-3 rounded-xl bg-emerald-800 text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </form>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {packages.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Belum ada preset paket WiFi. Tambahkan di form atas agar lebih cepat memilih saat input pelanggan.
                </p>
              ) : (
                packages.map((p) => (
                  <div key={p.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Wifi className="w-4 h-4 text-emerald-700" />
                      <div>
                        <p className="text-sm font-bold text-slate-900">
                          {p.name} · {p.speed}
                        </p>
                        <p className="text-xs font-mono text-emerald-800 font-semibold">
                          {p.price > 0 ? `${formatRupiah(p.price)}/bln` : 'Rp 0 / Gratis'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeletePackage(p.id)}
                      className="p-2 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL WHATSAPP PREVIEW */}
      {activeModal === 'whatsapp' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-slate-900">
                Template WhatsApp (wa.me)
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5">
                <p className="font-bold text-amber-900 mb-1.5">Format Pesan Pengingat</p>
                <pre className="whitespace-pre-wrap font-sans text-slate-700 leading-relaxed">
{`Halo <Nama Pelanggan>,

Ini pengingat dari *${profile.waBrandName}* untuk pembayaran tagihan WiFi bulan *<Bulan Lalu> 2026*.

Nominal: *Rp <Nominal Harga Paket>*
Batas Pembayaran: Tanggal ${profile.dueDay}

Mohon segera diselesaikan agar layanan tetap aktif. Terima kasih!`}
                </pre>
              </div>

              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
                <p className="font-bold text-emerald-900 mb-1.5">Format Pesan Kuitansi</p>
                <pre className="whitespace-pre-wrap font-sans text-slate-700 leading-relaxed">
{`KUITANSI PEMBAYARAN — ${profile.waBrandName}
Terima kasih <Nama Pelanggan>!
Pembayaran WiFi bulan <Bulan Lalu> 2026 telah kami terima di hari <Hari Tanggal Bulan Ini 2026>.
Nominal: Rp <Nominal Paket>
Metode: <Metode Pembayaran>
Status: LUNAS ✓
${profile.receiptFooter}`}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL PEMBUKUAN & PENGELUARAN */}
      {activeModal === 'expenses' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">
                Pembukuan & Pengeluaran
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateExpense} className="space-y-2.5 mb-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={expTitle}
                  onChange={(e) => setExpTitle(e.target.value)}
                  placeholder="Keterangan (mis: Bayar Bandwidth)"
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
                />
                <select
                  value={expCategory}
                  onChange={(e) => setExpCategory(e.target.value)}
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                >
                  <option value="Bandwidth / ISP">Bandwidth / ISP</option>
                  <option value="Listrik & Sewa">Listrik & Sewa</option>
                  <option value="Perawatan Kabel/Alat">Perawatan Kabel/Alat</option>
                  <option value="Lainnya">Lainnya (Tulis Kriteria Sendiri)</option>
                </select>
              </div>
              {expCategory === 'Lainnya' && (
                <input
                  type="text"
                  value={expCustomCategory}
                  onChange={(e) => setExpCustomCategory(e.target.value)}
                  placeholder="Tulis kriteria pengeluaran sendiri (mis: Gaji Teknisi / Transport)"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-emerald-300 bg-emerald-50/40 text-xs outline-none focus:border-emerald-700"
                />
              )}
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  required
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                  placeholder="Nominal Rp"
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono outline-none focus:border-emerald-700"
                />
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    required
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-mono outline-none focus:border-emerald-700"
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] px-3.5 rounded-xl bg-emerald-800 text-white text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    Tambah
                  </button>
                </div>
              </div>
            </form>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {expenses.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Belum ada catatan pengeluaran operasional.
                </p>
              ) : (
                expenses.map((ex) => (
                  <div key={ex.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{ex.title}</p>
                      <p className="text-xs text-slate-500">
                        {ex.category} · <span className="font-mono">{ex.date}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums text-xs font-bold text-red-700">
                        -{formatRupiah(ex.amount)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteExpense(ex.id)}
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL TIKET GANGGUAN */}
      {activeModal === 'tickets' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">Tiket Gangguan</h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTicket} className="space-y-2 mb-4">
              <input
                type="text"
                required
                value={ticketCustomer}
                onChange={(e) => setTicketCustomer(e.target.value)}
                placeholder="Nama Pelanggan"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={ticketIssue}
                  onChange={(e) => setTicketIssue(e.target.value)}
                  placeholder="Keluhan (mis: Modem LOS merah)"
                  className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
                />
                <button
                  type="submit"
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-800 text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  Buat Tiket
                </button>
              </div>
            </form>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {tickets.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Belum ada tiket gangguan.
                </p>
              ) : (
                tickets.map((t) => (
                  <div key={t.id} className="py-3 flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-slate-900">{t.customerName}</p>
                      <p className="text-xs text-slate-600 mt-0.5">{t.issue}</p>
                      <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                        {formatDateTimeIndo(t.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleTicketStatus(t.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                          t.status === 'Selesai'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : t.status === 'Proses'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-red-50 text-red-700 border-red-200'
                        }`}
                      >
                        {t.status}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteTicket(t.id)}
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL CLOUD PRIBADI & RIWAYAT AKTIVITAS */}
      {activeModal === 'cloud' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Cloud className="w-5 h-5 text-emerald-700" />
                <div>
                  <h3 className="font-bold text-base text-slate-900">
                    Cloud Pribadi & Riwayat Aktivitas
                  </h3>
                  <p className="text-[11px] text-slate-500 font-mono">
                    Workspace: {currentUser.workspaceId} · @{currentUser.username}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-4 pr-0.5">
              {/* Supabase Cloud Sync Status Card */}
              <div
                className={`rounded-xl border p-4 space-y-3 ${
                  cloudSyncState.status === 'error'
                    ? 'border-red-200 bg-red-50/70'
                    : cloudSyncState.status === 'offline'
                    ? 'border-amber-200 bg-amber-50/70'
                    : 'border-emerald-200 bg-emerald-50/70'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 inline-flex items-center gap-1.5">
                    {cloudSyncState.status === 'syncing' ? (
                      <RefreshCw className="w-4 h-4 text-emerald-700 animate-spin" />
                    ) : cloudSyncState.status === 'offline' ? (
                      <CloudOff className="w-4 h-4 text-amber-700" />
                    ) : cloudSyncState.status === 'error' ? (
                      <AlertTriangle className="w-4 h-4 text-red-700" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                    )}
                    <span>
                      {cloudSyncState.status === 'syncing'
                        ? 'Menyinkronkan ke Supabase Cloud...'
                        : cloudSyncState.status === 'offline'
                        ? 'Mode Offline (Menunggu Koneksi)'
                        : cloudSyncState.status === 'error'
                        ? 'Sinkronisasi Terkendala'
                        : 'Terhubung ke Supabase Cloud (Real-Time)'}
                    </span>
                  </span>

                  <button
                    type="button"
                    disabled={cloudSyncState.status === 'syncing'}
                    onClick={onSyncNow}
                    className="min-h-[34px] px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        cloudSyncState.status === 'syncing' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>Sinkronkan Sekarang</span>
                  </button>
                </div>

                <div className="text-[11px] text-slate-700 space-y-1">
                  <p>
                    Akun: <strong className="font-mono">{currentUser.email || currentUser.username}</strong>
                  </p>
                  <p className="font-mono text-[10px] text-slate-500 break-all">
                    user_id: {currentUser.id}
                  </p>
                  {cloudSyncState.lastSyncedAt && (
                    <p className="font-mono text-emerald-800 font-semibold">
                      Sinkronisasi terakhir: {formatDateTimeIndo(cloudSyncState.lastSyncedAt)}
                    </p>
                  )}
                  {cloudSyncState.errorMessage && (
                    <p className="text-red-700 font-semibold">
                      Detail: {cloudSyncState.errorMessage}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <div className="bg-white rounded-lg border border-slate-200 px-2.5 py-2 text-center">
                    <span className="text-[10px] text-slate-500 block">customers</span>
                    <strong className="text-sm font-mono text-slate-900">
                      {cloudSyncState.counts.customers}
                    </strong>
                  </div>
                  <div className="bg-white rounded-lg border border-slate-200 px-2.5 py-2 text-center">
                    <span className="text-[10px] text-slate-500 block">invoices</span>
                    <strong className="text-sm font-mono text-slate-900">
                      {cloudSyncState.counts.invoices}
                    </strong>
                  </div>
                  <div className="bg-white rounded-lg border border-slate-200 px-2.5 py-2 text-center">
                    <span className="text-[10px] text-slate-500 block">transactions</span>
                    <strong className="text-sm font-mono text-slate-900">
                      {cloudSyncState.counts.transactions}
                    </strong>
                  </div>
                  <div className="bg-white rounded-lg border border-slate-200 px-2.5 py-2 text-center">
                    <span className="text-[10px] text-slate-500 block">activity_logs</span>
                    <strong className="text-sm font-mono text-slate-900">
                      {cloudSyncState.counts.activityLogs}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Activity Timeline */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-emerald-700" />
                    Riwayat Aktivitas Cloud ({visibleActivities.length})
                  </h4>
                </div>

                {visibleActivities.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                    Belum ada catatan aktivitas tersimpan untuk akun ini.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                    {visibleActivities.slice(0, 60).map((act) => (
                      <div key={act.id} className="p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">
                            {act.action}
                          </span>
                          <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                            {act.category}
                          </span>
                        </div>
                        {act.detail && (
                          <p className="text-xs text-slate-600">{act.detail}</p>
                        )}
                        <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                          <span>{act.deviceLabel || 'Web'}</span>
                          <span>{formatDateTimeIndo(act.timestamp)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

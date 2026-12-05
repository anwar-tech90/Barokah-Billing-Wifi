import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  BookOpen,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Coins,
  Edit3,
  FileText,
  Globe,
  ImageIcon,
  KeyRound,
  LogOut,
  Mail,
  MessageCircle,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Router,
  Search,
  Shield,
  ShieldAlert,
  Ticket,
  Trash2,
  Upload,
  UserCheck,
  Users,
  UserX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  ApprovedAdminSummary,
  AuthUser,
  BusinessProfile,
  CloudSyncStatus,
  ExpenseRecord,
  LoginAuditEntry,
  SelectableRole,
  SupportTicket,
  UserStatus,
  WifiPackage,
} from '../types/billing';
import {
  approveRbacUser,
  deleteRbacUser,
  fetchApprovedAdmins,
  fetchRbacUsers,
  fetchSuperAdminLoginActivities,
  mirrorRbacDirectoryToSuperAdmin,
  rejectRbacUser,
  resetRbacUserAccess,
  sendSupabasePasswordReset,
  updateRbacUser,
  updateSupabaseAccount,
} from '../services/supabaseCloud';
import {
  BULAN_INDO,
  DEFAULT_LOGO_URL,
  DEFAULT_PAYMENT_METHOD_LABELS,
  formatDateTimeIndo,
  formatRupiah,
  getMonthYearLabel,
  getTodayISO,
  getUsagePeriod,
} from '../utils/billing';
import {
  formatRoleLabel,
  getUserRoleBadges,
  isAdminUser,
  isKasirUser,
  isLoginActivityEntry,
  isSuperAdminUser,
  isTeknisiUser,
  SELECTABLE_ROLE_META,
} from '../utils/rbac';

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
  | 'cloud'
  | 'delete-account';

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
  cloudSyncStatus: CloudSyncStatus;
  lastCloudSyncAt: string | null;
  cloudCounts: {
    customers: number;
    invoices: number;
    transactions: number;
    activities: number;
  };
  onSyncCloudNow: () => void;
  onUpdateProfile: (next: BusinessProfile) => void;
  onChangeBillingPeriod: (month: number, year: number) => void;
  onAddPackage: (pkg: WifiPackage) => void;
  onDeletePackage: (id: string) => void;
  onAddExpense: (exp: ExpenseRecord) => void;
  onDeleteExpense: (id: string) => void;
  onAddTicket: (t: SupportTicket) => void;
  onToggleTicketStatus: (id: string) => void;
  onDeleteTicket: (id: string) => void;
  onAccountProfileUpdated: (displayName: string, username: string) => void;
  onShowToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
  onGoToMikrotik: () => void;
  onGoToRemoteOnt: () => void;
  onGoToPackages?: () => void;
  onDeleteAllAccountData?: () => Promise<void>;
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
  cloudSyncStatus,
  lastCloudSyncAt,
  cloudCounts,
  onSyncCloudNow,
  onUpdateProfile,
  onChangeBillingPeriod,
  onAddPackage,
  onDeletePackage,
  onAddExpense,
  onDeleteExpense,
  onAddTicket,
  onToggleTicketStatus,
  onDeleteTicket,
  onAccountProfileUpdated,
  onShowToast,
  onGoToMikrotik,
  onGoToRemoteOnt,
  onGoToPackages,
  onDeleteAllAccountData,
  onLogout,
  initialModal = null,
}: AccountViewProps) {
  const [activeModal, setActiveModal] = useState<AccountModalType>(initialModal);

  const isSuperAdmin = isSuperAdminUser(currentUser);
  const isAdmin = isAdminUser(currentUser);
  const isTeknisi = isTeknisiUser(currentUser);
  const isKasir = isKasirUser(currentUser);

  const visibleActivities = isSuperAdmin
    ? activities
    : activities.filter((act) => !isLoginActivityEntry(act));

  // RBAC User Management State (Super Admin & Admin)
  const [rbacUsers, setRbacUsers] = useState<AuthUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | UserStatus>('all');
  const [usersSubTab, setUsersSubTab] = useState<'accounts' | 'login-logs'>('accounts');
  const [loginAudits, setLoginAudits] = useState<LoginAuditEntry[]>([]);
  const [auditsLoading, setAuditsLoading] = useState(false);
  const [approvedAdminsList, setApprovedAdminsList] = useState<ApprovedAdminSummary[]>([]);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [editingUser, setEditingUser] = useState<AuthUser | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserWa, setEditUserWa] = useState('');
  const [editUserRoles, setEditUserRoles] = useState<SelectableRole[]>(['teknisi']);
  const [editUserStatus, setEditUserStatus] = useState<UserStatus>('approved');
  const [editUserParentEmail, setEditUserParentEmail] = useState('');

  // Profile & branding form
  const [formProfile, setFormProfile] = useState<BusinessProfile>(profile);
  const [logoUploading, setLogoUploading] = useState(false);
  const [qrisUploading, setQrisUploading] = useState(false);

  // Billing period quick-edit form & auto-isolir
  const [periodMonth, setPeriodMonth] = useState(selectedMonth);
  const [periodYear, setPeriodYear] = useState(selectedYear);
  const [periodStartDay, setPeriodStartDay] = useState(profile.dueStartDay ?? 1);
  const [periodDueDay, setPeriodDueDay] = useState(profile.dueDay);
  const [periodToleranceDays, setPeriodToleranceDays] = useState(profile.toleranceDays ?? 0);
  const [periodAutoIsolir, setPeriodAutoIsolir] = useState(Boolean(profile.autoIsolirEnabled));

  // Package form
  const [pkgName, setPkgName] = useState('');
  const [pkgSpeed, setPkgSpeed] = useState('');
  const [pkgPrice, setPkgPrice] = useState('');

  // Bookkeeping (Pendapatan & Pengeluaran) form
  const [expType, setExpType] = useState<'expense' | 'income'>('expense');
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState('Bandwidth / ISP');
  const [expCustomCategory, setExpCustomCategory] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(getTodayISO());

  // Ticket form
  const [ticketCustomer, setTicketCustomer] = useState('');
  const [ticketIssue, setTicketIssue] = useState('');

  // Delete all cloud account data state
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState('');

  // Credentials form (Change display name / username / password via Supabase Auth)
  const [credDisplayName, setCredDisplayName] = useState(currentUser.displayName);
  const [credUsername, setCredUsername] = useState(currentUser.username);
  const [credNewPassword, setCredNewPassword] = useState('');
  const [credConfirmPassword, setCredConfirmPassword] = useState('');
  const [credError, setCredError] = useState('');
  const [credSaving, setCredSaving] = useState(false);

  const loadRbacManagementData = useCallback(async () => {
    if (!isAdmin || !authToken) return;
    setUsersLoading(true);
    setUsersError('');
    try {
      const users = await fetchRbacUsers(authToken);
      setRbacUsers(users);
      if (isSuperAdmin) {
        void mirrorRbacDirectoryToSuperAdmin(users).catch(() => {});
        void fetchApprovedAdmins().then(setApprovedAdminsList);
        setAuditsLoading(true);
        void fetchSuperAdminLoginActivities(authToken)
          .then(setLoginAudits)
          .catch(() => {})
          .finally(() => setAuditsLoading(false));
      }
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Gagal memuat daftar akun pengguna.');
    } finally {
      setUsersLoading(false);
    }
  }, [authToken, isAdmin, isSuperAdmin]);

  useEffect(() => {
    if (activeModal === 'users') {
      void loadRbacManagementData();
    }
  }, [activeModal, loadRbacManagementData]);

  const handleApproveTargetUser = async (target: AuthUser) => {
    setBusyUserId(target.id);
    try {
      await approveRbacUser(authToken, target.id);
      onShowToast(`Akun ${target.displayName} (${target.email}) disetujui`);
      await loadRbacManagementData();
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menyetujui akun', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRejectTargetUser = async (target: AuthUser) => {
    setBusyUserId(target.id);
    try {
      await rejectRbacUser(authToken, target.id);
      onShowToast(`Akun ${target.displayName} ditolak`, 'warning');
      await loadRbacManagementData();
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menolak akun', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleDisableUser = async (target: AuthUser) => {
    setBusyUserId(target.id);
    try {
      const nextStatus: UserStatus = target.status === 'disabled' ? 'approved' : 'disabled';
      await updateRbacUser(authToken, target.id, { status: nextStatus });
      onShowToast(
        nextStatus === 'disabled'
          ? `Akun ${target.email} dinonaktifkan`
          : `Akun ${target.email} diaktifkan kembali`
      );
      await loadRbacManagementData();
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal mengubah status akun', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleResetUserAccess = async (target: AuthUser, requireReapproval: boolean) => {
    setBusyUserId(target.id);
    try {
      await resetRbacUserAccess(authToken, target.id, requireReapproval);
      onShowToast(
        requireReapproval
          ? `Akses ${target.email} direset (wajib disetujui ulang)`
          : `Sesi akses ${target.email} berhasil direset`,
        'info'
      );
      await loadRbacManagementData();
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal mereset akses akun', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSendPasswordReset = async (target: AuthUser) => {
    if (!target.email) {
      onShowToast('Akun tidak memiliki alamat email terdaftar', 'error');
      return;
    }
    setBusyUserId(target.id);
    try {
      await sendSupabasePasswordReset(target.email);
      onShowToast(`Email reset password terkirim ke ${target.email}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal mengirim reset password', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDeleteTargetUser = async (target: AuthUser) => {
    setBusyUserId(target.id);
    try {
      await deleteRbacUser(authToken, target.id);
      setConfirmDeleteUserId(null);
      onShowToast(`Akun ${target.email || target.displayName} dihapus`, 'info');
      await loadRbacManagementData();
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menghapus akun', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const openEditTargetUser = (target: AuthUser) => {
    const selectable = target.roles.filter(
      (r): r is SelectableRole => r === 'admin' || r === 'teknisi' || r === 'kasir'
    );
    setEditingUser(target);
    setEditUserName(target.displayName);
    setEditUserWa(target.whatsapp || '');
    setEditUserRoles(selectable.length > 0 ? selectable : ['teknisi']);
    setEditUserStatus(target.status);
    setEditUserParentEmail(target.parentAdminEmail || '');
  };

  const handleSaveEditedUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setBusyUserId(editingUser.id);
    try {
      await updateRbacUser(authToken, editingUser.id, {
        displayName: editUserName.trim(),
        whatsapp: editUserWa.trim(),
        roles: editUserRoles,
        status: editUserStatus,
        parentAdminEmail: isSuperAdmin ? editUserParentEmail.trim() : undefined,
      });
      onShowToast(`Profil & peran ${editingUser.email} diperbarui`);
      setEditingUser(null);
      await loadRbacManagementData();
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menyimpan perubahan akun', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const openProfileModal = () => {
    setFormProfile({
      ...profile,
      logoUrl: profile.logoUrl || DEFAULT_LOGO_URL,
      dueStartDay: profile.dueStartDay ?? 1,
      paymentMethodLabels: {
        bri: profile.paymentMethodLabels?.bri || DEFAULT_PAYMENT_METHOD_LABELS.bri,
        dana: profile.paymentMethodLabels?.dana || DEFAULT_PAYMENT_METHOD_LABELS.dana,
        tunai: profile.paymentMethodLabels?.tunai || DEFAULT_PAYMENT_METHOD_LABELS.tunai,
      },
    });
    setActiveModal('profile');
  };

  const openBrandingModal = () => {
    setFormProfile({
      ...profile,
      logoUrl: profile.logoUrl || DEFAULT_LOGO_URL,
      dueStartDay: profile.dueStartDay ?? 1,
      paymentMethodLabels: {
        bri: profile.paymentMethodLabels?.bri || DEFAULT_PAYMENT_METHOD_LABELS.bri,
        dana: profile.paymentMethodLabels?.dana || DEFAULT_PAYMENT_METHOD_LABELS.dana,
        tunai: profile.paymentMethodLabels?.tunai || DEFAULT_PAYMENT_METHOD_LABELS.tunai,
      },
    });
    setActiveModal('branding');
  };

  const openPeriodModal = () => {
    setPeriodMonth(selectedMonth);
    setPeriodYear(selectedYear);
    setPeriodStartDay(profile.dueStartDay ?? 1);
    setPeriodDueDay(profile.dueDay);
    setPeriodToleranceDays(profile.toleranceDays ?? 0);
    setPeriodAutoIsolir(Boolean(profile.autoIsolirEnabled));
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
    setCredNewPassword('');
    setCredConfirmPassword('');
    setCredError('');
    setActiveModal('credentials');
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setCredError('');
    if (!credDisplayName.trim()) {
      setCredError('Nama tampilan wajib diisi.');
      return;
    }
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
      await updateSupabaseAccount({
        displayName: credDisplayName.trim(),
        username: credUsername.trim() || currentUser.username,
        password: credNewPassword || undefined,
      });
      onAccountProfileUpdated(
        credDisplayName.trim(),
        credUsername.trim() || currentUser.username
      );
      onShowToast('Profil akun & password Supabase berhasil diperbarui');
      setActiveModal(null);
    } catch (err) {
      setCredError(err instanceof Error ? err.message : 'Gagal memperbarui akun.');
    } finally {
      setCredSaving(false);
    }
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const startDay = Math.min(28, Math.max(1, Number(formProfile.dueStartDay) || 1));
    const endDay = Math.min(28, Math.max(startDay, Number(formProfile.dueDay) || 5));
    onUpdateProfile({
      ...formProfile,
      adminWa: formProfile.adminWa.trim() || '085230807992',
      logoUrl: formProfile.logoUrl || DEFAULT_LOGO_URL,
      dueStartDay: startDay,
      dueDay: endDay,
      paymentMethodLabels: {
        bri:
          formProfile.paymentMethodLabels?.bri?.trim() || DEFAULT_PAYMENT_METHOD_LABELS.bri,
        dana:
          formProfile.paymentMethodLabels?.dana?.trim() || DEFAULT_PAYMENT_METHOD_LABELS.dana,
        tunai:
          formProfile.paymentMethodLabels?.tunai?.trim() || DEFAULT_PAYMENT_METHOD_LABELS.tunai,
      },
    });
    setActiveModal(null);
  };

  const handleSavePeriod = (e: React.FormEvent) => {
    e.preventDefault();
    const startDay = Math.min(28, Math.max(1, Number(periodStartDay) || 1));
    const endDay = Math.min(28, Math.max(startDay, Number(periodDueDay) || 5));
    const tolDays = Math.min(30, Math.max(0, Math.round(Number(periodToleranceDays) || 0)));
    onChangeBillingPeriod(periodMonth, periodYear);
    onUpdateProfile({
      ...profile,
      dueStartDay: startDay,
      dueDay: endDay,
      toleranceDays: tolDays,
      autoIsolirEnabled: periodAutoIsolir,
    });
    setActiveModal(null);
  };

  const handleCreatePackage = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPrice = Number(pkgPrice) || 0;
    if (!pkgName.trim() || !pkgSpeed.trim() || parsedPrice <= 0) {
      onShowToast('Nama paket, kecepatan, dan harga bulanan (> Rp 0) wajib diisi.', 'error');
      return;
    }
    onAddPackage({
      id: `PKG-${Date.now()}`,
      name: pkgName.trim(),
      speed: pkgSpeed.trim(),
      price: parsedPrice,
    });
    setPkgName('');
    setPkgSpeed('');
    setPkgPrice('');
  };

  const handleCreateExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const finalCategory =
      expCategory === 'Lainnya' ? expCustomCategory.trim() : expCategory.trim();
    const parsedAmount = Number(expAmount) || 0;
    if (!expTitle.trim() || !finalCategory || parsedAmount <= 0) {
      onShowToast(
        'Keterangan, kategori pembukuan, dan nominal (> Rp 0) wajib diisi.',
        'error'
      );
      return;
    }
    onAddExpense({
      id: `EXP-${Date.now()}`,
      title: expTitle.trim(),
      category: finalCategory,
      type: expType,
      amount: parsedAmount,
      date: expDate,
    });
    setExpTitle('');
    setExpAmount('');
    if (expCategory === 'Lainnya') {
      setExpCustomCategory('');
    }
  };

  const handleConfirmDeleteAccountData = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onDeleteAllAccountData) return;
    if (deleteConfirmText.trim().toUpperCase() !== 'HAPUS') {
      setDeleteAccountError('Ketik kata HAPUS dengan tepat untuk mengonfirmasi.');
      return;
    }
    setDeleteAccountError('');
    setDeletingAccount(true);
    try {
      await onDeleteAllAccountData();
      setActiveModal(null);
    } catch (err) {
      setDeleteAccountError(
        err instanceof Error ? err.message : 'Gagal menghapus data cloud akun.'
      );
    } finally {
      setDeletingAccount(false);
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

  const dueStartDay = profile.dueStartDay ?? 1;
  const logoSrc = profile.logoUrl || DEFAULT_LOGO_URL;
  const roleBadges = getUserRoleBadges(currentUser);
  const pendingUsersCount = rbacUsers.filter((u) => u.status === 'pending').length;

  const menuItems = [
    ...(isAdmin
      ? [
          {
            title: isSuperAdmin
              ? 'Kelola Semua Akun & Peran (Super Admin)'
              : 'Kelola Tim (Teknisi & Kasir)',
            subtitle: isSuperAdmin
              ? 'Setujui, edit peran, reset akses, nonaktifkan atau hapus akun Admin & tim'
              : 'Setujui, atur peran & reset akses Teknisi / Kasir yang terhubung',
            icon: Users,
            iconBg: 'bg-emerald-50 text-emerald-800 border-emerald-200',
            onClick: () => {
              setUsersSubTab('accounts');
              setActiveModal('users');
            },
            badge: pendingUsersCount,
          },
        ]
      : []),
    {
      title: 'Cloud Supabase & Riwayat Aktivitas',
      subtitle: `${currentUser.email || '@' + currentUser.username} · ${cloudCounts.customers} pelanggan · ${visibleActivities.length} log`,
      icon: Cloud,
      iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      onClick: () => setActiveModal('cloud'),
      badge: 0,
    },
    {
      title: 'Ubah Profil & Password Akun',
      subtitle: 'Kelola nama akun, username, dan password Supabase Auth',
      icon: KeyRound,
      iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      onClick: openCredentialsModal,
      badge: 0,
    },
    ...(isTeknisi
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
    ...(isAdmin
      ? [
          {
            title: 'Logo, Pembayaran Bank & QRIS',
            subtitle: `Logo usaha, Admin WA (${profile.adminWa}), rekening bank & upload QRIS portal klien`,
            icon: ImageIcon,
            iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            onClick: openBrandingModal,
            badge: 0,
          },
          {
            title: 'Edit Periode Tagihan',
            subtitle: `${getMonthYearLabel(selectedMonth, selectedYear)} · Jatuh tempo Tgl ${dueStartDay}–${profile.dueDay}${
              profile.autoIsolirEnabled
                ? ` · Auto-Isolir +${profile.toleranceDays ?? 0} hr`
                : ''
            }`,
            icon: CalendarRange,
            iconBg: 'bg-blue-50 text-blue-700 border-blue-200',
            onClick: openPeriodModal,
            badge: 0,
          },
          {
            title: 'Profil Usaha Lengkap',
            subtitle: 'Nama WiFi, logo, QRIS, nomor WA admin, bank, footer struk',
            icon: FileText,
            iconBg: 'bg-amber-50 text-amber-600 border-amber-200',
            onClick: openProfileModal,
            badge: 0,
          },
        ]
      : []),
    {
      title: 'Daftar Paket WiFi',
      subtitle: `Paket harga, Upload/Download, profil PPPoE MikroTik & deskripsi`,
      icon: Coins,
      iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      onClick: () => (onGoToPackages ? onGoToPackages() : setActiveModal('packages')),
      badge: packages.length,
    },
    {
      title: 'WhatsApp',
      subtitle: 'Template pengingat & kuitansi lunas via wa.me',
      icon: MessageCircle,
      iconBg: 'bg-green-50 text-green-600 border-green-200',
      onClick: () => setActiveModal('whatsapp'),
      badge: 0,
    },
    ...(isTeknisi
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
    ...(isAdmin || isKasir
      ? [
          {
            title: 'Pembukuan (Pendapatan & Pengeluaran)',
            subtitle: 'Catat pendapatan lain maupun pengeluaran operasional (termasuk kategori kustom)',
            icon: BookOpen,
            iconBg: 'bg-teal-50 text-teal-700 border-teal-200',
            onClick: () => setActiveModal('expenses'),
            badge: 0,
          },
        ]
      : []),
    ...(isTeknisi
      ? [
          {
            title: 'Tiket Gangguan',
            subtitle: 'Catat keluhan dan progres perbaikan pelanggan',
            icon: Ticket,
            iconBg: 'bg-slate-100 text-slate-700 border-slate-200',
            onClick: () => setActiveModal('tickets'),
            badge: 0,
          },
        ]
      : []),
    ...(onDeleteAllAccountData
      ? [
          {
            title: 'Hapus Data Akun (Cloud)',
            subtitle: 'Hapus permanen pelanggan, tagihan, transaksi, OLT, dan log cloud akun ini',
            icon: Trash2,
            iconBg: 'bg-red-50 text-red-700 border-red-200',
            onClick: () => {
              setDeleteConfirmText('');
              setDeleteAccountError('');
              setActiveModal('delete-account');
            },
            badge: 0,
          },
        ]
      : []),
  ];

  const filteredRbacUsers = rbacUsers.filter((u) => {
    const matchStatus = userStatusFilter === 'all' || u.status === userStatusFilter;
    const q = userSearch.trim().toLowerCase();
    const matchQ =
      !q ||
      u.displayName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      (u.parentAdminEmail || '').toLowerCase().includes(q) ||
      u.roles.some((r) => formatRoleLabel(r).toLowerCase().includes(q));
    return matchStatus && matchQ;
  });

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
              {roleBadges.map((r) => (
                <span
                  key={r}
                  className={`text-xs font-semibold px-2 py-0.5 rounded-md border ${
                    r === 'super_admin'
                      ? 'bg-emerald-800 text-white border-emerald-900'
                      : r === 'admin'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : r === 'teknisi'
                      ? 'bg-blue-50 text-blue-800 border-blue-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {formatRoleLabel(r)}
                </span>
              ))}
            </div>
            <p className="text-xs sm:text-sm text-slate-600 font-mono truncate">
              {currentUser.email || `@${currentUser.username}`} · Sinkron Supabase
            </p>
            {!isAdmin && currentUser.parentAdminEmail && (
              <p className="text-xs font-semibold text-blue-700 truncate mt-0.5">
                Admin Induk: {currentUser.parentAdminEmail}
              </p>
            )}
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
              onClick={() => {
                setUsersSubTab('accounts');
                setActiveModal('users');
              }}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5 text-emerald-700" />
              {isSuperAdmin ? 'Kelola Akun' : 'Tim Saya'}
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
                <div className="pt-2 border-t border-emerald-200/70 space-y-2">
                  <p className="text-[11px] font-bold text-emerald-900">
                    Nama Label Metode Pembayaran (Cloud-Sync)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={
                        formProfile.paymentMethodLabels?.bri ??
                        DEFAULT_PAYMENT_METHOD_LABELS.bri
                      }
                      onChange={(e) =>
                        setFormProfile({
                          ...formProfile,
                          paymentMethodLabels: {
                            bri: e.target.value,
                            dana:
                              formProfile.paymentMethodLabels?.dana ??
                              DEFAULT_PAYMENT_METHOD_LABELS.dana,
                            tunai:
                              formProfile.paymentMethodLabels?.tunai ??
                              DEFAULT_PAYMENT_METHOD_LABELS.tunai,
                          },
                        })
                      }
                      placeholder="Metode 1 (Transfer BRI)"
                      className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                    />
                    <input
                      type="text"
                      value={
                        formProfile.paymentMethodLabels?.dana ??
                        DEFAULT_PAYMENT_METHOD_LABELS.dana
                      }
                      onChange={(e) =>
                        setFormProfile({
                          ...formProfile,
                          paymentMethodLabels: {
                            bri:
                              formProfile.paymentMethodLabels?.bri ??
                              DEFAULT_PAYMENT_METHOD_LABELS.bri,
                            dana: e.target.value,
                            tunai:
                              formProfile.paymentMethodLabels?.tunai ??
                              DEFAULT_PAYMENT_METHOD_LABELS.tunai,
                          },
                        })
                      }
                      placeholder="Metode 2 (Transfer Dana)"
                      className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                    />
                    <input
                      type="text"
                      value={
                        formProfile.paymentMethodLabels?.tunai ??
                        DEFAULT_PAYMENT_METHOD_LABELS.tunai
                      }
                      onChange={(e) =>
                        setFormProfile({
                          ...formProfile,
                          paymentMethodLabels: {
                            bri:
                              formProfile.paymentMethodLabels?.bri ??
                              DEFAULT_PAYMENT_METHOD_LABELS.bri,
                            dana:
                              formProfile.paymentMethodLabels?.dana ??
                              DEFAULT_PAYMENT_METHOD_LABELS.dana,
                            tunai: e.target.value,
                          },
                        })
                      }
                      placeholder="Metode 3 (Tunai)"
                      className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                    />
                  </div>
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

      {/* MODAL EDIT PERIODE TAGIHAN */}
      {activeModal === 'period' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">Edit Periode Tagihan</h3>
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

              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-slate-900">Isolir Otomatis MikroTik</p>
                    <p className="text-[11px] text-slate-500">
                      Ubah profil PPPoE ke profil <span className="font-mono">isolir</span> saat
                      melewati toleransi keterlambatan, dan pulihkan otomatis saat lunas.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={periodAutoIsolir}
                      onChange={(e) => setPeriodAutoIsolir(e.target.checked)}
                      className="w-4 h-4 accent-emerald-700 cursor-pointer"
                    />
                    <span className="text-xs font-bold text-slate-800">
                      {periodAutoIsolir ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </label>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Toleransi Keterlambatan Pembayaran (Hari)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={periodToleranceDays}
                    onChange={(e) =>
                      setPeriodToleranceDays(
                        Math.min(30, Math.max(0, Number(e.target.value) || 0))
                      )
                    }
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              {(() => {
                const usage = getUsagePeriod(periodMonth, periodYear);
                const effEndDay = Math.min(28, Math.max(periodStartDay, periodDueDay));
                const tol = Math.min(30, Math.max(0, Number(periodToleranceDays) || 0));
                return (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-950 space-y-1">
                    <p className="font-semibold">
                      Periode Bayar: {getMonthYearLabel(periodMonth, periodYear)} (Tgl{' '}
                      {Math.min(28, Math.max(1, periodStartDay))}–{effEndDay})
                    </p>
                    <p className="text-emerald-800">
                      Pemakaian WiFi: {getMonthYearLabel(usage.month, usage.year)} · Toleransi:{' '}
                      <strong>{tol} hari</strong> ·{' '}
                      {periodAutoIsolir
                        ? `Auto-isolir aktif setelah melewati tgl ${effEndDay} + ${tol} hari.`
                        : 'Auto-isolir nonaktif.'}
                    </p>
                  </div>
                );
              })()}

              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-semibold cursor-pointer"
              >
                Simpan Periode Tagihan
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
              <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/50 space-y-2">
                <p className="text-xs font-bold text-emerald-900">
                  Edit Nama Metode Pembayaran (Cloud-Sync)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={
                      formProfile.paymentMethodLabels?.bri ??
                      DEFAULT_PAYMENT_METHOD_LABELS.bri
                    }
                    onChange={(e) =>
                      setFormProfile({
                        ...formProfile,
                        paymentMethodLabels: {
                          bri: e.target.value,
                          dana:
                            formProfile.paymentMethodLabels?.dana ??
                            DEFAULT_PAYMENT_METHOD_LABELS.dana,
                          tunai:
                            formProfile.paymentMethodLabels?.tunai ??
                            DEFAULT_PAYMENT_METHOD_LABELS.tunai,
                        },
                      })
                    }
                    placeholder="Transfer BRI"
                    className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                  />
                  <input
                    type="text"
                    value={
                      formProfile.paymentMethodLabels?.dana ??
                      DEFAULT_PAYMENT_METHOD_LABELS.dana
                    }
                    onChange={(e) =>
                      setFormProfile({
                        ...formProfile,
                        paymentMethodLabels: {
                          bri:
                            formProfile.paymentMethodLabels?.bri ??
                            DEFAULT_PAYMENT_METHOD_LABELS.bri,
                          dana: e.target.value,
                          tunai:
                            formProfile.paymentMethodLabels?.tunai ??
                            DEFAULT_PAYMENT_METHOD_LABELS.tunai,
                        },
                      })
                    }
                    placeholder="Transfer Dana"
                    className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                  />
                  <input
                    type="text"
                    value={
                      formProfile.paymentMethodLabels?.tunai ??
                      DEFAULT_PAYMENT_METHOD_LABELS.tunai
                    }
                    onChange={(e) =>
                      setFormProfile({
                        ...formProfile,
                        paymentMethodLabels: {
                          bri:
                            formProfile.paymentMethodLabels?.bri ??
                            DEFAULT_PAYMENT_METHOD_LABELS.bri,
                          dana:
                            formProfile.paymentMethodLabels?.dana ??
                            DEFAULT_PAYMENT_METHOD_LABELS.dana,
                          tunai: e.target.value,
                        },
                      })
                    }
                    placeholder="Tunai"
                    className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                  />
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
                  required
                  min={1}
                  value={pkgPrice}
                  onChange={(e) => setPkgPrice(e.target.value)}
                  placeholder="Harga (> 0, mis: 150000)"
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
                          {formatRupiah(p.price)}/bln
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

      {/* MODAL PEMBUKUAN PENDAPATAN & PENGELUARAN */}
      {activeModal === 'expenses' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">
                Pembukuan (Pendapatan & Pengeluaran)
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
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setExpType('expense');
                    setExpCategory('Bandwidth / ISP');
                    setExpCustomCategory('');
                  }}
                  className={`min-h-[34px] rounded-lg text-xs font-bold transition cursor-pointer ${
                    expType === 'expense'
                      ? 'bg-red-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pengeluaran (-)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExpType('income');
                    setExpCategory('Pemasangan Baru');
                    setExpCustomCategory('');
                  }}
                  className={`min-h-[34px] rounded-lg text-xs font-bold transition cursor-pointer ${
                    expType === 'income'
                      ? 'bg-emerald-800 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pendapatan (+)
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={expTitle}
                  onChange={(e) => setExpTitle(e.target.value)}
                  placeholder={
                    expType === 'income'
                      ? 'Keterangan (mis: Biaya Pasang Baru)'
                      : 'Keterangan (mis: Bayar Bandwidth)'
                  }
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
                />
                <select
                  value={expCategory}
                  onChange={(e) => setExpCategory(e.target.value)}
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                >
                  {expType === 'income' ? (
                    <>
                      <option value="Pemasangan Baru">Pemasangan Baru</option>
                      <option value="Penjualan Perangkat">Penjualan Perangkat</option>
                      <option value="Voucher / Hotspot">Voucher / Hotspot</option>
                      <option value="Lainnya">Lainnya</option>
                    </>
                  ) : (
                    <>
                      <option value="Bandwidth / ISP">Bandwidth / ISP</option>
                      <option value="Listrik & Sewa">Listrik & Sewa</option>
                      <option value="Perawatan Kabel/Alat">Perawatan Kabel/Alat</option>
                      <option value="Gaji / Operasional">Gaji / Operasional</option>
                      <option value="Lainnya">Lainnya</option>
                    </>
                  )}
                </select>
              </div>

              {expCategory === 'Lainnya' && (
                <input
                  type="text"
                  required
                  value={expCustomCategory}
                  onChange={(e) => setExpCustomCategory(e.target.value)}
                  placeholder="Tulis kriteria/kategori kustom sendiri..."
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-emerald-300 bg-emerald-50/40 text-xs outline-none focus:border-emerald-700"
                />
              )}

              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  required
                  min={1}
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
                  Belum ada catatan pembukuan pendapatan atau pengeluaran.
                </p>
              ) : (
                expenses.map((ex) => {
                  const isIncome = ex.type === 'income';
                  return (
                    <div key={ex.id} className="py-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                              isIncome
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            {isIncome ? 'Pendapatan' : 'Pengeluaran'}
                          </span>
                          <p className="text-sm font-semibold text-slate-900">{ex.title}</p>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {ex.category} · <span className="font-mono">{ex.date}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono tabular-nums text-xs font-bold ${
                            isIncome ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {isIncome ? '+' : '-'}
                          {formatRupiah(ex.amount)}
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
                  );
                })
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
              {/* Supabase Cloud Sync Status */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-900 inline-flex items-center gap-1.5">
                    {cloudSyncStatus === 'offline' ? (
                      <WifiOff className="w-4 h-4 text-amber-600" />
                    ) : cloudSyncStatus === 'error' ? (
                      <AlertTriangle className="w-4 h-4 text-red-600" />
                    ) : cloudSyncStatus === 'syncing' ? (
                      <RefreshCw className="w-4 h-4 text-emerald-700 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                    )}
                    {cloudSyncStatus === 'syncing'
                      ? 'Menyinkronkan ke Supabase...'
                      : cloudSyncStatus === 'offline'
                      ? 'Mode Offline (Menunggu Koneksi)'
                      : cloudSyncStatus === 'error'
                      ? 'Gagal Sinkronisasi Cloud'
                      : 'Terhubung & Tersinkron ke Supabase'}
                  </span>
                  <span className="text-[11px] font-mono text-emerald-800 font-semibold truncate max-w-[160px]">
                    {currentUser.email || `@${currentUser.username}`}
                  </span>
                </div>
                <p className="text-[11px] text-emerald-800 leading-relaxed">
                  Semua pelanggan, tagihan (invoices), riwayat transaksi, dan log aktivitas tersimpan langsung di tabel Supabase sesuai <strong>user_id</strong> akun Anda sehingga otomatis sinkron di HP maupun laptop.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <div className="bg-white rounded-lg border border-emerald-200/80 px-2.5 py-2">
                    <p className="text-[10px] text-slate-500">Pelanggan</p>
                    <p className="text-sm font-bold font-mono text-slate-900">
                      {cloudCounts.customers}
                    </p>
                  </div>
                  <div className="bg-white rounded-lg border border-emerald-200/80 px-2.5 py-2">
                    <p className="text-[10px] text-slate-500">Tagihan Lunas</p>
                    <p className="text-sm font-bold font-mono text-slate-900">
                      {cloudCounts.invoices}
                    </p>
                  </div>
                  <div className="bg-white rounded-lg border border-emerald-200/80 px-2.5 py-2">
                    <p className="text-[10px] text-slate-500">Transaksi</p>
                    <p className="text-sm font-bold font-mono text-slate-900">
                      {cloudCounts.transactions}
                    </p>
                  </div>
                  <div className="bg-white rounded-lg border border-emerald-200/80 px-2.5 py-2">
                    <p className="text-[10px] text-slate-500">Log Aktivitas</p>
                    <p className="text-sm font-bold font-mono text-slate-900">
                      {visibleActivities.length}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-[11px] font-mono text-emerald-800">
                    {lastCloudSyncAt
                      ? `Sinkron terakhir: ${formatDateTimeIndo(lastCloudSyncAt)}`
                      : 'Menunggu sinkronisasi pertama...'}
                  </p>
                  <button
                    type="button"
                    disabled={cloudSyncStatus === 'syncing'}
                    onClick={onSyncCloudNow}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        cloudSyncStatus === 'syncing' ? 'animate-spin' : ''
                      }`}
                    />
                    Sinkronkan Sekarang
                  </button>
                </div>
              </div>

              {/* Activity Timeline (Login history hidden unless Super Admin) */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-emerald-700" />
                    Riwayat Aktivitas @{currentUser.username} ({visibleActivities.length})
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

      {/* MODAL KELOLA AKUN & PERAN (SUPER ADMIN & ADMIN) */}
      {activeModal === 'users' && isAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="min-w-0">
                <h3 className="font-bold text-base text-slate-900 flex items-center gap-2">
                  <Shield className="w-5 h-5 text-emerald-700 shrink-0" />
                  <span className="truncate">
                    {isSuperAdmin
                      ? 'Panel Super Admin: Kelola Akun & Peran'
                      : 'Kelola Tim Teknisi & Kasir'}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isSuperAdmin
                    ? 'Setujui akun Admin/Tim baru, ubah peran, reset akses, nonaktifkan atau hapus akun.'
                    : 'Setujui dan atur akses akun Teknisi & Kasir yang terhubung dengan email Admin Anda.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingUser(null);
                  setConfirmDeleteUserId(null);
                  setActiveModal(null);
                }}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isSuperAdmin && (
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl mb-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setUsersSubTab('accounts')}
                  className={`min-h-[38px] rounded-lg text-xs font-bold transition cursor-pointer ${
                    usersSubTab === 'accounts'
                      ? 'bg-emerald-800 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Daftar Akun ({rbacUsers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setUsersSubTab('login-logs')}
                  className={`min-h-[38px] rounded-lg text-xs font-bold transition cursor-pointer ${
                    usersSubTab === 'login-logs'
                      ? 'bg-emerald-800 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Riwayat Login ({loginAudits.length})
                </button>
              </div>
            )}

            {usersSubTab === 'login-logs' && isSuperAdmin ? (
              <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px] text-emerald-900 flex items-center justify-between gap-2">
                  <span>Riwayat aktivitas login & autentikasi hanya dapat dilihat oleh Super Admin.</span>
                  <button
                    type="button"
                    onClick={() => void loadRbacManagementData()}
                    className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer shrink-0"
                  >
                    Muat Ulang
                  </button>
                </div>

                {auditsLoading ? (
                  <p className="py-10 text-center text-xs text-slate-500">
                    Memuat riwayat aktivitas login...
                  </p>
                ) : loginAudits.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                    Belum ada riwayat login tercatat.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                    {loginAudits.map((log) => (
                      <div key={log.id} className="p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">
                            {log.action}
                          </span>
                          <span className="text-[10px] font-mono text-slate-500 shrink-0">
                            {formatDateTimeIndo(log.timestamp)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 font-mono">
                          {log.email || `@${log.username}`} · {log.displayName}
                        </p>
                        <p className="text-[11px] text-slate-500">{log.detail}</p>
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {log.roles.map((r) => (
                            <span
                              key={r}
                              className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200"
                            >
                              {formatRoleLabel(r)}
                            </span>
                          ))}
                          <span className="text-[10px] font-mono text-slate-400 ml-auto">
                            {log.deviceLabel}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto space-y-3 pr-0.5">
                {/* Filter & Search Bar */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Cari nama, email, peran..."
                      className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs outline-none focus:border-emerald-700"
                    />
                  </div>
                  <select
                    value={userStatusFilter}
                    onChange={(e) => setUserStatusFilter(e.target.value as 'all' | UserStatus)}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                  >
                    <option value="all">Semua Status</option>
                    <option value="pending">Menunggu Persetujuan</option>
                    <option value="approved">Disetujui (Aktif)</option>
                    <option value="disabled">Dinonaktifkan</option>
                    <option value="rejected">Ditolak</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void loadRbacManagementData()}
                    disabled={usersLoading}
                    className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${usersLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                {usersError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs px-3 py-2 rounded-xl flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{usersError}</span>
                  </div>
                )}

                {editingUser && (
                  <form
                    onSubmit={(e) => void handleSaveEditedUser(e)}
                    className="rounded-xl border border-emerald-300 bg-emerald-50/50 p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold text-emerald-950">
                        Edit Profil & Peran: {editingUser.email}
                      </p>
                      <button
                        type="button"
                        onClick={() => setEditingUser(null)}
                        className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Nama Tampilan
                        </label>
                        <input
                          type="text"
                          required
                          value={editUserName}
                          onChange={(e) => setEditUserName(e.target.value)}
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          No. WhatsApp
                        </label>
                        <input
                          type="text"
                          value={editUserWa}
                          onChange={(e) => setEditUserWa(e.target.value)}
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-emerald-700"
                        />
                      </div>
                    </div>

                    {!isSuperAdminUser(editingUser) && (
                      <>
                        <div>
                          <span className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Peran Akun
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {SELECTABLE_ROLE_META.filter((m) => isSuperAdmin || m.id !== 'admin').map(
                              (roleMeta) => {
                                const checked = editUserRoles.includes(roleMeta.id);
                                return (
                                  <label
                                    key={roleMeta.id}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                                      checked
                                        ? 'bg-emerald-800 text-white border-emerald-800'
                                        : 'bg-white text-slate-700 border-slate-200'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        setEditUserRoles((prev) =>
                                          prev.includes(roleMeta.id)
                                            ? prev.length > 1
                                              ? prev.filter((x) => x !== roleMeta.id)
                                              : prev
                                            : [...prev, roleMeta.id]
                                        )
                                      }
                                      className="sr-only"
                                    />
                                    <span>{roleMeta.label}</span>
                                  </label>
                                );
                              }
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Status Akun
                            </label>
                            <select
                              value={editUserStatus}
                              onChange={(e) => setEditUserStatus(e.target.value as UserStatus)}
                              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                            >
                              <option value="pending">Menunggu</option>
                              <option value="approved">Disetujui (Aktif)</option>
                              <option value="disabled">Dinonaktifkan</option>
                              <option value="rejected">Ditolak</option>
                            </select>
                          </div>

                          {isSuperAdmin && !editUserRoles.includes('admin') && (
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                Email Admin Induk
                              </label>
                              <input
                                type="email"
                                list="approved-admins-datalist"
                                value={editUserParentEmail}
                                onChange={(e) => setEditUserParentEmail(e.target.value)}
                                placeholder="admin.induk@gmail.com"
                                className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                              />
                              <datalist id="approved-admins-datalist">
                                {approvedAdminsList.map((adm) => (
                                  <option key={adm.id} value={adm.email}>
                                    {adm.businessName}
                                  </option>
                                ))}
                              </datalist>
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="submit"
                        disabled={busyUserId === editingUser.id}
                        className="min-h-[36px] px-4 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                      >
                        Simpan Perubahan
                      </button>
                    </div>
                  </form>
                )}

                {usersLoading && rbacUsers.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-500">
                    Memuat data akun pengguna...
                  </p>
                ) : filteredRbacUsers.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                    {isSuperAdmin
                      ? 'Belum ada akun terdaftar sesuai filter.'
                      : 'Belum ada Teknisi atau Kasir yang mendaftar dengan email Admin Anda.'}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {filteredRbacUsers.map((u) => {
                      const targetIsSuper = isSuperAdminUser(u);
                      const isSelf = u.id === currentUser.id;
                      const isBusy = busyUserId === u.id;
                      const badges = getUserRoleBadges(u);

                      return (
                        <div
                          key={u.id}
                          className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-sm text-slate-900">
                                  {u.displayName}
                                </span>
                                {badges.map((r) => (
                                  <span
                                    key={r}
                                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                                      r === 'super_admin'
                                        ? 'bg-emerald-800 text-white border-emerald-900'
                                        : r === 'admin'
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        : r === 'teknisi'
                                        ? 'bg-blue-50 text-blue-800 border-blue-200'
                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                    }`}
                                  >
                                    {formatRoleLabel(r)}
                                  </span>
                                ))}
                              </div>
                              <p className="text-xs font-mono text-slate-600 truncate">
                                {u.email || `@${u.username}`}
                                {u.whatsapp ? ` · WA ${u.whatsapp}` : ''}
                              </p>
                              {u.parentAdminEmail && (
                                <p className="text-[11px] text-blue-700 font-medium">
                                  Admin Induk: {u.parentAdminEmail}
                                </p>
                              )}
                            </div>

                            <span
                              className={`self-start text-[11px] font-bold px-2.5 py-1 rounded-lg border shrink-0 ${
                                u.status === 'approved'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : u.status === 'pending'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : u.status === 'disabled'
                                  ? 'bg-slate-100 text-slate-700 border-slate-300'
                                  : 'bg-red-50 text-red-700 border-red-200'
                              }`}
                            >
                              {u.status === 'approved'
                                ? 'Disetujui'
                                : u.status === 'pending'
                                ? 'Menunggu'
                                : u.status === 'disabled'
                                ? 'Dinonaktifkan'
                                : 'Ditolak'}
                            </span>
                          </div>

                          {!targetIsSuper && !isSelf && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                              {u.status !== 'approved' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleApproveTargetUser(u)}
                                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Setujui
                                </button>
                              )}
                              {u.status === 'pending' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleRejectTargetUser(u)}
                                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-700 border border-red-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <UserX className="w-3.5 h-3.5" />
                                  Tolak
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openEditTargetUser(u)}
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-slate-800 border border-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Edit Peran
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleDisableUser(u)}
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-slate-700 border border-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                {u.status === 'disabled' ? (
                                  <>
                                    <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                                    Aktifkan
                                  </>
                                ) : (
                                  <>
                                    <Ban className="w-3.5 h-3.5 text-amber-700" />
                                    Nonaktifkan
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleResetUserAccess(u, false)}
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 border border-amber-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ShieldAlert className="w-3.5 h-3.5" />
                                Reset Akses
                              </button>
                              {u.email && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleSendPasswordReset(u)}
                                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 disabled:opacity-50 text-blue-800 border border-blue-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Mail className="w-3.5 h-3.5" />
                                  Reset Sandi
                                </button>
                              )}

                              {confirmDeleteUserId === u.id ? (
                                <div className="inline-flex items-center gap-1 ml-auto">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleDeleteTargetUser(u)}
                                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer"
                                  >
                                    Ya, Hapus
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUserId(null)}
                                    className="min-h-[32px] px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
                                  >
                                    Batal
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteUserId(u.id)}
                                  className="min-h-[32px] px-2.5 py-1 rounded-lg text-red-600 hover:bg-red-50 border border-transparent hover:border-red-200 text-[11px] font-semibold inline-flex items-center gap-1 ml-auto cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Hapus
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL HAPUS DATA AKUN DI CLOUD */}
      {activeModal === 'delete-account' && onDeleteAllAccountData && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-red-200 max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-red-700">
                <Trash2 className="w-5 h-5" />
                <h3 className="font-bold text-base">Hapus Data Akun di Cloud</h3>
              </div>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => setActiveModal(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 text-xs text-red-900 space-y-1.5">
              <p className="font-bold">Peringatan: Tindakan Ini Permanen</p>
              <p className="leading-relaxed">
                Seluruh data cloud Supabase milik akun ini (pelanggan, tagihan, transaksi,
                pembukuan, konfigurasi router MikroTik, perangkat OLT, dan riwayat aktivitas) akan
                dihapus secara otomatis dan permanen.
              </p>
            </div>

            <form onSubmit={(e) => void handleConfirmDeleteAccountData(e)} className="space-y-3">
              {deleteAccountError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                  {deleteAccountError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ketik <span className="font-mono font-bold text-red-700">HAPUS</span> untuk
                  konfirmasi penghapusan data cloud:
                </label>
                <input
                  type="text"
                  required
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="Ketik HAPUS"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-red-300 text-sm font-mono uppercase outline-none focus:border-red-600"
                />
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={deletingAccount}
                  onClick={() => setActiveModal(null)}
                  className="flex-1 min-h-[42px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'HAPUS'}
                  className="flex-1 min-h-[42px] rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {deletingAccount ? 'Menghapus Cloud...' : 'Hapus Semua Data Cloud'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

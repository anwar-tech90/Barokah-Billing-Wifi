import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Cloud,
  CreditCard,
  Download,
  Edit3,
  FileText,
  KeyRound,
  LogOut,
  Mail,
  MessageCircle,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  ApprovedAdminSummary,
  AuthUser,
  BusinessProfile,
  CloudSyncStatus,
  ExtraBankAccount,
  LoginAuditEntry,
  ReceiptSettings,
  SelectableRole,
  StaffRoleTag,
  SubscriptionSettings,
  UserStatus,
} from '../types/billing';
import {
  clearLocalReceiptSettings,
  createDefaultReceiptSettings,
  normalizeExtraBankAccounts,
  normalizeReceiptPrefix,
  RECEIPT_ACCENT_PRESETS,
  sanitizeAccentColor,
} from '../utils/officialReceipt';
import {
  approveRbacUser,
  createStaffAccountOnServer,
  DEFAULT_SUBSCRIPTION_SETTINGS_CLIENT,
  deleteQrisFromSupabaseStorage,
  deleteRbacUser,
  type DeviceSyncStatusResponse,
  ensureServerApiToken,
  fetchApprovedAdmins,
  fetchDeviceSyncStatus,
  fetchPublicSubscriptionSettings,
  fetchRbacUsers,
  fetchSuperAdminLoginActivities,
  isCloudImageUrl,
  loadReceiptSettingsWithDiagnostics,
  mirrorRbacDirectoryToSuperAdmin,
  QRIS_STORAGE_BUCKET,
  rejectRbacUser,
  resetRbacUserAccess,
  saveSubscriptionSettingsToCloud,
  sendSupabasePasswordReset,
  triggerManualDeviceSync,
  updateRbacUser,
  updateSupabaseAccount,
  updateUserSubscriptionOnServer,
  uploadQrisToSupabaseStorage,
} from '../services/supabaseCloud';
import { AppLogo } from './AppLogo';
import {
  DEFAULT_PAYMENT_METHOD_LABELS,
  formatDateTimeIndo,
  formatRupiah,
} from '../utils/billing';
import {
  formatRoleLabel,
  formatStaffRoleTagLabel,
  getDisplayStaffTags,
  getUserRoleBadges,
  isAdminUser,
  isLoginActivityEntry,
  isSuperAdminUser,
  SELECTABLE_ROLE_META,
  STAFF_ROLE_TAG_META,
} from '../utils/rbac';

export type AccountModalType =
  | null
  | 'profile'
  | 'receipt'
  | 'whatsapp'
  | 'credentials'
  | 'users'
  | 'cloud'
  | 'delete-account';

interface AccountViewProps {
  currentUser: AuthUser;
  authToken: string;
  profile: BusinessProfile;
  receiptSettings?: ReceiptSettings;
  onSaveReceiptSettings?: (
    next: ReceiptSettings
  ) => Promise<{
    savedToSupabase: boolean;
    tableMissing?: boolean;
    missingColumn?: string;
    errorCode?: string;
    error?: string;
    reloadError?: string;
    reloaded?: ReceiptSettings | null;
  }>;
  activities: ActivityLogEntry[];
  cloudSyncStatus: CloudSyncStatus;
  cloudSyncError?: string;
  lastCloudSyncAt: string | null;
  cloudCounts: {
    customers: number;
    invoices: number;
    transactions: number;
    activities: number;
  };
  onSyncCloudNow: () => void;
  onUpdateProfile: (
    next: BusinessProfile
  ) => Promise<{ ok: boolean; error?: string; profile?: BusinessProfile }> | void;
  onAccountProfileUpdated: (displayName: string, username: string) => void;
  onShowToast: (text: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
  onExportFullBackup?: (opts?: { includePppoePassword?: boolean }) => Promise<void> | void;
  onDeleteAllAccountData?: () => Promise<void>;
  onLogout: () => void;
  initialModal?: AccountModalType;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_COMPACT_QRIS_BYTES = 150 * 1024;

function normalizeCompactQrisDataUrl(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const match = trimmed.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return '';
  const mime = match[1].toLowerCase() === 'jpg' ? 'jpeg' : match[1].toLowerCase();
  const cleanB64 = match[2].replace(/\s+/g, '');
  if (!cleanB64) return '';
  const padding = cleanB64.endsWith('==') ? 2 : cleanB64.endsWith('=') ? 1 : 0;
  const bytes = Math.max(0, Math.floor((cleanB64.length * 3) / 4) - padding);
  if (bytes <= 0 || bytes > MAX_COMPACT_QRIS_BYTES) return '';
  return `data:image/${mime};base64,${cleanB64}`;
}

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

async function processQrisImageBlob(
  file: File
): Promise<{ blob: Blob; contentType: string }> {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('Format QRIS harus PNG, JPG, atau WEBP.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Ukuran file gambar maksimal 5 MB.');
  }
  return await new Promise<{ blob: Blob; contentType: string }>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxSide = 900;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Gagal memproses gambar QRIS.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const targetType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob) {
              reject(new Error('Gagal mengonversi gambar QRIS untuk upload cloud.'));
              return;
            }
            resolve({ blob, contentType: targetType });
          },
          targetType,
          0.92
        );
      } catch {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Gagal mengonversi gambar QRIS.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('File gambar QRIS tidak valid.'));
    };
    img.src = objectUrl;
  });
}

export function AccountView({
  currentUser,
  authToken,
  profile,
  receiptSettings,
  onSaveReceiptSettings,
  activities,
  cloudSyncStatus,
  cloudSyncError,
  lastCloudSyncAt,
  cloudCounts,
  onSyncCloudNow,
  onUpdateProfile,
  onAccountProfileUpdated,
  onShowToast,
  onExportFullBackup,
  onDeleteAllAccountData,
  onLogout,
  initialModal = null,
}: AccountViewProps) {
  const [activeModal, setActiveModal] = useState<AccountModalType>(initialModal);
  const [backupIncludePassword, setBackupIncludePassword] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [deviceSyncStatus, setDeviceSyncStatus] = useState<DeviceSyncStatusResponse | null>(null);
  const [deviceSyncLoading, setDeviceSyncLoading] = useState(false);
  const [deviceSyncRunning, setDeviceSyncRunning] = useState(false);
  const [deviceSyncCooldownSec, setDeviceSyncCooldownSec] = useState(0);
  const [deviceSyncError, setDeviceSyncError] = useState('');

  const isSuperAdmin = isSuperAdminUser(currentUser);
  const isAdmin = isAdminUser(currentUser);

  const visibleActivities = isSuperAdmin
    ? activities
    : activities.filter((act) => !isLoginActivityEntry(act));

  // RBAC User Management State (Super Admin & Admin)
  const [rbacUsers, setRbacUsers] = useState<AuthUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | UserStatus>('all');
  const [usersSubTab, setUsersSubTab] = useState<'accounts' | 'subscription' | 'login-logs'>('accounts');
  const [subSettings, setSubSettings] = useState<SubscriptionSettings>(
    DEFAULT_SUBSCRIPTION_SETTINGS_CLIENT
  );
  const [subSettingsLoading, setSubSettingsLoading] = useState(false);
  const [subSettingsSaving, setSubSettingsSaving] = useState(false);
  const [subSettingsSource, setSubSettingsSource] = useState<'supabase' | 'server' | 'default'>('default');
  const [subSettingsNotice, setSubSettingsNotice] = useState('');
  const [loginAudits, setLoginAudits] = useState<LoginAuditEntry[]>([]);
  const [auditsLoading, setAuditsLoading] = useState(false);
  const [approvedAdminsList, setApprovedAdminsList] = useState<ApprovedAdminSummary[]>([]);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [editingUser, setEditingUser] = useState<AuthUser | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserWa, setEditUserWa] = useState('');
  const [editUserRoles, setEditUserRoles] = useState<SelectableRole[]>(['teknisi']);
  const [editUserStaffTags, setEditUserStaffTags] = useState<StaffRoleTag[]>(['kasir']);
  const [editUserArea, setEditUserArea] = useState('');
  const [editUserFee, setEditUserFee] = useState('');
  const [editUserFeeType, setEditUserFeeType] = useState<'fixed' | 'percent'>('fixed');
  const [editUserStatus, setEditUserStatus] = useState<UserStatus>('approved');
  const [editUserParentEmail, setEditUserParentEmail] = useState('');
  const [editUserError, setEditUserError] = useState('');

  // Create Staff Form State (Kelola Petugas)
  const [createStaffOpen, setCreateStaffOpen] = useState(false);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [newStaffPassword, setNewStaffPassword] = useState('');
  const [newStaffWa, setNewStaffWa] = useState('');
  const [newStaffTags, setNewStaffTags] = useState<StaffRoleTag[]>(['kasir']);
  const [newStaffArea, setNewStaffArea] = useState('');
  const [newStaffFee, setNewStaffFee] = useState('');
  const [newStaffFeeType, setNewStaffFeeType] = useState<'fixed' | 'percent'>('fixed');
  const [newStaffActive, setNewStaffActive] = useState(true);
  const [newStaffParentEmail, setNewStaffParentEmail] = useState('');
  const [newStaffSaving, setNewStaffSaving] = useState(false);
  const [newStaffError, setNewStaffError] = useState('');
  const [newStaffNotice, setNewStaffNotice] = useState('');

  // Profile & branding form (isolated local draft so Realtime/refresh never reverts edits)
  const [formProfile, setFormProfile] = useState<BusinessProfile>(profile);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaveError, setProfileSaveError] = useState('');
  const [logoUploading, setLogoUploading] = useState(false);
  const [qrisUploading, setQrisUploading] = useState(false);
  const [qrisUploadError, setQrisUploadError] = useState('');
  const [qrisCloudStatus, setQrisCloudStatus] = useState('');
  const activeModalRef = useRef<AccountModalType>(initialModal);
  activeModalRef.current = activeModal;
  const profileDirtyRef = useRef(false);
  const extraBanksModifiedRef = useRef(false);

  const patchFormProfile = useCallback(
    (updater: (prev: BusinessProfile) => BusinessProfile) => {
      profileDirtyRef.current = true;
      setProfileSaveError('');
      setFormProfile(updater);
    },
    []
  );

  // Official receipt settings form
  const [formReceipt, setFormReceipt] = useState<ReceiptSettings>(() =>
    receiptSettings || createDefaultReceiptSettings(profile)
  );
  const [receiptLogoUploading, setReceiptLogoUploading] = useState(false);
  const [signatureUploading, setSignatureUploading] = useState(false);
  const [receiptSaving, setReceiptSaving] = useState(false);
  const [receiptRefreshing, setReceiptRefreshing] = useState(false);
  const [receiptDiagError, setReceiptDiagError] = useState('');
  const [receiptSyncNote, setReceiptSyncNote] = useState('');

  // Multi-bank optional accounts (stored in receipt_settings.extra_banks)
  const [formExtraBanks, setFormExtraBanks] = useState<ExtraBankAccount[]>([]);
  const [extraBanksError, setExtraBanksError] = useState('');
  const [extraBanksSaving, setExtraBanksSaving] = useState(false);
  const [extraBanksModified, setExtraBanksModified] = useState(false);
  extraBanksModifiedRef.current = extraBanksModified;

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

  const loadRbacManagementData = useCallback(
    async (opts?: { forceMirror?: boolean; throwMirrorError?: boolean }) => {
      if (!isAdmin) return;
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      if (!activeToken) return;
      setUsersLoading(true);
      setUsersError('');
      try {
        const users = await fetchRbacUsers(activeToken);
        setRbacUsers(users);
        if (isSuperAdmin) {
          try {
            await mirrorRbacDirectoryToSuperAdmin(users, {
              force: opts?.forceMirror,
              throwOnError: opts?.throwMirrorError,
            });
          } catch (mirrorErr) {
            if (opts?.throwMirrorError) {
              throw mirrorErr;
            }
          }
          void fetchApprovedAdmins(activeToken).then(setApprovedAdminsList);
          setSubSettingsLoading(true);
          void fetchPublicSubscriptionSettings()
            .then(({ settings, source }) => {
              setSubSettings(settings);
              setSubSettingsSource(source);
            })
            .catch(() => {})
            .finally(() => setSubSettingsLoading(false));
          setAuditsLoading(true);
          void fetchSuperAdminLoginActivities(activeToken)
            .then(setLoginAudits)
            .catch(() => {})
            .finally(() => setAuditsLoading(false));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat daftar akun pengguna.';
        setUsersError(msg);
        if (opts?.throwMirrorError) {
          throw err;
        }
      } finally {
        setUsersLoading(false);
      }
    },
    [authToken, isAdmin, isSuperAdmin]
  );

  const clampCooldownSec = (raw: unknown, maxSec = 60): number => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0 || n > maxSec) return 0;
    return Math.ceil(n);
  };

  const formatManualSyncCooldownLabel = (rawSec: number): string => {
    const safeSec = clampCooldownSec(rawSec, 60);
    return safeSec > 0 ? `Tunggu ${safeSec} detik` : 'Sinkron Manual';
  };

  const loadDeviceSyncStatusOnce = useCallback(async () => {
    if (!isAdmin) return;
    const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
    if (!activeToken) return;
    setDeviceSyncLoading(true);
    setDeviceSyncError('');
    try {
      const status = await fetchDeviceSyncStatus(activeToken);
      setDeviceSyncStatus(status);
      setDeviceSyncCooldownSec(clampCooldownSec(status.cooldownRemainingSec, 60));
    } catch (err) {
      setDeviceSyncCooldownSec(0);
      setDeviceSyncError(
        err instanceof Error ? err.message : 'Gagal memuat status sinkronisasi perangkat.'
      );
    } finally {
      setDeviceSyncLoading(false);
    }
  }, [authToken, isAdmin]);

  const handleManualDeviceSync = async () => {
    if (!isAdmin || deviceSyncRunning || deviceSyncCooldownSec > 0) return;
    setDeviceSyncRunning(true);
    setDeviceSyncError('');
    try {
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      if (!activeToken) throw new Error('Sesi tidak valid. Silakan login ulang.');
      const res = await triggerManualDeviceSync(activeToken);
      if (!res.ok) {
        const nextCd =
          res.status === 'cooldown'
            ? clampCooldownSec(res.cooldownRemainingSec, 60)
            : res.status === 'error'
            ? clampCooldownSec(res.cooldownRemainingSec ?? 3, 5)
            : 0;
        setDeviceSyncCooldownSec(nextCd);
        const msg = res.error || 'Sinkronisasi perangkat gagal.';
        setDeviceSyncError(msg);
        onShowToast(msg, res.status === 'cooldown' || res.status === 'in_flight' ? 'warning' : 'error');
        return;
      }
      const nextSummary = res.summary || { synced: 0, skipped: 0, conflict: 0, errors: 0 };
      const isSyncError = res.status === 'error';
      const nextCd = isSyncError
        ? clampCooldownSec(res.cooldownRemainingSec ?? 3, 5)
        : clampCooldownSec(res.cooldownRemainingSec ?? res.cooldownSeconds ?? 25, 60);
      setDeviceSyncStatus((prev) => ({
        ok: true,
        configured: true,
        minIntervalMinutes: prev?.minIntervalMinutes ?? 5,
        cooldownSeconds: clampCooldownSec(res.cooldownSeconds ?? 25, 60) || 25,
        cooldownRemainingSec: nextCd,
        inFlight: false,
        lastSyncAt: res.lastSyncAt || new Date().toISOString(),
        lastStatus: res.status as DeviceSyncStatusResponse['lastStatus'],
        lastSummary: nextSummary,
        lastError: res.error || null,
      }));
      setDeviceSyncCooldownSec(nextCd);
      if (res.error) setDeviceSyncError(res.error);
      onShowToast(
        isSyncError && res.error
          ? res.error
          : `Perangkat: ${nextSummary.synced} disinkron, ${nextSummary.skipped} dilewati, ${nextSummary.conflict} konflik`,
        isSyncError ? 'error' : nextSummary.conflict > 0 || nextSummary.errors > 0 ? 'warning' : 'success'
      );
    } catch (err) {
      setDeviceSyncCooldownSec(3);
      const msg = err instanceof Error ? err.message : 'Gagal menjalankan sinkronisasi perangkat.';
      setDeviceSyncError(msg);
      onShowToast(msg, 'error');
    } finally {
      setDeviceSyncRunning(false);
    }
  };

  useEffect(() => {
    if (activeModal === 'users') {
      void loadRbacManagementData();
    } else if (activeModal === 'cloud' && isAdmin) {
      void loadDeviceSyncStatusOnce();
    }
  }, [activeModal, isAdmin, loadDeviceSyncStatusOnce, loadRbacManagementData]);

  // Countdown lokal khusus selama cooldown aktif (berhenti otomatis di 0; tanpa polling server).
  useEffect(() => {
    if (deviceSyncCooldownSec <= 0) return;
    if (!Number.isFinite(deviceSyncCooldownSec) || deviceSyncCooldownSec > 60) {
      setDeviceSyncCooldownSec(0);
      return;
    }
    const timer = window.setTimeout(() => {
      setDeviceSyncCooldownSec((sec) => (sec > 0 ? sec - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [deviceSyncCooldownSec]);

  const handleApproveTargetUser = async (target: AuthUser) => {
    setBusyUserId(target.id);
    try {
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      await approveRbacUser(activeToken, target.id);
      await loadRbacManagementData({ forceMirror: true });
      onShowToast(`Akun ${target.displayName} (${target.email}) disetujui`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menyetujui akun', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSaveSubscriptionSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubSettingsSaving(true);
    setSubSettingsNotice('');
    try {
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      if (!activeToken) throw new Error('Sesi tidak valid. Silakan muat ulang halaman.');
      const res = await saveSubscriptionSettingsToCloud(activeToken, {
        ...subSettings,
        monthlyPrice: Math.max(0, Math.round(Number(subSettings.monthlyPrice) || 0)),
        yearlyPrice: Math.max(0, Math.round(Number(subSettings.yearlyPrice) || 0)),
        freeTrialDays: subSettings.freeTrialPermanent
          ? 0
          : Math.max(1, Math.min(3650, Math.round(Number(subSettings.freeTrialDays) || 30))),
        paymentWaNumber: (subSettings.paymentWaNumber || profile.adminWa || '').trim(),
      });
      setSubSettings(res.settings);
      setSubSettingsSource(res.savedToSupabase ? 'supabase' : 'server');
      if (res.supabaseNotice) {
        setSubSettingsNotice(res.supabaseNotice);
      } else {
        setSubSettingsNotice('Pengaturan harga & registrasi gratis berhasil disinkronkan ke Supabase.');
      }
      onShowToast('Pengaturan langganan berhasil disimpan');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan langganan.';
      setSubSettingsNotice(msg);
      onShowToast(msg, 'error');
    } finally {
      setSubSettingsSaving(false);
    }
  };

  const handleQuickSubscriptionUpdate = async (
    target: AuthUser,
    action: 'extend_30d' | 'extend_1y' | 'set_free_permanent'
  ) => {
    setBusyUserId(target.id);
    try {
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      const updated = await updateUserSubscriptionOnServer(activeToken, target.id, action);
      setRbacUsers((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      await loadRbacManagementData({ forceMirror: true });
      const label =
        action === 'extend_30d'
          ? '+30 hari (Bulanan)'
          : action === 'extend_1y'
          ? '+1 tahun (Tahunan)'
          : 'Gratis Permanen';
      onShowToast(`Langganan ${target.displayName} diperbarui: ${label}`);
    } catch (err) {
      onShowToast(
        err instanceof Error ? err.message : 'Gagal memperbarui langganan Admin',
        'error'
      );
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRejectTargetUser = async (target: AuthUser) => {
    setBusyUserId(target.id);
    try {
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      await rejectRbacUser(activeToken, target.id);
      await loadRbacManagementData({ forceMirror: true });
      onShowToast(`Akun ${target.displayName} ditolak`, 'warning');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menolak akun', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleDisableUser = async (target: AuthUser) => {
    setBusyUserId(target.id);
    try {
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      const nextStatus: UserStatus = target.status === 'disabled' ? 'approved' : 'disabled';
      await updateRbacUser(activeToken, target.id, { status: nextStatus });
      await loadRbacManagementData({ forceMirror: true });
      onShowToast(
        nextStatus === 'disabled'
          ? `Akun ${target.email} dinonaktifkan`
          : `Akun ${target.email} diaktifkan kembali`
      );
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal mengubah status akun', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleResetUserAccess = async (target: AuthUser, requireReapproval: boolean) => {
    setBusyUserId(target.id);
    try {
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      await resetRbacUserAccess(activeToken, target.id, requireReapproval);
      await loadRbacManagementData({ forceMirror: true });
      onShowToast(
        requireReapproval
          ? `Akses ${target.email} direset (wajib disetujui ulang)`
          : `Sesi akses ${target.email} berhasil direset`,
        'info'
      );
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
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      await deleteRbacUser(activeToken, target.id);
      const remainingUsers = rbacUsers.filter((u) => u.id !== target.id);
      setRbacUsers(remainingUsers);
      setConfirmDeleteUserId(null);
      await loadRbacManagementData({ forceMirror: true });
      onShowToast(`Akun ${target.email || target.displayName} dihapus permanen`, 'info');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menghapus akun', 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const resetCreateStaffForm = () => {
    setNewStaffName('');
    setNewStaffEmail('');
    setNewStaffPassword('');
    setNewStaffWa('');
    setNewStaffTags(['kasir']);
    setNewStaffArea('');
    setNewStaffFee('');
    setNewStaffFeeType('fixed');
    setNewStaffActive(true);
    setNewStaffParentEmail('');
    setNewStaffError('');
  };

  const handleCreateStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newStaffName.trim();
    const cleanEmail = newStaffEmail.trim().toLowerCase();
    const cleanPassword = newStaffPassword;
    if (!cleanName) {
      setNewStaffError('Nama lengkap petugas wajib diisi.');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setNewStaffError('Masukkan alamat email login yang valid.');
      return;
    }
    if (cleanPassword && cleanPassword.length < 6) {
      setNewStaffError('Password sementara minimal 6 karakter (atau kosongkan untuk undangan email).');
      return;
    }
    if (newStaffTags.length === 0) {
      setNewStaffError('Pilih minimal satu peran petugas (Kasir, Penagih, atau Teknisi).');
      return;
    }
    const parsedFee = newStaffFee.trim() === '' ? 0 : Number(newStaffFee);
    if (!Number.isFinite(parsedFee) || parsedFee < 0) {
      setNewStaffError('Nominal fee penagihan harus berupa angka 0 atau lebih.');
      return;
    }
    if (newStaffFeeType === 'percent' && parsedFee > 100) {
      setNewStaffError('Persentase fee penagihan maksimal 100%.');
      return;
    }

    setNewStaffError('');
    setNewStaffNotice('');
    setNewStaffSaving(true);
    try {
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      if (!activeToken) {
        throw new Error('Sesi admin tidak valid. Silakan muat ulang atau login kembali.');
      }
      const res = await createStaffAccountOnServer(activeToken, {
        displayName: cleanName,
        email: cleanEmail,
        password: cleanPassword || undefined,
        whatsapp: newStaffWa.trim() || undefined,
        staffTags: newStaffTags,
        assignedArea: newStaffArea.trim() || undefined,
        collectionFee: parsedFee,
        collectionFeeType: newStaffFeeType,
        active: newStaffActive,
        parentAdminEmail: isSuperAdmin && newStaffParentEmail.trim()
          ? newStaffParentEmail.trim().toLowerCase()
          : undefined,
      });

      setRbacUsers((prev) => {
        const withoutDup = prev.filter((u) => u.id !== res.user.id);
        return [res.user, ...withoutDup];
      });
      await loadRbacManagementData({ forceMirror: true });
      resetCreateStaffForm();
      setCreateStaffOpen(false);
      setNewStaffNotice(res.message);
      onShowToast(res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat akun petugas.';
      setNewStaffError(msg);
      onShowToast(msg, 'error');
    } finally {
      setNewStaffSaving(false);
    }
  };

  const openEditTargetUser = (target: AuthUser) => {
    const selectable = target.roles.filter(
      (r): r is SelectableRole => r === 'admin' || r === 'teknisi' || r === 'kasir'
    );
    const staffTags = getDisplayStaffTags(target);
    setCreateStaffOpen(false);
    setNewStaffError('');
    setEditingUser(target);
    setEditUserName(target.displayName);
    setEditUserWa(target.whatsapp || '');
    setEditUserRoles(selectable.length > 0 ? Array.from(new Set(selectable)) : ['teknisi']);
    setEditUserStaffTags(staffTags.length > 0 ? staffTags : ['kasir']);
    setEditUserArea(target.assignedArea || '');
    setEditUserFee(
      typeof target.collectionFee === 'number' && target.collectionFee > 0
        ? String(target.collectionFee)
        : ''
    );
    setEditUserFeeType(target.collectionFeeType === 'percent' ? 'percent' : 'fixed');
    setEditUserStatus(target.status);
    setEditUserParentEmail(target.parentAdminEmail || '');
    setEditUserError('');
  };

  const handleSaveEditedUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    const targetIsSuper = isSuperAdminUser(editingUser);
    const targetIsAdmin = editingUser.roles.includes('admin');
    const editingStaffAccount = !targetIsSuper && !(isSuperAdmin && targetIsAdmin);

    const cleanRoles = Array.from(new Set(editUserRoles));
    const cleanStaffTags = Array.from(new Set(editUserStaffTags));

    if (editingStaffAccount && cleanStaffTags.length === 0) {
      setEditUserError('Pilih minimal satu peran petugas (Kasir, Penagih, atau Teknisi).');
      return;
    }
    if (!targetIsSuper && !editingStaffAccount && cleanRoles.length === 0) {
      setEditUserError('Pilih minimal satu peran untuk akun ini.');
      return;
    }

    const parsedFee = editUserFee.trim() === '' ? 0 : Number(editUserFee);
    if (editingStaffAccount) {
      if (!Number.isFinite(parsedFee) || parsedFee < 0) {
        setEditUserError('Nominal fee penagihan harus berupa angka 0 atau lebih.');
        return;
      }
      if (editUserFeeType === 'percent' && parsedFee > 100) {
        setEditUserError('Persentase fee penagihan maksimal 100%.');
        return;
      }
    }

    const mappedRoles: SelectableRole[] = editingStaffAccount
      ? Array.from(
          new Set(
            cleanStaffTags.map((tag) =>
              tag === 'teknisi' ? ('teknisi' as SelectableRole) : ('kasir' as SelectableRole)
            )
          )
        )
      : cleanRoles;

    setEditUserError('');
    setBusyUserId(editingUser.id);
    try {
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      if (!activeToken) {
        throw new Error('Sesi admin tidak valid. Silakan muat ulang atau login kembali.');
      }
      const updatedUser = await updateRbacUser(activeToken, editingUser.id, {
        displayName: editUserName.trim(),
        whatsapp: editUserWa.trim(),
        roles: targetIsSuper ? undefined : mappedRoles,
        staffTags: editingStaffAccount ? cleanStaffTags : undefined,
        assignedArea: editingStaffAccount ? editUserArea.trim() : undefined,
        collectionFee: editingStaffAccount ? parsedFee : undefined,
        collectionFeeType: editingStaffAccount ? editUserFeeType : undefined,
        status: targetIsSuper ? undefined : editUserStatus,
        parentAdminEmail:
          isSuperAdmin && !targetIsSuper && !targetIsAdmin
            ? editUserParentEmail.trim()
            : undefined,
      });

      setRbacUsers((prev) =>
        prev.map((u) => (u.id === updatedUser.id ? { ...u, ...updatedUser } : u))
      );

      await loadRbacManagementData({ forceMirror: true, throwMirrorError: true });

      setEditingUser(null);
      setEditUserError('');
      onShowToast(`Profil & peran ${updatedUser.email || editingUser.email} disimpan permanen`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan perubahan akun';
      setEditUserError(msg);
      onShowToast(msg, 'error');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRefreshReceiptFromSupabase = useCallback(
    async (opts?: { silent?: boolean }) => {
      const ownerId = currentUser.workspaceId || currentUser.id;
      if (!ownerId) return;
      setReceiptRefreshing(true);
      setReceiptDiagError('');
      try {
        const res = await loadReceiptSettingsWithDiagnostics(ownerId);
        if (res.status === 'ok') {
          const fresh = res.settings;
          const isEditingProfileModal =
            activeModalRef.current === 'profile' && Boolean(opts?.silent);
          const skipDraftOverwrite = isEditingProfileModal && profileDirtyRef.current;

          if (!skipDraftOverwrite) {
            setFormReceipt((prev) => ({
              ...prev,
              ...fresh,
              // When silently refreshing inside the profile modal, preserve unedited profile identity fields
              ...(isEditingProfileModal
                ? {
                    businessName: prev.businessName,
                    whatsapp: prev.whatsapp,
                    logoUrl: prev.logoUrl,
                    footerNote: prev.footerNote,
                  }
                : {}),
              qrisUrl: fresh.qrisUrl !== undefined ? fresh.qrisUrl : prev.qrisUrl,
              qrisPath: fresh.qrisPath !== undefined ? fresh.qrisPath : prev.qrisPath,
              ...(fresh.extraBanks !== undefined ? { extraBanks: fresh.extraBanks } : {}),
            }));
          }

          if (res.extraBanksMissing) {
            setExtraBanksError(
              'Kolom extra_banks belum terbaca pada baris receipt_settings Supabase. Data lokal tetap dipertahankan.'
            );
          } else if (fresh.extraBanks !== undefined) {
            setExtraBanksError('');
            if (!opts?.silent || !extraBanksModifiedRef.current) {
              setFormExtraBanks(normalizeExtraBankAccounts(fresh.extraBanks));
              if (!opts?.silent) {
                extraBanksModifiedRef.current = false;
                setExtraBanksModified(false);
              }
            }
          }

          if (fresh.qrisUrl !== undefined && !skipDraftOverwrite) {
            setFormProfile((prev) =>
              prev.qrisUrl === (fresh.qrisUrl || '')
                ? prev
                : { ...prev, qrisUrl: fresh.qrisUrl || '' }
            );
          }
          // Do NOT call onUpdateProfile silently while the profile modal is open,
          // to prevent stale-closure snapshots from reverting fields being edited.
          setQrisUploadError('');
          setReceiptSyncNote('Data terbaru berhasil dimuat dari Supabase.');
          if (!opts?.silent) {
            onShowToast('Data receipt_settings terbaru dimuat dari Supabase');
          }
          return;
        }
        if (res.status === 'empty') {
          const emptyWsKey = String(currentUser.workspaceId || currentUser.id || '').trim();
          if (emptyWsKey) {
            clearLocalReceiptSettings(emptyWsKey);
          }
          if (!opts?.silent || (!profileDirtyRef.current && !extraBanksModifiedRef.current)) {
            setFormReceipt(createDefaultReceiptSettings(null));
            setFormExtraBanks([]);
            setFormProfile((prev) => {
              const keepExisting =
                prev.qrisUrl &&
                (isCloudImageUrl(prev.qrisUrl) || Boolean(normalizeCompactQrisDataUrl(prev.qrisUrl)));
              return keepExisting ? prev : { ...prev, qrisUrl: '' };
            });
            extraBanksModifiedRef.current = false;
            setExtraBanksModified(false);
          }
          setReceiptDiagError('');
          setReceiptSyncNote(
            'Terhubung ke Supabase, belum ada pengaturan usaha/kuitansi untuk akun ini.'
          );
          if (!opts?.silent) {
            onShowToast(
              'Tabel terhubung, belum ada baris receipt_settings untuk akun ini.',
              'info'
            );
          }
          return;
        }
        setReceiptDiagError(res.error);
        setExtraBanksError(res.error);
        setReceiptSyncNote('');
        if (!opts?.silent) {
          onShowToast(res.error, 'error');
        }
      } finally {
        setReceiptRefreshing(false);
      }
    },
    [currentUser.id, currentUser.workspaceId, onShowToast]
  );

  const handleAddExtraBankRow = () => {
    profileDirtyRef.current = true;
    extraBanksModifiedRef.current = true;
    setExtraBanksModified(true);
    setExtraBanksError('');
    setProfileSaveError('');
    setFormExtraBanks((prev) => [
      ...prev,
      {
        id: `bank-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        bank_name: '',
        account_number: '',
        account_holder: formProfile.bankAccountHolder || '',
        note: '',
      },
    ]);
  };

  const handleUpdateExtraBankRow = (
    index: number,
    field: keyof Omit<ExtraBankAccount, 'id'>,
    value: string
  ) => {
    profileDirtyRef.current = true;
    extraBanksModifiedRef.current = true;
    setExtraBanksModified(true);
    setExtraBanksError('');
    setProfileSaveError('');
    setFormExtraBanks((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row))
    );
  };

  const handleRemoveExtraBankRow = (index: number) => {
    profileDirtyRef.current = true;
    extraBanksModifiedRef.current = true;
    setExtraBanksModified(true);
    setExtraBanksError('');
    setProfileSaveError('');
    setFormExtraBanks((prev) => prev.filter((_, idx) => idx !== index));
  };

  const closeProfileModal = () => {
    if (profileSaving || extraBanksSaving) return;
    profileDirtyRef.current = false;
    extraBanksModifiedRef.current = false;
    setProfileSaveError('');
    setActiveModal(null);
  };

  const openProfileModal = () => {
    setQrisUploadError('');
    setQrisCloudStatus('');
    setReceiptDiagError('');
    setReceiptSyncNote('');
    setExtraBanksError('');
    setProfileSaveError('');
    profileDirtyRef.current = false;
    extraBanksModifiedRef.current = false;
    setExtraBanksModified(false);
    setFormReceipt(receiptSettings || createDefaultReceiptSettings(profile));
    setFormExtraBanks(normalizeExtraBankAccounts(receiptSettings?.extraBanks || []));
    setFormProfile({
      ...profile,
      logoUrl: profile.logoUrl || '',
      paymentMethodLabels: {
        bri: profile.paymentMethodLabels?.bri || DEFAULT_PAYMENT_METHOD_LABELS.bri,
        dana: profile.paymentMethodLabels?.dana || DEFAULT_PAYMENT_METHOD_LABELS.dana,
        tunai: profile.paymentMethodLabels?.tunai || DEFAULT_PAYMENT_METHOD_LABELS.tunai,
      },
    });
    activeModalRef.current = 'profile';
    setActiveModal('profile');
    void handleRefreshReceiptFromSupabase({ silent: true });
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoUploading(true);
    try {
      const dataUrl = await processLogoImageFile(file);
      patchFormProfile((prev) => ({ ...prev, logoUrl: dataUrl }));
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
    setQrisUploadError('');
    setQrisCloudStatus('');
    try {
      const ownerId = currentUser.workspaceId || currentUser.id;
      const { blob, contentType } = await processQrisImageBlob(file);
      const prevPath = formReceipt.qrisPath || receiptSettings?.qrisPath || '';

      const uploadRes = await uploadQrisToSupabaseStorage(
        ownerId,
        blob,
        contentType,
        prevPath
      );

      if (!uploadRes.ok) {
        setQrisUploadError(uploadRes.error);
        onShowToast(uploadRes.error, 'error');
        return;
      }

      const nextReceipt: ReceiptSettings = {
        ...formReceipt,
        ...(receiptSettings || createDefaultReceiptSettings(profile)),
        qrisUrl: uploadRes.url,
        qrisPath: uploadRes.path,
        updatedAt: new Date().toISOString(),
      };

      let finalUrl = uploadRes.url;
      let finalPath = uploadRes.path;

      if (onSaveReceiptSettings) {
        const saveRes = await onSaveReceiptSettings(nextReceipt);
        if (!saveRes.savedToSupabase) {
          const msg =
            saveRes.error ||
            'QRIS terupload ke Storage, namun gagal disimpan ke tabel receipt_settings Supabase.';
          setQrisUploadError(msg);
          setReceiptDiagError(msg);
          onShowToast(msg, 'error');
          return;
        }
        if (saveRes.reloaded?.qrisUrl) {
          finalUrl = saveRes.reloaded.qrisUrl;
          finalPath = saveRes.reloaded.qrisPath || finalPath;
        }
        if (saveRes.reloadError) {
          setReceiptDiagError(saveRes.reloadError);
        }
      }

      // Reload directly from database so state matches persisted cloud record across devices
      const dbFreshRes = await loadReceiptSettingsWithDiagnostics(ownerId);
      if (dbFreshRes.status === 'ok' && dbFreshRes.settings.qrisUrl) {
        finalUrl = dbFreshRes.settings.qrisUrl;
        finalPath = dbFreshRes.settings.qrisPath || finalPath;
        setReceiptDiagError('');
        setReceiptSyncNote('Data terbaru berhasil dimuat dari Supabase.');
      } else if (dbFreshRes.status === 'error') {
        setReceiptDiagError(dbFreshRes.error);
      }

      setFormProfile((prev) => ({
        ...prev,
        qrisUrl: finalUrl,
      }));
      setFormReceipt((prev) => ({
        ...prev,
        qrisUrl: finalUrl,
        qrisPath: finalPath,
      }));
      const qrisProfileRes = await onUpdateProfile({
        ...profile,
        ...formProfile,
        qrisUrl: finalUrl,
      });
      if (qrisProfileRes && !qrisProfileRes.ok) {
        const msg = qrisProfileRes.error || 'Gagal menyimpan URL QRIS ke profil usaha Supabase.';
        setQrisUploadError(msg);
        onShowToast(msg, 'error');
        return;
      }

      setQrisCloudStatus(
        uploadRes.isSigned
          ? `Tersimpan di cloud (${QRIS_STORAGE_BUCKET}, signed URL).`
          : `Tersimpan di cloud (${QRIS_STORAGE_BUCKET}).`
      );
      onShowToast(
        'QRIS berhasil diupload ke cloud & disinkronkan ke semua perangkat!',
        'success'
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal mengupload gambar QRIS ke cloud.';
      setQrisUploadError(msg);
      onShowToast(msg, 'error');
    } finally {
      setQrisUploading(false);
    }
  };

  const handleRemoveCloudQris = async () => {
    setQrisUploading(true);
    setQrisUploadError('');
    setQrisCloudStatus('');
    try {
      const prevPath = formReceipt.qrisPath || receiptSettings?.qrisPath || '';
      const clearedReceipt: ReceiptSettings = {
        ...(receiptSettings || createDefaultReceiptSettings(profile)),
        ...formReceipt,
        qrisUrl: '',
        qrisPath: '',
        updatedAt: new Date().toISOString(),
      };
      if (onSaveReceiptSettings) {
        const res = await onSaveReceiptSettings(clearedReceipt);
        if (!res.savedToSupabase && (res.tableMissing || res.missingColumn || res.error)) {
          const msg = res.error || 'Gagal menghapus URL QRIS dari database Supabase.';
          setQrisUploadError(msg);
          onShowToast(msg, 'error');
          return;
        }
      }
      if (prevPath) {
        await deleteQrisFromSupabaseStorage(prevPath);
      }
      setFormProfile((prev) => ({ ...prev, qrisUrl: '' }));
      setFormReceipt((prev) => ({ ...prev, qrisUrl: '', qrisPath: '' }));
      const removeRes = await onUpdateProfile({
        ...profile,
        ...formProfile,
        qrisUrl: '',
      });
      if (removeRes && !removeRes.ok) {
        const msg = removeRes.error || 'Gagal menghapus URL QRIS dari profil usaha Supabase.';
        setQrisUploadError(msg);
        onShowToast(msg, 'error');
        return;
      }
      setQrisCloudStatus('QRIS dihapus dari cloud.');
      onShowToast('QRIS berhasil dihapus dari cloud', 'info');
    } finally {
      setQrisUploading(false);
    }
  };

  const openReceiptSettingsModal = () => {
    setQrisUploadError('');
    setQrisCloudStatus('');
    setReceiptDiagError('');
    setReceiptSyncNote('');
    setFormReceipt(
      receiptSettings
        ? {
            ...receiptSettings,
            qrisUrl: receiptSettings.qrisUrl || profile.qrisUrl || '',
          }
        : createDefaultReceiptSettings(profile)
    );
    setActiveModal('receipt');
    void handleRefreshReceiptFromSupabase({ silent: true });
  };

  const handleReceiptLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReceiptLogoUploading(true);
    try {
      const dataUrl = await resizeImageFileToDataUrl(file, 320, 'logo kuitansi');
      setFormReceipt((prev) => ({ ...prev, logoUrl: dataUrl }));
      onShowToast('Preview logo kuitansi siap disimpan');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal membaca logo', 'error');
    } finally {
      setReceiptLogoUploading(false);
    }
  };

  const handleSignatureFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSignatureUploading(true);
    try {
      const dataUrl = await resizeImageFileToDataUrl(file, 420, 'tanda tangan/stempel');
      setFormReceipt((prev) => ({ ...prev, signatureUrl: dataUrl }));
      onShowToast('Preview tanda tangan / stempel siap disimpan');
    } catch (err) {
      onShowToast(
        err instanceof Error ? err.message : 'Gagal membaca gambar tanda tangan',
        'error'
      );
    } finally {
      setSignatureUploading(false);
    }
  };

  const handleSaveReceiptSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned: ReceiptSettings = {
      ...formReceipt,
      businessName: formReceipt.businessName.trim() || profile.businessName.trim(),
      tagline: formReceipt.tagline.trim(),
      accentColor: sanitizeAccentColor(formReceipt.accentColor),
      address: formReceipt.address.trim(),
      whatsapp: formReceipt.whatsapp.trim(),
      email: formReceipt.email.trim(),
      receiptPrefix: normalizeReceiptPrefix(formReceipt.receiptPrefix),
      signerName: formReceipt.signerName.trim(),
      footerNote: formReceipt.footerNote.trim(),
      updatedAt: new Date().toISOString(),
    };

    setReceiptSaving(true);
    setReceiptDiagError('');
    try {
      if (onSaveReceiptSettings) {
        const result = await onSaveReceiptSettings(cleaned);
        if (result.savedToSupabase) {
          if (result.reloaded) {
            setFormReceipt(result.reloaded);
            if (result.reloaded.qrisUrl !== undefined) {
              setFormProfile((prev) => ({
                ...prev,
                qrisUrl: result.reloaded?.qrisUrl || '',
              }));
            }
          }
          if (result.reloadError) {
            setReceiptDiagError(result.reloadError);
            onShowToast(
              `Pengaturan tersimpan, namun reload gagal: ${result.reloadError}`,
              'warning'
            );
            return;
          }
          setReceiptSyncNote('Pengaturan tersimpan dan dimuat ulang dari Supabase.');
          onShowToast('Pengaturan kuitansi resmi disimpan & dimuat ulang dari Supabase');
        } else if (result.reloaded === null) {
          const errMsg =
            result.error || 'Gagal menyimpan pengaturan kuitansi ke Supabase.';
          setReceiptDiagError(errMsg);
          setQrisUploadError(errMsg);
          onShowToast(errMsg, 'error');
          return;
        } else if (result.error) {
          setReceiptDiagError(result.error);
          onShowToast(
            `Tersimpan lokal (Supabase: ${result.error})`,
            'warning'
          );
        } else {
          onShowToast('Pengaturan kuitansi disimpan di perangkat');
        }
      }
      setActiveModal(null);
    } finally {
      setReceiptSaving(false);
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

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (profileSaving || extraBanksSaving) return;
    setProfileSaveError('');
    setExtraBanksError('');
    setReceiptDiagError('');

    const rawQrisCandidate = (formProfile.qrisUrl || '').trim();
    const compactQrisDataUrl = normalizeCompactQrisDataUrl(rawQrisCandidate);
    const safeQrisUrl =
      rawQrisCandidate && isCloudImageUrl(rawQrisCandidate)
        ? rawQrisCandidate
        : compactQrisDataUrl
        ? compactQrisDataUrl
        : rawQrisCandidate && /^data:/i.test(rawQrisCandidate)
        ? ''
        : rawQrisCandidate;
    if (
      rawQrisCandidate &&
      !isCloudImageUrl(rawQrisCandidate) &&
      !compactQrisDataUrl &&
      /^data:/i.test(rawQrisCandidate)
    ) {
      const msg =
        'Ukuran gambar QRIS data URI melebihi 150 KB atau format tidak didukung. Gunakan JPG/PNG/WEBP <= 150 KB atau upload ulang ke Cloud Storage.';
      setQrisUploadError(msg);
      setProfileSaveError(msg);
      onShowToast(msg, 'warning');
      return;
    }

    // Validate optional multi-bank rows
    const nonBlankRows = formExtraBanks.filter(
      (r) =>
        r.bank_name.trim() ||
        r.account_number.trim() ||
        r.account_holder.trim() ||
        (r.note || '').trim()
    );
    const incompleteRowIndex = nonBlankRows.findIndex(
      (r) => !r.bank_name.trim() || !r.account_number.trim()
    );
    if (incompleteRowIndex !== -1) {
      const msg = `Rekening opsional #${
        incompleteRowIndex + 1
      } belum lengkap: isi minimal Nama Bank / E-Wallet dan Nomor Rekening / No. HP (atau hapus baris).`;
      setExtraBanksError(msg);
      setProfileSaveError(msg);
      onShowToast(msg, 'warning');
      return;
    }
    const cleanExtraBanks = normalizeExtraBankAccounts(nonBlankRows);

    const nextProfile: BusinessProfile = {
      ...profile,
      ...formProfile,
      businessName: formProfile.businessName.trim(),
      waBrandName: formProfile.waBrandName.trim(),
      adminWa: formProfile.adminWa.trim(),
      logoUrl: (formProfile.logoUrl || '').trim(),
      qrisUrl: safeQrisUrl,
      bankName: (formProfile.bankName ?? '').trim(),
      bankAccountNumber: (formProfile.bankAccountNumber ?? '').trim(),
      bankAccountHolder: (formProfile.bankAccountHolder ?? '').trim(),
      bankInfo: (formProfile.bankInfo ?? '').trim(),
      receiptFooter: (formProfile.receiptFooter ?? '').trim(),
      dueStartDay: profile.dueStartDay ?? 1,
      dueDay: profile.dueDay,
      toleranceDays: profile.toleranceDays,
      autoIsolirEnabled: profile.autoIsolirEnabled,
      paymentMethodLabels: {
        bri:
          formProfile.paymentMethodLabels?.bri?.trim() || DEFAULT_PAYMENT_METHOD_LABELS.bri,
        dana:
          formProfile.paymentMethodLabels?.dana?.trim() || DEFAULT_PAYMENT_METHOD_LABELS.dana,
        tunai:
          formProfile.paymentMethodLabels?.tunai?.trim() || DEFAULT_PAYMENT_METHOD_LABELS.tunai,
      },
    };

    setProfileSaving(true);
    setExtraBanksSaving(true);
    try {
      // 1. Always persist synced payload (nama usaha, WA, logo, footer, qris, extra_banks) to receipt_settings Supabase
      let savedReceiptConfirmed: ReceiptSettings | null = null;
      if (onSaveReceiptSettings) {
        const nextReceipt: ReceiptSettings = {
          ...(receiptSettings || createDefaultReceiptSettings(profile)),
          ...formReceipt,
          businessName: nextProfile.businessName,
          whatsapp: nextProfile.adminWa,
          logoUrl: nextProfile.logoUrl || '',
          footerNote: nextProfile.receiptFooter,
          qrisUrl: safeQrisUrl || formReceipt.qrisUrl || receiptSettings?.qrisUrl || '',
          extraBanks: cleanExtraBanks,
          updatedAt: new Date().toISOString(),
        };
        const saveRes = await onSaveReceiptSettings(nextReceipt);
        if (!saveRes.savedToSupabase) {
          const msg =
            saveRes.error ||
            'Gagal menyimpan pengaturan usaha ke tabel receipt_settings Supabase.';
          console.error('Supabase receipt_settings save failed:', saveRes);
          setExtraBanksError(saveRes.missingColumn === 'extra_banks' ? msg : '');
          setReceiptDiagError(msg);
          setProfileSaveError(msg);
          onShowToast(msg, 'error');
          return;
        }
        if (saveRes.reloadError) {
          setReceiptDiagError(saveRes.reloadError);
          setProfileSaveError(
            `Tersimpan, namun gagal memuat ulang dari Supabase: ${saveRes.reloadError}`
          );
          onShowToast(
            `Tersimpan, namun gagal reload dari Supabase: ${saveRes.reloadError}`,
            'warning'
          );
          return;
        }
        if (saveRes.reloaded) {
          savedReceiptConfirmed = saveRes.reloaded;
        }
      }

      // 2. Always persist complete BusinessProfile (nama usaha, WA brand, bank, metode bayar, dll.) to Supabase Auth workspace_meta + server mirror
      const profileRes = await onUpdateProfile(nextProfile);
      if (profileRes && !profileRes.ok) {
        const msg =
          profileRes.error || 'Gagal menyimpan profil usaha ke Cloud Supabase.';
        console.error('Supabase profile save failed:', msg);
        setProfileSaveError(msg);
        onShowToast(msg, 'error');
        return;
      }

      // Update local draft from confirmed server responses only after both writes succeed
      if (savedReceiptConfirmed) {
        setFormReceipt(savedReceiptConfirmed);
        setFormExtraBanks(normalizeExtraBankAccounts(savedReceiptConfirmed.extraBanks || []));
      }
      if (profileRes && profileRes.profile) {
        setFormProfile(profileRes.profile);
      }
      profileDirtyRef.current = false;
      extraBanksModifiedRef.current = false;
      setExtraBanksModified(false);
      setProfileSaveError('');
      setActiveModal(null);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan pengaturan usaha ke Supabase.';
      console.error('handleSaveProfile error:', err);
      setProfileSaveError(msg);
      onShowToast(msg, 'error');
    } finally {
      setProfileSaving(false);
      setExtraBanksSaving(false);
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

  const dueStartDay = profile.dueStartDay ?? 1;
  const logoSrc = profile.logoUrl || '';
  const roleBadges = getUserRoleBadges(currentUser);
  const pendingUsersCount = rbacUsers.filter((u) => u.status === 'pending').length;

  const cloudStatusLabel =
    cloudSyncStatus === 'syncing'
      ? 'Menyinkronkan...'
      : cloudSyncStatus === 'offline'
      ? 'Offline'
      : cloudSyncStatus === 'error'
      ? 'Gagal Sinkron'
      : 'Cloud Sinkron';

  const menuItems = [
    ...(isAdmin
      ? [
          {
            title: isSuperAdmin
              ? 'Kelola Semua Akun & Peran (Super Admin)'
              : 'Kelola Petugas',
            subtitle: isSuperAdmin
              ? 'Setujui akun, tambah petugas, atur langganan & masa aktif Admin'
              : 'Tambah & atur Kasir, Penagih, Teknisi, wilayah & fee',
            icon: Users,
            iconBg: 'bg-emerald-50 text-emerald-800 border-emerald-200',
            onClick: () => {
              setUsersSubTab('accounts');
              setActiveModal('users');
            },
            badge: pendingUsersCount,
            statusTag: '',
          },
          ...(isSuperAdmin
            ? [
                {
                  title: 'Menu Langganan & Harga Admin',
                  subtitle: 'Biaya bulanan/tahunan & izin registrasi gratis',
                  icon: CreditCard,
                  iconBg: 'bg-blue-50 text-blue-800 border-blue-200',
                  onClick: () => {
                    setUsersSubTab('subscription');
                    setActiveModal('users');
                  },
                  badge: 0,
                  statusTag: '',
                },
              ]
            : []),
        ]
      : []),
    {
      title: 'Cloud Supabase & Riwayat Aktivitas',
      subtitle: `${cloudCounts.customers} pelanggan · ${visibleActivities.length} log`,
      icon: Cloud,
      iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      onClick: () => setActiveModal('cloud'),
      badge: 0,
      statusTag: cloudStatusLabel,
    },
    {
      title: 'Ubah Profil & Password Akun',
      subtitle: 'Nama tampilan, username & sandi akun',
      icon: KeyRound,
      iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      onClick: openCredentialsModal,
      badge: 0,
      statusTag: '',
    },
    ...(isAdmin
      ? [
          {
            title: 'Profil Usaha, Logo, Bank & QRIS',
            subtitle:
              profile.businessName || profile.adminWa
                ? `${profile.businessName || 'Belum diatur'} · WA ${profile.adminWa || '-'}`
                : 'Belum diatur (klik untuk mengisi profil usaha)',
            icon: FileText,
            iconBg: 'bg-amber-50 text-amber-600 border-amber-200',
            onClick: openProfileModal,
            badge: 0,
            statusTag: '',
          },
          {
            title: 'Pengaturan Kuitansi Resmi',
            subtitle: `Kop, prefix ${receiptSettings?.receiptPrefix || 'KWT'}, tanda tangan & stempel`,
            icon: FileText,
            iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            onClick: openReceiptSettingsModal,
            badge: 0,
            statusTag: '',
          },
        ]
      : []),
    {
      title: 'WhatsApp',
      subtitle: 'Template pengingat & kuitansi wa.me',
      icon: MessageCircle,
      iconBg: 'bg-green-50 text-green-600 border-green-200',
      onClick: () => setActiveModal('whatsapp'),
      badge: 0,
      statusTag: '',
    },
    ...(onDeleteAllAccountData
      ? [
          {
            title: 'Hapus Data Akun (Cloud)',
            subtitle: 'Hapus permanen seluruh data cloud akun ini',
            icon: Trash2,
            iconBg: 'bg-red-50 text-red-700 border-red-200',
            onClick: () => {
              setDeleteConfirmText('');
              setDeleteAccountError('');
              setActiveModal('delete-account');
            },
            badge: 0,
            statusTag: '',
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
    <div className="space-y-2.5 sm:space-y-3">
      {/* PROFILE CARD */}
      <section className="bg-white rounded-xl p-3 sm:p-4 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <AppLogo
            src={logoSrc}
            alt={`Logo ${profile.businessName || 'Usaha'}`}
            allowEmptyPlaceholder
            placeholderText={profile.businessName ? profile.businessName.slice(0, 2) : ''}
            className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl border border-slate-200 bg-slate-50 p-1 overflow-hidden flex items-center justify-center shrink-0"
            imgClassName="w-full h-full object-contain rounded-lg"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                {currentUser.displayName}
              </h2>
              {roleBadges.map((r) => (
                <span
                  key={r}
                  className={`text-[10px] sm:text-xs font-semibold px-1.5 py-0.5 rounded-md border ${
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
            <p className="text-[11px] sm:text-xs text-slate-600 font-mono truncate">
              {currentUser.email || `@${currentUser.username}`} · Sinkron Supabase
            </p>
            {!isAdmin && currentUser.parentAdminEmail && (
              <p className="text-[11px] font-semibold text-blue-700 truncate">
                Admin Induk: {currentUser.parentAdminEmail}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold text-emerald-700 mt-0.5">
              {profile.adminWa ? (
                <>
                  <span>WA Admin: {profile.adminWa}</span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                </>
              ) : (
                <>
                  <span className="text-slate-400 font-normal italic">WA Admin belum diatur</span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                </>
              )}
              <span>
                Periode Tgl {dueStartDay}–{profile.dueDay}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onLogout}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Keluar
          </button>
        </div>
      </section>

      {/* SECTION USAHA & PENGATURAN */}
      <section className="space-y-1.5">
        <h3 className="text-xs sm:text-sm font-bold theme-accent-text px-1">
          Akun, Usaha &amp; Pengaturan
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {menuItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.title}
                type="button"
                onClick={item.onClick}
                className="bg-white hover:bg-emerald-50/40 rounded-xl px-3 py-2.5 sm:p-3 border border-slate-200 flex items-center justify-between gap-2.5 text-left transition cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${item.iconBg}`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-bold text-xs sm:text-sm text-slate-900 truncate">
                        {item.title}
                      </p>
                      {item.badge > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold font-mono">
                          {item.badge}
                        </span>
                      )}
                      {item.statusTag && (
                        <span
                          className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold ${
                            cloudSyncStatus === 'error'
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : cloudSyncStatus === 'offline'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          }`}
                        >
                          {item.statusTag}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">{item.subtitle}</p>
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

      {/* MODAL PROFIL USAHA, LOGO, BANK & QRIS (TERPADU) */}
      {activeModal === 'profile' && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-slate-900">
                Profil Usaha, Logo, Bank & QRIS
              </h3>
              <button
                type="button"
                disabled={profileSaving || extraBanksSaving}
                onClick={closeProfileModal}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-3.5">
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-3">
                <AppLogo
                  src={formProfile.logoUrl}
                  alt="Preview Logo"
                  allowEmptyPlaceholder
                  placeholderText={formProfile.businessName ? formProfile.businessName.slice(0, 2) : ''}
                  className="w-12 h-12 rounded-lg border border-slate-200 bg-white p-0.5 overflow-hidden flex items-center justify-center shrink-0"
                  imgClassName="w-full h-full object-contain rounded-md"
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
                      patchFormProfile((prev) => ({ ...prev, logoUrl: '' }))
                    }
                    className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Hapus Logo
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
                  onChange={(e) => {
                    const value = e.target.value;
                    patchFormProfile((prev) => ({ ...prev, businessName: value }));
                  }}
                  placeholder="Contoh: Nama Usaha WiFi Anda"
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
                  onChange={(e) => {
                    const value = e.target.value;
                    patchFormProfile((prev) => ({ ...prev, waBrandName: value }));
                  }}
                  placeholder="Contoh: Nama Brand untuk WhatsApp"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nomor WA Admin
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="tel"
                    value={formProfile.adminWa}
                    onChange={(e) => {
                      const value = e.target.value;
                      patchFormProfile((prev) => ({ ...prev, adminWa: value }));
                    }}
                    placeholder="08xxxxxxxxxx"
                    className="w-full min-h-[42px] pl-10 pr-3 py-2 rounded-xl border border-slate-200 text-sm font-mono outline-none focus:border-emerald-700"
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
                    value={formProfile.bankName ?? ''}
                    onChange={(e) => {
                      const value = e.target.value;
                      patchFormProfile((prev) => ({ ...prev, bankName: value }));
                    }}
                    placeholder="Nama Bank"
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
                    onChange={(e) => {
                      const value = e.target.value;
                      patchFormProfile((prev) => ({ ...prev, bankAccountNumber: value }));
                    }}
                    placeholder="Contoh: 1234567890"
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
                  onChange={(e) => {
                    const value = e.target.value;
                    patchFormProfile((prev) => ({ ...prev, bankAccountHolder: value }));
                  }}
                  placeholder="Contoh: Nama Pemilik Rekening"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              {/* Rekening / Pembayaran Opsional (Multi-Bank) */}
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-800">
                      Rekening / Pembayaran Opsional (Multi-Bank)
                    </p>
                    <p className="text-[10.5px] text-slate-500">
                      Tersimpan ke kolom extra_banks pada tabel receipt_settings Supabase.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddExtraBankRow}
                    className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Rekening / Metode</span>
                  </button>
                </div>

                {formExtraBanks.length === 0 ? (
                  <p className="text-[11px] text-slate-500 italic py-1">
                    Belum ada rekening tambahan. Rekening utama di atas tetap selalu tampil.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {formExtraBanks.map((bank, idx) => (
                      <div
                        key={bank.id || `extra-bank-${idx}`}
                        className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-700">
                            Rekening Tambahan #{idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveExtraBankRow(idx)}
                            className="min-h-[28px] px-2 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Hapus</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={bank.bank_name}
                            onChange={(e) =>
                              handleUpdateExtraBankRow(idx, 'bank_name', e.target.value)
                            }
                            placeholder="Nama Bank / E-Wallet (cth: DANA, BCA)"
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs outline-none focus:border-emerald-700"
                          />
                          <input
                            type="text"
                            value={bank.account_number}
                            onChange={(e) =>
                              handleUpdateExtraBankRow(idx, 'account_number', e.target.value)
                            }
                            placeholder="Nomor Rekening / No. HP"
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-emerald-700"
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={bank.account_holder}
                            onChange={(e) =>
                              handleUpdateExtraBankRow(idx, 'account_holder', e.target.value)
                            }
                            placeholder="Atas Nama (a.n.)"
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs outline-none focus:border-emerald-700"
                          />
                          <input
                            type="text"
                            value={bank.note || ''}
                            onChange={(e) =>
                              handleUpdateExtraBankRow(idx, 'note', e.target.value)
                            }
                            placeholder="Catatan opsional (cth: bebas biaya admin)"
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs outline-none focus:border-emerald-700"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {extraBanksError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-[11px] text-red-800 font-medium break-words">
                    {extraBanksError}
                  </div>
                )}
              </div>
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                <div className="flex items-center gap-3">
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
                    <label
                      className={`min-h-[34px] px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                        qrisUploading ? 'opacity-60 pointer-events-none' : ''
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{qrisUploading ? 'Mengupload ke Cloud...' : 'Upload QRIS Cloud'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        disabled={qrisUploading}
                        onChange={(e) => void handleQrisFileChange(e)}
                        className="sr-only"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={receiptRefreshing || qrisUploading}
                      onClick={() => void handleRefreshReceiptFromSupabase()}
                      className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${receiptRefreshing ? 'animate-spin' : ''}`}
                      />
                      <span>{receiptRefreshing ? 'Memuat...' : 'Refresh'}</span>
                    </button>
                    {formProfile.qrisUrl && (
                      <button
                        type="button"
                        disabled={qrisUploading}
                        onClick={() => void handleRemoveCloudQris()}
                        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-red-50 border border-slate-200 text-red-600 text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        Hapus QRIS
                      </button>
                    )}
                  </div>
                </div>
                {qrisCloudStatus && !qrisUploadError && (
                  <p className="text-[11px] font-semibold text-emerald-700">{qrisCloudStatus}</p>
                )}
                {receiptSyncNote && !receiptDiagError && !qrisUploadError && (
                  <p className="text-[10.5px] text-slate-600">{receiptSyncNote}</p>
                )}
                {(qrisUploadError || receiptDiagError) && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-[11px] text-red-800 font-medium break-words">
                    {qrisUploadError || receiptDiagError}
                  </div>
                )}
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
                    onChange={(e) => {
                      const value = e.target.value;
                      patchFormProfile((prev) => ({
                        ...prev,
                        paymentMethodLabels: {
                          bri: value,
                          dana:
                            prev.paymentMethodLabels?.dana ??
                            DEFAULT_PAYMENT_METHOD_LABELS.dana,
                          tunai:
                            prev.paymentMethodLabels?.tunai ??
                            DEFAULT_PAYMENT_METHOD_LABELS.tunai,
                        },
                      }));
                    }}
                    placeholder="Transfer Bank"
                    className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                  />
                  <input
                    type="text"
                    value={
                      formProfile.paymentMethodLabels?.dana ??
                      DEFAULT_PAYMENT_METHOD_LABELS.dana
                    }
                    onChange={(e) => {
                      const value = e.target.value;
                      patchFormProfile((prev) => ({
                        ...prev,
                        paymentMethodLabels: {
                          bri:
                            prev.paymentMethodLabels?.bri ??
                            DEFAULT_PAYMENT_METHOD_LABELS.bri,
                          dana: value,
                          tunai:
                            prev.paymentMethodLabels?.tunai ??
                            DEFAULT_PAYMENT_METHOD_LABELS.tunai,
                        },
                      }));
                    }}
                    placeholder="Transfer Dana"
                    className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                  />
                  <input
                    type="text"
                    value={
                      formProfile.paymentMethodLabels?.tunai ??
                      DEFAULT_PAYMENT_METHOD_LABELS.tunai
                    }
                    onChange={(e) => {
                      const value = e.target.value;
                      patchFormProfile((prev) => ({
                        ...prev,
                        paymentMethodLabels: {
                          bri:
                            prev.paymentMethodLabels?.bri ??
                            DEFAULT_PAYMENT_METHOD_LABELS.bri,
                          dana:
                            prev.paymentMethodLabels?.dana ??
                            DEFAULT_PAYMENT_METHOD_LABELS.dana,
                          tunai: value,
                        },
                      }));
                    }}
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
                  onChange={(e) => {
                    const value = e.target.value;
                    patchFormProfile((prev) => ({ ...prev, bankInfo: value }));
                  }}
                  placeholder="Contoh: Transfer Bank / E-Wallet / Tunai"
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
                  onChange={(e) => {
                    const value = e.target.value;
                    patchFormProfile((prev) => ({ ...prev, receiptFooter: value }));
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              {profileSaveError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800 font-medium break-words">
                  {profileSaveError}
                </div>
              )}
              <button
                type="submit"
                disabled={profileSaving || extraBanksSaving || qrisUploading || logoUploading}
                className="w-full min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {profileSaving || extraBanksSaving
                  ? 'Menyimpan ke Supabase...'
                  : 'Simpan Pengaturan'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PENGATURAN KUITANSI RESMI */}
      {isAdmin && activeModal === 'receipt' && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveModal(null);
          }}
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl p-5 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <h3 className="font-bold text-base text-slate-900">
                  Pengaturan Kuitansi Resmi
                </h3>
                <p className="text-[11px] text-slate-500">
                  Kop, kontak, tanda tangan/stempel, dan tampilan kuitansi JPG
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={receiptRefreshing}
                  onClick={() => void handleRefreshReceiptFromSupabase()}
                  title="Muat ulang data terbaru dari Supabase"
                  className="min-h-[36px] px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${receiptRefreshing ? 'animate-spin' : ''}`}
                  />
                  <span className="hidden sm:inline">
                    {receiptRefreshing ? 'Memuat...' : 'Refresh'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModal(null)}
                  aria-label="Tutup pengaturan kuitansi"
                  className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {receiptDiagError && (
              <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800 font-medium flex items-start justify-between gap-2">
                <span className="break-words">Error Supabase: {receiptDiagError}</span>
                <button
                  type="button"
                  disabled={receiptRefreshing}
                  onClick={() => void handleRefreshReceiptFromSupabase()}
                  className="shrink-0 underline font-bold text-red-900 cursor-pointer disabled:opacity-60"
                >
                  Coba Lagi
                </button>
              </div>
            )}
            {!receiptDiagError && receiptSyncNote && (
              <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] text-emerald-800 font-medium flex items-center justify-between gap-2">
                <span>{receiptSyncNote}</span>
                <button
                  type="button"
                  disabled={receiptRefreshing}
                  onClick={() => void handleRefreshReceiptFromSupabase()}
                  className="shrink-0 underline font-bold text-emerald-900 cursor-pointer disabled:opacity-60"
                >
                  Refresh
                </button>
              </div>
            )}

            <form onSubmit={(e) => void handleSaveReceiptSettings(e)} className="space-y-4">
              {/* 1. Identitas & Kop */}
              <div className="space-y-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                <p className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  1. Identitas &amp; Kop Kuitansi
                </p>

                <div className="flex items-center gap-3">
                  <div className="w-16 h-16 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden p-1 shrink-0">
                    {formReceipt.logoUrl ? (
                      <img
                        src={formReceipt.logoUrl}
                        alt="Logo Kuitansi"
                        className="w-full h-full object-contain"
                      />
                    ) : formReceipt.businessName ? (
                      <span className="text-sm font-extrabold text-slate-400">
                        {formReceipt.businessName.slice(0, 2).toUpperCase()}
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-slate-300">Logo</span>
                    )}
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="min-h-[34px] px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          <span>{receiptLogoUploading ? 'Memproses...' : 'Upload Logo'}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) => void handleReceiptLogoFileChange(e)}
                            className="sr-only"
                          />
                        </label>
                        {formReceipt.logoUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setFormReceipt((prev) => ({ ...prev, logoUrl: '' }))
                            }
                            className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-red-50 border border-slate-200 text-red-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Hapus
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setFormReceipt((prev) => ({
                              ...prev,
                              logoUrl: profile.logoUrl || '',
                            }))
                          }
                          className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Pakai Logo Usaha
                        </button>
                      </div>
                      <p className="text-[10.5px] text-slate-500">
                        Jika kosong, kuitansi otomatis menampilkan inisial usaha.
                      </p>
                    </div>
                  </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Usaha di Kop
                  </label>
                  <input
                    type="text"
                    value={formReceipt.businessName}
                    onChange={(e) =>
                      setFormReceipt((prev) => ({ ...prev, businessName: e.target.value }))
                    }
                    placeholder="Contoh: Nama Usaha Anda"
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-sm outline-none focus:border-emerald-700"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tagline Singkat (opsional)
                  </label>
                  <input
                    type="text"
                    value={formReceipt.tagline}
                    onChange={(e) =>
                      setFormReceipt((prev) => ({ ...prev, tagline: e.target.value }))
                    }
                    placeholder="Layanan Internet Cepat & Stabil"
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-sm outline-none focus:border-emerald-700"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Warna Aksen Kuitansi
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {RECEIPT_ACCENT_PRESETS.map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() =>
                          setFormReceipt((prev) => ({ ...prev, accentColor: preset.value }))
                        }
                        className={`min-h-[30px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                          formReceipt.accentColor.toLowerCase() === preset.value
                            ? 'border-slate-900 bg-white shadow-xs text-slate-900'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full shrink-0 border border-black/10"
                          style={{ backgroundColor: preset.value }}
                        />
                        {preset.label}
                      </button>
                    ))}
                    <input
                      type="color"
                      aria-label="Pilih warna aksen kuitansi"
                      value={sanitizeAccentColor(formReceipt.accentColor)}
                      onChange={(e) =>
                        setFormReceipt((prev) => ({ ...prev, accentColor: e.target.value }))
                      }
                      className="w-8 h-8 rounded-lg border border-slate-200 bg-white cursor-pointer p-0.5"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Kontak Resmi */}
              <div className="space-y-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                <p className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  2. Kontak Resmi &amp; Penomoran
                </p>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Alamat Lengkap Usaha
                  </label>
                  <textarea
                    rows={2}
                    value={formReceipt.address}
                    onChange={(e) =>
                      setFormReceipt((prev) => ({ ...prev, address: e.target.value }))
                    }
                    placeholder="Jl. Contoh No. 12, Desa/Kelurahan, Kecamatan, Kota"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm outline-none focus:border-emerald-700"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nomor WhatsApp / CS
                    </label>
                    <input
                      type="tel"
                      value={formReceipt.whatsapp}
                      onChange={(e) =>
                        setFormReceipt((prev) => ({ ...prev, whatsapp: e.target.value }))
                      }
                      placeholder="08xxxxxxxxxx"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-sm font-mono outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Email Resmi (opsional)
                    </label>
                    <input
                      type="email"
                      value={formReceipt.email}
                      onChange={(e) =>
                        setFormReceipt((prev) => ({ ...prev, email: e.target.value }))
                      }
                      placeholder="email@domainanda.com"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-sm outline-none focus:border-emerald-700"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Prefix Nomor Kuitansi
                  </label>
                  <input
                    type="text"
                    maxLength={12}
                    value={formReceipt.receiptPrefix}
                    onChange={(e) =>
                      setFormReceipt((prev) => ({
                        ...prev,
                        receiptPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''),
                      }))
                    }
                    placeholder="KWT"
                    className="w-full sm:w-44 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-sm font-mono uppercase outline-none focus:border-emerald-700"
                  />
                  <p className="text-[10.5px] text-slate-500 mt-1">
                    Contoh format: {normalizeReceiptPrefix(formReceipt.receiptPrefix)}-202612-BRK001
                  </p>
                </div>
              </div>

              {/* 3. Otorisasi & Catatan */}
              <div className="space-y-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                <p className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  3. Otorisasi &amp; Catatan Kaki
                </p>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Admin Penanda Tangan
                  </label>
                  <input
                    type="text"
                    value={formReceipt.signerName}
                    onChange={(e) =>
                      setFormReceipt((prev) => ({ ...prev, signerName: e.target.value }))
                    }
                    placeholder="Nama Penanda Tangan"
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-sm outline-none focus:border-emerald-700"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Tanda Tangan / Stempel (terpisah dari logo, opsional)
                  </label>
                  <div className="flex items-center gap-3">
                    <div className="w-28 h-16 rounded-xl border border-dashed border-slate-300 bg-white flex items-center justify-center overflow-hidden p-1 shrink-0">
                      {formReceipt.signatureUrl ? (
                        <img
                          src={formReceipt.signatureUrl}
                          alt="Tanda tangan / stempel"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <span className="text-[10px] text-slate-400 text-center">
                          Belum diunggah
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="min-h-[34px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{signatureUploading ? 'Memproses...' : 'Upload TTD/Stempel'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => void handleSignatureFileChange(e)}
                          className="sr-only"
                        />
                      </label>
                      {formReceipt.signatureUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setFormReceipt((prev) => ({ ...prev, signatureUrl: '' }))
                          }
                          className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-red-50 border border-slate-200 text-red-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Catatan Kaki (Footer)
                  </label>
                  <textarea
                    rows={2}
                    value={formReceipt.footerNote}
                    onChange={(e) =>
                      setFormReceipt((prev) => ({ ...prev, footerNote: e.target.value }))
                    }
                    placeholder="Simpan kuitansi ini sebagai bukti pembayaran resmi yang sah."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              {/* 4. Toggle Tampilan */}
              <div className="space-y-2 p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                <p className="text-xs font-bold text-slate-800 uppercase tracking-wide mb-1">
                  4. Toggle Tampilan
                </p>
                <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
                  <span className="text-xs font-semibold text-slate-700">
                    Tampilkan Stempel LUNAS / PAID
                  </span>
                  <input
                    type="checkbox"
                    checked={formReceipt.showPaidStamp}
                    onChange={(e) =>
                      setFormReceipt((prev) => ({ ...prev, showPaidStamp: e.target.checked }))
                    }
                    className="w-4 h-4 accent-emerald-700"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
                  <span className="text-xs font-semibold text-slate-700">
                    Tampilkan Blok Terbilang (Bahasa Indonesia)
                  </span>
                  <input
                    type="checkbox"
                    checked={formReceipt.showTerbilang}
                    onChange={(e) =>
                      setFormReceipt((prev) => ({ ...prev, showTerbilang: e.target.checked }))
                    }
                    className="w-4 h-4 accent-emerald-700"
                  />
                </label>
              </div>

              {/* 5. QRIS Pembayaran (Cloud Supabase) */}
              <div className="space-y-2.5 p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                <p className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  5. Gambar QRIS Pembayaran (Cloud)
                </p>
                <div className="flex items-center gap-3">
                  {formReceipt.qrisUrl ? (
                    <img
                      src={formReceipt.qrisUrl}
                      alt="QRIS Cloud"
                      referrerPolicy="no-referrer"
                      className="w-16 h-16 rounded-xl border border-slate-200 bg-white object-contain p-1 shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl border border-dashed border-slate-300 bg-white text-slate-400 flex items-center justify-center shrink-0">
                      <QrCode className="w-6 h-6" />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        className={`min-h-[34px] px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                          qrisUploading ? 'opacity-60 pointer-events-none' : ''
                        }`}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{qrisUploading ? 'Mengupload...' : 'Upload QRIS Cloud'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          disabled={qrisUploading}
                          onChange={(e) => void handleQrisFileChange(e)}
                          className="sr-only"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={receiptRefreshing || qrisUploading}
                        onClick={() => void handleRefreshReceiptFromSupabase()}
                        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${receiptRefreshing ? 'animate-spin' : ''}`}
                        />
                        <span>{receiptRefreshing ? 'Memuat...' : 'Refresh'}</span>
                      </button>
                      {formReceipt.qrisUrl && (
                        <button
                          type="button"
                          disabled={qrisUploading}
                          onClick={() => void handleRemoveCloudQris()}
                          className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white hover:bg-red-50 border border-slate-200 text-red-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          <Trash2 className="w-3 h-3" />
                          Hapus
                        </button>
                      )}
                    </div>
                    <p className="text-[10.5px] text-slate-500">
                      Disimpan di Supabase Storage ({QRIS_STORAGE_BUCKET}) &amp; tabel receipt_settings agar tampil di semua perangkat dan akun pelanggan.
                    </p>
                  </div>
                </div>
                {qrisCloudStatus && !qrisUploadError && (
                  <p className="text-[11px] font-semibold text-emerald-700">{qrisCloudStatus}</p>
                )}
                {(qrisUploadError || receiptDiagError) && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-[11px] text-red-800 font-medium break-words">
                    {qrisUploadError || receiptDiagError}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={receiptSaving}
                className="w-full min-h-[44px] rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {receiptSaving ? 'Menyimpan...' : 'Simpan Pengaturan Kuitansi'}
              </button>
            </form>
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
                {cloudSyncStatus === 'error' && cloudSyncError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800 flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                    <span className="break-words">{cloudSyncError}</span>
                  </div>
                )}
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

              {/* Manual Device Config Sync (MikroTik & OLT) — Admin / Super Admin only */}
              {isAdmin && (
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">
                        Sinkron Manual MikroTik & OLT
                      </p>
                      <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                        Hanya menyalin konfigurasi statis (tanpa telemetri realtime/uptime/RX-TX). Sinkron otomatis dibatasi minimal setiap {deviceSyncStatus?.minIntervalMinutes ?? 5} menit.
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded shrink-0 ${
                        deviceSyncStatus?.lastStatus === 'synced'
                          ? 'bg-emerald-100 text-emerald-800'
                          : deviceSyncStatus?.lastStatus === 'skipped'
                          ? 'bg-slate-100 text-slate-700'
                          : deviceSyncStatus?.lastStatus === 'conflict' ||
                            deviceSyncStatus?.lastStatus === 'partial'
                          ? 'bg-amber-100 text-amber-800'
                          : deviceSyncStatus?.lastStatus === 'error'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {deviceSyncLoading
                        ? 'Memuat...'
                        : deviceSyncRunning
                        ? 'Menyinkron...'
                        : deviceSyncStatus?.lastStatus === 'synced'
                        ? 'Tersinkron'
                        : deviceSyncStatus?.lastStatus === 'skipped'
                        ? 'Tidak Berubah'
                        : deviceSyncStatus?.lastStatus === 'conflict'
                        ? 'Konflik'
                        : deviceSyncStatus?.lastStatus === 'partial'
                        ? 'Sebagian'
                        : deviceSyncStatus?.lastStatus === 'error'
                        ? 'Gagal'
                        : deviceSyncStatus?.lastStatus === 'unconfigured'
                        ? 'Belum Aktif'
                        : 'Siap'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                      <p className="text-[10px] text-slate-500">Disinkron</p>
                      <p className="text-sm font-bold font-mono tabular-nums text-emerald-700">
                        {deviceSyncStatus?.lastSummary?.synced ?? 0}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                      <p className="text-[10px] text-slate-500">Dilewati</p>
                      <p className="text-sm font-bold font-mono tabular-nums text-slate-700">
                        {deviceSyncStatus?.lastSummary?.skipped ?? 0}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5">
                      <p className="text-[10px] text-slate-500">Konflik</p>
                      <p className="text-sm font-bold font-mono tabular-nums text-amber-700">
                        {deviceSyncStatus?.lastSummary?.conflict ?? 0}
                      </p>
                    </div>
                  </div>

                  {deviceSyncError && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                      {deviceSyncError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-mono text-slate-600">
                      {deviceSyncStatus?.lastSyncAt
                        ? `Terakhir: ${formatDateTimeIndo(deviceSyncStatus.lastSyncAt)}`
                        : 'Belum pernah disinkronkan'}
                    </p>
                    <button
                      type="button"
                      disabled={
                        deviceSyncRunning ||
                        deviceSyncLoading ||
                        deviceSyncCooldownSec > 0 ||
                        deviceSyncStatus?.configured === false
                      }
                      onClick={() => void handleManualDeviceSync()}
                      className="min-h-[34px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-55 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${deviceSyncRunning ? 'animate-spin' : ''}`}
                      />
                      {deviceSyncRunning
                        ? 'Menyinkronkan...'
                        : deviceSyncCooldownSec > 0
                        ? formatManualSyncCooldownLabel(deviceSyncCooldownSec)
                        : 'Sinkron Manual'}
                    </button>
                  </div>
                </div>
              )}

              {/* Multi-sheet Full Workspace Backup (Admin Induk / Super Admin only) */}
              {isAdmin && onExportFullBackup && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900">
                        Export Backup Lengkap (.xlsx)
                      </p>
                      <p className="text-[11px] text-slate-600 leading-relaxed mt-0.5">
                        Mengunduh 5 sheet khusus workspace aktif: Pelanggan, Tagihan, Transaksi, Paket, dan Log Aktivitas.
                      </p>
                    </div>
                  </div>
                  <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={backupIncludePassword}
                      onChange={(e) => setBackupIncludePassword(e.target.checked)}
                      className="mt-0.5 accent-amber-600"
                    />
                    <span className="text-[11px] text-amber-900 leading-snug">
                      Sertakan kolom <strong>Password PPPoE</strong> (nonaktif secara default demi keamanan data).
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={exportingBackup}
                    onClick={async () => {
                      setExportingBackup(true);
                      try {
                        await onExportFullBackup({ includePppoePassword: backupIncludePassword });
                      } finally {
                        setExportingBackup(false);
                      }
                    }}
                    className="w-full min-h-[38px] px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {exportingBackup
                        ? 'Menyiapkan Backup Excel...'
                        : 'Download Backup Lengkap (.xlsx)'}
                    </span>
                  </button>
                </div>
              )}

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
                      : 'Kelola Petugas'}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isSuperAdmin
                    ? 'Setujui akun Admin baru, tambah petugas, ubah peran, nonaktifkan atau hapus akun.'
                    : 'Tambah petugas baru langsung ke workspace Anda, atur peran, wilayah tugas, fee, dan status aktif.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingUser(null);
                  setConfirmDeleteUserId(null);
                  setCreateStaffOpen(false);
                  setNewStaffError('');
                  setNewStaffNotice('');
                  setActiveModal(null);
                }}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isSuperAdmin && (
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl mb-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setUsersSubTab('accounts')}
                  className={`min-h-[38px] rounded-lg text-[11px] sm:text-xs font-bold transition cursor-pointer ${
                    usersSubTab === 'accounts'
                      ? 'bg-emerald-800 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Daftar Akun ({rbacUsers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setUsersSubTab('subscription')}
                  className={`min-h-[38px] rounded-lg text-[11px] sm:text-xs font-bold transition cursor-pointer inline-flex items-center justify-center gap-1 ${
                    usersSubTab === 'subscription'
                      ? 'bg-emerald-800 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <CreditCard className="w-3.5 h-3.5 shrink-0" />
                  <span>Langganan</span>
                </button>
                <button
                  type="button"
                  onClick={() => setUsersSubTab('login-logs')}
                  className={`min-h-[38px] rounded-lg text-[11px] sm:text-xs font-bold transition cursor-pointer ${
                    usersSubTab === 'login-logs'
                      ? 'bg-emerald-800 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Riwayat Login ({loginAudits.length})
                </button>
              </div>
            )}

            {usersSubTab === 'subscription' && isSuperAdmin ? (
              <form
                onSubmit={(e) => void handleSaveSubscriptionSettings(e)}
                className="flex-1 overflow-y-auto space-y-3.5 pr-0.5"
              >
                <div className="rounded-xl bg-blue-50 border border-blue-200 px-3.5 py-2.5 text-[11.5px] text-blue-950 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Atur biaya paket <strong>Admin Induk</strong> secara dinamis. Harga akan langsung tampil di form registrasi Admin.
                  </span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-blue-200 text-blue-800 shrink-0">
                    Sumber: {subSettingsSource === 'supabase' ? 'Supabase' : 'Server'}
                  </span>
                </div>

                {subSettingsLoading ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    Memuat pengaturan langganan...
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
                        <label
                          htmlFor="sub-monthly-price"
                          className="block text-xs font-bold text-slate-800"
                        >
                          Biaya Paket Bulanan (Rp)
                        </label>
                        <input
                          id="sub-monthly-price"
                          type="number"
                          min={0}
                          step={1000}
                          required
                          value={subSettings.monthlyPrice}
                          onChange={(e) =>
                            setSubSettings((prev) => ({
                              ...prev,
                              monthlyPrice: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm font-mono font-semibold text-slate-900 outline-none focus:border-emerald-700"
                        />
                        <p className="text-[11px] text-slate-500">
                          Tampil: <strong>{formatRupiah(subSettings.monthlyPrice)} / bulan</strong>
                        </p>
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
                        <label
                          htmlFor="sub-yearly-price"
                          className="block text-xs font-bold text-slate-800"
                        >
                          Biaya Paket Tahunan (Rp)
                        </label>
                        <input
                          id="sub-yearly-price"
                          type="number"
                          min={0}
                          step={1000}
                          required
                          value={subSettings.yearlyPrice}
                          onChange={(e) =>
                            setSubSettings((prev) => ({
                              ...prev,
                              yearlyPrice: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm font-mono font-semibold text-slate-900 outline-none focus:border-emerald-700"
                        />
                        <p className="text-[11px] text-slate-500">
                          Tampil: <strong>{formatRupiah(subSettings.yearlyPrice)} / tahun</strong>
                        </p>
                      </div>
                    </div>

                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-emerald-950">
                            Izinkan Registrasi Gratis / Trial
                          </p>
                          <p className="text-[11px] text-emerald-900/80 mt-0.5">
                            Jika OFF, opsi Gratis / Trial disembunyikan dari form registrasi Admin dan akun baru hanya bisa memilih paket berbayar.
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={subSettings.allowFreeRegistration}
                          onClick={() =>
                            setSubSettings((prev) => ({
                              ...prev,
                              allowFreeRegistration: !prev.allowFreeRegistration,
                            }))
                          }
                          className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition cursor-pointer ${
                            subSettings.allowFreeRegistration ? 'bg-emerald-600' : 'bg-slate-300'
                          }`}
                        >
                          <span
                            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                              subSettings.allowFreeRegistration ? 'translate-x-6' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>

                      <div className="pt-2.5 border-t border-emerald-200/80 space-y-2.5">
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-950 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={subSettings.freeTrialPermanent}
                            onChange={(e) =>
                              setSubSettings((prev) => ({
                                ...prev,
                                freeTrialPermanent: e.target.checked,
                                freeTrialDays: e.target.checked
                                  ? 0
                                  : Math.max(1, prev.freeTrialDays || 30),
                              }))
                            }
                            className="w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                          />
                          <span>Gratis Permanen (tanpa tanggal berakhir)</span>
                        </label>

                        {!subSettings.freeTrialPermanent && (
                          <div className="flex flex-wrap items-center gap-2">
                            <label
                              htmlFor="sub-trial-days"
                              className="text-xs font-semibold text-slate-700"
                            >
                              Durasi Trial / Gratis (hari):
                            </label>
                            <input
                              id="sub-trial-days"
                              type="number"
                              min={1}
                              max={3650}
                              value={subSettings.freeTrialDays || 30}
                              onChange={(e) =>
                                setSubSettings((prev) => ({
                                  ...prev,
                                  freeTrialDays: Math.max(
                                    1,
                                    Math.min(3650, Number(e.target.value) || 1)
                                  ),
                                }))
                              }
                              className="w-24 min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono font-semibold outline-none focus:border-emerald-700"
                            />
                            <span className="text-[11px] text-slate-500">hari sejak daftar</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5">
                      <label
                        htmlFor="sub-wa-number"
                        className="block text-xs font-bold text-slate-800"
                      >
                        No. WhatsApp Konfirmasi Pembayaran Super Admin
                      </label>
                      <input
                        id="sub-wa-number"
                        type="tel"
                        value={subSettings.paymentWaNumber}
                        onChange={(e) =>
                          setSubSettings((prev) => ({
                            ...prev,
                            paymentWaNumber: e.target.value,
                          }))
                        }
                        placeholder={profile.adminWa || '08xxxxxxxxxx'}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900 outline-none focus:border-emerald-700"
                      />
                      <p className="text-[11px] text-slate-500">
                        Ditampilkan sebagai tombol & kontak konfirmasi WA setelah Admin Induk memilih paket berbayar.
                      </p>
                    </div>

                    {subSettingsNotice && (
                      <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[11.5px] text-slate-700">
                        {subSettingsNotice}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[10.5px] text-slate-500">
                        {subSettings.updatedAt
                          ? `Terakhir diubah: ${formatDateTimeIndo(subSettings.updatedAt)}`
                          : 'Belum ada perubahan tersimpan'}
                      </span>
                      <button
                        type="submit"
                        disabled={subSettingsSaving}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {subSettingsSaving ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Menyimpan...</span>
                          </>
                        ) : (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Simpan Pengaturan Langganan</span>
                          </>
                        )}
                      </button>
                    </div>
                  </>
                )}
              </form>
            ) : usersSubTab === 'login-logs' && isSuperAdmin ? (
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
                  <button
                    type="button"
                    onClick={() => {
                      setEditingUser(null);
                      setNewStaffError('');
                      setNewStaffNotice('');
                      setCreateStaffOpen((prev) => !prev);
                    }}
                    className="min-h-[38px] px-3.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    {createStaffOpen ? 'Tutup Form' : '+ Tambah Petugas'}
                  </button>
                </div>

                {usersError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs px-3 py-2 rounded-xl flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{usersError}</span>
                  </div>
                )}

                {newStaffNotice && !createStaffOpen && (
                  <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs px-3 py-2 rounded-xl flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                      <span>{newStaffNotice}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setNewStaffNotice('')}
                      className="text-emerald-700 hover:text-emerald-950 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {createStaffOpen && (
                  <form
                    onSubmit={(e) => void handleCreateStaffSubmit(e)}
                    className="rounded-xl border border-emerald-300 bg-emerald-50/40 p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-emerald-950">
                          Tambah Petugas Baru
                        </p>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          Otomatis terikat ke workspace dan akun Admin Anda.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCreateStaffOpen(false);
                          setNewStaffError('');
                        }}
                        className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Nama Lengkap *
                        </label>
                        <input
                          type="text"
                          required
                          value={newStaffName}
                          onChange={(e) => setNewStaffName(e.target.value)}
                          placeholder="Contoh: Budi Santoso"
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Email Login *
                        </label>
                        <input
                          type="email"
                          required
                          value={newStaffEmail}
                          onChange={(e) => setNewStaffEmail(e.target.value)}
                          placeholder="petugas@domain.com"
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-emerald-700"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Password Sementara (opsional)
                        </label>
                        <input
                          type="password"
                          minLength={6}
                          value={newStaffPassword}
                          onChange={(e) => setNewStaffPassword(e.target.value)}
                          placeholder="Min. 6 karakter / kosongkan untuk undang"
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          No. WhatsApp
                        </label>
                        <input
                          type="text"
                          value={newStaffWa}
                          onChange={(e) => setNewStaffWa(e.target.value)}
                          placeholder="08xxxxxxxxxx"
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-emerald-700"
                        />
                      </div>
                    </div>

                    <div>
                      <span className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Peran Petugas *
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {STAFF_ROLE_TAG_META.map((tagMeta) => {
                          const checked = newStaffTags.includes(tagMeta.id);
                          return (
                            <label
                              key={tagMeta.id}
                              className={`flex items-start gap-2 px-2.5 py-2 rounded-lg border cursor-pointer transition ${
                                checked
                                  ? 'bg-emerald-800 text-white border-emerald-800'
                                  : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setNewStaffTags((prev) =>
                                    prev.includes(tagMeta.id)
                                      ? prev.filter((x) => x !== tagMeta.id)
                                      : [...prev, tagMeta.id]
                                  )
                                }
                                className="mt-0.5 accent-emerald-600"
                              />
                              <span className="min-w-0">
                                <span className="block text-xs font-bold leading-tight">
                                  {tagMeta.label}
                                </span>
                                <span
                                  className={`block text-[10px] leading-snug mt-0.5 ${
                                    checked ? 'text-emerald-100' : 'text-slate-500'
                                  }`}
                                >
                                  {tagMeta.description}
                                </span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Wilayah Tugas
                        </label>
                        <input
                          type="text"
                          value={newStaffArea}
                          onChange={(e) => setNewStaffArea(e.target.value)}
                          placeholder="Contoh: Desa Sukamaju"
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Fee Penagihan
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={newStaffFee}
                            onChange={(e) => setNewStaffFee(e.target.value)}
                            placeholder="0"
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono tabular-nums outline-none focus:border-emerald-700"
                          />
                          <select
                            value={newStaffFeeType}
                            onChange={(e) =>
                              setNewStaffFeeType(e.target.value === 'percent' ? 'percent' : 'fixed')
                            }
                            className="min-h-[38px] px-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700 shrink-0"
                          >
                            <option value="fixed">Rp/nota</option>
                            <option value="percent">%</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Status Akun
                        </label>
                        <select
                          value={newStaffActive ? 'active' : 'disabled'}
                          onChange={(e) => setNewStaffActive(e.target.value === 'active')}
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700"
                        >
                          <option value="active">Aktif</option>
                          <option value="disabled">Nonaktif</option>
                        </select>
                      </div>
                    </div>

                    {isSuperAdmin && (
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Email Admin Induk (opsional — default ke akun Anda)
                        </label>
                        <input
                          type="email"
                          list="approved-admins-datalist-create"
                          value={newStaffParentEmail}
                          onChange={(e) => setNewStaffParentEmail(e.target.value)}
                          placeholder={currentUser.email || 'admin.induk@gmail.com'}
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                        />
                        <datalist id="approved-admins-datalist-create">
                          {approvedAdminsList.map((adm) => (
                            <option key={adm.id} value={adm.email}>
                              {adm.businessName}
                            </option>
                          ))}
                        </datalist>
                      </div>
                    )}

                    {newStaffError && (
                      <div className="bg-red-50 border border-red-200 text-red-700 text-xs px-3 py-2 rounded-lg flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>{newStaffError}</span>
                      </div>
                    )}

                    <div className="flex justify-end gap-2 pt-0.5">
                      <button
                        type="submit"
                        disabled={newStaffSaving}
                        className="min-h-[38px] px-4 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        {newStaffSaving ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Menambahkan...</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>Simpan & Tambah Petugas</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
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
                        {!(isSuperAdmin && editingUser.roles.includes('admin')) ? (
                          <>
                            <div>
                              <span className="block text-[11px] font-semibold text-slate-700 mb-1">
                                Peran Petugas
                              </span>
                              <div className="flex flex-wrap gap-2">
                                {STAFF_ROLE_TAG_META.map((tagMeta) => {
                                  const checked = editUserStaffTags.includes(tagMeta.id);
                                  return (
                                    <label
                                      key={tagMeta.id}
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
                                          setEditUserStaffTags((prev) =>
                                            prev.includes(tagMeta.id)
                                              ? prev.length > 1
                                                ? prev.filter((x) => x !== tagMeta.id)
                                                : prev
                                              : [...prev, tagMeta.id]
                                          )
                                        }
                                        className="sr-only"
                                      />
                                      <span>{tagMeta.label}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  Wilayah Tugas
                                </label>
                                <input
                                  type="text"
                                  value={editUserArea}
                                  onChange={(e) => setEditUserArea(e.target.value)}
                                  placeholder="Contoh: Desa Sukamaju"
                                  className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-emerald-700"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  Fee Penagihan
                                </label>
                                <div className="flex gap-1.5">
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    value={editUserFee}
                                    onChange={(e) => setEditUserFee(e.target.value)}
                                    placeholder="0"
                                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono tabular-nums outline-none focus:border-emerald-700"
                                  />
                                  <select
                                    value={editUserFeeType}
                                    onChange={(e) =>
                                      setEditUserFeeType(
                                        e.target.value === 'percent' ? 'percent' : 'fixed'
                                      )
                                    }
                                    className="min-h-[38px] px-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-emerald-700 shrink-0"
                                  >
                                    <option value="fixed">Rp/nota</option>
                                    <option value="percent">%</option>
                                  </select>
                                </div>
                              </div>
                            </div>
                          </>
                        ) : (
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
                        )}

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

                          {isSuperAdmin && !editingUser.roles.includes('admin') && (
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

                    {editUserError && (
                      <div className="bg-red-50 border border-red-200 text-red-700 text-xs px-3 py-2 rounded-lg flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>{editUserError}</span>
                      </div>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="submit"
                        disabled={busyUserId === editingUser.id}
                        className="min-h-[36px] px-4 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        {busyUserId === editingUser.id ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Menyimpan...</span>
                          </>
                        ) : (
                          <span>Simpan Perubahan</span>
                        )}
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
                      : 'Belum ada petugas di workspace Anda. Klik "+ Tambah Petugas" untuk menambahkan Kasir, Penagih, atau Teknisi.'}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {filteredRbacUsers.map((u) => {
                      const targetIsSuper = isSuperAdminUser(u);
                      const targetIsAdmin = u.roles.includes('admin');
                      const isSelf = u.id === currentUser.id;
                      const isBusy = busyUserId === u.id;
                      const badges = getUserRoleBadges(u);
                      const staffTags = !targetIsSuper && !targetIsAdmin ? getDisplayStaffTags(u) : [];
                      const staffMetaParts: string[] = [];
                      if (u.assignedArea) {
                        staffMetaParts.push(`Wilayah: ${u.assignedArea}`);
                      }
                      if (typeof u.collectionFee === 'number' && u.collectionFee > 0) {
                        staffMetaParts.push(
                          u.collectionFeeType === 'percent'
                            ? `Fee: ${u.collectionFee}%`
                            : `Fee: ${formatRupiah(u.collectionFee)}/nota`
                        );
                      }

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
                                {staffTags.length > 0
                                  ? staffTags.map((tag) => (
                                      <span
                                        key={tag}
                                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                                          tag === 'teknisi'
                                            ? 'bg-blue-50 text-blue-800 border-blue-200'
                                            : tag === 'penagih'
                                            ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                            : 'bg-amber-50 text-amber-800 border-amber-200'
                                        }`}
                                      >
                                        {formatStaffRoleTagLabel(tag)}
                                      </span>
                                    ))
                                  : badges.map((r) => (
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
                              {staffMetaParts.length > 0 && (
                                <p className="text-[11px] text-slate-600 tabular-nums">
                                  {staffMetaParts.join(' · ')}
                                </p>
                              )}
                              {u.parentAdminEmail && (
                                <p className="text-[11px] text-blue-700 font-medium">
                                  Admin Induk: {u.parentAdminEmail}
                                </p>
                              )}
                              {isSuperAdmin && !targetIsSuper && u.roles.includes('admin') && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                  <span
                                    className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                      u.subscriptionPlan === 'yearly'
                                        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                        : u.subscriptionPlan === 'monthly'
                                        ? 'bg-blue-50 text-blue-800 border-blue-200'
                                        : u.subscriptionPlan === 'free'
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        : 'bg-slate-50 text-slate-600 border-slate-200'
                                    }`}
                                  >
                                    <CreditCard className="w-3 h-3 shrink-0" />
                                    {u.subscriptionPlan === 'yearly'
                                      ? 'Paket Tahunan'
                                      : u.subscriptionPlan === 'monthly'
                                      ? 'Paket Bulanan'
                                      : u.subscriptionPlan === 'free'
                                      ? u.subscriptionPermanent
                                        ? 'Gratis Permanen'
                                        : 'Gratis / Trial'
                                      : 'Paket Belum Diatur'}
                                    {u.subscriptionStatus === 'expired'
                                      ? ' · Kedaluwarsa'
                                      : u.subscriptionStatus === 'pending'
                                      ? ' · Menunggu Aktivasi'
                                      : u.subscriptionStatus === 'active'
                                      ? ' · Aktif'
                                      : ''}
                                  </span>
                                  <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-600">
                                    <Calendar className="w-3 h-3 shrink-0 text-slate-400" />
                                    {u.subscriptionPermanent
                                      ? 'Berakhir: Permanen'
                                      : u.subscriptionExpiresAt
                                      ? `Berakhir: ${formatDateTimeIndo(u.subscriptionExpiresAt)}`
                                      : 'Berakhir: -'}
                                  </span>
                                </div>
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
                              {isSuperAdmin && u.roles.includes('admin') && (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleQuickSubscriptionUpdate(u, 'extend_30d')}
                                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    +30 Hari
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleQuickSubscriptionUpdate(u, 'extend_1y')}
                                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    +1 Tahun
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleQuickSubscriptionUpdate(u, 'set_free_permanent')
                                    }
                                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    Set Gratis Permanen
                                  </button>
                                </>
                              )}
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
                                {!targetIsAdmin ? 'Edit Petugas' : 'Edit Peran'}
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

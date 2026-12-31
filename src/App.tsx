import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  Clock,
  Globe,
  LayoutDashboard,
  Network,
  Receipt,
  RefreshCw,
  Router,
  Server,
  ShieldAlert,
  Ticket,
  User,
  Users,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import type {
  ActivityCategory,
  ActivityLogEntry,
  AuthUser,
  BillingRecord,
  BusinessProfile,
  CashierDeposit,
  CloudSyncStatus,
  ConfirmDialogState,
  Customer,
  CustomerPortalData,
  DepositStatus,
  ExpenseRecord,
  MikrotikCustomerStatus,
  MikrotikDiagnostics,
  MikrotikInterfaceItem,
  MikrotikPppoeSecret,
  MikrotikRouter,
  NavTab,
  NetworkTopology,
  OltDevice,
  OltOntRecord,
  PaymentMethod,
  PaymentRecord,
  ReceiptExtraFeeItem,
  ReceiptSettings,
  RemoteOntDevice,
  StatusFilter,
  StatusNotificationEvent,
  SupportTicket,
  ToastMessage,
  TrafficHistoryPoint,
  TransactionEntry,
  WifiPackage,
} from './types/billing';
import {
  buildPaymentExtraFeeKey,
  clearLocalReceiptSettings,
  createDefaultReceiptSettings,
  loadExtraFeesMap,
  loadLocalReceiptSettings,
  normalizeExtraFees,
  normalizeReceiptSettings,
  saveExtraFeesMap,
  saveLocalReceiptSettings,
} from './utils/officialReceipt';
import {
  ADMIN_WA,
  applyCustomerOfflineTransition,
  BULAN_INDO,
  compareRemoteAddress,
  compareCustomerCode,
  DEFAULT_PAYMENT_METHOD_LABELS,
  detectBrowserDeviceLabel,
  extractBillingPeriodFromDate,
  findMatchingSecretForCustomer,
  formatDateTimeIndo,
  formatTanggalLengkap,
  getBillStatus,
  getDefaultFirstBillingDate,
  getMonthYearLabel,
  getNowWibParts,
  getPppoeSecretCounts,
  getUsagePeriod,
  isCustomerBillableForPeriod,
  isIsolirProfileName,
  isPastAutoIsolirDate,
  DEFAULT_AUTO_SYNC_SECONDS,
  isSpecificOfflineReason,
  normalizeAutoSyncSeconds,
  normalizePhoneForWA,
  normalizeTimestampToIso,
  reconcileCustomersWithRouters,
} from './utils/billing';
import {
  buildNotificationSemanticKey,
  deduplicateNotificationItems,
  DEFAULT_NOTIFICATION_SOUND_PREFS,
  hasOfficialCustomerCode,
  isNotificationActivity,
  loadNotificationReadIds,
  loadNotificationSoundPrefs,
  parseTimestampUtcMs,
  playNotificationSound,
  saveNotificationReadIds,
  saveNotificationSoundPrefs,
  type NotificationSoundPrefs,
  type NotificationSoundTone,
} from './utils/notificationSound';
import {
  formatRoleLabel,
  getAllowedNavTabs,
  getUserRoleBadges,
  isAdminUser,
  isKasirOnlyRestrictedUser,
  isKasirUser,
  isLoginActivityEntry,
  isSuperAdminUser,
  isTeknisiUser,
} from './utils/rbac';
import { APP_LOGO_URL, APP_NAME } from './config/branding';
import { AppLogo } from './components/AppLogo';
import { SplashScreen } from './components/SplashScreen';
import { LoginScreen } from './components/LoginScreen';
import { TopologyErrorBoundary } from './components/TopologyErrorBoundary';

const DashboardView = lazy(() =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const BillingView = lazy(() =>
  import('./components/BillingView').then((m) => ({ default: m.BillingView }))
);
const HotspotView = lazy(() =>
  import('./components/HotspotView').then((m) => ({ default: m.HotspotView }))
);
const CustomersView = lazy(() =>
  import('./components/CustomersView').then((m) => ({ default: m.CustomersView }))
);
const MikrotikView = lazy(() =>
  import('./components/MikrotikView').then((m) => ({ default: m.MikrotikView }))
);
const OltView = lazy(() =>
  import('./components/OltView').then((m) => ({ default: m.OltView }))
);
const TopologyView = lazy(() =>
  import('./components/TopologyView').then((m) => ({ default: m.TopologyView }))
);
const PackagesView = lazy(() =>
  import('./components/PackagesView').then((m) => ({ default: m.PackagesView }))
);
const CustomerPortalView = lazy(() =>
  import('./components/CustomerPortalView').then((m) => ({ default: m.CustomerPortalView }))
);
const RemoteOntView = lazy(() =>
  import('./components/RemoteOntView').then((m) => ({ default: m.RemoteOntView }))
);
const AccountView = lazy(() =>
  import('./components/AccountView').then((m) => ({ default: m.AccountView }))
);
import { ThemeSwitcherButton } from './components/ThemeSwitcher';
import {
  applyThemeToDocument,
  getStoredThemeId,
  saveThemeId,
  type AppThemeId,
} from './utils/themes';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import {
  ConfirmDialogModal,
  CustomerFormModal,
  NotificationDrawerModal,
  PaymentModal,
  QuickPayModal,
} from './components/Modals';
import {
  AccountDeletedError,
  ackSharedWorkspaceMutations,
  batchUpsertCustomersToSupabase,
  broadcastSupabaseWorkspaceChange,
  cancelPaymentInSupabase,
  confirmKasirDepositOnServer,
  deleteAllAccountDataFromCloud,
  deleteAllCustomersFromCloud,
  deleteCustomerFromSupabase,
  deleteRemovedCustomersFromSupabase,
  ensureFreshSupabaseSession,
  ensureServerApiToken,
  ensureTopologyUuids,
  clearAuthRecoveryUrlParams,
  clearTrackedWorkspaceVersion,
  detectPasswordRecoveryFromUrl,
  fetchPublicSubscriptionSettings,
  fetchSharedWorkspaceFromServer,
  fetchTopologyFromSupabaseTables,
  generateMonthlyInvoicesInSupabase,
  generateUuid,
  getCachedServerApiToken,
  getSupabaseSession,
  hasTopologyPendingSyncFlag,
  insertActivityLogToSupabase,
  isJwtExpiredError,
  isUuid,
  loadAllFromSupabase,
  loadReceiptSettingsWithDiagnostics,
  mutateSharedWorkspaceOnServer,
  normalizeNetworkTopology,
  parseMaxBrkCodeNumber,
  pushOwnerWorkspaceToServer,
  type SharedWorkspaceSnapshot,
  WorkspaceConflictError,
  readFrozenCustomerCodes,
  readLocalTopologyCache,
  recordPaymentToSupabase,
  rejectKasirDepositOnServer,
  rememberFrozenCustomerCode,
  saveFrozenCustomerCodes,
  saveReceiptSettingsToSupabase,
  saveTopologyToSupabaseTables,
  saveUserWorkspaceMetaToSupabase,
  setCachedServerApiToken,
  signOutSupabase,
  submitKasirDepositOnServer,
  subscribeSupabaseAuth,
  subscribeSupabaseRealtime,
  syncRbacSessionWithServer,
  updateTransactionsDepositStatusInSupabase,
  upsertCustomerToSupabase,
  writeLocalTopologyCache,
  writeTopologyPendingSyncFlag,
} from './services/supabaseCloud';
import { buildStarterTopologyFromLiveData, resolveTopologyGraph } from './utils/topology';
import {
  buildCustomerImportPreview,
  exportCustomerTemplateXlsx,
  exportCustomersToCsv,
  exportCustomersToXlsx,
  exportFullWorkspaceBackupXlsx,
  type CustomerImportMode,
  type ParsedCustomerImportRow,
} from './utils/customerExcel';

const DEFAULT_PROFILE: BusinessProfile = {
  businessName: '',
  waBrandName: '',
  adminWa: '',
  logoUrl: '',
  dueStartDay: 1,
  dueDay: 5,
  toleranceDays: 0,
  autoIsolirEnabled: false,
  isolirProfile: 'isolir',
  bankInfo: '',
  bankName: '',
  bankAccountNumber: '',
  bankAccountHolder: '',
  qrisUrl: '',
  paymentMethodLabels: DEFAULT_PAYMENT_METHOD_LABELS,
  receiptFooter: '',
  autoSyncSeconds: DEFAULT_AUTO_SYNC_SECONDS,
};

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'customers', label: 'Pelanggan', icon: Users },
  { id: 'billing', label: 'Tagihan', icon: Receipt },
  { id: 'hotspot', label: 'Hotspot', icon: Ticket },
  { id: 'mikrotik', label: 'MikroTik', icon: Router },
  { id: 'olt', label: 'OLT', icon: Server },
  { id: 'topology', label: 'Topologi', icon: Network },
  { id: 'remote-ont', label: 'Remote ONT', icon: Globe },
  { id: 'account', label: 'Akun', icon: User },
];

const MOBILE_NAV_ITEMS = NAV_ITEMS.filter(
  (item) => item.id !== 'remote-ont' && item.id !== 'olt'
);

interface WorkspacePayload {
  customers?: Customer[];
  payments?: PaymentRecord[];
  transactions?: TransactionEntry[];
  kasirDeposits?: CashierDeposit[];
  routers?: MikrotikRouter[];
  oltDevices?: OltDevice[];
  notifications?: StatusNotificationEvent[];
  expenses?: ExpenseRecord[];
  packages?: WifiPackage[];
  tickets?: SupportTicket[];
  remoteDevices?: RemoteOntDevice[];
  topology?: NetworkTopology;
  activities?: ActivityLogEntry[];
  profile?: Partial<BusinessProfile>;
}

function isLikelyUiPackageLabel(value: string, packageName: string): boolean {
  const clean = value.trim().toLowerCase();
  if (!clean) return false;
  if (packageName && clean === packageName.trim().toLowerCase()) {
    return true;
  }
  return false;
}

function resolveSafeOriginalProfile(
  customer: Customer,
  router?: MikrotikRouter | null,
  packages: WifiPackage[] = []
): string | undefined {
  const isolirName = router?.isolirProfile || 'isolir';
  const pkgName = (customer.packageName || '').trim();
  const matchedPkg = pkgName
    ? packages.find(
        (p) =>
          p.name.trim().toLowerCase() === pkgName.toLowerCase() &&
          p.pppoeProfile &&
          !isIsolirProfileName(p.pppoeProfile, isolirName)
      )
    : undefined;
  const pkgDefaultProfile = matchedPkg?.pppoeProfile?.trim() || '';

  const syncedNames = new Set(
    (router?.syncedSecrets || [])
      .map((s) => (s.profile || '').trim().toLowerCase())
      .filter((p) => p && !isIsolirProfileName(p, isolirName))
  );

  const fromPrevious = (customer.previousPppoeProfile || '').trim();
  if (
    fromPrevious &&
    !isIsolirProfileName(fromPrevious, isolirName) &&
    (!isLikelyUiPackageLabel(fromPrevious, pkgName) ||
      syncedNames.has(fromPrevious.toLowerCase()) ||
      !pkgDefaultProfile)
  ) {
    return fromPrevious;
  }

  if (pkgDefaultProfile) {
    return pkgDefaultProfile;
  }

  const fromCurrent = (customer.pppoeProfile || '').trim();
  if (
    fromCurrent &&
    !isIsolirProfileName(fromCurrent, isolirName) &&
    (!isLikelyUiPackageLabel(fromCurrent, pkgName) || syncedNames.has(fromCurrent.toLowerCase()))
  ) {
    return fromCurrent;
  }

  if (router?.syncedSecrets && (customer.pppoeUsername || '').trim()) {
    const uLow = (customer.pppoeUsername || '').trim().toLowerCase();
    const matchedSec = router.syncedSecrets.find(
      (s) => (s.name || '').trim().toLowerCase() === uLow
    );
    const secProf = (matchedSec?.profile || '').trim();
    if (secProf && !isIsolirProfileName(secProf, isolirName)) {
      return secProf;
    }
  }

  return undefined;
}

function hasOtherOverdueBillPastTolerance(
  customer: Customer,
  paidMonth: number,
  paidYear: number,
  allPayments: PaymentRecord[],
  dueDay = 5,
  toleranceDays = 0
): boolean {
  const activePeriods = new Set<string>();
  const wibNow = getNowWibParts();
  const curMonth = wibNow.month;
  const curYear = wibNow.year;
  activePeriods.add(`${curYear}-${curMonth}`);

  for (const p of allPayments) {
    if (p.billingYear >= 2000 && p.billingMonth >= 1 && p.billingMonth <= 12) {
      activePeriods.add(`${p.billingYear}-${p.billingMonth}`);
    }
  }

  let startOrd = paidYear * 12 + paidMonth;
  if (customer.firstBillingDate) {
    const firstPeriod = extractBillingPeriodFromDate(customer.firstBillingDate);
    if (firstPeriod) {
      startOrd = firstPeriod.year * 12 + firstPeriod.month;
    }
  } else {
    for (const p of allPayments) {
      if (p.customerId === customer.id && p.billingYear >= 2000 && p.billingMonth >= 1) {
        const ord = p.billingYear * 12 + p.billingMonth;
        if (ord < startOrd) startOrd = ord;
      }
    }
  }

  for (const key of activePeriods) {
    const [yStr, mStr] = key.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    if (!y || !m) continue;
    if (m === paidMonth && y === paidYear) continue;
    if (y * 12 + m < startOrd) continue;
    if (!isCustomerBillableForPeriod(customer, m, y)) continue;
    if (!isPastAutoIsolirDate(m, y, dueDay, toleranceDays)) continue;
    const isPaid = allPayments.some(
      (p) => p.customerId === customer.id && p.billingMonth === m && p.billingYear === y
    );
    if (!isPaid) return true;
  }

  return false;
}

type WorkspaceConflictHandler = (err: WorkspaceConflictError, contextLabel: string) => void;
let globalWorkspaceConflictHandler: WorkspaceConflictHandler | null = null;

async function pushOwnerWorkspaceWithRetry(
  initialToken: string,
  payload: SharedWorkspaceSnapshot,
  contextLabel: string,
  onFinalFailure?: () => void
): Promise<boolean> {
  const backoffMs = [0, 1500, 4000];
  let activeToken = initialToken;
  let lastError: unknown;

  for (let attempt = 0; attempt < backoffMs.length; attempt += 1) {
    if (backoffMs[attempt] > 0) {
      await new Promise((resolve) => setTimeout(resolve, backoffMs[attempt]));
      try {
        const refreshed = await ensureServerApiToken(true);
        if (refreshed) activeToken = refreshed;
      } catch (tokErr) {
        console.warn(`[WorkspaceSync:${contextLabel}] Gagal refresh token API sebelum retry ke-${attempt + 1}:`, tokErr);
      }
    }
    if (!activeToken) {
      lastError = new Error('Token API server tidak tersedia.');
      continue;
    }
    try {
      await pushOwnerWorkspaceToServer(activeToken, payload);
      return true;
    } catch (err) {
      lastError = err;
      if (err instanceof WorkspaceConflictError) {
        console.warn(
          `[WorkspaceSync:${contextLabel}] Konflik versi (409) pada PUT /api/rbac/workspace — menghentikan retry agar tidak menimpa data lebih baru.`,
          err.message
        );
        onFinalFailure?.();
        globalWorkspaceConflictHandler?.(err, contextLabel);
        return false;
      }
      console.error(
        `[WorkspaceSync:${contextLabel}] Push PUT /api/rbac/workspace gagal (percobaan ${attempt + 1}/${backoffMs.length}):`,
        err
      );
    }
  }

  console.error(
    `[WorkspaceSync:${contextLabel}] Snapshot Admin Induk gagal dikirim ke server setelah ${backoffMs.length} percobaan:`,
    lastError
  );
  onFinalFailure?.();
  return false;
}

export default function App() {
  // --- SUPABASE AUTH STATE ---
  const [supabaseSession, setSupabaseSession] = useState<Session | null>(null);
  const [serverApiToken, setServerApiToken] = useState<string>(() => getCachedServerApiToken());
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authBannerError, setAuthBannerError] = useState<string>('');
  const [passwordRecoveryState, setPasswordRecoveryState] = useState<'none' | 'active' | 'expired'>(
    () => {
      const detected = detectPasswordRecoveryFromUrl();
      if (detected.status === 'recovery') return 'active';
      if (detected.status === 'expired') return 'expired';
      return 'none';
    }
  );
  const [passwordRecoveryError, setPasswordRecoveryError] = useState<string>(() => {
    const detected = detectPasswordRecoveryFromUrl();
    return detected.status === 'expired' ? detected.message || '' : '';
  });
  const passwordRecoveryModeRef = useRef<'none' | 'active' | 'expired'>(passwordRecoveryState);
  useEffect(() => {
    passwordRecoveryModeRef.current = passwordRecoveryState;
  }, [passwordRecoveryState]);
  const [superAdminRenewalWa, setSuperAdminRenewalWa] = useState<string>(ADMIN_WA);
  useEffect(() => {
    if (
      !currentUser ||
      isSuperAdminUser(currentUser) ||
      !isAdminUser(currentUser) ||
      currentUser.subscriptionStatus !== 'expired'
    ) {
      return;
    }
    let active = true;
    void fetchPublicSubscriptionSettings()
      .then(({ settings }) => {
        if (active && settings.paymentWaNumber) {
          setSuperAdminRenewalWa(settings.paymentWaNumber);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [currentUser]);
  const authToken =
    serverApiToken ||
    (supabaseSession?.access_token && supabaseSession.access_token.length <= 4000
      ? supabaseSession.access_token
      : '');
  const [customerToken, setCustomerToken] = useState<string>('');
  const [customerPortalData, setCustomerPortalData] = useState<CustomerPortalData | null>(
    null
  );
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(true);
  const [splashMounted, setSplashMounted] = useState<boolean>(true);
  const [splashExiting, setSplashExiting] = useState<boolean>(false);

  useEffect(() => {
    if (isCheckingAuth) {
      setSplashMounted(true);
      setSplashExiting(false);
      return;
    }
    setSplashExiting(true);
    const timer = window.setTimeout(() => {
      setSplashMounted(false);
      setSplashExiting(false);
    }, 340);
    return () => window.clearTimeout(timer);
  }, [isCheckingAuth]);
  const workspaceReadyRef = useRef<boolean>(false);
  const skipNextMetaSaveRef = useRef<boolean>(false);
  const loadedUserIdRef = useRef<string | null>(null);
  const syncInFlightRef = useRef<boolean>(false);
  const syncQueuedRef = useRef<{
    sessionUser: Session['user'];
    opts?: { silent?: boolean; accessToken?: string; resolvedUser?: AuthUser };
  } | null>(null);
  const syncSeqRef = useRef<number>(0);
  const customerEditInFlightRef = useRef<boolean>(false);
  const recentCustomerEditsRef = useRef<
    Map<string, { savedAtMs: number; customer: Customer }>
  >(new Map());
  const CUSTOMER_EDIT_GUARD_MS = 15_000;
  const deletedCustomerIdsRef = useRef<Set<string>>(new Set());
  const lastResumeSyncAtRef = useRef<number>(0);
  const lastRbacCheckAtRef = useRef<number>(0);
  const lastSupabaseCustStatusRef = useRef<Map<string, MikrotikCustomerStatus>>(new Map());
  const supabaseSessionRef = useRef<Session | null>(null);
  supabaseSessionRef.current = supabaseSession;

  // --- WORKSPACE DATA STATE (Persisted to Supabase per user_id) ---
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [transactions, setTransactions] = useState<TransactionEntry[]>([]);
  const [kasirDeposits, setKasirDeposits] = useState<CashierDeposit[]>([]);
  const [routers, setRouters] = useState<MikrotikRouter[]>([]);
  const [oltDevices, setOltDevices] = useState<OltDevice[]>([]);
  const [syncingOltId, setSyncingOltId] = useState<string | null>(null);
  const [backgroundSyncingOltId, setBackgroundSyncingOltId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<StatusNotificationEvent[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [packages, setPackages] = useState<WifiPackage[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [remoteDevices, setRemoteDevices] = useState<RemoteOntDevice[]>([]);
  const [topology, setTopology] = useState<NetworkTopology>({
    nodes: [],
    edges: [],
    orientation: 'horizontal',
  });
  const topologyRef = useRef<NetworkTopology>(topology);
  topologyRef.current = topology;
  const customersRef = useRef<Customer[]>(customers);
  customersRef.current = customers;
  const routersRef = useRef<MikrotikRouter[]>(routers);
  routersRef.current = routers;
  const oltDevicesRef = useRef<OltDevice[]>(oltDevices);
  oltDevicesRef.current = oltDevices;
  const [topologySyncStatus, setTopologySyncStatus] = useState<
    'synced' | 'syncing' | 'offline' | 'error'
  >(() => (typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'synced'));
  const [topologySyncError, setTopologySyncError] = useState<string>('');
  const lastTopologySelfWriteAtRef = useRef<number>(0);
  const topologySaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activities, setActivities] = useState<ActivityLogEntry[]>([]);
  const [notifSoundPrefs, setNotifSoundPrefs] = useState<NotificationSoundPrefs>(
    DEFAULT_NOTIFICATION_SOUND_PREFS
  );
  const notifSoundPrefsRef = useRef<NotificationSoundPrefs>(DEFAULT_NOTIFICATION_SOUND_PREFS);
  notifSoundPrefsRef.current = notifSoundPrefs;
  const [notifReadIds, setNotifReadIds] = useState<Set<string>>(() => new Set());
  const seenNotifActivityIdsRef = useRef<Set<string>>(new Set());
  const seenNotifSemanticTimesRef = useRef<Map<string, number>>(new Map());
  const recentStatusActivityKeysRef = useRef<Map<string, number>>(new Map());
  const notifInitialSeededRef = useRef<boolean>(false);
  const [profile, setProfile] = useState<BusinessProfile>(DEFAULT_PROFILE);
  const [receiptSettings, setReceiptSettings] = useState<ReceiptSettings>(() =>
    createDefaultReceiptSettings(null)
  );
  const [extraFeesByPaymentKey, setExtraFeesByPaymentKey] = useState<
    Record<string, ReceiptExtraFeeItem[]>
  >(() => ({}));
  const [themeId, setThemeId] = useState<AppThemeId>(() => getStoredThemeId());

  const handleChangeTheme = useCallback((nextTheme: AppThemeId) => {
    setThemeId(nextTheme);
    saveThemeId(nextTheme);
    applyThemeToDocument(nextTheme);
  }, []);

  useEffect(() => {
    applyThemeToDocument(themeId);
  }, [themeId]);

  // --- SUPABASE CLOUD SYNC STATUS ---
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'synced'
  );
  const [cloudSyncError, setCloudSyncError] = useState<string>('');
  const cloudSyncErrorRef = useRef<string>('');
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const lastSyncedMetaSignatureRef = useRef<string>('');
  const lastSyncedTeamMetaSigRef = useRef<string>('');
  const lastServerSnapshotSigRef = useRef<string>('');
  const conflictReloadInFlightRef = useRef<boolean>(false);
  const lastConflictToastAtRef = useRef<number>(0);
  const recentProfileEditRef = useRef<{ profile: BusinessProfile; savedAt: number } | null>(null);
  const profileSaveInFlightRef = useRef<boolean>(false);
  const paymentInFlightKeysRef = useRef<Set<string>>(new Set());
  const syncingRoutersRef = useRef<Set<string>>(new Set());
  const routerSyncSeqRef = useRef<Record<string, number>>({});

  const getTopologyContentSignature = useCallback((topo?: NetworkTopology | null): string => {
    if (!topo) return '';
    return JSON.stringify({
      orientation: topo.orientation || 'horizontal',
      nodes: topo.nodes,
      edges: topo.edges,
    });
  }, []);

  const resolveTopologyOwnerUuid = useCallback(
    (activeUser?: AuthUser | null, sessionUserId?: string): string => {
      const wsCandidate = String(activeUser?.workspaceId || '').trim();
      if (isUuid(wsCandidate)) return wsCandidate;
      const parentCandidate = String(activeUser?.parentAdminId || '').trim();
      if (isUuid(parentCandidate)) return parentCandidate;
      const sessCandidate = String(sessionUserId || '').trim();
      if (isUuid(sessCandidate)) return sessCandidate;
      return '';
    },
    []
  );

  const persistTopologyToSupabaseTables = useCallback(
    async (
      nextTopo: NetworkTopology,
      opts?: { allowEmptyClear?: boolean; silent?: boolean }
    ): Promise<boolean> => {
      const activeUser = currentUserRef.current;
      const cacheKey = activeUser?.workspaceId || activeUser?.id;
      const effectiveWorkspaceId = activeUser?.workspaceId || supabaseSessionRef.current?.user?.id || '';
      const ownerUuid = resolveTopologyOwnerUuid(activeUser, supabaseSessionRef.current?.user?.id);
      const canonical = ensureTopologyUuids(nextTopo);
      if (cacheKey) {
        writeLocalTopologyCache(cacheKey, canonical);
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (cacheKey) writeTopologyPendingSyncFlag(cacheKey, true);
        setTopologySyncStatus('offline');
        setTopologySyncError('Perangkat sedang offline. Perubahan akan disinkronkan otomatis saat online.');
        return false;
      }
      if (!supabaseSessionRef.current?.user || !ownerUuid) {
        setTopologySyncError(
          !ownerUuid
            ? 'ID workspace aktif belum valid (UUID diperlukan).'
            : 'Sesi Supabase belum aktif. Silakan refresh atau login ulang.'
        );
        setTopologySyncStatus('error');
        return false;
      }

      if (!opts?.silent) setTopologySyncStatus('syncing');
      lastTopologySelfWriteAtRef.current = Date.now();
      try {
        const resolved = resolveTopologyGraph(canonical, {
          routers: routersRef.current,
          oltDevices: oltDevicesRef.current,
          customers: customersRef.current,
        });
        const nodeStatuses: Record<string, { status: string; rxPowerDbm?: number | null }> = {};
        for (const [nid, st] of Object.entries(resolved.nodeStates)) {
          nodeStatuses[nid] = {
            status: st.health,
            rxPowerDbm: st.rxPowerDbm ?? null,
          };
        }
        await saveTopologyToSupabaseTables(canonical, {
          ownerUserId: ownerUuid,
          customers: customersRef.current,
          nodeStatuses,
          allowEmptyClear: opts?.allowEmptyClear ?? canonical.nodes.length === 0,
        });
        lastTopologySelfWriteAtRef.current = Date.now();
        if (cacheKey) writeTopologyPendingSyncFlag(cacheKey, false);
        setTopologySyncStatus('synced');
        setTopologySyncError('');
        if (effectiveWorkspaceId) {
          void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'topology');
        }
        return true;
      } catch (err) {
        const errMsg =
          err instanceof Error && err.message
            ? err.message
            : 'Gagal menyimpan topologi ke tabel Supabase.';
        if (cacheKey) writeTopologyPendingSyncFlag(cacheKey, true);
        const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
        setTopologySyncStatus(isOffline ? 'offline' : 'error');
        setTopologySyncError(isOffline ? 'Koneksi internet terputus.' : errMsg);
        return false;
      }
    },
    [resolveTopologyOwnerUuid]
  );

  const syncTopologyOnlyFromSupabase = useCallback(async (): Promise<void> => {
    const activeUser = currentUserRef.current;
    const cacheKey = activeUser?.workspaceId || activeUser?.id;
    const ownerUuid = resolveTopologyOwnerUuid(activeUser, supabaseSessionRef.current?.user?.id);
    if (!supabaseSessionRef.current?.user || !activeUser || activeUser.status !== 'approved') {
      return;
    }
    if (!ownerUuid) {
      setTopology({ nodes: [], edges: [], orientation: 'horizontal' });
      setTopologySyncStatus('synced');
      setTopologySyncError('');
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setTopologySyncStatus('offline');
      return;
    }

    // Flush pending offline topology changes before pulling remote
    if (cacheKey && hasTopologyPendingSyncFlag(cacheKey)) {
      const pendingLocal = readLocalTopologyCache(cacheKey) || topologyRef.current;
      if (pendingLocal.nodes.length > 0 || pendingLocal.updatedAt) {
        await persistTopologyToSupabaseTables(pendingLocal, {
          allowEmptyClear: pendingLocal.nodes.length === 0,
          silent: true,
        });
        return;
      }
    }

    if (Date.now() - lastTopologySelfWriteAtRef.current < 1600) {
      return;
    }

    try {
      const remoteTopo = await fetchTopologyFromSupabaseTables(customersRef.current, ownerUuid);
      // Guard against account switch completing while request was in flight
      const latestOwner = resolveTopologyOwnerUuid(
        currentUserRef.current,
        supabaseSessionRef.current?.user?.id
      );
      if (latestOwner !== ownerUuid) return;

      if (!remoteTopo) {
        const emptyTopo: NetworkTopology = { nodes: [], edges: [], orientation: 'horizontal' };
        if (topologyRef.current.nodes.length > 0 || topologyRef.current.edges.length > 0) {
          setTopology(emptyTopo);
          if (cacheKey) writeLocalTopologyCache(cacheKey, emptyTopo);
        }
        setTopologySyncStatus('synced');
        setTopologySyncError('');
        return;
      }
      if (
        getTopologyContentSignature(remoteTopo) !==
        getTopologyContentSignature(topologyRef.current)
      ) {
        setTopology(remoteTopo);
        if (cacheKey) writeLocalTopologyCache(cacheKey, remoteTopo);
      }
      setTopologySyncStatus('synced');
      setTopologySyncError('');
    } catch (err) {
      setTopologySyncError(
        err instanceof Error && err.message ? err.message : 'Gagal membaca topologi dari Supabase.'
      );
    }
  }, [getTopologyContentSignature, persistTopologyToSupabaseTables, resolveTopologyOwnerUuid]);

  type CachedOltTelemetry = Pick<
    OltDevice,
    | 'lastSyncAt'
    | 'lastSyncStatus'
    | 'cpuPercent'
    | 'memoryPercent'
    | 'temperatureC'
    | 'uptime'
    | 'ponPorts'
    | 'ontList'
  >;

  const readOltTelemetryCache = useCallback((workspaceKey?: string): Record<string, CachedOltTelemetry> => {
    const cleanKey = (workspaceKey || '').trim();
    if (!cleanKey || typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem(`barokahnet_olt_cache_${cleanKey}`);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, CachedOltTelemetry>;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }, []);

  const writeOltTelemetryCache = useCallback((workspaceKey: string | undefined, list: OltDevice[]) => {
    const cleanKey = (workspaceKey || '').trim();
    if (!cleanKey || typeof window === 'undefined') return;
    try {
      const cache: Record<string, CachedOltTelemetry> = {};
      for (const o of list) {
        const hasTelemetry =
          o.lastSyncStatus === 'connected' ||
          (o.ontList?.length ?? 0) > 0 ||
          (o.ponPorts?.length ?? 0) > 0 ||
          typeof o.cpuPercent === 'number';
        if (!hasTelemetry) continue;
        cache[o.id] = {
          lastSyncAt: o.lastSyncAt,
          lastSyncStatus: o.lastSyncStatus,
          cpuPercent: o.cpuPercent,
          memoryPercent: o.memoryPercent,
          temperatureC: o.temperatureC,
          uptime: o.uptime,
          ponPorts: o.ponPorts,
          ontList: o.ontList,
        };
      }
      window.localStorage.setItem(`barokahnet_olt_cache_${cleanKey}`, JSON.stringify(cache));
    } catch {
      // Ignore storage quota issues
    }
  }, []);

  type CachedCustomerOfflineMeta = {
    code?: string;
    pppoeUsername?: string;
    pppoeProfile?: string;
    routerId?: string;
    status: MikrotikCustomerStatus;
    offlineSinceAt?: string;
    lastOnlineAt?: string;
    lastOfflineAt?: string;
    offlineReason?: string;
    lastStatusAt?: string;
    lastIpAddress?: string;
  };

  const readCustomerOfflineCache = useCallback(
    (workspaceKey?: string): Record<string, CachedCustomerOfflineMeta> => {
      if (!workspaceKey || typeof window === 'undefined') return {};
      try {
        const raw = window.localStorage.getItem(`barokahnet_cust_offline_${workspaceKey}`);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, CachedCustomerOfflineMeta>;
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    },
    []
  );

  const writeCustomerOfflineCache = useCallback(
    (workspaceKey: string | undefined, list: Customer[]) => {
      if (!workspaceKey || typeof window === 'undefined') return;
      try {
        const cache: Record<string, CachedCustomerOfflineMeta> = {};
        for (const c of list) {
          if (
            c.supabaseId ||
            c.pppoeUsername ||
            c.offlineSinceAt ||
            c.lastOnlineAt ||
            c.lastOfflineAt ||
            c.offlineReason ||
            c.mikrotikStatus === 'Non Aktif'
          ) {
            const entry: CachedCustomerOfflineMeta = {
              code: c.id,
              pppoeUsername: c.pppoeUsername,
              pppoeProfile: c.pppoeProfile,
              routerId: c.routerId,
              status: c.mikrotikStatus ?? 'Aktif',
              offlineSinceAt: c.offlineSinceAt,
              lastOnlineAt: c.lastOnlineAt,
              lastOfflineAt: c.lastOfflineAt,
              offlineReason: c.offlineReason,
              lastStatusAt: c.lastStatusAt,
              lastIpAddress: c.lastIpAddress,
            };
            if (c.supabaseId) cache[c.supabaseId] = entry;
            if (!cache[c.id]) cache[c.id] = entry;
          }
        }
        window.localStorage.setItem(`barokahnet_cust_offline_${workspaceKey}`, JSON.stringify(cache));
      } catch {
        // Ignore storage quota issues
      }
    },
    []
  );

  const [remoteOntPrefill, setRemoteOntPrefill] = useState<{
    name: string;
    host: string;
    customerId?: string;
    pppoeUsername?: string;
    routerId?: string;
  } | null>(null);

  const isOwnerWorkspaceUser = Boolean(currentUser && isAdminUser(currentUser));
  const currentUserRef = useRef<AuthUser | null>(null);
  currentUserRef.current = currentUser;
  const authTokenRef = useRef<string>('');
  authTokenRef.current = authToken;
  const bumpMutationSeq = useCallback(() => {
    syncSeqRef.current += 1;
    return syncSeqRef.current;
  }, []);

  const hydrateWorkspace = useCallback((ws?: WorkspacePayload | null, userOverride?: AuthUser | null) => {
    skipNextMetaSaveRef.current = true;
    const effectiveUser = userOverride ?? currentUserRef.current;
    const canSeeLoginLogs = isSuperAdminUser(effectiveUser);
    const rawActs = Array.isArray(ws?.activities) ? ws.activities : [];
    const safeActs = canSeeLoginLogs
      ? rawActs
      : rawActs.filter((act) => !isLoginActivityEntry(act));

    // Deduplicate payments per (customerId, billingMonth, billingYear)
    const rawPayments = Array.isArray(ws?.payments) ? ws.payments : [];
    const paymentByPeriodKey = new Map<string, PaymentRecord>();
    for (const p of rawPayments) {
      const key = `${p.customerId}:${p.billingYear}-${p.billingMonth}`;
      const existing = paymentByPeriodKey.get(key);
      if (!existing) {
        paymentByPeriodKey.set(key, p);
      } else {
        paymentByPeriodKey.set(key, {
          ...existing,
          ...p,
          supabaseInvoiceId: p.supabaseInvoiceId || existing.supabaseInvoiceId,
          supabaseTransactionId: p.supabaseTransactionId || existing.supabaseTransactionId,
          depositStatus: p.depositStatus || existing.depositStatus,
          depositId: p.depositId ?? existing.depositId,
        });
      }
    }

    // Deduplicate transactions by id and invoiceId (keeping latest entry)
    const rawTransactions = Array.isArray(ws?.transactions) ? ws.transactions : [];
    const seenTxIds = new Set<string>();
    const seenInvoiceIds = new Set<string>();
    const dedupedTransactions: TransactionEntry[] = [];
    for (const tx of rawTransactions) {
      if (seenTxIds.has(tx.id)) continue;
      if (tx.invoiceId && seenInvoiceIds.has(tx.invoiceId)) continue;
      seenTxIds.add(tx.id);
      if (tx.invoiceId) seenInvoiceIds.add(tx.invoiceId);
      dedupedTransactions.push(tx);
    }

    const nextCustomers = (Array.isArray(ws?.customers) ? ws.customers : []).filter(
      (c) =>
        !deletedCustomerIdsRef.current.has(c.id) &&
        !(c.supabaseId && deletedCustomerIdsRef.current.has(c.supabaseId))
    );
    const nextPayments = Array.from(paymentByPeriodKey.values());
    const nextKasirDeposits = Array.isArray(ws?.kasirDeposits) ? ws.kasirDeposits : [];
    const nextRouters = Array.isArray(ws?.routers) ? ws.routers : [];
    const nextOltDevices = Array.isArray(ws?.oltDevices)
      ? ws.oltDevices.map((o) => ({
          ...o,
          autoSyncSeconds: normalizeAutoSyncSeconds(o.autoSyncSeconds),
        }))
      : [];
    const nextExpenses = Array.isArray(ws?.expenses) ? ws.expenses : [];
    const nextPackages = Array.isArray(ws?.packages) ? ws.packages : [];
    const nextTickets = Array.isArray(ws?.tickets) ? ws.tickets : [];
    const nextRemoteDevices = Array.isArray(ws?.remoteDevices) ? ws.remoteDevices : [];
    const rawIncomingProfile: BusinessProfile = {
      ...DEFAULT_PROFILE,
      ...(ws?.profile || {}),
      autoSyncSeconds: normalizeAutoSyncSeconds(ws?.profile?.autoSyncSeconds),
      paymentMethodLabels: {
        ...DEFAULT_PAYMENT_METHOD_LABELS,
        ...(ws?.profile?.paymentMethodLabels || {}),
      },
    };
    let nextProfile: BusinessProfile = rawIncomingProfile;
    const recentProfileEdit = recentProfileEditRef.current;
    if (profileSaveInFlightRef.current && recentProfileEdit) {
      nextProfile = recentProfileEdit.profile;
    } else if (recentProfileEdit) {
      const ageMs = Date.now() - recentProfileEdit.savedAt;
      const incomingMatchesSaved =
        rawIncomingProfile.businessName === recentProfileEdit.profile.businessName &&
        rawIncomingProfile.waBrandName === recentProfileEdit.profile.waBrandName &&
        rawIncomingProfile.adminWa === recentProfileEdit.profile.adminWa &&
        (rawIncomingProfile.bankName || '') === (recentProfileEdit.profile.bankName || '') &&
        (rawIncomingProfile.bankAccountNumber || '') ===
          (recentProfileEdit.profile.bankAccountNumber || '') &&
        (rawIncomingProfile.bankAccountHolder || '') ===
          (recentProfileEdit.profile.bankAccountHolder || '') &&
        (rawIncomingProfile.bankInfo || '') === (recentProfileEdit.profile.bankInfo || '') &&
        (rawIncomingProfile.receiptFooter || '') === (recentProfileEdit.profile.receiptFooter || '') &&
        (rawIncomingProfile.qrisUrl || '') === (recentProfileEdit.profile.qrisUrl || '') &&
        JSON.stringify(rawIncomingProfile.paymentMethodLabels || {}) ===
          JSON.stringify(recentProfileEdit.profile.paymentMethodLabels || {});
      if (incomingMatchesSaved || ageMs > 60_000) {
        recentProfileEditRef.current = null;
      } else {
        // Keep recently confirmed profile so stale snapshots cannot revert user edits
        nextProfile = recentProfileEdit.profile;
      }
    }

    const custCacheKey = effectiveUser?.workspaceId || effectiveUser?.id || '';
    const cachedCustOfflineMap = readCustomerOfflineCache(custCacheKey);
    const effectiveRoutersForReconcile = Array.isArray(ws?.routers)
      ? nextRouters.map((incoming) => {
          const prevRouter = routersRef.current.find((r) => r.id === incoming.id);
          if (!prevRouter) return incoming;
          const incomingHasSecrets =
            Array.isArray(incoming.syncedSecrets) && incoming.syncedSecrets.length > 0;
          return incomingHasSecrets
            ? incoming
            : { ...incoming, syncedSecrets: prevRouter.syncedSecrets ?? incoming.syncedSecrets };
        })
      : [];
    const effectiveOltForReconcile = Array.isArray(ws?.oltDevices)
      ? nextOltDevices
      : [];

    const routerHasSyncedSecrets = effectiveRoutersForReconcile.some(
      (r) => Array.isArray(r.syncedSecrets) && r.syncedSecrets.length > 0
    );

    const frozenCodesSnapshot = readFrozenCustomerCodes(custCacheKey);

    setCustomers((prev) => {
      const prevById = new Map(prev.map((c) => [c.id, c]));
      const prevBySupaId = new Map(
        prev.filter((c) => Boolean(c.supabaseId)).map((c) => [c.supabaseId!, c])
      );
      const buildUniqueMap = (list: Customer[], getKey: (c: Customer) => string | undefined) => {
        const counts = new Map<string, number>();
        const map = new Map<string, Customer>();
        for (const item of list) {
          const k = (getKey(item) || '').trim().toLowerCase();
          if (!k) continue;
          counts.set(k, (counts.get(k) || 0) + 1);
          map.set(k, item);
        }
        for (const [k, cnt] of counts.entries()) {
          if (cnt > 1) map.delete(k);
        }
        return map;
      };
      const prevByUniquePppoe = buildUniqueMap(prev, (c) => c.pppoeUsername);
      const prevByUniqueIp = buildUniqueMap(prev, (c) => c.lastIpAddress || c.remoteAddress);

      const seenSupaIds = new Set<string>();
      const nextFrozenMap: Record<string, string> = { ...frozenCodesSnapshot };
      const dedupedIncoming: Customer[] = [];
      for (const incoming of nextCustomers) {
        if (incoming.supabaseId) {
          if (seenSupaIds.has(incoming.supabaseId)) continue;
          seenSupaIds.add(incoming.supabaseId);
        }
        dedupedIncoming.push(incoming);
      }

      const mergedList = dedupedIncoming.map((incoming) => {
        const prevBySupa = incoming.supabaseId ? prevBySupaId.get(incoming.supabaseId) : undefined;
        const incomingPppoeKey = (incoming.pppoeUsername || '').trim().toLowerCase();
        const incomingIpKey = (incoming.lastIpAddress || incoming.remoteAddress || '').trim().toLowerCase();
        const prevByPppoe = incomingPppoeKey ? prevByUniquePppoe.get(incomingPppoeKey) : undefined;
        const prevByIp = incomingIpKey ? prevByUniqueIp.get(incomingIpKey) : undefined;
        const cacheBySupa = incoming.supabaseId ? cachedCustOfflineMap[incoming.supabaseId] : undefined;
        const prevCust = prevBySupa || prevByPppoe || prevByIp || prevById.get(incoming.id);
        const cached = cacheBySupa || cachedCustOfflineMap[incoming.id];

        // Preserve explicit incoming code (e.g. manual admin edit synced from Supabase/server).
        // Only fall back to frozen/previous code when incoming code is empty or raw UUID fallback.
        const nowGuardMs = Date.now();
        const activeEditGuard = incoming.supabaseId
          ? recentCustomerEditsRef.current.get(incoming.supabaseId)
          : undefined;
        const guardIsActive = Boolean(
          activeEditGuard && nowGuardMs - activeEditGuard.savedAtMs < CUSTOMER_EDIT_GUARD_MS
        );
        const rawIncomingId = String(incoming.id || '').trim();
        const isIncomingRawUuid = Boolean(
          incoming.supabaseId && (!rawIncomingId || rawIncomingId === incoming.supabaseId)
        );
        const finalId = guardIsActive
          ? activeEditGuard!.customer.id
          : isIncomingRawUuid
          ? (incoming.supabaseId ? frozenCodesSnapshot[incoming.supabaseId] : undefined) ||
            prevBySupa?.id ||
            incoming.supabaseId ||
            rawIncomingId
          : rawIncomingId;
        if (incoming.supabaseId && finalId && finalId !== incoming.supabaseId) {
          nextFrozenMap[incoming.supabaseId] = finalId;
        }
        incoming = guardIsActive
          ? {
              ...incoming,
              id: activeEditGuard!.customer.id,
              name: activeEditGuard!.customer.name,
              address: activeEditGuard!.customer.address,
              whatsapp: activeEditGuard!.customer.whatsapp,
              packageName: activeEditGuard!.customer.packageName,
              monthlyFee: activeEditGuard!.customer.monthlyFee,
              pppoeUsername: activeEditGuard!.customer.pppoeUsername,
              pppoePassword: activeEditGuard!.customer.pppoePassword,
              pppoeProfile: activeEditGuard!.customer.pppoeProfile,
              localAddress: activeEditGuard!.customer.localAddress,
              remoteAddress: activeEditGuard!.customer.remoteAddress,
              routerId: activeEditGuard!.customer.routerId,
              firstBillingDate: activeEditGuard!.customer.firstBillingDate,
              installationDate: activeEditGuard!.customer.installationDate,
              installationFee: activeEditGuard!.customer.installationFee,
              activationStatus: activeEditGuard!.customer.activationStatus,
            }
          : { ...incoming, id: finalId };

        const safePppoe =
          incoming.pppoeUsername || prevBySupa?.pppoeUsername || prevCust?.pppoeUsername || cacheBySupa?.pppoeUsername;
        const safeProfile =
          incoming.pppoeProfile || prevBySupa?.pppoeProfile || prevCust?.pppoeProfile || cacheBySupa?.pppoeProfile;
        const safeRouterId =
          incoming.routerId || prevBySupa?.routerId || prevCust?.routerId || cacheBySupa?.routerId;

        let effStatus: MikrotikCustomerStatus = incoming.mikrotikStatus ?? 'Aktif';
        const prevStatus = prevCust?.mikrotikStatus ?? 'Aktif';

        // Before MikroTik sync completes in a fresh tab, do not wipe an actively locked offline timestamp
        // when Supabase customer.status still holds stale 'Aktif' without a newer lastOnlineAt.
        if (!routerHasSyncedSecrets && effStatus === 'Aktif') {
          const incomingOnlineMs = incoming.lastOnlineAt
            ? new Date(incoming.lastOnlineAt).getTime()
            : 0;
          const prevOfflineMs = prevCust?.offlineSinceAt
            ? new Date(prevCust.offlineSinceAt).getTime()
            : 0;
          const cacheOfflineMs = cached?.offlineSinceAt
            ? new Date(cached.offlineSinceAt).getTime()
            : 0;
          if (
            (prevCust?.mikrotikStatus === 'Non Aktif' &&
              prevCust.offlineSinceAt &&
              incomingOnlineMs <= prevOfflineMs) ||
            (cached?.status === 'Non Aktif' &&
              cached.offlineSinceAt &&
              incomingOnlineMs <= cacheOfflineMs)
          ) {
            effStatus = 'Non Aktif';
          }
        }

        if (effStatus === 'Non Aktif') {
          const samePrev = prevStatus === 'Non Aktif';
          const sameCache = cached?.status === 'Non Aktif';
          const offlineSinceAt =
            (samePrev ? prevCust?.offlineSinceAt : undefined) ||
            (sameCache ? cached?.offlineSinceAt : undefined) ||
            incoming.offlineSinceAt ||
            incoming.lastStatusAt ||
            (samePrev ? prevCust?.lastStatusAt : undefined);
          const offlineReason =
            (isSpecificOfflineReason(incoming.offlineReason) ? incoming.offlineReason : undefined) ||
            (samePrev && isSpecificOfflineReason(prevCust?.offlineReason)
              ? prevCust?.offlineReason
              : undefined) ||
            (sameCache && isSpecificOfflineReason(cached?.offlineReason)
              ? cached?.offlineReason
              : undefined) ||
            incoming.offlineReason ||
            (samePrev ? prevCust?.offlineReason : undefined) ||
            (sameCache ? cached?.offlineReason : undefined);
          return {
            ...incoming,
            pppoeUsername: safePppoe,
            pppoeProfile: safeProfile,
            routerId: safeRouterId,
            mikrotikStatus: effStatus,
            offlineSinceAt,
            offlineReason,
            lastOnlineAt: incoming.lastOnlineAt || prevCust?.lastOnlineAt || cached?.lastOnlineAt,
            lastOfflineAt: incoming.lastOfflineAt || prevCust?.lastOfflineAt || cached?.lastOfflineAt,
            lastStatusAt: offlineSinceAt || incoming.lastStatusAt || prevCust?.lastStatusAt,
            lastIpAddress: incoming.lastIpAddress || prevCust?.lastIpAddress || cached?.lastIpAddress,
            lastUptime: incoming.lastUptime ?? prevCust?.lastUptime,
            usageDownloadBytes: incoming.usageDownloadBytes ?? prevCust?.usageDownloadBytes,
            usageUploadBytes: incoming.usageUploadBytes ?? prevCust?.usageUploadBytes,
            usageTotalBytes: incoming.usageTotalBytes ?? prevCust?.usageTotalBytes,
            usageDownloadMbps: incoming.usageDownloadMbps ?? prevCust?.usageDownloadMbps,
            usageUploadMbps: incoming.usageUploadMbps ?? prevCust?.usageUploadMbps,
            usageUpdatedAt: incoming.usageUpdatedAt || prevCust?.usageUpdatedAt,
            connectedDevicesCount:
              incoming.connectedDevicesCount !== undefined
                ? incoming.connectedDevicesCount
                : prevCust?.connectedDevicesCount,
            connectedDevicesUpdatedAt:
              incoming.connectedDevicesUpdatedAt || prevCust?.connectedDevicesUpdatedAt,
            installationDate: incoming.installationDate ?? prevCust?.installationDate,
            installationFee:
              incoming.installationFee !== undefined
                ? incoming.installationFee
                : prevCust?.installationFee ?? 0,
            activationStatus:
              incoming.activationStatus ?? prevCust?.activationStatus ?? 'Menunggu',
          };
        }

        const archivedOfflineAt =
          incoming.lastOfflineAt ||
          prevCust?.offlineSinceAt ||
          prevCust?.lastOfflineAt ||
          cached?.offlineSinceAt ||
          cached?.lastOfflineAt;

        return {
          ...incoming,
          pppoeUsername: safePppoe,
          pppoeProfile: safeProfile,
          routerId: safeRouterId,
          mikrotikStatus: effStatus,
          offlineSinceAt: undefined,
          offlineReason: undefined,
          lastOnlineAt:
            incoming.lastOnlineAt ||
            (effStatus === 'Aktif' ? prevCust?.lastOnlineAt || cached?.lastOnlineAt : prevCust?.lastOnlineAt),
          lastOfflineAt: archivedOfflineAt,
          lastStatusAt: incoming.lastStatusAt || prevCust?.lastStatusAt || cached?.lastStatusAt,
          lastIpAddress: incoming.lastIpAddress || prevCust?.lastIpAddress || cached?.lastIpAddress,
          lastUptime: incoming.lastUptime ?? prevCust?.lastUptime,
          usageDownloadBytes: incoming.usageDownloadBytes ?? prevCust?.usageDownloadBytes,
          usageUploadBytes: incoming.usageUploadBytes ?? prevCust?.usageUploadBytes,
          usageTotalBytes: incoming.usageTotalBytes ?? prevCust?.usageTotalBytes,
          usageDownloadMbps: incoming.usageDownloadMbps ?? prevCust?.usageDownloadMbps,
          usageUploadMbps: incoming.usageUploadMbps ?? prevCust?.usageUploadMbps,
          usageUpdatedAt: incoming.usageUpdatedAt || prevCust?.usageUpdatedAt,
          connectedDevicesCount:
            incoming.connectedDevicesCount !== undefined
              ? incoming.connectedDevicesCount
              : prevCust?.connectedDevicesCount,
          connectedDevicesUpdatedAt:
            incoming.connectedDevicesUpdatedAt || prevCust?.connectedDevicesUpdatedAt,
          installationDate: incoming.installationDate ?? prevCust?.installationDate,
          installationFee:
            incoming.installationFee !== undefined
              ? incoming.installationFee
              : prevCust?.installationFee ?? 0,
          activationStatus:
            incoming.activationStatus ?? prevCust?.activationStatus ?? 'Menunggu',
        };
      });

      if (custCacheKey) {
        saveFrozenCustomerCodes(custCacheKey, nextFrozenMap);
      }

      const reconciled = reconcileCustomersWithRouters(
        mergedList,
        effectiveRoutersForReconcile,
        effectiveOltForReconcile,
        nextProfile.isolirProfile || 'isolir',
        new Date().toISOString()
      );
      return [...reconciled.nextCustomers].sort(compareCustomerCode);
    });
    setPayments(nextPayments);
    setTransactions(dedupedTransactions);
    setKasirDeposits(Array.isArray(ws?.kasirDeposits) ? nextKasirDeposits : []);
    if (Array.isArray(ws?.routers)) {
      setRouters((prev) => {
        const prevMap = new Map(prev.map((r) => [r.id, r]));
        return nextRouters.map((incoming) => {
          const prevRouter = prevMap.get(incoming.id);
          if (!prevRouter) return incoming;
          const incomingHasSecrets =
            Array.isArray(incoming.syncedSecrets) && incoming.syncedSecrets.length > 0;
          if (incomingHasSecrets) return incoming;
          return {
            ...incoming,
            syncedSecrets: prevRouter.syncedSecrets ?? incoming.syncedSecrets,
            lastSyncAt: incoming.lastSyncAt || prevRouter.lastSyncAt,
            lastSyncStatus: incoming.lastSyncStatus || prevRouter.lastSyncStatus,
            lastSyncError: incoming.lastSyncError ?? prevRouter.lastSyncError,
            lastSyncDiagnostics: incoming.lastSyncDiagnostics ?? prevRouter.lastSyncDiagnostics,
            routerIdentity: incoming.routerIdentity || prevRouter.routerIdentity,
            routerVersion: incoming.routerVersion || prevRouter.routerVersion,
            cpuLoad: incoming.cpuLoad ?? prevRouter.cpuLoad,
            ramPercent: incoming.ramPercent ?? prevRouter.ramPercent,
            storagePercent: incoming.storagePercent ?? prevRouter.storagePercent,
            freeStorageText: incoming.freeStorageText || prevRouter.freeStorageText,
            temperatureC: incoming.temperatureC ?? prevRouter.temperatureC,
            routerUptime: incoming.routerUptime || prevRouter.routerUptime,
            boardName: incoming.boardName || prevRouter.boardName,
            totalSecrets: incoming.totalSecrets ?? prevRouter.totalSecrets,
            onlineCount: incoming.onlineCount ?? prevRouter.onlineCount,
            activeCount: incoming.activeCount ?? prevRouter.activeCount,
            nonActiveCount: incoming.nonActiveCount ?? prevRouter.nonActiveCount,
            isolirCount: incoming.isolirCount ?? prevRouter.isolirCount,
            ispInterfaceName: incoming.ispInterfaceName || prevRouter.ispInterfaceName,
            ispDownloadMbps: incoming.ispDownloadMbps ?? prevRouter.ispDownloadMbps,
            ispUploadMbps: incoming.ispUploadMbps ?? prevRouter.ispUploadMbps,
            interfaces: incoming.interfaces ?? prevRouter.interfaces,
            trafficHistory: incoming.trafficHistory ?? prevRouter.trafficHistory,
          };
        });
      });
    } else {
      setRouters([]);
    }
    if (Array.isArray(ws?.oltDevices)) {
      const cacheKey = effectiveUser?.workspaceId || effectiveUser?.id || '';
      const cachedTelemetryMap = readOltTelemetryCache(cacheKey);
      setOltDevices((prev) => {
        const prevMap = new Map(prev.map((o) => [o.id, o]));
        return nextOltDevices.map((incoming) => {
          const prevOlt = prevMap.get(incoming.id);
          const cachedOlt = cachedTelemetryMap[incoming.id];
          const incomingHasOnts = Array.isArray(incoming.ontList) && incoming.ontList.length > 0;
          const incomingHasPons = Array.isArray(incoming.ponPorts) && incoming.ponPorts.length > 0;
          const mergedOnts = incomingHasOnts
            ? incoming.ontList
            : prevOlt?.ontList && prevOlt.ontList.length > 0
            ? prevOlt.ontList
            : cachedOlt?.ontList;
          const mergedPons = incomingHasPons
            ? incoming.ponPorts
            : prevOlt?.ponPorts && prevOlt.ponPorts.length > 0
            ? prevOlt.ponPorts
            : cachedOlt?.ponPorts;
          return {
            ...incoming,
            lastSyncAt: incoming.lastSyncAt || prevOlt?.lastSyncAt || cachedOlt?.lastSyncAt,
            lastSyncStatus:
              incoming.lastSyncStatus && incoming.lastSyncStatus !== 'idle'
                ? incoming.lastSyncStatus
                : prevOlt?.lastSyncStatus || cachedOlt?.lastSyncStatus,
            lastSyncError: incoming.lastSyncError ?? prevOlt?.lastSyncError,
            lastSyncDiagnostics: incoming.lastSyncDiagnostics ?? prevOlt?.lastSyncDiagnostics,
            lastAutoSyncError: incoming.lastAutoSyncError ?? prevOlt?.lastAutoSyncError,
            lastAutoSyncErrorAt: incoming.lastAutoSyncErrorAt ?? prevOlt?.lastAutoSyncErrorAt,
            cpuPercent:
              typeof incoming.cpuPercent === 'number'
                ? incoming.cpuPercent
                : prevOlt?.cpuPercent ?? cachedOlt?.cpuPercent ?? null,
            memoryPercent:
              typeof incoming.memoryPercent === 'number'
                ? incoming.memoryPercent
                : prevOlt?.memoryPercent ?? cachedOlt?.memoryPercent ?? null,
            temperatureC:
              typeof incoming.temperatureC === 'number'
                ? incoming.temperatureC
                : prevOlt?.temperatureC ?? cachedOlt?.temperatureC ?? null,
            uptime: incoming.uptime || prevOlt?.uptime || cachedOlt?.uptime,
            ponPorts: mergedPons,
            ontList: mergedOnts,
          };
        });
      });
    } else {
      setOltDevices([]);
    }
    setNotifications(Array.isArray(ws?.notifications) ? ws.notifications : []);
    setExpenses(Array.isArray(ws?.expenses) ? nextExpenses : []);
    setPackages(Array.isArray(ws?.packages) ? nextPackages : []);
    setTickets(Array.isArray(ws?.tickets) ? nextTickets : []);
    if (Array.isArray(ws?.remoteDevices)) {
      setRemoteDevices((prev) => {
        const prevMap = new Map(prev.map((d) => [d.id, d]));
        return nextRemoteDevices.map((incoming) => {
          const prevDev = prevMap.get(incoming.id);
          if (!prevDev) return incoming;
          return {
            ...incoming,
            ontUsername: incoming.ontUsername || prevDev.ontUsername,
            ontPassword: incoming.ontPassword || prevDev.ontPassword,
            notes: incoming.notes || prevDev.notes,
            lastCheckedAt: incoming.lastCheckedAt || prevDev.lastCheckedAt,
            lastReachable: incoming.lastReachable ?? prevDev.lastReachable,
            lastLatencyMs: incoming.lastLatencyMs ?? prevDev.lastLatencyMs,
            lastHttpStatus:
              incoming.lastHttpStatus !== undefined
                ? incoming.lastHttpStatus
                : prevDev.lastHttpStatus,
          };
        });
      });
    } else {
      setRemoteDevices([]);
    }
    const pendingTopoCache = hasTopologyPendingSyncFlag(custCacheKey)
      ? readLocalTopologyCache(custCacheKey)
      : undefined;
    const nextTopology =
      pendingTopoCache ||
      normalizeNetworkTopology(ws?.topology) ||
      (ws === undefined ? readLocalTopologyCache(custCacheKey) : undefined);
    if (nextTopology) {
      const canonicalTopo = ensureTopologyUuids(nextTopology);
      setTopology((prev) =>
        JSON.stringify({ orientation: prev.orientation || 'horizontal', nodes: prev.nodes, edges: prev.edges }) ===
        JSON.stringify({
          orientation: canonicalTopo.orientation || 'horizontal',
          nodes: canonicalTopo.nodes,
          edges: canonicalTopo.edges,
        })
          ? prev
          : canonicalTopo
      );
      writeLocalTopologyCache(custCacheKey, canonicalTopo);
    } else {
      // Explicitly reset topology to empty when the active workspace has no topology data
      const emptyTopo: NetworkTopology = { nodes: [], edges: [], orientation: 'horizontal' };
      setTopology((prev) =>
        prev.nodes.length === 0 && prev.edges.length === 0 ? prev : emptyTopo
      );
      if (custCacheKey) {
        writeLocalTopologyCache(custCacheKey, undefined);
      }
    }
    setActivities(safeActs);
    setProfile(nextProfile);

    const applyReceiptToProfile = (
      base: BusinessProfile,
      src: Partial<ReceiptSettings>,
      forceIdentityOverwrite: boolean
    ): BusinessProfile => {
      const nextName =
        typeof src.businessName === 'string' ? src.businessName.trim() : '';
      const nextWa = typeof src.whatsapp === 'string' ? src.whatsapp.trim() : '';
      const nextLogo = typeof src.logoUrl === 'string' ? src.logoUrl.trim() : '';
      const nextFooter = typeof src.footerNote === 'string' ? src.footerNote.trim() : '';
      const shouldTakeName =
        Boolean(nextName) && (forceIdentityOverwrite || !base.businessName.trim());
      const shouldTakeWa =
        Boolean(nextWa) && (forceIdentityOverwrite || !base.adminWa.trim());
      const shouldTakeLogo =
        Boolean(nextLogo) && (forceIdentityOverwrite || !base.logoUrl?.trim());
      const shouldTakeFooter =
        Boolean(nextFooter) && (forceIdentityOverwrite || !base.receiptFooter?.trim());

      const updated: BusinessProfile = {
        ...base,
        ...(shouldTakeName ? { businessName: nextName } : {}),
        ...(shouldTakeName && (forceIdentityOverwrite || !base.waBrandName.trim())
          ? { waBrandName: nextName }
          : {}),
        ...(shouldTakeWa ? { adminWa: nextWa } : {}),
        ...(shouldTakeLogo ? { logoUrl: nextLogo } : {}),
        ...(shouldTakeFooter ? { receiptFooter: nextFooter } : {}),
        ...(src.qrisUrl !== undefined ? { qrisUrl: src.qrisUrl || '' } : {}),
      };
      const unchanged =
        updated.businessName === base.businessName &&
        updated.waBrandName === base.waBrandName &&
        updated.adminWa === base.adminWa &&
        (updated.logoUrl || '') === (base.logoUrl || '') &&
        (updated.receiptFooter || '') === (base.receiptFooter || '') &&
        (updated.qrisUrl || '') === (base.qrisUrl || '');
      return unchanged ? base : updated;
    };

    // Load receipt settings strictly scoped to the active workspaceId; Supabase is authoritative.
    const wsKeyForReceipt = custCacheKey || currentUser?.workspaceId || currentUser?.id;
    const localReceipt = loadLocalReceiptSettings(wsKeyForReceipt, nextProfile);
    setReceiptSettings(localReceipt);
    setExtraFeesByPaymentKey(loadExtraFeesMap(wsKeyForReceipt));
    if (!profileSaveInFlightRef.current && !recentProfileEditRef.current) {
      const interimProfile = applyReceiptToProfile(nextProfile, localReceipt, false);
      if (interimProfile !== nextProfile) {
        setProfile(interimProfile);
      }
    }
    if (wsKeyForReceipt) {
      void loadReceiptSettingsWithDiagnostics(wsKeyForReceipt).then((res) => {
        const activeWsNow = currentUserRef.current?.workspaceId || currentUserRef.current?.id;
        if (activeWsNow !== wsKeyForReceipt) return;
        if (res.status === 'ok' && res.settings) {
          const merged = normalizeReceiptSettings(res.settings, nextProfile);
          setReceiptSettings(merged);
          saveLocalReceiptSettings(wsKeyForReceipt, merged);
          if (
            !profileSaveInFlightRef.current &&
            !recentProfileEditRef.current
          ) {
            setProfile((prev) => applyReceiptToProfile(prev, res.settings!, false));
          }
        } else if (res.status === 'empty') {
          clearLocalReceiptSettings(wsKeyForReceipt);
          setReceiptSettings(createDefaultReceiptSettings(nextProfile));
        }
      });
    }

    const hydratedMetaSig = JSON.stringify({
      profile: nextProfile,
      packages: nextPackages,
      routers: nextRouters
        .filter((r) => !r.ephemeral)
        .map((r) => ({
          id: r.id,
          name: r.name,
          host: r.host,
          port: r.port,
          mode: r.mode,
          connectionLabel: r.connectionLabel || '',
          username: r.username,
          password: r.keepPassword === false ? '' : r.password,
          isolirProfile: r.isolirProfile,
          keepPassword: r.keepPassword !== false,
        })),
      oltDevices: nextOltDevices.map((o) => ({
        id: o.id,
        name: o.name,
        vendor: o.vendor,
        host: o.host,
        port: o.port,
        mode: o.mode,
        accessType: o.accessType || 'direct',
        vpnType: o.vpnType || '',
        vpnRouterId: o.vpnRouterId || '',
        localHost: o.localHost || '',
        localPort: o.localPort || 0,
        wanForwardPort: o.wanForwardPort || 0,
        autoSyncSeconds: normalizeAutoSyncSeconds(o.autoSyncSeconds),
        notes: o.notes || '',
        username: o.username,
        password: o.keepPassword === false ? '' : o.password,
        keepPassword: o.keepPassword !== false,
      })),
      kasirDeposits: Array.isArray(ws?.kasirDeposits) ? nextKasirDeposits : [],
      expenses: Array.isArray(ws?.expenses) ? nextExpenses : [],
      tickets: Array.isArray(ws?.tickets) ? nextTickets : [],
      remoteDevices: Array.isArray(ws?.remoteDevices) ? nextRemoteDevices : [],
      topology: nextTopology || null,
      customerExtras: nextCustomers.map((c) => ({
        id: c.id,
        supabaseId: c.supabaseId || '',
        firstBillingDate: c.firstBillingDate || '',
        installationDate: c.installationDate || '',
        installationFee: typeof c.installationFee === 'number' ? c.installationFee : 0,
        activationStatus: c.activationStatus || 'Menunggu',
        pppoeUsername: c.pppoeUsername || '',
        pppoeProfile: c.pppoeProfile || '',
        previousPppoeProfile: c.previousPppoeProfile || '',
        localAddress: c.localAddress || '',
        remoteAddress: c.remoteAddress || '',
        routerId: c.routerId || '',
        lastIpAddress: c.lastIpAddress || '',
        ontBrand: c.ontBrand || '',
        ontProtocol: c.ontProtocol || '',
        ontPort: c.ontPort || 0,
      })),
    });
    lastSyncedMetaSignatureRef.current = hydratedMetaSig;
    lastSyncedTeamMetaSigRef.current = hydratedMetaSig;
    lastServerSnapshotSigRef.current = `${hydratedMetaSig}|${nextCustomers.length}|${nextPayments.length}|${dedupedTransactions.length}|${safeActs.length}`;
    workspaceReadyRef.current = true;
  }, [readCustomerOfflineCache, readOltTelemetryCache]);

  const executeSingleSyncFromSupabase = useCallback(
    async (
      sessionUser: Session['user'],
      opts?: { silent?: boolean; accessToken?: string; resolvedUser?: AuthUser }
    ): Promise<boolean> => {
      const effectiveUser = opts?.resolvedUser ?? currentUserRef.current;
      if (effectiveUser && effectiveUser.status !== 'approved') {
        return false;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setCloudSyncStatus('offline');
        return false;
      }
      if (!opts?.silent) {
        setCloudSyncStatus('syncing');
      }

      if (customerEditInFlightRef.current) {
        syncQueuedRef.current = { sessionUser, opts: { ...opts, silent: true } };
        return true;
      }
      const startSeq = syncSeqRef.current;

      const freshSession = await ensureFreshSupabaseSession(false);
      if (!freshSession) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setCloudSyncStatus('offline');
        } else {
          loadedUserIdRef.current = null;
          workspaceReadyRef.current = false;
          setSupabaseSession(null);
          setCurrentUser(null);
        }
        return false;
      }

      const activeSessionUser = freshSession.user || sessionUser;
      let tokenExchangeError = '';
      const ensuredApiToken = await ensureServerApiToken(false).catch((err) => {
        tokenExchangeError = err instanceof Error ? err.message : 'Gagal mengambil token API server.';
        console.error('[WorkspaceSync] ensureServerApiToken gagal:', err);
        return '';
      });
      if (ensuredApiToken) {
        setServerApiToken(ensuredApiToken);
      }
      const rawJwt =
        freshSession.access_token || opts?.accessToken || supabaseSessionRef.current?.access_token || '';
      const token = ensuredApiToken || (rawJwt.length <= 4000 ? rawJwt : '');
      const userIsOwner = !effectiveUser || isAdminUser(effectiveUser);

      try {
        if (!userIsOwner) {
          // Teknisi / Kasir reads shared Parent Admin workspace first, then falls back safely to verified Parent UUID in Supabase
          let shared: Awaited<ReturnType<typeof fetchSharedWorkspaceFromServer>> | null = null;
          let sharedFetchError = '';
          if (token) {
            try {
              shared = await fetchSharedWorkspaceFromServer(token, {
                supabaseAccessToken: rawJwt,
              });
            } catch (sharedErr) {
              sharedFetchError =
                sharedErr instanceof Error ? sharedErr.message : 'Gagal memuat workspace tim dari server.';
              console.error('[WorkspaceSync] Gagal GET /api/rbac/workspace untuk akun tim:', sharedErr);
            }
          } else {
            sharedFetchError = tokenExchangeError || 'Token API server belum tersedia.';
          }

          const ws = shared?.workspace;
          const serverHasData = Boolean(
            ws &&
              ((ws.customers?.length || 0) > 0 ||
                (ws.payments?.length || 0) > 0 ||
                (ws.transactions?.length || 0) > 0 ||
                (ws.routers?.length || 0) > 0 ||
                (ws.packages?.length || 0) > 0)
          );
          const serverExplicitlyEmpty = Boolean(!shared || shared.workspaceEmpty || !serverHasData);

          const sessionMeta = (activeSessionUser.user_metadata || {}) as Record<string, unknown>;
          const sessionRbac =
            sessionMeta.rbac_profile && typeof sessionMeta.rbac_profile === 'object'
              ? (sessionMeta.rbac_profile as Record<string, unknown>)
              : {};
          const metaParentUuidCandidate = String(
            sessionRbac.parentAdminId || sessionMeta.parent_admin_id || ''
          ).trim();
          const verifiedParentUuid = isUuid(effectiveUser?.parentAdminId)
            ? effectiveUser.parentAdminId
            : isUuid(shared?.ownerUserId)
            ? shared.ownerUserId
            : isUuid(metaParentUuidCandidate)
            ? metaParentUuidCandidate
            : effectiveUser?.workspaceId &&
              effectiveUser.workspaceId !== activeSessionUser.id &&
              isUuid(effectiveUser.workspaceId)
            ? effectiveUser.workspaceId
            : '';

          let directFallback: Awaited<ReturnType<typeof loadAllFromSupabase>> | null = null;
          let directFallbackError = '';
          if (serverExplicitlyEmpty && verifiedParentUuid) {
            try {
              directFallback = await loadAllFromSupabase(activeSessionUser, {
                refreshUserMeta: false,
                targetOwnerUserId: verifiedParentUuid,
                isSubordinateRead: true,
                subordinateRoleUser: effectiveUser,
              });
            } catch (fbErr) {
              directFallbackError =
                fbErr instanceof Error ? fbErr.message : 'Gagal membaca data Admin Induk dari Supabase.';
              console.error(
                `[WorkspaceSync] Fallback Supabase langsung ke owner UUID ${verifiedParentUuid} gagal:`,
                fbErr
              );
            }
          }

          const mergedCustomers =
            (ws?.customers?.length || 0) > 0
              ? ws?.customers || []
              : directFallback?.customers || [];
          const mergedPayments =
            (ws?.payments?.length || 0) > 0
              ? ws?.payments || []
              : directFallback?.payments || [];
          const mergedTransactions =
            (ws?.transactions?.length || 0) > 0
              ? ws?.transactions || []
              : directFallback?.transactions || [];
          const mergedActivities =
            (ws?.activities?.length || 0) > 0
              ? ws?.activities || []
              : directFallback?.activities || [];

          let directTableTopology: NetworkTopology | null = null;
          if (verifiedParentUuid) {
            try {
              directTableTopology = await fetchTopologyFromSupabaseTables(
                mergedCustomers,
                verifiedParentUuid
              );
            } catch {
              directTableTopology = null;
            }
          }
          if (
            syncSeqRef.current !== startSeq ||
            supabaseSessionRef.current?.user?.id !== activeSessionUser.id
          ) {
            return false;
          }

          hydrateWorkspace(
            {
              customers: mergedCustomers,
              payments: mergedPayments,
              transactions: mergedTransactions,
              kasirDeposits: ws?.kasirDeposits || [],
              activities: mergedActivities,
              profile: ws?.profile,
              packages: ws?.packages || [],
              routers: ws?.routers || [],
              oltDevices: ws?.oltDevices || [],
              expenses: ws?.expenses || [],
              tickets: ws?.tickets || [],
              remoteDevices: ws?.remoteDevices || [],
              topology: directTableTopology || ws?.topology || directFallback?.meta?.topology,
            },
            effectiveUser
          );

          const hasAnyOperationalData =
            mergedCustomers.length > 0 ||
            mergedPayments.length > 0 ||
            mergedTransactions.length > 0 ||
            (ws?.routers?.length || 0) > 0;

          if (!hasAnyOperationalData && (sharedFetchError || directFallbackError || serverExplicitlyEmpty)) {
            const ownerLabel = verifiedParentUuid || shared?.ownerUserId || effectiveUser?.parentAdminId || 'Admin Induk';
            const supaDiagNote = shared?.supabaseCheckError
              ? ` Cek Supabase server: ${shared.supabaseCheckError}.`
              : shared?.supabaseCustomerRowCount === 0
              ? ' Query Supabase dengan sesi Kasir/Teknisi mengembalikan 0 baris (pastikan kebijakan RLS SELECT mengizinkan role tim membaca data Admin Induk).'
              : '';
            const detailMsg = sharedFetchError
              ? `Gagal memuat workspace tim (${sharedFetchError}).${directFallbackError ? ` Fallback Supabase: ${directFallbackError}.` : ''}`
              : !verifiedParentUuid
              ? `ID Admin Induk (${ownerLabel}) belum berupa UUID Supabase valid (${shared?.emptyReason || 'missing_parent_uuid'}). Minta Admin Induk login sekali agar workspace terikat ke UUID asli.`
              : directFallbackError
              ? `Snapshot server untuk Admin Induk (${ownerLabel}) masih kosong dan fallback Supabase gagal: ${directFallbackError}.`
              : `Snapshot server untuk Admin Induk (${ownerLabel}) masih kosong saat Admin Induk belum login.${supaDiagNote} Minta Admin Induk membuka aplikasi & menekan Sinkronkan Sekarang.`;
            console.warn('[WorkspaceSync] Subordinate sync menghasilkan 0 data:', {
              ownerLabel,
              emptyReason: shared?.emptyReason,
              ownerUuidValid: shared?.ownerUuidValid,
              supabaseCustomerRowCount: shared?.supabaseCustomerRowCount,
              supabaseCheckError: shared?.supabaseCheckError,
              sharedFetchError,
              directFallbackError,
            });
            setCloudSyncStatus('error');
            cloudSyncErrorRef.current = detailMsg;
            setCloudSyncError(detailMsg);
            return false;
          }

          setCloudSyncStatus('synced');
          cloudSyncErrorRef.current = '';
          setCloudSyncError('');
          setLastCloudSyncAt(new Date().toISOString());
          return true;
        }

        // Build active protected codes from recent local edits so stale user_metadata cannot revert them
        const protectedCodesMap: Record<string, string> = {};
        const nowForProtect = Date.now();
        for (const [key, entry] of recentCustomerEditsRef.current.entries()) {
          if (nowForProtect - entry.savedAtMs < CUSTOMER_EDIT_GUARD_MS) {
            if (entry.customer.supabaseId && entry.customer.id) {
              protectedCodesMap[entry.customer.supabaseId] = entry.customer.id;
            }
          } else {
            recentCustomerEditsRef.current.delete(key);
          }
        }
        // Workspace Owner (Admin / Super Admin) reads directly from Supabase tables + fresh user_metadata
        let loaded = await loadAllFromSupabase(activeSessionUser, {
          refreshUserMeta: true,
          protectedCodes: protectedCodesMap,
        });
        let serverCustomers: Customer[] | undefined;
        let serverDeposits: CashierDeposit[] | undefined;
        let serverOlts: OltDevice[] | undefined;
        let serverPayments: PaymentRecord[] | undefined;
        let serverTopology: NetworkTopology | undefined;
        const flushedDeposits: CashierDeposit[] = [];

        // Flush any queued mutations from connected Teknisi/Kasir team members into Supabase
        if (token) {
          try {
            const shared = await fetchSharedWorkspaceFromServer(token);
            serverCustomers = shared.workspace.customers;
            serverDeposits = shared.workspace.kasirDeposits;
            serverOlts = shared.workspace.oltDevices;
            serverPayments = shared.workspace.payments;
            serverTopology = normalizeNetworkTopology(shared.workspace.topology);
            if (shared.pendingMutations.length > 0) {
              const ackIds: string[] = [];
              for (const mut of shared.pendingMutations) {
                try {
                  if (mut.type === 'upsert_customer' && mut.payload.customer) {
                    const cust = mut.payload.customer as Customer;
                    if (
                      !deletedCustomerIdsRef.current.has(cust.id) &&
                      !(cust.supabaseId && deletedCustomerIdsRef.current.has(cust.supabaseId))
                    ) {
                      await upsertCustomerToSupabase(activeSessionUser.id, cust);
                    }
                  } else if (mut.type === 'delete_customer') {
                    const custUuid = String(mut.payload.customerUuid || '');
                    const custId = String(mut.payload.customerId || '');
                    if (custId) deletedCustomerIdsRef.current.add(custId);
                    if (custUuid) {
                      deletedCustomerIdsRef.current.add(custUuid);
                      await deleteCustomerFromSupabase(activeSessionUser.id, custUuid);
                    }
                  } else if (mut.type === 'record_payment' && mut.payload.customer) {
                    const p = (mut.payload.payment || {}) as Partial<PaymentRecord>;
                    const flushWibNow = getNowWibParts();
                    await recordPaymentToSupabase({
                      userId: activeSessionUser.id,
                      customer: mut.payload.customer as Customer,
                      month: Number(p.billingMonth) || flushWibNow.month,
                      year: Number(p.billingYear) || flushWibNow.year,
                      dueDay: loaded.meta.profile?.dueDay || 5,
                      method: (p.method as PaymentMethod) || 'Tunai',
                      paidDate: p.paidDate || flushWibNow.dateKey,
                      existingInvoiceId: p.supabaseInvoiceId,
                      confirmedByName: p.confirmedByName,
                      collectorRole: p.collectorRole || 'kasir',
                      depositStatus: p.depositStatus || 'held_kasir',
                    });
                  } else if (mut.type === 'cancel_payment') {
                    await cancelPaymentInSupabase({
                      userId: activeSessionUser.id,
                      customerUuid: mut.payload.customerUuid as string | undefined,
                      month: Number(mut.payload.month),
                      year: Number(mut.payload.year),
                      invoiceId: mut.payload.invoiceId as string | undefined,
                      transactionId: mut.payload.transactionId as string | undefined,
                    });
                  } else if (mut.type === 'submit_deposit' && mut.payload.deposit) {
                    const dep = mut.payload.deposit as CashierDeposit;
                    const pids = Array.isArray(mut.payload.paymentIds)
                      ? (mut.payload.paymentIds as string[])
                      : dep.paymentIds || [];
                    const tids = Array.isArray(mut.payload.transactionIds)
                      ? (mut.payload.transactionIds as string[])
                      : [];
                    await updateTransactionsDepositStatusInSupabase({
                      userId: activeSessionUser.id,
                      paymentIds: pids,
                      transactionIds: tids,
                      depositStatus: 'pending_deposit',
                      depositId: dep.id,
                    });
                    flushedDeposits.push(dep);
                  }
                  if (mut.payload.activity && typeof mut.payload.activity === 'object') {
                    const act = mut.payload.activity as ActivityLogEntry;
                    if (act.action && act.category !== 'auth') {
                      await insertActivityLogToSupabase(activeSessionUser.id, act).catch(() => {});
                    }
                  }
                  ackIds.push(mut.id);
                } catch {
                  // Retry on next sync cycle if single mutation failed
                }
              }
              if (ackIds.length > 0) {
                await ackSharedWorkspaceMutations(token, ackIds).catch(() => {});
                loaded = await loadAllFromSupabase(activeSessionUser, { refreshUserMeta: true });
              }
            }
          } catch {
            // Non-blocking team queue check
          }
        }

        // Clear tombstones for IDs verified absent from both Supabase & server
        const presentCustIds = new Set<string>();
        for (const c of loaded.customers) {
          presentCustIds.add(c.id);
          if (c.supabaseId) presentCustIds.add(c.supabaseId);
        }
        for (const tid of Array.from(deletedCustomerIdsRef.current)) {
          if (!presentCustIds.has(tid)) {
            deletedCustomerIdsRef.current.delete(tid);
          }
        }

        // Merge kasirDeposits safely by ID with status progression precedence (confirmed/rejected > pending)
        const depositRank = (s?: CashierDeposit['status']) =>
          s === 'confirmed' || s === 'rejected' ? 2 : 1;
        const mergedDepositMap = new Map<string, CashierDeposit>();
        const pushDepositCandidate = (dep: CashierDeposit) => {
          if (!dep?.id) return;
          const prev = mergedDepositMap.get(dep.id);
          if (!prev) {
            mergedDepositMap.set(dep.id, dep);
            return;
          }
          const prevRank = depositRank(prev.status);
          const nextRank = depositRank(dep.status);
          if (nextRank > prevRank) {
            mergedDepositMap.set(dep.id, dep);
          } else if (nextRank === prevRank) {
            const prevTime = prev.reviewedAt || prev.submittedAt || '';
            const nextTime = dep.reviewedAt || dep.submittedAt || '';
            if (nextTime >= prevTime) {
              mergedDepositMap.set(dep.id, dep);
            }
          }
        };
        for (const d of loaded.meta.kasirDeposits || []) pushDepositCandidate(d);
        for (const d of serverDeposits || []) pushDepositCandidate(d);
        for (const d of flushedDeposits) pushDepositCandidate(d);
        const mergedDeposits = Array.from(mergedDepositMap.values()).sort((a, b) =>
          (b.submittedAt || '').localeCompare(a.submittedAt || '')
        );

        const hasAuthoritativeMetaOlts = Array.isArray(loaded.meta.oltDevices);
        const metaOlts = hasAuthoritativeMetaOlts ? loaded.meta.oltDevices || [] : [];
        const serverOltMap = new Map((serverOlts || []).map((o) => [o.id, o]));
        const mergedOlts: OltDevice[] = hasAuthoritativeMetaOlts
          ? metaOlts.map((metaOlt) => {
              const srv = serverOltMap.get(metaOlt.id);
              if (!srv) return metaOlt;
              return {
                ...metaOlt,
                lastSyncAt: metaOlt.lastSyncAt || srv.lastSyncAt,
                lastSyncStatus: metaOlt.lastSyncStatus || srv.lastSyncStatus,
                cpuPercent: metaOlt.cpuPercent ?? srv.cpuPercent ?? null,
                memoryPercent: metaOlt.memoryPercent ?? srv.memoryPercent ?? null,
                temperatureC: metaOlt.temperatureC ?? srv.temperatureC ?? null,
                uptime: metaOlt.uptime || srv.uptime,
                ponPorts:
                  Array.isArray(metaOlt.ponPorts) && metaOlt.ponPorts.length > 0
                    ? metaOlt.ponPorts
                    : srv.ponPorts,
                ontList:
                  Array.isArray(metaOlt.ontList) && metaOlt.ontList.length > 0
                    ? metaOlt.ontList
                    : srv.ontList,
              };
            })
          : [];

        const depositByPaymentId = new Map<string, CashierDeposit>();
        const depositById = new Map<string, CashierDeposit>();
        for (const dep of mergedDeposits) {
          depositById.set(dep.id, dep);
          for (const pid of dep.paymentIds || []) {
            if (!depositByPaymentId.has(pid)) {
              depositByPaymentId.set(pid, dep);
            }
          }
        }

        const serverPaymentDepositMap = new Map<string, PaymentRecord>();
        for (const sp of serverPayments || []) {
          serverPaymentDepositMap.set(sp.id, sp);
          if (sp.supabaseInvoiceId) serverPaymentDepositMap.set(sp.supabaseInvoiceId, sp);
          if (sp.supabaseTransactionId) serverPaymentDepositMap.set(sp.supabaseTransactionId, sp);
          serverPaymentDepositMap.set(`${sp.customerId}:${sp.billingYear}-${sp.billingMonth}`, sp);
        }

        const resolveDepositPatch = (
          ids: Array<string | undefined | null>,
          currentDepositId?: string,
          currentDepositStatus?: DepositStatus
        ): { depositStatus?: DepositStatus; depositId?: string } | null => {
          for (const candidate of ids) {
            if (!candidate) continue;
            const dep = depositByPaymentId.get(candidate);
            if (dep) {
              if (dep.status === 'confirmed') {
                return { depositStatus: 'deposited', depositId: dep.id };
              }
              if (dep.status === 'pending') {
                return { depositStatus: 'pending_deposit', depositId: dep.id };
              }
              if (dep.status === 'rejected') {
                return { depositStatus: 'held_kasir', depositId: undefined };
              }
            }
          }
          if (currentDepositId) {
            const dep = depositById.get(currentDepositId);
            if (dep) {
              if (dep.status === 'confirmed') {
                return { depositStatus: 'deposited', depositId: dep.id };
              }
              if (dep.status === 'pending') {
                return { depositStatus: 'pending_deposit', depositId: dep.id };
              }
              if (dep.status === 'rejected') {
                return { depositStatus: 'held_kasir', depositId: undefined };
              }
            }
          }
          if (currentDepositStatus === 'deposited') {
            return { depositStatus: 'deposited', depositId: currentDepositId };
          }
          return null;
        };

        const mergedPayments = loaded.payments.map((p) => {
          const fromDep = resolveDepositPatch(
            [p.id, p.supabaseInvoiceId, p.supabaseTransactionId],
            p.depositId,
            p.depositStatus
          );
          if (fromDep) {
            return { ...p, ...fromDep };
          }
          const sp =
            serverPaymentDepositMap.get(p.id) ||
            (p.supabaseInvoiceId ? serverPaymentDepositMap.get(p.supabaseInvoiceId) : undefined) ||
            (p.supabaseTransactionId
              ? serverPaymentDepositMap.get(p.supabaseTransactionId)
              : undefined) ||
            serverPaymentDepositMap.get(`${p.customerId}:${p.billingYear}-${p.billingMonth}`);
          if (sp?.depositStatus && p.depositStatus !== 'deposited') {
            return {
              ...p,
              depositStatus: sp.depositStatus,
              depositId: sp.depositStatus === 'held_kasir' ? undefined : sp.depositId || p.depositId,
            };
          }
          return p;
        });

        const mergedTransactions = loaded.transactions.map((tx) => {
          const fromDep = resolveDepositPatch([tx.id, tx.invoiceId], tx.depositId, tx.depositStatus);
          if (fromDep) {
            return { ...tx, ...fromDep };
          }
          const sp =
            serverPaymentDepositMap.get(tx.id) ||
            (tx.invoiceId ? serverPaymentDepositMap.get(tx.invoiceId) : undefined);
          if (sp?.depositStatus && tx.depositStatus !== 'deposited') {
            return {
              ...tx,
              depositStatus: sp.depositStatus,
              depositId: sp.depositStatus === 'held_kasir' ? undefined : sp.depositId || tx.depositId,
            };
          }
          return tx;
        });

        if (supabaseSessionRef.current?.user?.id !== activeSessionUser.id) {
          return false;
        }
        if (syncSeqRef.current !== startSeq) {
          syncQueuedRef.current = { sessionUser, opts: { ...opts, silent: true } };
          return true;
        }

        const nextSupaStatusMap = new Map<string, MikrotikCustomerStatus>();
        for (const lc of loaded.customers) {
          if (lc.supabaseId) {
            nextSupaStatusMap.set(lc.supabaseId, lc.mikrotikStatus || 'Aktif');
          }
        }
        lastSupabaseCustStatusRef.current = nextSupaStatusMap;

        const missingCodeSet = new Set(loaded.missingCodeIds || []);
        const syncCacheKey = effectiveUser?.workspaceId || activeSessionUser.id;
        const frozenCodesMap = readFrozenCustomerCodes(syncCacheKey);
        const nextFrozenOnSync: Record<string, string> = { ...frozenCodesMap };
        const serverCustById = new Map((serverCustomers || []).map((sc) => [sc.id, sc]));
        const serverCustBySupa = new Map(
          (serverCustomers || []).filter((sc) => sc.supabaseId).map((sc) => [sc.supabaseId!, sc])
        );
        const serverCustByUniquePppoe = new Map<string, Customer>();
        const serverPppoeCounts = new Map<string, number>();
        for (const sc of serverCustomers || []) {
          const pk = (sc.pppoeUsername || '').trim().toLowerCase();
          if (!pk) continue;
          serverPppoeCounts.set(pk, (serverPppoeCounts.get(pk) || 0) + 1);
          serverCustByUniquePppoe.set(pk, sc);
        }
        for (const [pk, cnt] of serverPppoeCounts.entries()) {
          if (cnt > 1) serverCustByUniquePppoe.delete(pk);
        }

        const serverCustByUniqueIp = new Map<string, Customer>();
        const serverIpCounts = new Map<string, number>();
        for (const sc of serverCustomers || []) {
          const ipk = (sc.lastIpAddress || sc.remoteAddress || '').trim().toLowerCase();
          if (!ipk) continue;
          serverIpCounts.set(ipk, (serverIpCounts.get(ipk) || 0) + 1);
          serverCustByUniqueIp.set(ipk, sc);
        }
        for (const [ipk, cnt] of serverIpCounts.entries()) {
          if (cnt > 1) serverCustByUniqueIp.delete(ipk);
        }

        const resolvedSyncCustomers = loaded.customers.map((lc) => {
          const isMissingCode = Boolean(lc.supabaseId && missingCodeSet.has(lc.supabaseId));
          const srvBySupa = lc.supabaseId ? serverCustBySupa.get(lc.supabaseId) : undefined;
          const lcPppoeKey = (lc.pppoeUsername || '').trim().toLowerCase();
          const lcIpKey = (lc.lastIpAddress || lc.remoteAddress || '').trim().toLowerCase();
          const srvByPppoe = lcPppoeKey ? serverCustByUniquePppoe.get(lcPppoeKey) : undefined;
          const srvByIp = lcIpKey ? serverCustByUniqueIp.get(lcIpKey) : undefined;
          const srv =
            srvBySupa ||
            srvByPppoe ||
            srvByIp ||
            (!isMissingCode ? serverCustById.get(lc.id) : undefined);

          // Authoritative code order (never auto-generate or re-number during sync/refresh):
          // 1) Explicit extra.code from Supabase metadata
          // 2) Frozen server workspace mirror match (non-UUID code)
          // 3) Local frozen snapshot (non-UUID code)
          // 4) Immutable row UUID fallback (lc.id)
          const srvCodeClean = srv?.id?.trim();
          const srvHasCustomCode = Boolean(
            srvCodeClean && (!lc.supabaseId || srvCodeClean !== lc.supabaseId)
          );
          const frozenLocal = lc.supabaseId ? frozenCodesMap[lc.supabaseId]?.trim() : undefined;
          const nowSyncGuard = Date.now();
          const activeGuard = lc.supabaseId
            ? recentCustomerEditsRef.current.get(lc.supabaseId)
            : undefined;
          const isGuardActive = Boolean(
            activeGuard && nowSyncGuard - activeGuard.savedAtMs < CUSTOMER_EDIT_GUARD_MS
          );
          if (activeGuard && !isGuardActive && lc.supabaseId && lc.id === activeGuard.customer.id) {
            recentCustomerEditsRef.current.delete(lc.supabaseId);
          }
          const preservedCode = isGuardActive
            ? activeGuard!.customer.id
            : !isMissingCode
            ? lc.id
            : srvHasCustomCode
            ? srvCodeClean!
            : frozenLocal && frozenLocal !== lc.supabaseId
            ? frozenLocal
            : lc.id;

          if (lc.supabaseId && preservedCode && preservedCode !== lc.supabaseId) {
            nextFrozenOnSync[lc.supabaseId] = preservedCode;
          }

          if (!srv) {
            return isGuardActive
              ? {
                  ...lc,
                  id: activeGuard!.customer.id,
                  name: activeGuard!.customer.name,
                  address: activeGuard!.customer.address,
                  whatsapp: activeGuard!.customer.whatsapp,
                  packageName: activeGuard!.customer.packageName,
                  monthlyFee: activeGuard!.customer.monthlyFee,
                  pppoeUsername: activeGuard!.customer.pppoeUsername,
                  pppoePassword: activeGuard!.customer.pppoePassword,
                  pppoeProfile: activeGuard!.customer.pppoeProfile,
                  localAddress: activeGuard!.customer.localAddress,
                  remoteAddress: activeGuard!.customer.remoteAddress,
                  routerId: activeGuard!.customer.routerId,
                  firstBillingDate: activeGuard!.customer.firstBillingDate,
                  installationDate: activeGuard!.customer.installationDate,
                  installationFee: activeGuard!.customer.installationFee,
                  activationStatus: activeGuard!.customer.activationStatus,
                }
              : { ...lc, id: preservedCode };
          }
          const lcStatus = lc.mikrotikStatus ?? 'Aktif';
          const srvStatus = srv.mikrotikStatus ?? 'Aktif';
          const sameOffline = lcStatus === 'Non Aktif' && srvStatus === 'Non Aktif';
          const lcOnlineMs = lc.lastOnlineAt ? new Date(lc.lastOnlineAt).getTime() : 0;
          const srvOfflineMs = srv.offlineSinceAt ? new Date(srv.offlineSinceAt).getTime() : 0;
          const keepServerOffline =
            lcStatus === 'Aktif' &&
            srvStatus === 'Non Aktif' &&
            Boolean(srv.offlineSinceAt) &&
            lcOnlineMs <= srvOfflineMs;

          const effectiveStatus: MikrotikCustomerStatus = keepServerOffline ? 'Non Aktif' : lcStatus;
          const effectiveOfflineSince =
            effectiveStatus === 'Non Aktif'
              ? lc.offlineSinceAt || (sameOffline || keepServerOffline ? srv.offlineSinceAt : undefined)
              : undefined;
          const effectiveOfflineReason =
            effectiveStatus === 'Non Aktif'
              ? lc.offlineReason || (sameOffline || keepServerOffline ? srv.offlineReason : undefined)
              : undefined;

          return {
            ...lc,
            id: preservedCode,
            pppoeUsername: lc.pppoeUsername || (srvBySupa ? srvBySupa.pppoeUsername : undefined),
            pppoeProfile: lc.pppoeProfile || (srvBySupa ? srvBySupa.pppoeProfile : undefined),
            routerId: lc.routerId || (srvBySupa ? srvBySupa.routerId : undefined),
            mikrotikStatus: effectiveStatus,
            offlineSinceAt: effectiveOfflineSince,
            offlineReason: effectiveOfflineReason,
            lastOnlineAt: lc.lastOnlineAt || srv.lastOnlineAt,
            lastOfflineAt: lc.lastOfflineAt || srv.lastOfflineAt,
            lastStatusAt: effectiveOfflineSince || lc.lastStatusAt || srv.lastStatusAt,
            lastIpAddress: lc.lastIpAddress || srv.lastIpAddress,
            lastUptime: lc.lastUptime ?? srv.lastUptime,
            usageDownloadBytes: lc.usageDownloadBytes ?? srv.usageDownloadBytes,
            usageUploadBytes: lc.usageUploadBytes ?? srv.usageUploadBytes,
            usageTotalBytes: lc.usageTotalBytes ?? srv.usageTotalBytes,
            usageDownloadMbps: lc.usageDownloadMbps ?? srv.usageDownloadMbps,
            usageUploadMbps: lc.usageUploadMbps ?? srv.usageUploadMbps,
            usageUpdatedAt: lc.usageUpdatedAt || srv.usageUpdatedAt,
            connectedDevicesCount:
              lc.connectedDevicesCount !== undefined
                ? lc.connectedDevicesCount
                : srv.connectedDevicesCount,
            connectedDevicesUpdatedAt:
              lc.connectedDevicesUpdatedAt || srv.connectedDevicesUpdatedAt,
            installationDate: isGuardActive
              ? activeGuard!.customer.installationDate
              : lc.installationDate ?? srv.installationDate,
            installationFee: isGuardActive
              ? activeGuard!.customer.installationFee
              : lc.installationFee !== undefined
              ? lc.installationFee
              : srv.installationFee ?? 0,
            activationStatus: isGuardActive
              ? activeGuard!.customer.activationStatus
              : lc.activationStatus ?? srv.activationStatus ?? 'Menunggu',
          };
        });
        saveFrozenCustomerCodes(syncCacheKey, nextFrozenOnSync);
        const mergedLoadedCustomers = resolvedSyncCustomers.sort(compareCustomerCode);

        const effectiveTopology =
          loaded.meta.topology &&
          (loaded.meta.topology.nodes.length > 0 ||
            Boolean(loaded.meta.topology.updatedAt) ||
            !serverTopology?.nodes?.length)
            ? loaded.meta.topology
            : serverTopology;

        const cacheKeyForPending = effectiveUser?.workspaceId || effectiveUser?.id;
        if (cacheKeyForPending && hasTopologyPendingSyncFlag(cacheKeyForPending)) {
          const pendingLocal = readLocalTopologyCache(cacheKeyForPending);
          if (pendingLocal) {
            void persistTopologyToSupabaseTables(pendingLocal, {
              allowEmptyClear: pendingLocal.nodes.length === 0,
              silent: true,
            });
          }
        }

        hydrateWorkspace(
          {
            customers: mergedLoadedCustomers,
            payments: mergedPayments,
            transactions: mergedTransactions,
            kasirDeposits: mergedDeposits,
            activities: loaded.activities,
            profile: loaded.meta.profile,
            packages: loaded.meta.packages || [],
            routers: loaded.meta.routers || [],
            oltDevices: mergedOlts,
            expenses: loaded.meta.expenses || [],
            tickets: loaded.meta.tickets || [],
            remoteDevices: loaded.meta.remoteDevices || [],
            topology: effectiveTopology,
          },
          effectiveUser
        );
        if (userIsOwner && token && !opts?.silent) {
          void pushOwnerWorkspaceWithRetry(
            token,
            {
              customers: mergedLoadedCustomers,
              payments: mergedPayments,
              transactions: mergedTransactions,
              kasirDeposits: mergedDeposits,
              expenses: loaded.meta.expenses || [],
              packages: loaded.meta.packages || [],
              tickets: loaded.meta.tickets || [],
              profile: {
                ...DEFAULT_PROFILE,
                ...(loaded.meta.profile || {}),
                paymentMethodLabels: {
                  ...DEFAULT_PAYMENT_METHOD_LABELS,
                  ...(loaded.meta.profile?.paymentMethodLabels || {}),
                },
              },
              routers: loaded.meta.routers || [],
              oltDevices: mergedOlts,
              remoteDevices: loaded.meta.remoteDevices || [],
              topology: effectiveTopology,
              activities: loaded.activities,
            },
            'sync-load',
            () => {
              lastServerSnapshotSigRef.current = '';
            }
          );
        }
        setCloudSyncStatus('synced');
        cloudSyncErrorRef.current = '';
        setCloudSyncError('');
        setLastCloudSyncAt(new Date().toISOString());
        return true;
      } catch (err) {
        if (isJwtExpiredError(err)) {
          if (typeof navigator !== 'undefined' && navigator.onLine) {
            await signOutSupabase().catch(() => {});
            loadedUserIdRef.current = null;
            workspaceReadyRef.current = false;
            setSupabaseSession(null);
            setCurrentUser(null);
          } else {
            setCloudSyncStatus('offline');
          }
          return false;
        }
        const msg = err instanceof Error ? err.message : 'Gagal memuat data dari Supabase.';
        console.error('Supabase load error:', err);
        cloudSyncErrorRef.current = msg;
        setCloudSyncError(msg);
        setCloudSyncStatus(
          typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error'
        );
        return false;
      }
    },
    [hydrateWorkspace]
  );

  const syncFromSupabase = useCallback(
    async (
      sessionUser: Session['user'],
      opts?: { silent?: boolean; accessToken?: string; resolvedUser?: AuthUser }
    ): Promise<boolean> => {
      if (syncInFlightRef.current) {
        syncQueuedRef.current = { sessionUser, opts };
        return true;
      }
      syncInFlightRef.current = true;
      let ok = false;
      try {
        ok = await executeSingleSyncFromSupabase(sessionUser, opts);
        while (syncQueuedRef.current) {
          const next = syncQueuedRef.current;
          syncQueuedRef.current = null;
          ok = await executeSingleSyncFromSupabase(next.sessionUser, next.opts);
        }
      } finally {
        syncInFlightRef.current = false;
      }
      return ok;
    },
    [executeSingleSyncFromSupabase]
  );

  // Check Supabase Auth session on boot & subscribe to persistent auth changes
  useEffect(() => {
    let active = true;
    const initialRecovery = detectPasswordRecoveryFromUrl();

    if (initialRecovery.status === 'expired') {
      passwordRecoveryModeRef.current = 'expired';
      setPasswordRecoveryState('expired');
      setPasswordRecoveryError(
        initialRecovery.message ||
          'Link reset password sudah kedaluwarsa atau tidak valid. Silakan minta link reset baru.'
      );
      setCachedServerApiToken('');
      setServerApiToken('');
      setSupabaseSession(null);
      setCurrentUser(null);
      setIsCheckingAuth(false);
    } else if (initialRecovery.status === 'recovery') {
      passwordRecoveryModeRef.current = 'active';
      setPasswordRecoveryState('active');
      setPasswordRecoveryError('');
    }

    const unsub = subscribeSupabaseAuth((session, event) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        passwordRecoveryModeRef.current = 'active';
        setPasswordRecoveryState('active');
        setPasswordRecoveryError('');
        setCachedServerApiToken('');
        setServerApiToken('');
        setSupabaseSession(null);
        setCurrentUser(null);
        loadedUserIdRef.current = null;
        workspaceReadyRef.current = false;
        return;
      }
      if (passwordRecoveryModeRef.current !== 'none') {
        // Stay on the password recovery screen until the user finishes or exits recovery.
        return;
      }
      if (!session?.user) {
        setCachedServerApiToken('');
        setServerApiToken('');
        setSupabaseSession(null);
        setCurrentUser(null);
        loadedUserIdRef.current = null;
        workspaceReadyRef.current = false;
      } else {
        void syncRbacSessionWithServer(session, { recordLoginEvent: false })
          .then((synced) => {
            if (!active || passwordRecoveryModeRef.current !== 'none') return;
            if (synced.apiToken) setServerApiToken(synced.apiToken);
            setSupabaseSession(session);
            setCurrentUser((prev) => {
              if (
                prev &&
                prev.id === synced.user.id &&
                prev.status === synced.user.status &&
                prev.accessVersion === synced.user.accessVersion &&
                prev.displayName === synced.user.displayName &&
                prev.username === synced.user.username &&
                prev.parentAdminId === synced.user.parentAdminId &&
                prev.parentAdminEmail === synced.user.parentAdminEmail &&
                JSON.stringify(prev.roles) === JSON.stringify(synced.user.roles)
              ) {
                return prev;
              }
              return synced.user;
            });
            setAuthBannerError('');
          })
          .catch((err) => {
            if (!active) return;
            if (err instanceof AccountDeletedError) {
              loadedUserIdRef.current = null;
              workspaceReadyRef.current = false;
              setCachedServerApiToken('');
              setServerApiToken('');
              setSupabaseSession(null);
              setCurrentUser(null);
              setAuthBannerError(err.message);
            }
          });
      }
    });

    (async () => {
      if (initialRecovery.status === 'expired') {
        return;
      }
      try {
        const session = await getSupabaseSession();
        if (!active) return;
        if (passwordRecoveryModeRef.current !== 'none') {
          if (initialRecovery.status === 'recovery' && !session?.user) {
            passwordRecoveryModeRef.current = 'expired';
            setPasswordRecoveryState('expired');
            setPasswordRecoveryError(
              'Link reset password sudah kedaluwarsa atau tidak valid. Silakan minta link reset baru.'
            );
          }
          setCachedServerApiToken('');
          setServerApiToken('');
          setSupabaseSession(null);
          setCurrentUser(null);
          return;
        }
        if (session?.user) {
          try {
            const synced = await syncRbacSessionWithServer(session, { recordLoginEvent: false });
            if (!active || passwordRecoveryModeRef.current !== 'none') return;
            if (synced.apiToken) setServerApiToken(synced.apiToken);
            setSupabaseSession(session);
            setCurrentUser(synced.user);
            setAuthBannerError('');
          } catch (err) {
            if (!active) return;
            if (err instanceof AccountDeletedError) {
              setCachedServerApiToken('');
              setServerApiToken('');
              setSupabaseSession(null);
              setCurrentUser(null);
              setAuthBannerError(err.message);
            }
          }
        } else {
          setCachedServerApiToken('');
          setServerApiToken('');
          setSupabaseSession(null);
          setCurrentUser(null);
          try {
            const custRes = await fetch('/api/customer/session', {
              credentials: 'include',
            });
            if (custRes.ok && active) {
              const custJson = (await custRes.json()) as {
                ok?: boolean;
                authenticated?: boolean;
                token?: string;
                portal?: CustomerPortalData;
              };
              if (custJson.authenticated && custJson.portal) {
                setCustomerToken(custJson.token || 'cookie-session');
                setCustomerPortalData(custJson.portal);
              }
            }
          } catch {
            // Non-blocking customer session restore check
          }
        }
      } finally {
        if (active) setIsCheckingAuth(false);
      }
    })();

    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Load workspace when signed in & approved + subscribe to Realtime Broadcast/Postgres + Resume checks
  useEffect(() => {
    const user = supabaseSessionRef.current?.user;
    const activeAuthUser = currentUserRef.current;
    if (!user || !activeAuthUser || activeAuthUser.status !== 'approved') return;

    const effectiveWorkspaceId = activeAuthUser.workspaceId || user.id;
    const loadKey = `${user.id}:${effectiveWorkspaceId}:${activeAuthUser.roles.join(',')}:${activeAuthUser.parentAdminId || ''}`;
    if (loadedUserIdRef.current !== loadKey) {
      if (topologySaveTimerRef.current) {
        clearTimeout(topologySaveTimerRef.current);
        topologySaveTimerRef.current = null;
      }
      workspaceReadyRef.current = false;
      syncQueuedRef.current = null;
      skipNextMetaSaveRef.current = false;
      lastSyncedMetaSignatureRef.current = '';
      lastServerSnapshotSigRef.current = '';
      lastSyncedTeamMetaSigRef.current = '';
      lastSupabaseCustStatusRef.current.clear();
      recentCustomerEditsRef.current.clear();
      lastTopologySelfWriteAtRef.current = 0;
      recentProfileEditRef.current = null;
      profileSaveInFlightRef.current = false;
      deletedCustomerIdsRef.current.clear();
      clearTrackedWorkspaceVersion();
      setCustomers([]);
      setPayments([]);
      setTransactions([]);
      setKasirDeposits([]);
      setRouters([]);
      setOltDevices([]);
      setSyncingOltId(null);
      setBackgroundSyncingOltId(null);
      setNotifications([]);
      setExpenses([]);
      setPackages([]);
      setTickets([]);
      setRemoteDevices([]);
      setRemoteOntPrefill(null);
      setActivities([]);
      setProfile(DEFAULT_PROFILE);
      setReceiptSettings(createDefaultReceiptSettings(null));
      setExtraFeesByPaymentKey({});
      setTopology({ nodes: [], edges: [], orientation: 'horizontal' });
      setTopologySyncError('');
      loadedUserIdRef.current = loadKey;
      void syncFromSupabase(user, {
        accessToken: supabaseSessionRef.current?.access_token,
        resolvedUser: activeAuthUser,
      });
    }

    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    let topoReloadTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleReload = (kind?: string) => {
      if (kind === 'topology') {
        if (topoReloadTimer) clearTimeout(topoReloadTimer);
        topoReloadTimer = setTimeout(() => {
          void syncTopologyOnlyFromSupabase();
        }, 280);
        return;
      }
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        const latestSession = supabaseSessionRef.current;
        const latestUser = currentUserRef.current;
        if (!latestSession?.user || !latestUser || latestUser.status !== 'approved') return;
        void syncFromSupabase(latestSession.user, {
          silent: true,
          accessToken: latestSession.access_token,
          resolvedUser: latestUser,
        });
      }, 450);
    };

    const unsubRealtime = subscribeSupabaseRealtime(effectiveWorkspaceId, scheduleReload, {
      listenPostgresChanges: isOwnerWorkspaceUser,
      onActivityInsert: (entry) => {
        setActivities((prev) => {
          if (prev.some((a) => a.id === entry.id)) return prev;
          return [entry, ...prev].slice(0, 300);
        });
      },
    });

    const teamPollTimer = !isOwnerWorkspaceUser
      ? setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden) return;
          const latestSession = supabaseSessionRef.current;
          const latestUser = currentUserRef.current;
          if (!latestSession?.user || !latestUser || latestUser.status !== 'approved') return;
          const nowMs = Date.now();
          if (nowMs - lastRbacCheckAtRef.current >= 15_000) {
            lastRbacCheckAtRef.current = nowMs;
            void syncRbacSessionWithServer(latestSession, { recordLoginEvent: false })
              .then((synced) => {
                if (synced.apiToken) setServerApiToken(synced.apiToken);
                setCurrentUser((prev) => {
                  if (
                    prev &&
                    prev.status === synced.user.status &&
                    prev.accessVersion === synced.user.accessVersion &&
                    prev.parentAdminId === synced.user.parentAdminId &&
                    JSON.stringify(prev.roles) === JSON.stringify(synced.user.roles)
                  ) {
                    return prev;
                  }
                  return synced.user;
                });
              })
              .catch((err) => {
                if (err instanceof AccountDeletedError) {
                  loadedUserIdRef.current = null;
                  workspaceReadyRef.current = false;
                  setCachedServerApiToken('');
                  setServerApiToken('');
                  setSupabaseSession(null);
                  setCurrentUser(null);
                  setAuthBannerError(err.message);
                }
              });
          }
          void syncFromSupabase(latestSession.user, {
            silent: true,
            accessToken: latestSession.access_token,
            resolvedUser: currentUserRef.current || latestUser,
          });
        }, 300_000)
      : null;

    const verifyActiveUserAndSync = async (force = false) => {
      const nowMs = Date.now();
      if (!force && nowMs - lastResumeSyncAtRef.current < 1500) return;
      lastResumeSyncAtRef.current = nowMs;

      const latestSession = await ensureFreshSupabaseSession(false).catch(() => supabaseSessionRef.current);
      if (!latestSession?.user) return;

      // Re-validate RBAC status/deletion cleanly on resume (throttled >= 5s)
      if (force || nowMs - lastRbacCheckAtRef.current >= 5000) {
        lastRbacCheckAtRef.current = nowMs;
        try {
          const synced = await syncRbacSessionWithServer(latestSession, { recordLoginEvent: false });
          if (synced.apiToken) setServerApiToken(synced.apiToken);
          setCurrentUser((prev) => {
            if (
              prev &&
              prev.status === synced.user.status &&
              prev.accessVersion === synced.user.accessVersion &&
              JSON.stringify(prev.roles) === JSON.stringify(synced.user.roles)
            ) {
              return prev;
            }
            return synced.user;
          });
        } catch (err) {
          if (err instanceof AccountDeletedError) {
            loadedUserIdRef.current = null;
            workspaceReadyRef.current = false;
            setCachedServerApiToken('');
            setServerApiToken('');
            setSupabaseSession(null);
            setCurrentUser(null);
            setAuthBannerError(err.message);
            return;
          }
        }
      }

      const latestUser = currentUserRef.current;
      if (!latestUser || latestUser.status !== 'approved') return;
      const cacheKey = latestUser.workspaceId || latestUser.id;
      if (cacheKey && hasTopologyPendingSyncFlag(cacheKey)) {
        const localTopo = readLocalTopologyCache(cacheKey) || topologyRef.current;
        await persistTopologyToSupabaseTables(localTopo, { silent: true });
      }
      void syncFromSupabase(latestSession.user, {
        silent: true,
        accessToken: latestSession.access_token,
        resolvedUser: latestUser,
      });
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void verifyActiveUserAndSync(false);
      }
    };
    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        void verifyActiveUserAndSync(false);
      }
    };
    const handleOnline = () => {
      setTopologySyncStatus('syncing');
      void verifyActiveUserAndSync(true);
    };
    const handleOffline = () => {
      setCloudSyncStatus('offline');
      setTopologySyncStatus('offline');
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      if (topoReloadTimer) clearTimeout(topoReloadTimer);
      if (teamPollTimer) clearInterval(teamPollTimer);
      unsubRealtime();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [
    supabaseSession?.user?.id,
    currentUser?.id,
    currentUser?.status,
    currentUser?.workspaceId,
    isOwnerWorkspaceUser,
    syncFromSupabase,
  ]);

  // Durable metadata signature (excludes ephemeral MikroTik/OLT telemetry & JWT token churn)
  const persistentMetaSignature = useMemo(() => {
    return JSON.stringify({
      profile: {
        ...DEFAULT_PROFILE,
        ...profile,
        paymentMethodLabels: {
          ...DEFAULT_PAYMENT_METHOD_LABELS,
          ...(profile.paymentMethodLabels || {}),
        },
      },
      packages,
      routers: routers
        .filter((r) => !r.ephemeral)
        .map((r) => ({
          id: r.id,
          name: r.name,
          host: r.host,
          port: r.port,
          mode: r.mode,
          connectionLabel: r.connectionLabel || '',
          username: r.username,
          password: r.keepPassword === false ? '' : r.password,
          isolirProfile: r.isolirProfile,
          keepPassword: r.keepPassword !== false,
        })),
      oltDevices: oltDevices.map((o) => ({
        id: o.id,
        name: o.name,
        vendor: o.vendor,
        host: o.host,
        port: o.port,
        mode: o.mode,
        accessType: o.accessType || 'direct',
        vpnType: o.vpnType || '',
        vpnRouterId: o.vpnRouterId || '',
        localHost: o.localHost || '',
        localPort: o.localPort || 0,
        wanForwardPort: o.wanForwardPort || 0,
        autoSyncSeconds: normalizeAutoSyncSeconds(o.autoSyncSeconds),
        notes: o.notes || '',
        username: o.username,
        password: o.keepPassword === false ? '' : o.password,
        keepPassword: o.keepPassword !== false,
      })),
      kasirDeposits,
      expenses,
      tickets,
      remoteDevices,
      topology:
        topology.nodes.length > 0 || topology.edges.length > 0 || topology.updatedAt
          ? topology
          : null,
      customerExtras: customers.map((c) => ({
        id: c.id,
        supabaseId: c.supabaseId || '',
        mikrotikStatus: c.mikrotikStatus || 'Aktif',
        firstBillingDate: c.firstBillingDate || '',
        installationDate: c.installationDate || '',
        installationFee: typeof c.installationFee === 'number' ? c.installationFee : 0,
        activationStatus: c.activationStatus || 'Menunggu',
        pppoeUsername: c.pppoeUsername || '',
        pppoeProfile: c.pppoeProfile || '',
        previousPppoeProfile: c.previousPppoeProfile || '',
        localAddress: c.localAddress || '',
        remoteAddress: c.remoteAddress || '',
        routerId: c.routerId || '',
        offlineSinceAt: c.offlineSinceAt || '',
        offlineReason: c.offlineReason || '',
        ontBrand: c.ontBrand || '',
        ontProtocol: c.ontProtocol || '',
        ontPort: c.ontPort || 0,
        connectedDevicesCount:
          typeof c.connectedDevicesCount === 'number' ? c.connectedDevicesCount : null,
        connectedDevicesUpdatedAt: c.connectedDevicesUpdatedAt || '',
      })),
    });
  }, [
    profile,
    packages,
    routers,
    oltDevices,
    kasirDeposits,
    expenses,
    tickets,
    remoteDevices,
    topology,
    customers,
  ]);

  // Persist customer Online/Offline/Isolir status transitions back to Supabase customers table
  useEffect(() => {
    const userId = supabaseSession?.user?.id;
    if (!userId || !workspaceReadyRef.current || !isOwnerWorkspaceUser) return;
    if (lastSupabaseCustStatusRef.current.size === 0) return;

    const changedRows = customers.filter((c) => {
      if (!c.supabaseId) return false;
      const recorded = lastSupabaseCustStatusRef.current.get(c.supabaseId);
      if (!recorded) return false;
      return recorded !== (c.mikrotikStatus || 'Aktif');
    });
    if (changedRows.length === 0) return;

    const timer = setTimeout(() => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void batchUpsertCustomersToSupabase(userId, changedRows)
        .then(() => {
          for (const c of changedRows) {
            if (c.supabaseId) {
              lastSupabaseCustStatusRef.current.set(c.supabaseId, c.mikrotikStatus || 'Aktif');
            }
          }
        })
        .catch(() => {});
    }, 2000);

    return () => clearTimeout(timer);
  }, [customers, isOwnerWorkspaceUser, supabaseSession?.user?.id]);

  useEffect(() => {
    if (!workspaceReadyRef.current) return;
    const cacheKey = currentUser?.workspaceId || currentUser?.id;
    if (!cacheKey) return;
    writeCustomerOfflineCache(cacheKey, customers);
    if (topology.nodes.length > 0 || topology.edges.length > 0 || topology.updatedAt) {
      writeLocalTopologyCache(cacheKey, topology);
    }
  }, [customers, topology, currentUser?.id, currentUser?.workspaceId, writeCustomerOfflineCache]);

  // Debounced sync of durable workspace metadata & Admin-team shared mirror
  useEffect(() => {
    const userId = supabaseSession?.user?.id;
    const token = supabaseSession?.access_token;
    const effectiveWorkspaceId = currentUser?.workspaceId || userId || '';
    if (!userId || !workspaceReadyRef.current || currentUser?.status !== 'approved') return;
    if (skipNextMetaSaveRef.current) {
      skipNextMetaSaveRef.current = false;
      return;
    }

    const offlineStatusSig = customers
      .filter((c) => (c.mikrotikStatus ?? 'Aktif') !== 'Aktif')
      .map((c) => `${c.id}:${c.mikrotikStatus || ''}:${c.offlineSinceAt || ''}:${c.offlineReason || ''}`)
      .join(',');

    const metaChanged = isOwnerWorkspaceUser
      ? persistentMetaSignature !== lastSyncedMetaSignatureRef.current
      : persistentMetaSignature !== lastSyncedTeamMetaSigRef.current;
    const serverSnapshotSig = isOwnerWorkspaceUser
      ? `${persistentMetaSignature}|${customers.length}|${payments.length}|${transactions.length}|${activities.length}|${offlineStatusSig}`
      : '';
    const serverChanged = isOwnerWorkspaceUser && serverSnapshotSig !== lastServerSnapshotSigRef.current;

    if (!metaChanged && !serverChanged) {
      return;
    }

    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const timer = setTimeout(() => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setCloudSyncStatus('offline');
        return;
      }
      // Strict guard: abort debounced write if account or workspace changed since scheduling
      const activeSessUserId = supabaseSessionRef.current?.user?.id;
      const activeWsNow = currentUserRef.current?.workspaceId || currentUserRef.current?.id || '';
      if (!workspaceReadyRef.current || activeSessUserId !== userId || activeWsNow !== effectiveWorkspaceId) {
        return;
      }

      if (isOwnerWorkspaceUser) {
        if (metaChanged) {
          setCloudSyncStatus('syncing');
          const targetSig = persistentMetaSignature;
          void saveUserWorkspaceMetaToSupabase(userId, {
            profile,
            packages,
            routers,
            oltDevices,
            kasirDeposits,
            expenses,
            tickets,
            remoteDevices,
            topology,
            customers,
          })
            .then(async () => {
              lastSyncedMetaSignatureRef.current = targetSig;
              const activeToken =
                serverApiToken || (await ensureServerApiToken(false).catch(() => '')) || authToken;
              let pushedOk = true;
              if (activeToken) {
                lastServerSnapshotSigRef.current = serverSnapshotSig;
                pushedOk = await pushOwnerWorkspaceWithRetry(
                  activeToken,
                  {
                    customers,
                    payments,
                    transactions,
                    kasirDeposits,
                    expenses,
                    packages,
                    tickets,
                    profile,
                    routers,
                    oltDevices,
                    remoteDevices,
                    topology,
                    activities,
                  },
                  'meta-sync',
                  () => {
                    lastServerSnapshotSigRef.current = '';
                  }
                );
              }
              if (!pushedOk) {
                return;
              }
              void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'meta');
              setCloudSyncStatus('synced');
              setCloudSyncError('');
              setLastCloudSyncAt(new Date().toISOString());
            })
            .catch((err) => {
              if (isJwtExpiredError(err) && typeof navigator !== 'undefined' && navigator.onLine) {
                void signOutSupabase().catch(() => {});
                setServerApiToken('');
                setSupabaseSession(null);
                setCurrentUser(null);
                return;
              }
              const errMsg = err instanceof Error ? err.message : 'Gagal menyinkronkan metadata ke Supabase.';
              setCloudSyncError(errMsg);
              setCloudSyncStatus('error');

              // Backoff retry if rate-limited so cloud badge recovers automatically
              if (errMsg.toLowerCase().includes('terlalu banyak') || errMsg.toLowerCase().includes('rate')) {
                retryTimer = setTimeout(() => {
                  if (persistentMetaSignature !== lastSyncedMetaSignatureRef.current) {
                    void saveUserWorkspaceMetaToSupabase(userId, {
                      profile,
                      packages,
                      routers,
                      oltDevices,
                      kasirDeposits,
                      expenses,
                      tickets,
                      remoteDevices,
                      topology,
                      customers,
                    })
                      .then(() => {
                        lastSyncedMetaSignatureRef.current = persistentMetaSignature;
                        void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'meta');
                        setCloudSyncStatus('synced');
                        setCloudSyncError('');
                        setLastCloudSyncAt(new Date().toISOString());
                      })
                      .catch(() => {});
                  }
                }, 12_000);
              }
            });
        } else if (serverChanged && (serverApiToken || token)) {
          void ensureServerApiToken(false)
            .then((apiTok) => {
              const activeToken = apiTok || authToken;
              if (!activeToken) return;
              lastServerSnapshotSigRef.current = serverSnapshotSig;
              return pushOwnerWorkspaceWithRetry(
                activeToken,
                {
                  customers,
                  payments,
                  transactions,
                  kasirDeposits,
                  expenses,
                  packages,
                  tickets,
                  profile,
                  routers,
                  oltDevices,
                  remoteDevices,
                  topology,
                  activities,
                },
                'server-diff-sync',
                () => {
                  lastServerSnapshotSigRef.current = '';
                }
              );
            })
            .catch((err) => {
              lastServerSnapshotSigRef.current = '';
              console.error('[WorkspaceSync] Gagal mengambil token API saat push snapshot tim:', err);
            });
        }
      } else if (metaChanged && (serverApiToken || token)) {
        setCloudSyncStatus('syncing');
        const targetTeamSig = persistentMetaSignature;
        void ensureServerApiToken(false)
          .then((apiTok) => {
            const activeToken = apiTok || authToken;
            return mutateSharedWorkspaceOnServer(activeToken, 'meta_change', {
              tickets,
              routers,
              oltDevices,
              remoteDevices,
              topology,
              expenses,
            });
          })
          .then(() => {
            lastSyncedTeamMetaSigRef.current = targetTeamSig;
            void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'meta');
            setCloudSyncStatus('synced');
            setCloudSyncError('');
            setLastCloudSyncAt(new Date().toISOString());
          })
          .catch((err) => {
            setCloudSyncError(err instanceof Error ? err.message : 'Gagal sinkronisasi tim.');
            setCloudSyncStatus('error');
          });
      }
    }, 800);

    return () => {
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [
    supabaseSession?.user?.id,
    currentUser?.status,
    currentUser?.workspaceId,
    isOwnerWorkspaceUser,
    persistentMetaSignature,
    profile,
    packages,
    routers,
    oltDevices,
    kasirDeposits,
    expenses,
    tickets,
    remoteDevices,
    topology,
    customers,
    payments,
    transactions,
    activities,
  ]);

  // --- NAVIGATION & FILTERS (terkunci ke WIB / Asia/Jakarta) ---
  const wibNowInit = getNowWibParts();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [selectedMonth, setSelectedMonth] = useState<number>(wibNowInit.month);
  const [selectedYear, setSelectedYear] = useState<number>(wibNowInit.year);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('Semua');
  const [customerStatusFilter, setCustomerStatusFilter] = useState<'Semua' | MikrotikCustomerStatus>('Semua');
  const [customerSearchResetToken, setCustomerSearchResetToken] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // --- MODALS & FEEDBACK ---
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [payingTarget, setPayingTarget] = useState<Customer | null>(null);
  const [quickPayOpen, setQuickPayOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [browserNotifPermission, setBrowserNotifPermission] = useState<string>(() => {
    return typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  });

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState>({
    isOpen: false,
    title: '',
    message: '',
    confirmLabel: 'Konfirmasi',
    variant: 'danger',
    onConfirm: () => {},
  });

  const showToast = useCallback(
    (text: string, type: ToastMessage['type'] = 'success', durationMs = 3600) => {
      const id = Date.now() + Math.random();
      setToast({ id, text, type });
      setTimeout(() => {
        setToast((current) => (current?.id === id ? null : current));
      }, durationMs);
    },
    []
  );

  useEffect(() => {
    const handleConflict: WorkspaceConflictHandler = () => {
      const msg =
        'Data workspace telah berubah di perangkat/sesi lain. Perubahan sebelumnya belum tersimpan — memuat ulang data terbaru.';
      lastServerSnapshotSigRef.current = '';
      skipNextMetaSaveRef.current = true;
      cloudSyncErrorRef.current = msg;
      setCloudSyncError(msg);
      setCloudSyncStatus('error');

      const now = Date.now();
      if (now - lastConflictToastAtRef.current > 2500) {
        lastConflictToastAtRef.current = now;
        showToast(msg, 'warning', 7000);
      }

      if (conflictReloadInFlightRef.current) return;
      const latestSession = supabaseSessionRef.current;
      if (!latestSession?.user) return;
      conflictReloadInFlightRef.current = true;
      void syncFromSupabase(latestSession.user, {
        silent: true,
        accessToken: latestSession.access_token,
        resolvedUser: currentUserRef.current || undefined,
      })
        .then((reloaded) => {
          if (reloaded) {
            skipNextMetaSaveRef.current = true;
            showToast(
              'Data terbaru berhasil dimuat ulang. Perubahan sebelumnya belum tersimpan — silakan periksa dan ulangi bila perlu.',
              'warning',
              7000
            );
          } else {
            showToast(
              'Perubahan sebelumnya belum tersimpan dan gagal memuat ulang data otomatis. Silakan refresh halaman.',
              'error',
              7000
            );
          }
        })
        .finally(() => {
          conflictReloadInFlightRef.current = false;
        });
    };

    globalWorkspaceConflictHandler = handleConflict;
    return () => {
      if (globalWorkspaceConflictHandler === handleConflict) {
        globalWorkspaceConflictHandler = null;
      }
    };
  }, [showToast, syncFromSupabase]);

  const recordActivity = useCallback(
    (action: string, detail: string, category: ActivityCategory) => {
      if (!currentUser) return;
      const canSeeLogin = isSuperAdminUser(currentUser);
      if (category === 'auth' && !canSeeLogin) {
        // Login/auth audit events are visible ONLY to Super Admin (already recorded server-side)
        return;
      }
      const timestamp = new Date().toISOString();
      const entry: ActivityLogEntry = {
        id: generateUuid(),
        username: currentUser.username,
        action,
        detail,
        category,
        deviceLabel: detectBrowserDeviceLabel(),
        timestamp,
      };
      const isNotif = isNotificationActivity(entry);
      if (isNotif) {
        const semKey = buildNotificationSemanticKey({
          title: entry.action,
          subtitle: entry.detail,
        });
        const nowMs = Date.now();
        const lastAt = recentStatusActivityKeysRef.current.get(semKey) ?? 0;
        if (nowMs - lastAt < 15_000) {
          // Suppress duplicate log insertion for identical transition within 15 seconds
          return;
        }
        recentStatusActivityKeysRef.current.set(semKey, nowMs);
        seenNotifActivityIdsRef.current.add(entry.id);
        seenNotifSemanticTimesRef.current.set(semKey, parseTimestampUtcMs(timestamp) || nowMs);
        if (recentStatusActivityKeysRef.current.size > 150) {
          for (const [k, ts] of recentStatusActivityKeysRef.current.entries()) {
            if (nowMs - ts > 60_000) recentStatusActivityKeysRef.current.delete(k);
          }
        }
      }
      setActivities((prev) => {
        if (prev.some((a) => a.id === entry.id)) return prev;
        return [entry, ...prev].slice(0, 80);
      });
      if (supabaseSession?.user?.id) {
        const effWsId = currentUser.workspaceId || supabaseSession.user.id;
        if (isAdminUser(currentUser)) {
          void insertActivityLogToSupabase(supabaseSession.user.id, entry)
            .then(() => {
              setCloudSyncStatus('synced');
              setLastCloudSyncAt(new Date().toISOString());
              if (isNotif) {
                void broadcastSupabaseWorkspaceChange(effWsId, 'activity');
              }
            })
            .catch(() => {
              // Non-blocking activity log insert
            });
        } else if (isNotif) {
          void broadcastSupabaseWorkspaceChange(effWsId, 'activity');
        }
      }
    },
    [currentUser, supabaseSession?.user?.id]
  );

  // Hydrate notification sound prefs & read IDs per logged-in user
  useEffect(() => {
    const uid = currentUser?.id;
    setNotifSoundPrefs(loadNotificationSoundPrefs(uid));
    setNotifReadIds(loadNotificationReadIds(uid));
    seenNotifActivityIdsRef.current = new Set();
    seenNotifSemanticTimesRef.current = new Map();
    recentStatusActivityKeysRef.current = new Map();
    notifInitialSeededRef.current = false;
  }, [currentUser?.id]);

  // Seed seen notification IDs after first load and chime ONCE per newly arriving unique event
  useEffect(() => {
    const notifItems = activities.filter(isNotificationActivity);
    if (!notifInitialSeededRef.current) {
      if (workspaceReadyRef.current || notifItems.length > 0) {
        for (const act of notifItems) {
          seenNotifActivityIdsRef.current.add(act.id);
          const semKey = buildNotificationSemanticKey({
            title: act.action,
            subtitle: act.detail,
          });
          const tsMs = parseTimestampUtcMs(act.timestamp) || Date.now();
          seenNotifSemanticTimesRef.current.set(semKey, tsMs);
        }
        if (workspaceReadyRef.current) {
          notifInitialSeededRef.current = true;
        }
      }
      return;
    }
    let soundKeyToPlay: string | null = null;
    for (const act of notifItems) {
      if (seenNotifActivityIdsRef.current.has(act.id)) continue;
      seenNotifActivityIdsRef.current.add(act.id);
      const semKey = buildNotificationSemanticKey({
        title: act.action,
        subtitle: act.detail,
      });
      const tsMs = parseTimestampUtcMs(act.timestamp) || Date.now();
      const prevTs = seenNotifSemanticTimesRef.current.get(semKey) ?? 0;
      seenNotifSemanticTimesRef.current.set(semKey, Math.max(prevTs, tsMs));
      if (Math.abs(tsMs - prevTs) <= 15_000) {
        continue;
      }
      if (!soundKeyToPlay) {
        soundKeyToPlay = semKey;
      }
    }
    if (soundKeyToPlay && notifSoundPrefsRef.current.enabled) {
      void playNotificationSound(notifSoundPrefsRef.current.tone, soundKeyToPlay);
    }
  }, [activities]);

  const handleChangeNotifSoundPrefs = useCallback(
    (next: NotificationSoundPrefs) => {
      setNotifSoundPrefs(next);
      saveNotificationSoundPrefs(currentUser?.id, next);
    },
    [currentUser?.id]
  );

  const handleTestNotifSound = useCallback(
    (tone?: NotificationSoundTone) => {
      void playNotificationSound(tone || notifSoundPrefsRef.current.tone);
    },
    []
  );

  const handleMarkAllNotifRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setNotifReadIds((prev) => {
      const next = new Set(prev);
      for (const act of activities) {
        if (isNotificationActivity(act)) {
          next.add(act.id);
        }
      }
      for (const ev of notifications) {
        next.add(ev.id);
      }
      saveNotificationReadIds(currentUser?.id, next);
      return next;
    });
  }, [activities, currentUser?.id, notifications]);

  const unreadNotifBadgeCount = useMemo(() => {
    const rawItems: Array<{
      id: string;
      timestamp: string;
      semanticKey: string;
      unread: boolean;
      preferKeep?: boolean;
    }> = [];
    for (const act of activities.filter(isNotificationActivity)) {
      rawItems.push({
        id: act.id,
        timestamp: act.timestamp,
        semanticKey: buildNotificationSemanticKey({
          title: act.action,
          subtitle: act.detail,
        }),
        unread: !notifReadIds.has(act.id),
        preferKeep: hasOfficialCustomerCode(`${act.action} ${act.detail}`),
      });
    }
    for (const ev of notifications) {
      rawItems.push({
        id: ev.id,
        timestamp: ev.timestamp,
        semanticKey: buildNotificationSemanticKey({
          customerId: ev.customerId,
          customerName: ev.customerName,
          pppoeUsername: ev.pppoeUsername,
          prevStatus: ev.prevStatus,
          newStatus: ev.newStatus,
        }),
        unread: !notifReadIds.has(ev.id) && !ev.read,
        preferKeep: hasOfficialCustomerCode(`${ev.customerName} ${ev.customerId}`),
      });
    }
    return deduplicateNotificationItems(rawItems, 15000, 50).filter((it) => it.unread).length;
  }, [activities, notifReadIds, notifications]);

  const pushBrowserNotification = useCallback((title: string, body: string) => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(title, { body });
      } catch {
        // Ignore browser notification restrictions inside iframe
      }
    }
  }, []);

  const recordStatusEvents = useCallback(
    (newEvents: StatusNotificationEvent[]) => {
      if (!newEvents.length) return;
      setNotifications((prev) => [...newEvents, ...prev].slice(0, 50));
      const latest = newEvents[0];
      const msg = `${latest.customerName} → ${latest.newStatus} (${formatDateTimeIndo(
        latest.timestamp
      )})`;
      showToast(
        newEvents.length > 1
          ? `${newEvents.length} perubahan status pelanggan (${latest.newStatus})`
          : msg,
        latest.newStatus === 'Isolir'
          ? 'error'
          : latest.newStatus === 'Non Aktif'
          ? 'warning'
          : 'success'
      );
      pushBrowserNotification('Status Pelanggan MikroTik', msg);
    },
    [pushBrowserNotification, showToast]
  );

  // --- AUTH HANDLERS ---
  const handleSupabaseAuthSuccess = useCallback(
    async (session: Session) => {
      try {
        setAuthBannerError('');
        const synced = await syncRbacSessionWithServer(session, { recordLoginEvent: true });
        if (synced.apiToken) setServerApiToken(synced.apiToken);
        setSupabaseSession(session);
        setCurrentUser(synced.user);
        workspaceReadyRef.current = false;
        loadedUserIdRef.current = null;
        if (synced.user.status === 'approved') {
          await syncFromSupabase(session.user, {
            accessToken: session.access_token,
            resolvedUser: synced.user,
          });
          if (isSuperAdminUser(synced.user)) {
            recordActivity(
              'Login ke Cloud Supabase',
              `Akun ${session.user.email || session.user.id} masuk dan menyinkronkan data.`,
              'auth'
            );
          }
        }
      } catch (err) {
        if (err instanceof AccountDeletedError) {
          workspaceReadyRef.current = false;
          loadedUserIdRef.current = null;
          setCachedServerApiToken('');
          setServerApiToken('');
          setSupabaseSession(null);
          setCurrentUser(null);
          setAuthBannerError(err.message);
        }
      }
    },
    [recordActivity, syncFromSupabase]
  );

  const handleRefreshAccountStatus = useCallback(async () => {
    if (!supabaseSession) return;
    try {
      const synced = await syncRbacSessionWithServer(supabaseSession, { recordLoginEvent: false });
      if (synced.apiToken) setServerApiToken(synced.apiToken);
      setCurrentUser(synced.user);
      if (synced.user.status === 'approved') {
        loadedUserIdRef.current = null;
        await syncFromSupabase(supabaseSession.user, {
          accessToken: supabaseSession.access_token,
          resolvedUser: synced.user,
        });
        showToast('Akun Anda telah disetujui! Selamat datang.');
      } else {
        showToast('Akun masih menunggu persetujuan.', 'info');
      }
    } catch (err) {
      if (err instanceof AccountDeletedError) {
        loadedUserIdRef.current = null;
        workspaceReadyRef.current = false;
        setCachedServerApiToken('');
        setServerApiToken('');
        setSupabaseSession(null);
        setCurrentUser(null);
        setAuthBannerError(err.message);
      }
    }
  }, [showToast, supabaseSession, syncFromSupabase]);

  const handleLogout = useCallback(async () => {
    try {
      await signOutSupabase();
    } catch {
      // Ignore logout network error
    }
    loadedUserIdRef.current = null;
    workspaceReadyRef.current = false;
    syncQueuedRef.current = null;
    deletedCustomerIdsRef.current.clear();
    lastSyncedMetaSignatureRef.current = '';
    lastServerSnapshotSigRef.current = '';
    recentProfileEditRef.current = null;
    profileSaveInFlightRef.current = false;
    setCachedServerApiToken('');
    setServerApiToken('');
    setSupabaseSession(null);
    setCurrentUser(null);
    setCustomers([]);
    setPayments([]);
    setTransactions([]);
    setKasirDeposits([]);
    setRouters([]);
    setOltDevices([]);
    setSyncingOltId(null);
    setBackgroundSyncingOltId(null);
    setNotifications([]);
    setExpenses([]);
    setPackages([]);
    setTickets([]);
    setRemoteDevices([]);
    if (topologySaveTimerRef.current) {
      clearTimeout(topologySaveTimerRef.current);
      topologySaveTimerRef.current = null;
    }
    lastTopologySelfWriteAtRef.current = 0;
    setTopology({ nodes: [], edges: [], orientation: 'horizontal' });
    setTopologySyncStatus('synced');
    setTopologySyncError('');
    setActivities([]);
    setRemoteOntPrefill(null);
    setLastCloudSyncAt(null);
    setProfile(DEFAULT_PROFILE);
    setReceiptSettings(createDefaultReceiptSettings(null));
    setExtraFeesByPaymentKey({});
  }, []);

  const handleCustomerLogout = useCallback(() => {
    void fetch('/api/auth/customer-logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    }).catch(() => {});
    setCustomerToken('');
    setCustomerPortalData(null);
  }, []);

  const handleManualSyncNow = useCallback(async () => {
    if (!supabaseSession?.user) return;
    const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession.user.id;
    if (isOwnerWorkspaceUser && persistentMetaSignature !== lastSyncedMetaSignatureRef.current) {
      setCloudSyncStatus('syncing');
      try {
        await saveUserWorkspaceMetaToSupabase(supabaseSession.user.id, {
          profile,
          packages,
          routers,
          oltDevices,
          kasirDeposits,
          expenses,
          tickets,
          remoteDevices,
          topology,
          customers,
        });
        lastSyncedMetaSignatureRef.current = persistentMetaSignature;
        void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'meta');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal menyimpan perubahan ke Supabase.';
        cloudSyncErrorRef.current = msg;
        setCloudSyncError(msg);
        setCloudSyncStatus('error');
        showToast(msg, 'error');
        return;
      }
    }
    const ok = await syncFromSupabase(supabaseSession.user);
    if (ok) {
      showToast('Data berhasil disinkronkan dengan Supabase Cloud');
    } else {
      showToast(
        cloudSyncErrorRef.current || 'Gagal menyinkronkan data dengan Supabase Cloud',
        'error'
      );
    }
  }, [
    currentUser?.workspaceId,
    customers,
    expenses,
    isOwnerWorkspaceUser,
    kasirDeposits,
    oltDevices,
    packages,
    persistentMetaSignature,
    profile,
    remoteDevices,
    routers,
    showToast,
    supabaseSession?.user,
    syncFromSupabase,
    tickets,
    topology,
  ]);

  // --- BILLING RECORDS FOR SELECTED MONTH/YEAR ---
  const billingRecords = useMemo<BillingRecord[]>(() => {
    return [...customers]
      .filter((customer) =>
        isCustomerBillableForPeriod(customer, selectedMonth, selectedYear)
      )
      .sort((a, b) => compareRemoteAddress(a.lastIpAddress, b.lastIpAddress))
      .map((customer) => {
        const rawPayment =
          payments.find(
            (p) =>
              p.customerId === customer.id &&
              p.billingMonth === selectedMonth &&
              p.billingYear === selectedYear
          ) ?? null;
        const extraKey = buildPaymentExtraFeeKey(customer.id, selectedYear, selectedMonth);
        const storedExtras = extraFeesByPaymentKey[extraKey];
        const payment = rawPayment
          ? {
              ...rawPayment,
              ...(storedExtras && storedExtras.length > 0
                ? { extraFees: storedExtras }
                : rawPayment.extraFees
                ? { extraFees: rawPayment.extraFees }
                : {}),
            }
          : null;
        const status = getBillStatus(
          payment,
          selectedMonth,
          selectedYear,
          profile.dueDay
        );
        return { customer, payment, status };
      });
  }, [customers, payments, selectedMonth, selectedYear, profile.dueDay, extraFeesByPaymentKey]);

  const deferredCustomerCount = useMemo(
    () =>
      customers.filter(
        (c) => !isCustomerBillableForPeriod(c, selectedMonth, selectedYear)
      ).length,
    [customers, selectedMonth, selectedYear]
  );

  // --- DASHBOARD STATS ---
  const dashboardStats = useMemo(() => {
    let lunasCount = 0;
    let belumBayarCount = 0;
    let terlambatCount = 0;
    let totalBRI = 0;
    let totalDana = 0;
    let totalTunai = 0;
    let briCount = 0;
    let danaCount = 0;
    let tunaiCount = 0;
    let adminMainBalance = 0;
    let kasirHeldBalance = 0;
    let kasirPendingDepositBalance = 0;
    const lateList: BillingRecord[] = [];

    const billableActiveCustomers = customers.filter(
      (c) =>
        (c.mikrotikStatus ?? 'Aktif') !== 'Non Aktif' &&
        isCustomerBillableForPeriod(c, selectedMonth, selectedYear)
    );
    const activeCustomerCount = billableActiveCustomers.length;
    const estimatedTotalIncome = billableActiveCustomers.reduce(
      (sum, c) => sum + (Number(c.monthlyFee) || 0),
      0
    );

    billingRecords.forEach((rec) => {
      if (rec.status === 'Lunas') {
        lunasCount++;
        const amt = Number(rec.payment?.amount || 0);
        if (rec.payment?.method === 'Transfer BRI') {
          totalBRI += amt;
          briCount++;
        } else if (rec.payment?.method === 'Transfer Dana') {
          totalDana += amt;
          danaCount++;
        } else if (rec.payment?.method === 'Tunai') {
          totalTunai += amt;
          tunaiCount++;
        }
        const depSt = rec.payment?.depositStatus;
        if (depSt === 'held_kasir') {
          kasirHeldBalance += amt;
        } else if (depSt === 'pending_deposit') {
          kasirPendingDepositBalance += amt;
        } else {
          adminMainBalance += amt;
        }
      } else if (rec.status === 'Belum Bayar') {
        belumBayarCount++;
      } else {
        terlambatCount++;
        lateList.push(rec);
      }
    });

    let bookkeepingIncome = 0;
    let totalExpenses = 0;
    expenses.forEach((ex) => {
      const [y, m] = ex.date.split('-').map(Number);
      if (y === selectedYear && m === selectedMonth) {
        const amt = Number(ex.amount) || 0;
        if (ex.type === 'income') {
          bookkeepingIncome += amt;
        } else {
          totalExpenses += amt;
        }
      }
    });

    const totalIncome = totalBRI + totalDana + totalTunai;

    let mikrotikAktif = 0;
    let mikrotikNonAktif = 0;
    let mikrotikIsolir = 0;
    let mikrotikTotalPppoe = 0;

    const connectedRouters = routers.filter(
      (r) =>
        r.lastSyncStatus === 'connected' &&
        (typeof r.totalSecrets === 'number' ||
          (Array.isArray(r.syncedSecrets) && r.syncedSecrets.length > 0))
    );

    if (connectedRouters.length > 0) {
      connectedRouters.forEach((r) => {
        const counts = getPppoeSecretCounts(r);
        mikrotikTotalPppoe += counts.total;
        mikrotikAktif += counts.aktif;
        mikrotikNonAktif += counts.nonAktif;
        mikrotikIsolir += counts.isolir;
      });
    } else {
      customers.forEach((c) => {
        const st = c.mikrotikStatus ?? 'Aktif';
        if (st === 'Aktif') mikrotikAktif++;
        else if (st === 'Isolir') mikrotikIsolir++;
        else mikrotikNonAktif++;
      });
      mikrotikTotalPppoe = customers.length;
    }

    return {
      totalCustomers: customers.length,
      activeCustomerCount,
      estimatedTotalIncome,
      lunasCount,
      belumBayarCount,
      terlambatCount,
      totalBRI,
      totalDana,
      totalTunai,
      briCount,
      danaCount,
      tunaiCount,
      totalIncome,
      adminMainBalance,
      kasirHeldBalance,
      kasirPendingDepositBalance,
      totalExpenses,
      netIncome: totalIncome + bookkeepingIncome - totalExpenses,
      mikrotikAktif,
      mikrotikNonAktif,
      mikrotikIsolir,
      mikrotikTotalPppoe,
      hasConnectedMikrotik: connectedRouters.length > 0,
      lateList,
    };
  }, [billingRecords, customers, expenses, routers, selectedMonth, selectedYear]);

  // --- FILTERED LISTS ---
  const filteredRecords = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return billingRecords.filter((rec) => {
      const matchStatus = statusFilter === 'Semua' || rec.status === statusFilter;
      const matchSearch =
        !q ||
        rec.customer.name.toLowerCase().includes(q) ||
        rec.customer.id.toLowerCase().includes(q) ||
        rec.customer.address.toLowerCase().includes(q) ||
        rec.customer.whatsapp.includes(q);
      return matchStatus && matchSearch;
    });
  }, [billingRecords, statusFilter, searchQuery]);

  const customerStatusCounts = useMemo(() => {
    let aktif = 0;
    let nonAktif = 0;
    let isolir = 0;
    for (const c of customers) {
      const st = c.mikrotikStatus ?? 'Aktif';
      if (st === 'Aktif') aktif++;
      else if (st === 'Isolir') isolir++;
      else nonAktif++;
    }
    return {
      total: customers.length,
      aktif,
      nonAktif,
      isolir,
    };
  }, [customers]);

  const sortedCustomers = useMemo(() => {
    return [...customers].sort(compareCustomerCode);
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim().replace(/\s+/g, ' ');
    const qDigits = q.replace(/[^0-9]/g, '');
    const qPhoneNorm = qDigits
      ? qDigits.startsWith('0062')
        ? '62' + qDigits.slice(4)
        : qDigits.startsWith('620')
        ? '62' + qDigits.slice(3)
        : qDigits.startsWith('0')
        ? '62' + qDigits.slice(1)
        : qDigits.startsWith('8')
        ? '62' + qDigits
        : qDigits
      : '';
    return sortedCustomers.filter((c) => {
      const st = c.mikrotikStatus ?? 'Aktif';
      if (customerStatusFilter !== 'Semua' && st !== customerStatusFilter) {
        return false;
      }
      if (!q) return true;
      const norm = (val: unknown) =>
        String(val || '')
          .toLowerCase()
          .trim()
          .replace(/\s+/g, ' ');
      const waRaw = String(c.whatsapp || '');
      const waDigits = waRaw.replace(/[^0-9]/g, '');
      const waPhoneNorm = waDigits
        ? waDigits.startsWith('0062')
          ? '62' + waDigits.slice(4)
          : waDigits.startsWith('620')
          ? '62' + waDigits.slice(3)
          : waDigits.startsWith('0')
          ? '62' + waDigits.slice(1)
          : waDigits.startsWith('8')
          ? '62' + waDigits
          : waDigits
        : '';
      return (
        norm(c.name).includes(q) ||
        norm(c.id).includes(q) ||
        norm(c.address).includes(q) ||
        norm(waRaw).includes(q) ||
        (qDigits.length >= 3 && waDigits.includes(qDigits)) ||
        (qPhoneNorm.length >= 4 && waPhoneNorm.includes(qPhoneNorm)) ||
        norm(c.lastIpAddress).includes(q) ||
        norm(c.remoteAddress).includes(q) ||
        norm(c.pppoeUsername).includes(q)
      );
    });
  }, [sortedCustomers, customerStatusFilter, searchQuery]);

  const unpaidCustomers = useMemo(() => {
    return billingRecords
      .filter((r) => r.status !== 'Lunas')
      .map((r) => r.customer);
  }, [billingRecords]);

  // --- MIKROTIK HANDLERS (Auto-import customer data DISABLED, isolated per-user cloud) ---
  const handleSaveRouterOnly = useCallback(
    (router: MikrotikRouter, isEdit: boolean) => {
      setRouters((prev) => {
        const exists = prev.some((r) => r.id === router.id);
        return isEdit || exists
          ? prev.map((r) => (r.id === router.id ? router : r))
          : [...prev, router];
      });
      recordActivity(
        isEdit ? 'Edit Router MikroTik' : 'Tambah Router MikroTik',
        `${router.name} (${router.host}:${router.port})`,
        'mikrotik'
      );
      showToast(
        isEdit ? 'Konfigurasi MikroTik diperbarui' : 'Router MikroTik disimpan'
      );
    },
    [recordActivity, showToast]
  );

  const handleDeleteRouter = (router: MikrotikRouter) => {
    setConfirmDialog({
      isOpen: true,
      title: 'Hapus Router MikroTik',
      message: `Hapus konfigurasi router "${router.name}" (${router.host}:${router.port})?`,
      confirmLabel: 'Hapus',
      variant: 'danger',
      onConfirm: () => {
        setRouters((prev) => prev.filter((r) => r.id !== router.id));
        recordActivity(
          'Hapus Router MikroTik',
          `${router.name} (${router.host}:${router.port})`,
          'mikrotik'
        );
        showToast('Router MikroTik dihapus', 'info');
      },
    });
  };

  const handleConnectRouter = useCallback(
    async (
      router: MikrotikRouter,
      options?: { silent?: boolean; ephemeral?: boolean }
    ): Promise<boolean> => {
      const silent = Boolean(options?.silent);
      const ephemeral = Boolean(options?.ephemeral);

      if (syncingRoutersRef.current.has(router.id)) {
        return false;
      }
      syncingRoutersRef.current.add(router.id);
      const reqSeq = (routerSyncSeqRef.current[router.id] ?? 0) + 1;
      routerSyncSeqRef.current[router.id] = reqSeq;

      setRouters((prev) => {
        const exists = prev.some((r) => r.id === router.id);
        return exists ? prev : [...prev, { ...router, ephemeral }];
      });

      setIsSyncing(true);
      const controller = new AbortController();
      const abortTimer = window.setTimeout(() => controller.abort(), 24_000);
      try {
        let activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
        if (activeToken) {
          setServerApiToken(activeToken);
        }
        const syncPayload = {
          id: router.id,
          name: router.name,
          host: router.host,
          port: router.port,
          mode: router.mode,
          username: router.username,
          password: router.password,
          isolirProfile: router.isolirProfile,
        };
        const callSync = (tok: string) =>
          fetch('/api/mikrotik/sync', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
            },
            body: JSON.stringify(syncPayload),
            signal: controller.signal,
          });

        let res = await callSync(activeToken);
        if (res.status === 401) {
          const refreshedTok = await ensureServerApiToken(true).catch(() => '');
          if (refreshedTok) {
            setServerApiToken(refreshedTok);
            activeToken = refreshedTok;
            res = await callSync(refreshedTok);
          }
        }

        const rawText = await res.text();
        let json: {
          ok?: boolean;
          error?: string;
          diagnostics?: MikrotikDiagnostics;
          winboxReachable?: boolean;
          routerIdentity?: string;
          routerVersion?: string;
          cpuLoad?: number;
          ramPercent?: number;
          storagePercent?: number;
          freeStorageText?: string;
          temperatureC?: number | null;
          routerUptime?: string;
          boardName?: string;
          secrets?: MikrotikPppoeSecret[];
          interfaces?: MikrotikInterfaceItem[];
          ispInterfaceName?: string;
          ispDownloadMbps?: number;
          ispUploadMbps?: number;
          trafficHistory?: TrafficHistoryPoint[];
          totalSecrets?: number;
          onlineCount?: number;
          activeCount?: number;
          nonActiveCount?: number;
          isolirCount?: number;
          detectedPort?: number;
        } = {};
        try {
          json = rawText ? (JSON.parse(rawText) as typeof json) : {};
        } catch {
          json = {
            ok: false,
            error: `Server mengembalikan respons non-JSON (HTTP ${res.status}) saat menghubungi ${router.host}:${router.port}.`,
          };
        }
        const nowIso = new Date().toISOString();

        if (!res.ok || !json.ok || !json.secrets) {
          const syncStatus = json.winboxReachable ? 'winbox-only' : 'error';
          const errMessage =
            json.error ||
            (res.status === 401
              ? 'Sesi login berakhir. Silakan muat ulang / masuk kembali.'
              : `Gagal terhubung ke MikroTik ${router.host}:${router.port} (HTTP ${res.status})`);
          setRouters((prev) =>
            prev.map((r) =>
              r.id === router.id
                ? {
                    ...r,
                    lastSyncAt: nowIso,
                    lastSyncStatus: syncStatus,
                    lastSyncError: errMessage,
                    lastSyncDiagnostics: json.diagnostics,
                  }
                : r
            )
          );
          if (!silent) {
            showToast(errMessage, 'error');
          }
          return false;
        }

        if (routerSyncSeqRef.current[router.id] !== reqSeq) {
          return false;
        }

        const totalSecrets = json.totalSecrets ?? json.secrets.length;
        const isolirCount =
          json.isolirCount ?? json.secrets.filter((s) => s.isIsolir).length;
        const activeCount =
          json.activeCount ??
          json.secrets.filter((s) => !s.isIsolir && s.online).length;
        const nonActiveCount =
          json.nonActiveCount ?? Math.max(0, totalSecrets - activeCount - isolirCount);
        const routerLabel = router.name || json.routerIdentity || router.host;
        const prevRouterSecrets = router.syncedSecrets ?? [];
        const effectiveSyncedSecrets =
          json.secrets.length === 0 && prevRouterSecrets.length > 0 && totalSecrets > 0
            ? prevRouterSecrets
            : json.secrets;

        setRouters((prev) =>
          prev.map((r) => {
            if (r.id !== router.id) return r;
            const currentSecrets = r.syncedSecrets ?? [];
            const nextSecrets =
              json.secrets!.length === 0 && currentSecrets.length > 0 && totalSecrets > 0
                ? currentSecrets
                : json.secrets!;
            return {
              ...r,
              name: routerLabel,
              port: router.mode === 'auto' ? (json.detectedPort ?? r.port) : r.port,
              lastSyncAt: nowIso,
              lastSyncStatus: 'connected',
              lastSyncError: undefined,
              lastSyncDiagnostics: undefined,
              routerIdentity: json.routerIdentity,
              routerVersion: json.routerVersion,
              cpuLoad: json.cpuLoad,
              ramPercent: json.ramPercent,
              storagePercent: json.storagePercent,
              freeStorageText: json.freeStorageText,
              temperatureC: json.temperatureC,
              routerUptime: json.routerUptime,
              boardName: json.boardName,
              totalSecrets: Math.max(totalSecrets, nextSecrets.length),
              onlineCount: json.onlineCount ?? activeCount,
              activeCount,
              nonActiveCount,
              isolirCount,
              ispInterfaceName: json.ispInterfaceName,
              ispDownloadMbps: json.ispDownloadMbps,
              ispUploadMbps: json.ispUploadMbps,
              interfaces: json.interfaces,
              trafficHistory: json.trafficHistory,
              syncedSecrets: nextSecrets,
            };
          })
        );

        // Sync live usage download/upload/total & IP/uptime + accurate offline timestamp onto matching existing customers
        const cacheKey = currentUserRef.current?.workspaceId || currentUserRef.current?.id || '';
        const syncedRouterSnapshot: MikrotikRouter = {
          ...router,
          lastSyncStatus: 'connected',
          syncedSecrets: effectiveSyncedSecrets,
        };
        const mergedRoutersSnapshot = routersRef.current.some((r) => r.id === router.id)
          ? routersRef.current.map((r) => (r.id === router.id ? syncedRouterSnapshot : r))
          : [...routersRef.current, syncedRouterSnapshot];
        setCustomers((prev) => {
          const { nextCustomers, changed } = reconcileCustomersWithRouters(
            prev,
            mergedRoutersSnapshot,
            oltDevicesRef.current,
            profile.isolirProfile || 'isolir',
            nowIso
          );
          if (!changed) return prev;
          writeCustomerOfflineCache(cacheKey, nextCustomers);
          return nextCustomers;
        });

        // Detect status transitions on MikroTik PPPoE secrets ONLY (DO NOT create/delete billing customers!)
        const events: StatusNotificationEvent[] = [];
        if (prevRouterSecrets.length > 0) {
          const prevSecMap = new Map<string, MikrotikPppoeSecret>();
          for (const ps of prevRouterSecrets) {
            prevSecMap.set(ps.name.toLowerCase(), ps);
          }
          for (const sec of json.secrets) {
            const prevSec = prevSecMap.get(sec.name.toLowerCase());
            if (!prevSec) continue;

            const prevSt: MikrotikCustomerStatus = prevSec.isIsolir
              ? 'Isolir'
              : prevSec.online
              ? 'Aktif'
              : 'Non Aktif';
            const newSt: MikrotikCustomerStatus = sec.isIsolir
              ? 'Isolir'
              : sec.online
              ? 'Aktif'
              : 'Non Aktif';

            if (prevSt !== newSt) {
              const matchedCust = customersRef.current.find(
                (c) =>
                  (c.pppoeUsername || '').trim().toLowerCase() ===
                  sec.name.trim().toLowerCase()
              );
              events.push({
                id: `EVT-${Date.now()}-SEC-${sec.name}`,
                customerId: matchedCust?.id || sec.name,
                customerName: matchedCust?.name || sec.name,
                pppoeUsername: sec.name,
                routerName: routerLabel,
                prevStatus: prevSt,
                newStatus: newSt,
                timestamp: nowIso,
                read: false,
                source: 'mikrotik',
              });
            }
          }
        }

        if (events.length > 0) {
          const nowMs = Date.now();
          const freshEvents: StatusNotificationEvent[] = [];
          for (const ev of events.slice(0, 10)) {
            const dedupKey = buildNotificationSemanticKey({
              customerId: ev.customerId,
              customerName: ev.customerName,
              pppoeUsername: ev.pppoeUsername,
              prevStatus: ev.prevStatus,
              newStatus: ev.newStatus,
            });
            const prevLoggedAt = recentStatusActivityKeysRef.current.get(dedupKey) ?? 0;
            if (nowMs - prevLoggedAt < 15_000) {
              continue;
            }
            freshEvents.push(ev);
            recordActivity(
              'Ubah Status Pelanggan',
              `${ev.customerName} (${ev.customerId}) · ${ev.prevStatus || '-'} → ${ev.newStatus}${ev.routerName ? ` (${ev.routerName})` : ''}`,
              'mikrotik'
            );
          }
          if (freshEvents.length > 0) {
            const latest = freshEvents[0];
            const msg = `${latest.customerName} → ${latest.newStatus} (${formatDateTimeIndo(
              latest.timestamp
            )})`;
            showToast(
              freshEvents.length > 1
                ? `${freshEvents.length} perubahan status pelanggan (${latest.newStatus})`
                : msg,
              latest.newStatus === 'Isolir'
                ? 'error'
                : latest.newStatus === 'Non Aktif'
                ? 'warning'
                : 'success'
            );
            pushBrowserNotification('Status Pelanggan MikroTik', msg);
          }
        } else if (!silent) {
          showToast(
            `Terhubung ke ${routerLabel}: ${activeCount} Aktif · ${nonActiveCount} Tidak Aktif`
          );
        }
        return true;
      } catch (err) {
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        const errMessage = isAbort
          ? `Timeout menghubungi ${router.host}:${router.port} (>24 detik). Pastikan IP/port VPN dan service API MikroTik aktif.`
          : `Gagal menghubungi backend MikroTik (${err instanceof Error ? err.message : 'jaringan terputus'}).`;
        setRouters((prev) =>
          prev.map((r) =>
            r.id === router.id
              ? {
                  ...r,
                  lastSyncAt: new Date().toISOString(),
                  lastSyncStatus: 'error',
                  lastSyncError: errMessage,
                }
              : r
          )
        );
        if (!silent) {
          showToast(errMessage, 'error');
        }
        return false;
      } finally {
        window.clearTimeout(abortTimer);
        syncingRoutersRef.current.delete(router.id);
        setIsSyncing(false);
      }
    },
    [authToken, profile.isolirProfile, recordStatusEvents, showToast, writeCustomerOfflineCache]
  );

  // Keep customer statuses automatically reconciled whenever synced router PPPoE secrets or OLT status updates
  useEffect(() => {
    if (!workspaceReadyRef.current) return;
    const hasSynced = routers.some(
      (r) => Array.isArray(r.syncedSecrets) && r.syncedSecrets.length > 0
    );
    if (!hasSynced) return;
    const cacheKey = currentUserRef.current?.workspaceId || currentUserRef.current?.id || '';
    const nowIso = new Date().toISOString();
    setCustomers((prev) => {
      const { nextCustomers, changed } = reconcileCustomersWithRouters(
        prev,
        routers,
        oltDevices,
        profile.isolirProfile || 'isolir',
        nowIso
      );
      if (!changed) return prev;
      writeCustomerOfflineCache(cacheKey, nextCustomers);
      return nextCustomers;
    });
  }, [routers, oltDevices, profile.isolirProfile, writeCustomerOfflineCache]);

  const handleChangeSecretStatus = useCallback(
    async (
      router: MikrotikRouter,
      pppoeUsername: string,
      targetStatus: MikrotikCustomerStatus
    ) => {
      setIsSyncing(true);
      try {
        const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
        const matchedCustomer = customers.find(
          (c) =>
            (c.pppoeUsername || '').trim().toLowerCase() ===
            pppoeUsername.trim().toLowerCase()
        );
        const normalProfile =
          targetStatus === 'Aktif' && matchedCustomer
            ? resolveSafeOriginalProfile(matchedCustomer, router, packages)
            : undefined;
        const res = await fetch('/api/mikrotik/set-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
          },
          body: JSON.stringify({
            router: {
              id: router.id,
              name: router.name,
              host: router.host,
              port: router.port,
              mode: router.mode,
              username: router.username,
              password: router.password,
              isolirProfile: router.isolirProfile,
            },
            pppoeUsername: pppoeUsername.trim(),
            ...(targetStatus === 'Aktif'
              ? {}
              : {
                  customerName: matchedCustomer?.name,
                  customerIp: matchedCustomer?.lastIpAddress || matchedCustomer?.remoteAddress,
                }),
            targetStatus,
            normalProfile,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          previousProfile?: string;
          appliedProfile?: string;
        };
        if (!res.ok || !json.ok) {
          const errMsg =
            json.error || `Gagal mengubah status ${pppoeUsername} (HTTP ${res.status})`;
          console.error('[MikroTik handleChangeSecretStatus gagal]', {
            pppoeUsername,
            targetStatus,
            normalProfile,
            httpStatus: res.status,
            response: json,
          });
          showToast(errMsg, 'error');
          return;
        }
        if (matchedCustomer) {
          const nowIso = new Date().toISOString();
          const isolirName = (router.isolirProfile || profile.isolirProfile || 'isolir').trim() || 'isolir';
          let updatedCust = applyCustomerOfflineTransition(matchedCustomer, targetStatus, nowIso, {
            keepExistingReason: true,
          });
          if (targetStatus === 'Isolir') {
            const safePrev =
              (matchedCustomer.previousPppoeProfile &&
              !isIsolirProfileName(matchedCustomer.previousPppoeProfile, isolirName)
                ? matchedCustomer.previousPppoeProfile
                : undefined) ||
              (json.previousProfile && !isIsolirProfileName(json.previousProfile, isolirName)
                ? json.previousProfile
                : undefined) ||
              resolveSafeOriginalProfile(matchedCustomer, router, packages);
            updatedCust = {
              ...updatedCust,
              previousPppoeProfile: safePrev,
              pppoeProfile: isolirName,
            };
          } else if (targetStatus === 'Aktif') {
            updatedCust = {
              ...updatedCust,
              pppoeProfile:
                (json.appliedProfile && !isIsolirProfileName(json.appliedProfile, isolirName)
                  ? json.appliedProfile
                  : normalProfile) || matchedCustomer.pppoeProfile,
              previousPppoeProfile: undefined,
            };
          }
          setCustomers((prev) =>
            prev.map((c) => {
              const isMatch =
                (matchedCustomer.supabaseId && c.supabaseId === matchedCustomer.supabaseId) ||
                c.id === matchedCustomer.id;
              if (!isMatch) return c;
              // Merge ONLY live status/PPPoE profile fields onto the latest customer record
              return {
                ...c,
                mikrotikStatus: updatedCust.mikrotikStatus,
                pppoeProfile: updatedCust.pppoeProfile,
                previousPppoeProfile: updatedCust.previousPppoeProfile,
                offlineSinceAt: updatedCust.offlineSinceAt,
                offlineReason: updatedCust.offlineReason,
                lastOnlineAt: updatedCust.lastOnlineAt,
                lastOfflineAt: updatedCust.lastOfflineAt,
                lastStatusAt: updatedCust.lastStatusAt,
              };
            })
          );
          if (supabaseSession?.user?.id) {
            const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession.user.id;
            const latestTarget =
              customersRef.current.find(
                (c) =>
                  (matchedCustomer.supabaseId && c.supabaseId === matchedCustomer.supabaseId) ||
                  c.id === matchedCustomer.id
              ) || updatedCust;
            const payloadToSync: Customer = {
              ...latestTarget,
              mikrotikStatus: updatedCust.mikrotikStatus,
              pppoeProfile: updatedCust.pppoeProfile,
              previousPppoeProfile: updatedCust.previousPppoeProfile,
              offlineSinceAt: updatedCust.offlineSinceAt,
              offlineReason: updatedCust.offlineReason,
              lastOnlineAt: updatedCust.lastOnlineAt,
              lastOfflineAt: updatedCust.lastOfflineAt,
              lastStatusAt: updatedCust.lastStatusAt,
            };
            if (isOwnerWorkspaceUser) {
              void upsertCustomerToSupabase(supabaseSession.user.id, payloadToSync, {
                isEdit: Boolean(payloadToSync.supabaseId),
              }).catch(() => {});
            } else if (activeToken) {
              void mutateSharedWorkspaceOnServer(activeToken, 'upsert_customer', {
                previousId: latestTarget.id,
                customer: payloadToSync,
              }).catch(() => {});
            }
            void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'customer');
          }
        }
        showToast(`Status PPPoE "${pppoeUsername}" diubah ke ${targetStatus}`);
        recordActivity(
          'Ubah Status PPPoE',
          `${pppoeUsername} -> ${targetStatus} (${router.name})`,
          'mikrotik'
        );
        await new Promise((resolve) =>
          window.setTimeout(resolve, targetStatus === 'Aktif' ? 1500 : 700)
        );
        await handleConnectRouter(router, { silent: true, ephemeral: router.ephemeral }).catch(
          (err) => {
            console.error('[MikroTik handleChangeSecretStatus refresh]', err);
          }
        );
      } catch (err) {
        const errMsg =
          err instanceof Error ? err.message : 'Gagal menghubungi backend MikroTik';
        console.error('[MikroTik handleChangeSecretStatus exception]', {
          pppoeUsername,
          targetStatus,
          error: err,
        });
        showToast(errMsg, 'error');
      } finally {
        setIsSyncing(false);
      }
    },
    [
      authToken,
      currentUser?.workspaceId,
      customers,
      handleConnectRouter,
      isOwnerWorkspaceUser,
      packages,
      profile.isolirProfile,
      recordActivity,
      showToast,
      supabaseSession?.user?.id,
    ]
  );

  // Auto-polling MikroTik (CPU, Traffic, Health, Status) when enabled (uses top-level routersRef)

  useEffect(() => {
    const safeSeconds = normalizeAutoSyncSeconds(profile.autoSyncSeconds);
    if (!currentUser || safeSeconds <= 0) {
      return;
    }
    const syncAll = () => {
      if (customerEditInFlightRef.current) return;
      const list = routersRef.current;
      if (list.length === 0) return;
      list.forEach((r) => {
        if (syncingRoutersRef.current.has(r.id)) return;
        void handleConnectRouter(r, { silent: true, ephemeral: r.ephemeral });
      });
    };

    const timer = setInterval(syncAll, safeSeconds * 1000);
    return () => clearInterval(timer);
  }, [currentUser, profile.autoSyncSeconds, handleConnectRouter]);

  const oltSyncInFlightRef = useRef<Set<string>>(new Set());
  const oltSyncSeqRef = useRef<Record<string, number>>({});
  const oltAutoSyncErrToastAtRef = useRef<Record<string, number>>({});

  const handleSyncOltDevice = useCallback(
    async (device: OltDevice, options?: { silent?: boolean }) => {
      if (oltSyncInFlightRef.current.has(device.id)) return;
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      if (!activeToken) return;

      const isBackgroundSync = Boolean(options?.silent);
      const reqSeq = (oltSyncSeqRef.current[device.id] ?? 0) + 1;
      oltSyncSeqRef.current[device.id] = reqSeq;
      oltSyncInFlightRef.current.add(device.id);

      if (isBackgroundSync) {
        setBackgroundSyncingOltId(device.id);
      } else {
        setSyncingOltId(device.id);
      }

      const controller = new AbortController();
      const abortTimer = window.setTimeout(() => controller.abort(), 20000);
      const cacheKey = currentUserRef.current?.workspaceId || currentUserRef.current?.id || '';

      try {
        const res = await fetch('/api/olt/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${activeToken}`,
          },
          body: JSON.stringify({ olt: device }),
          signal: controller.signal,
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          diagnostics?: OltDevice['lastSyncDiagnostics'];
          syncedAt?: string;
          cpuPercent?: number | null;
          memoryPercent?: number | null;
          temperatureC?: number | null;
          uptime?: string;
          ponPorts?: OltDevice['ponPorts'];
          ontList?: OltOntRecord[];
        };

        if (oltSyncSeqRef.current[device.id] !== reqSeq) {
          return;
        }

        const nowIso = json.syncedAt || new Date().toISOString();
        if (!res.ok || !json.ok) {
          const errMsg = json.error || `Gagal sinkronisasi OLT (HTTP ${res.status})`;
          setOltDevices((prev) =>
            prev.map((d) => {
              if (d.id !== device.id) return d;
              const hasExistingValidData =
                d.lastSyncStatus === 'connected' ||
                (d.ontList?.length ?? 0) > 0 ||
                (d.ponPorts?.length ?? 0) > 0;
              if (hasExistingValidData) {
                return {
                  ...d,
                  lastAutoSyncError: errMsg,
                  lastAutoSyncErrorAt: nowIso,
                };
              }
              return {
                ...d,
                lastSyncAt: nowIso,
                lastSyncStatus: 'error',
                lastSyncError: errMsg,
                lastSyncDiagnostics: json.diagnostics,
                lastAutoSyncError: isBackgroundSync ? errMsg : undefined,
                lastAutoSyncErrorAt: isBackgroundSync ? nowIso : undefined,
              };
            })
          );
          if (!isBackgroundSync) {
            showToast(errMsg, 'error');
          } else {
            const lastToastAt = oltAutoSyncErrToastAtRef.current[device.id] ?? 0;
            if (Date.now() - lastToastAt > 30000) {
              oltAutoSyncErrToastAtRef.current[device.id] = Date.now();
              showToast(`Auto-sync OLT "${device.name}" tertunda: ${errMsg}`, 'warning');
            }
          }
          return;
        }

        let syncedOntListForCustomerEnrich: OltOntRecord[] = [];
        setOltDevices((prev) => {
          const nextList = prev.map((d) => {
            if (d.id !== device.id) return d;
            const prevOntList = d.ontList || [];
            const prevOntMap = new Map(prevOntList.map((x) => [x.id, x]));
            const prevOntBySn = new Map(prevOntList.map((x) => [x.sn, x]));
            const incomingOnts = Array.isArray(json.ontList) ? json.ontList : [];
            const mergedOntList: OltOntRecord[] =
              incomingOnts.length === 0 && prevOntList.length > 0
                ? prevOntList
                : incomingOnts.map((item) => {
                    const prevOnt = prevOntMap.get(item.id) || prevOntBySn.get(item.sn);
                    const wasActive = prevOnt?.status === 'Aktif';
                    const wasInactive = prevOnt?.status === 'Tidak Aktif';
                    const prevActiveIso = normalizeTimestampToIso(prevOnt?.lastActiveAt);
                    const prevInactiveIso = normalizeTimestampToIso(
                      prevOnt?.offlineSinceAt || prevOnt?.lastInactiveAt
                    );
                    const incomingActiveIso = normalizeTimestampToIso(item.lastActiveAt);
                    const incomingDownIso = normalizeTimestampToIso(item.lastInactiveAt);

                    let lastActiveAt = incomingActiveIso || prevActiveIso;
                    let offlineSinceAt: string | undefined = prevOnt?.offlineSinceAt;
                    let lastInactiveAt: string | undefined = prevOnt?.lastInactiveAt || incomingDownIso;
                    let inactiveReason = item.inactiveReason;
                    let rawInactiveReason = item.rawInactiveReason;

                    if (item.status === 'Aktif') {
                      lastActiveAt = nowIso;
                      if (prevOnt?.offlineSinceAt) {
                        lastInactiveAt = prevOnt.offlineSinceAt;
                      } else if (!lastInactiveAt && prevOnt?.lastInactiveAt) {
                        lastInactiveAt = prevOnt.lastInactiveAt;
                      }
                      offlineSinceAt = undefined;
                      inactiveReason = '-';
                      rawInactiveReason = undefined;
                    } else {
                      if (wasInactive) {
                        // Already offline: NEVER overwrite existing offline start timestamp
                        offlineSinceAt =
                          normalizeTimestampToIso(prevOnt?.offlineSinceAt) ||
                          prevInactiveIso ||
                          incomingDownIso ||
                          nowIso;
                      } else if (wasActive) {
                        // Online -> Offline transition: use incoming hardware down time only if newer than lastActiveAt & distinct from stale down time
                        const isFreshHardwareTime =
                          Boolean(incomingDownIso) &&
                          incomingDownIso !== prevInactiveIso &&
                          (!prevActiveIso ||
                            new Date(incomingDownIso!).getTime() >=
                              new Date(prevActiveIso).getTime() - 120_000);
                        offlineSinceAt = isFreshHardwareTime ? incomingDownIso! : nowIso;
                      } else {
                        // First time detected offline
                        offlineSinceAt = incomingDownIso || prevInactiveIso || nowIso;
                      }
                      lastInactiveAt = offlineSinceAt;
                      if (
                        (!inactiveReason || inactiveReason === '-' || inactiveReason === 'Offline') &&
                        prevOnt?.inactiveReason &&
                        prevOnt.inactiveReason !== '-' &&
                        prevOnt.inactiveReason !== 'Offline'
                      ) {
                        inactiveReason = prevOnt.inactiveReason;
                        rawInactiveReason = rawInactiveReason || prevOnt.rawInactiveReason;
                      }
                    }

                    return {
                      ...item,
                      customerName: item.customerName || prevOnt?.customerName || item.sn,
                      pppoeUsername: item.pppoeUsername || prevOnt?.pppoeUsername,
                      rxPowerDbm:
                        typeof item.rxPowerDbm === 'number' && !Number.isNaN(item.rxPowerDbm)
                          ? item.rxPowerDbm
                          : prevOnt?.rxPowerDbm ?? null,
                      txPowerDbm:
                        typeof item.txPowerDbm === 'number' && !Number.isNaN(item.txPowerDbm)
                          ? item.txPowerDbm
                          : prevOnt?.txPowerDbm ?? null,
                      distanceMeters:
                        typeof item.distanceMeters === 'number' && !Number.isNaN(item.distanceMeters)
                          ? item.distanceMeters
                          : prevOnt?.distanceMeters ?? null,
                      inactiveReason,
                      rawInactiveReason,
                      offlineSinceAt,
                      lastActiveAt,
                      lastInactiveAt,
                    };
                  });

            syncedOntListForCustomerEnrich = mergedOntList;
            const prevPonPorts = d.ponPorts || [];
            const incomingPonPorts = Array.isArray(json.ponPorts) ? json.ponPorts : [];
            const nextPonPorts =
              incomingPonPorts.length === 0 && prevPonPorts.length > 0
                ? prevPonPorts
                : incomingPonPorts;

            return {
              ...d,
              lastSyncAt: nowIso,
              lastSyncStatus: 'connected' as const,
              lastSyncError: undefined,
              lastSyncDiagnostics: undefined,
              lastAutoSyncError: undefined,
              lastAutoSyncErrorAt: undefined,
              cpuPercent:
                typeof json.cpuPercent === 'number' && !Number.isNaN(json.cpuPercent)
                  ? json.cpuPercent
                  : d.cpuPercent ?? null,
              memoryPercent:
                typeof json.memoryPercent === 'number' && !Number.isNaN(json.memoryPercent)
                  ? json.memoryPercent
                  : d.memoryPercent ?? null,
              temperatureC:
                typeof json.temperatureC === 'number' && !Number.isNaN(json.temperatureC)
                  ? json.temperatureC
                  : d.temperatureC ?? null,
              uptime: json.uptime || d.uptime,
              ponPorts: nextPonPorts,
              ontList: mergedOntList,
            };
          });
          writeOltTelemetryCache(cacheKey, nextList);
          return nextList;
        });

        // Enrich matching offline customers with OLT disconnect reason & initial offline timestamp
        if (syncedOntListForCustomerEnrich.length > 0) {
          const ontByPppoe = new Map<string, OltOntRecord>();
          const ontByName = new Map<string, OltOntRecord>();
          for (const ont of syncedOntListForCustomerEnrich) {
            if (ont.pppoeUsername) {
              ontByPppoe.set(ont.pppoeUsername.trim().toLowerCase(), ont);
            }
            if (ont.customerName) {
              ontByName.set(ont.customerName.trim().toLowerCase(), ont);
            }
          }
          setCustomers((prev) => {
            let changed = false;
            const next = prev.map((c) => {
              if ((c.mikrotikStatus ?? 'Aktif') !== 'Non Aktif') return c;
              const pppoeKey = (c.pppoeUsername || '').trim().toLowerCase();
              const nameKey = c.name.trim().toLowerCase();
              const byNameCandidate = nameKey ? ontByName.get(nameKey) : undefined;
              const nameCandidatePppoe = (byNameCandidate?.pppoeUsername || '').trim().toLowerCase();
              const safeByName =
                byNameCandidate &&
                (!pppoeKey || !nameCandidatePppoe || nameCandidatePppoe === pppoeKey)
                  ? byNameCandidate
                  : undefined;
              const matchedOnt =
                (pppoeKey ? ontByPppoe.get(pppoeKey) : undefined) ||
                (pppoeKey ? ontByName.get(pppoeKey) : undefined) ||
                safeByName;
              if (!matchedOnt) return c;

              const nextOfflineSince =
                c.offlineSinceAt ||
                (matchedOnt.status === 'Tidak Aktif' ? matchedOnt.offlineSinceAt : undefined);
              const ontReason =
                matchedOnt.status === 'Tidak Aktif'
                  ? matchedOnt.inactiveReason && matchedOnt.inactiveReason !== '-'
                    ? matchedOnt.inactiveReason
                    : matchedOnt.rawInactiveReason
                  : 'PPPoE Terputus (ONT Nyala)';
              const nextReason =
                isSpecificOfflineReason(ontReason)
                  ? ontReason
                  : c.offlineReason || ontReason;

              if (nextOfflineSince !== c.offlineSinceAt || nextReason !== c.offlineReason) {
                changed = true;
                return {
                  ...c,
                  offlineSinceAt: nextOfflineSince,
                  offlineReason: nextReason,
                };
              }
              return c;
            });
            if (changed) {
              writeCustomerOfflineCache(cacheKey, next);
              return next;
            }
            return prev;
          });
        }
        if (!isBackgroundSync) {
          showToast(`OLT "${device.name}" berhasil disinkronkan.`);
        }
      } catch (err) {
        if (oltSyncSeqRef.current[device.id] !== reqSeq) {
          return;
        }
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        const msg = isAbort
          ? `Timeout sinkronisasi OLT "${device.name}" (>20 detik)`
          : err instanceof Error
          ? err.message
          : 'Gagal menghubungi server untuk OLT';
        const errIso = new Date().toISOString();
        setOltDevices((prev) =>
          prev.map((d) => {
            if (d.id !== device.id) return d;
            const hasExistingValidData =
              d.lastSyncStatus === 'connected' ||
              (d.ontList?.length ?? 0) > 0 ||
              (d.ponPorts?.length ?? 0) > 0;
            if (hasExistingValidData) {
              return {
                ...d,
                lastAutoSyncError: msg,
                lastAutoSyncErrorAt: errIso,
              };
            }
            return {
              ...d,
              lastSyncAt: errIso,
              lastSyncStatus: 'error',
              lastSyncError: msg,
              lastAutoSyncError: isBackgroundSync ? msg : undefined,
              lastAutoSyncErrorAt: isBackgroundSync ? errIso : undefined,
            };
          })
        );
        if (!isBackgroundSync) {
          showToast(msg, 'error');
        } else {
          const lastToastAt = oltAutoSyncErrToastAtRef.current[device.id] ?? 0;
          if (Date.now() - lastToastAt > 30000) {
            oltAutoSyncErrToastAtRef.current[device.id] = Date.now();
            showToast(`Auto-sync OLT "${device.name}" tertunda: ${msg}`, 'warning');
          }
        }
      } finally {
        window.clearTimeout(abortTimer);
        oltSyncInFlightRef.current.delete(device.id);
        if (isBackgroundSync) {
          setBackgroundSyncingOltId((curr) => (curr === device.id ? null : curr));
        } else {
          setSyncingOltId((curr) => (curr === device.id ? null : curr));
        }
      }
    },
    [authToken, showToast, writeCustomerOfflineCache, writeOltTelemetryCache]
  );

  // Auto-polling OLT per device when autoSyncSeconds > 0 (uses top-level oltDevicesRef)
  const oltAutoSyncLastRunRef = useRef<Record<string, number>>({});

  const hasAutoSyncOlt = useMemo(
    () => oltDevices.some((d) => normalizeAutoSyncSeconds(d.autoSyncSeconds) > 0),
    [oltDevices]
  );

  useEffect(() => {
    if (!currentUser || !hasAutoSyncOlt) {
      return;
    }
    const tick = () => {
      const now = Date.now();
      for (const dev of oltDevicesRef.current) {
        const intervalSec = normalizeAutoSyncSeconds(dev.autoSyncSeconds);
        if (intervalSec <= 0) continue;
        if (oltSyncInFlightRef.current.has(dev.id)) continue;
        const lastRun = oltAutoSyncLastRunRef.current[dev.id] ?? 0;
        if (now - lastRun >= intervalSec * 1000) {
          oltAutoSyncLastRunRef.current[dev.id] = now;
          void handleSyncOltDevice(dev, { silent: true });
          break;
        }
      }
    };

    const timer = setInterval(tick, 10000);
    return () => clearInterval(timer);
  }, [currentUser, hasAutoSyncOlt, handleSyncOltDevice]);

  const executeChangeCustomerStatus = async (
    customer: Customer,
    targetStatus: MikrotikCustomerStatus,
    options?: { supabaseOnly?: boolean }
  ) => {
    const prevStatus = customer.mikrotikStatus ?? 'Aktif';
    if (prevStatus === targetStatus) return;

    const supabaseOnly = Boolean(options?.supabaseOnly);
    const nowIso = new Date().toISOString();
    const linkedRouter =
      routers.find((r) => r.id === customer.routerId) ||
      routers.find((r) => r.lastSyncStatus === 'connected') ||
      routers[0];
    const isolirProfileName =
      (linkedRouter?.isolirProfile || profile.isolirProfile || 'isolir').trim() || 'isolir';
    const safeOriginalProfile = resolveSafeOriginalProfile(customer, linkedRouter, packages);
    const normalProfileToSend = targetStatus === 'Aktif' ? safeOriginalProfile : undefined;
    const customerIp = customer.lastIpAddress || customer.remoteAddress;

    let mikrotikResult: {
      ok?: boolean;
      error?: string;
      errorCode?: string;
      resolvedPppoeName?: string;
      previousProfile?: string;
      appliedProfile?: string;
      kickedSessions?: number;
    } | null = null;

    const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
    const makeFallbackError = (message: string, errorCode?: string) => {
      const err = new Error(message) as Error & {
        canFallbackSupabaseOnly?: boolean;
        errorCode?: string;
      };
      err.canFallbackSupabaseOnly = targetStatus === 'Isolir';
      if (errorCode) err.errorCode = errorCode;
      return err;
    };

    if (!supabaseOnly) {
      const cleanPppoeUsername = (customer.pppoeUsername || '').trim();
      const hasIdentity = Boolean(
        cleanPppoeUsername || (customerIp || '').trim() || customer.name.trim()
      );

      if (!linkedRouter) {
        const msg = 'Belum ada router MikroTik yang terhubung atau terkonfigurasi.';
        console.error('[MikroTik set-status]', { customerId: customer.id, targetStatus, msg });
        showToast(msg, 'error');
        throw makeFallbackError(msg, 'ROUTER_MISSING');
      }
      if (targetStatus === 'Aktif' && !cleanPppoeUsername) {
        const msg =
          `Username PPPoE pelanggan "${customer.name}" kosong. Isi username PPPoE terlebih dahulu agar Buka Isolir mencari secret berdasarkan name di MikroTik.`;
        console.error('[MikroTik Buka Isolir]', { customerId: customer.id, msg });
        showToast(msg, 'error');
        throw makeFallbackError(msg, 'SECRET_NOT_FOUND');
      }
      if (!hasIdentity) {
        const msg =
          'Pelanggan tidak memiliki akun PPPoE aktif di MikroTik. Anda dapat melakukan isolir di Aplikasi/Supabase saja.';
        console.error('[MikroTik set-status]', { customerId: customer.id, targetStatus, msg });
        showToast(msg, 'error');
        throw makeFallbackError(msg, 'SECRET_NOT_FOUND');
      }
      if (!activeToken) {
        const msg = 'Sesi server belum siap. Silakan coba beberapa saat lagi.';
        console.error('[MikroTik set-status]', { customerId: customer.id, targetStatus, msg });
        showToast(msg, 'error');
        throw new Error(msg);
      }

      let toastShown = false;
      try {
        const res = await fetch('/api/mikrotik/set-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${activeToken}`,
          },
          body: JSON.stringify({
            router: {
              id: linkedRouter.id,
              name: linkedRouter.name,
              host: linkedRouter.host,
              port: linkedRouter.port,
              mode: linkedRouter.mode,
              username: linkedRouter.username,
              password: linkedRouter.password,
              isolirProfile: isolirProfileName,
            },
            pppoeUsername: cleanPppoeUsername || undefined,
            ...(targetStatus === 'Aktif'
              ? {}
              : { customerName: customer.name, customerIp }),
            targetStatus,
            normalProfile: normalProfileToSend,
          }),
        });
        mikrotikResult = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          errorCode?: string;
          resolvedPppoeName?: string;
          previousProfile?: string;
          appliedProfile?: string;
          kickedSessions?: number;
        };
        if (!res.ok || !mikrotikResult.ok) {
          const rawErr =
            mikrotikResult?.error ||
            `MikroTik menolak atau gagal memproses perintah (HTTP ${res.status}).`;
          const errMsg = rawErr.toLowerCase().includes('does not match any value of profile')
            ? targetStatus === 'Isolir'
              ? `Profile isolir "${isolirProfileName}" tidak ditemukan di MikroTik (${rawErr}).`
              : `Profile PPPoE tujuan "${normalProfileToSend || '-'}" tidak ditemukan di MikroTik (${rawErr}).`
            : rawErr;
          console.error('[MikroTik set-status gagal]', {
            customerId: customer.id,
            pppoeUsername: cleanPppoeUsername,
            targetStatus,
            normalProfile: normalProfileToSend,
            httpStatus: res.status,
            response: mikrotikResult,
          });
          showToast(errMsg, 'error');
          toastShown = true;
          throw makeFallbackError(errMsg, mikrotikResult?.errorCode);
        }
      } catch (err) {
        const errMsg =
          err instanceof Error
            ? err.message
            : 'Gagal menghubungi backend MikroTik. Pastikan router online dan dapat dijangkau.';
        const lowerMsg = errMsg.toLowerCase();
        const friendlyErr = lowerMsg.includes('does not match any value of profile')
          ? targetStatus === 'Isolir'
            ? `Profile isolir "${isolirProfileName}" tidak ditemukan di MikroTik (${errMsg}).`
            : `Profile PPPoE tujuan "${normalProfileToSend || '-'}" tidak ditemukan di MikroTik (${errMsg}).`
          : errMsg;
        if (!toastShown) {
          console.error('[MikroTik set-status exception]', {
            customerId: customer.id,
            pppoeUsername: cleanPppoeUsername,
            targetStatus,
            normalProfile: normalProfileToSend,
            error: err,
          });
          showToast(friendlyErr, 'error');
        }
        if ((err as { canFallbackSupabaseOnly?: boolean })?.canFallbackSupabaseOnly) {
          throw err;
        }
        throw makeFallbackError(friendlyErr, (err as { errorCode?: string })?.errorCode);
      }
    }

    let updatedCustomer = applyCustomerOfflineTransition(customer, targetStatus, nowIso, {
      reasonHint: targetStatus === 'Non Aktif' ? 'Offline' : undefined,
      keepExistingReason: true,
    });
    // Clear stale pre-kick uptime & live bandwidth immediately; fresh live sync follows right after
    updatedCustomer = {
      ...updatedCustomer,
      lastUptime: '',
      ...(targetStatus !== 'Aktif' ? { usageDownloadMbps: 0, usageUploadMbps: 0 } : {}),
    };

    if (targetStatus === 'Isolir') {
      const routerPrevProfile =
        mikrotikResult?.previousProfile &&
        !isIsolirProfileName(mikrotikResult.previousProfile, isolirProfileName)
          ? mikrotikResult.previousProfile.trim()
          : undefined;
      const preservedProfile =
        (customer.previousPppoeProfile &&
        !isIsolirProfileName(customer.previousPppoeProfile, isolirProfileName)
          ? customer.previousPppoeProfile.trim()
          : undefined) ||
        routerPrevProfile ||
        safeOriginalProfile;

      updatedCustomer = {
        ...updatedCustomer,
        previousPppoeProfile: preservedProfile,
        ...(supabaseOnly ? {} : { pppoeProfile: mikrotikResult?.appliedProfile || isolirProfileName }),
        ...(mikrotikResult?.resolvedPppoeName && !customer.pppoeUsername
          ? { pppoeUsername: mikrotikResult.resolvedPppoeName }
          : {}),
      };
    } else if (targetStatus === 'Aktif') {
      const restoredProfile =
        (mikrotikResult?.appliedProfile &&
        !isIsolirProfileName(mikrotikResult.appliedProfile, isolirProfileName)
          ? mikrotikResult.appliedProfile.trim()
          : undefined) || normalProfileToSend;

      updatedCustomer = {
        ...updatedCustomer,
        ...(!supabaseOnly && restoredProfile ? { pppoeProfile: restoredProfile } : {}),
        previousPppoeProfile: undefined,
        ...(mikrotikResult?.resolvedPppoeName && !customer.pppoeUsername
          ? { pppoeUsername: mikrotikResult.resolvedPppoeName }
          : {}),
      };
    }

    const prevCustomersSnapshot = customers;
    bumpMutationSeq();
    setCustomers((prev) => {
      const next = prev.map((c) => (c.id === customer.id ? updatedCustomer : c));
      const cacheKey = currentUser?.workspaceId || currentUser?.id || '';
      writeCustomerOfflineCache(cacheKey, next);
      return next;
    });

    if (!supabaseOnly && linkedRouter) {
      const targetUserKey = (
        mikrotikResult?.resolvedPppoeName ||
        updatedCustomer.pppoeUsername ||
        ''
      )
        .trim()
        .toLowerCase();
      setRouters((prev) =>
        prev.map((r) => {
          if (r.id !== linkedRouter.id || !Array.isArray(r.syncedSecrets)) return r;
          const matchedExisting = findMatchingSecretForCustomer(
            updatedCustomer,
            r.syncedSecrets
          );
          const matchKey = (targetUserKey || matchedExisting?.name || '').trim().toLowerCase();
          if (!matchKey) return r;
          const nextSecrets = r.syncedSecrets.map((sec) => {
            if (sec.name.trim().toLowerCase() !== matchKey) return sec;
            return {
              ...sec,
              disabled: targetStatus === 'Non Aktif',
              isIsolir: targetStatus === 'Isolir',
              online: false,
              uptime: '',
              profile:
                targetStatus === 'Isolir'
                  ? mikrotikResult?.appliedProfile || isolirProfileName
                  : updatedCustomer.pppoeProfile || sec.profile,
            };
          });
          const counts = getPppoeSecretCounts({ ...r, syncedSecrets: nextSecrets });
          return {
            ...r,
            syncedSecrets: nextSecrets,
            totalSecrets: counts.total,
            onlineCount: nextSecrets.filter((s) => s.online).length,
            isolirCount: counts.isolir,
            activeCount: counts.aktif,
            nonActiveCount: counts.nonAktif,
          };
        })
      );
    }

    let statusActivityAlreadyPersisted = false;
    if (supabaseSession?.user?.id) {
      const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession.user.id;
      setCloudSyncStatus('syncing');
      try {
        if (isOwnerWorkspaceUser) {
          const uuid = await upsertCustomerToSupabase(supabaseSession.user.id, updatedCustomer);
          lastSupabaseCustStatusRef.current.set(uuid, targetStatus);
          setCustomers((prev) =>
            prev.map((c) => (c.id === customer.id ? { ...c, supabaseId: uuid } : c))
          );
        } else if (activeToken) {
          const statusActEntry: ActivityLogEntry = {
            id: generateUuid(),
            username: currentUser?.username || 'Teknisi',
            action:
              targetStatus === 'Isolir'
                ? 'Isolir Pelanggan'
                : prevStatus === 'Isolir' && targetStatus === 'Aktif'
                ? 'Buka Isolir Pelanggan'
                : 'Ubah Status Pelanggan',
            detail: `${customer.name} (${customer.id}) · ${prevStatus} → ${targetStatus}${
              supabaseOnly
                ? ' · Aplikasi/Supabase Saja'
                : `${updatedCustomer.pppoeProfile ? ` · Profil ${updatedCustomer.pppoeProfile}` : ''}${
                    (mikrotikResult?.kickedSessions ?? 0) > 0 ? ' · Sesi aktif diputus' : ''
                  }${linkedRouter ? ` (${linkedRouter.name})` : ''}`
            }`,
            category: supabaseOnly ? 'customer' : 'mikrotik',
            deviceLabel: detectBrowserDeviceLabel(),
            timestamp: nowIso,
          };
          await mutateSharedWorkspaceOnServer(activeToken, 'upsert_customer', {
            previousId: customer.id,
            customer: updatedCustomer,
            activity: statusActEntry,
          });
          statusActivityAlreadyPersisted = true;
          const semKey = buildNotificationSemanticKey({
            title: statusActEntry.action,
            subtitle: statusActEntry.detail,
          });
          recentStatusActivityKeysRef.current.set(semKey, Date.now());
          seenNotifActivityIdsRef.current.add(statusActEntry.id);
          seenNotifSemanticTimesRef.current.set(semKey, parseTimestampUtcMs(nowIso) || Date.now());
          setActivities((prev) => {
            if (prev.some((a) => a.id === statusActEntry.id)) return prev;
            return [statusActEntry, ...prev].slice(0, 80);
          });
        }
        setCloudSyncStatus('synced');
        setLastCloudSyncAt(new Date().toISOString());
        void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'customer');
      } catch (err) {
        setCustomers(prevCustomersSnapshot);
        setCloudSyncStatus('error');
        const cloudErrMsg =
          err instanceof Error
            ? `MikroTik berhasil diperbarui, tetapi gagal menyimpan status ke cloud: ${err.message}`
            : 'MikroTik berhasil diperbarui, tetapi gagal menyimpan status ke cloud.';
        showToast(cloudErrMsg, 'error');
        throw new Error(cloudErrMsg);
      }
    }

    if (!statusActivityAlreadyPersisted) {
      recordActivity(
        targetStatus === 'Isolir'
          ? 'Isolir Pelanggan'
          : prevStatus === 'Isolir' && targetStatus === 'Aktif'
          ? 'Buka Isolir Pelanggan'
          : 'Ubah Status Pelanggan',
        `${customer.name} (${customer.id}) · ${prevStatus} → ${targetStatus}${
          supabaseOnly
            ? ' · Aplikasi/Supabase Saja'
            : `${updatedCustomer.pppoeProfile ? ` · Profil ${updatedCustomer.pppoeProfile}` : ''}${
                (mikrotikResult?.kickedSessions ?? 0) > 0 ? ' · Sesi aktif diputus' : ''
              }${linkedRouter ? ` (${linkedRouter.name})` : ''}`
        }`,
        supabaseOnly ? 'customer' : 'mikrotik'
      );
    }

    if (supabaseOnly) {
      showToast(
        targetStatus === 'Isolir'
          ? `${customer.name} ditandai Isolir di Aplikasi/Supabase saja.`
          : `Status ${customer.name} diubah ke ${targetStatus} di Aplikasi/Supabase saja.`,
        'success'
      );
      return;
    }

    if (targetStatus === 'Isolir') {
      showToast(
        `${customer.name} berhasil diisolir di MikroTik & cloud (profil: ${
          mikrotikResult?.appliedProfile || isolirProfileName
        }${(mikrotikResult?.kickedSessions ?? 0) > 0 ? ', sesi PPPoE diputus' : ''})`,
        'success'
      );
    } else if (prevStatus === 'Isolir' && targetStatus === 'Aktif') {
      showToast(
        `Isolir ${customer.name} dibuka · Profil dikembalikan ke ${updatedCustomer.pppoeProfile || 'paket asal'}${
          (mikrotikResult?.kickedSessions ?? 0) > 0 ? ' & sesi disegarkan' : ''
        }`,
        'success'
      );
    } else {
      showToast(`Status ${customer.name} diubah ke ${targetStatus}`, 'success');
    }

    if (!linkedRouter) return;

    // Re-check live MikroTik (and OLT if linked) so status, uptime, and IP immediately reflect real router state
    await new Promise((resolve) =>
      window.setTimeout(resolve, targetStatus === 'Aktif' ? 1500 : 700)
    );
    await handleConnectRouter(linkedRouter, {
      silent: true,
      ephemeral: linkedRouter.ephemeral,
    }).catch((err) => {
      console.error('[MikroTik refresh setelah set-status]', err);
      return false;
    });

    const pppoeNorm = (updatedCustomer.pppoeUsername || '').trim().toLowerCase();
    const custNameNorm = updatedCustomer.name.trim().toLowerCase();
    const matchedOltDev = oltDevicesRef.current.find((olt) =>
      (olt.ontList || []).some(
        (ont) =>
          (pppoeNorm && (ont.pppoeUsername || '').trim().toLowerCase() === pppoeNorm) ||
          ont.customerName.trim().toLowerCase() === custNameNorm
      )
    );
    if (matchedOltDev) {
      void handleSyncOltDevice(matchedOltDev, { silent: true }).catch(() => {});
    }
  };

  const handleChangeCustomerStatus = async (
    customer: Customer,
    targetStatus: MikrotikCustomerStatus,
    options?: { skipConfirm?: boolean; supabaseOnly?: boolean }
  ) => {
    const prevStatus = customer.mikrotikStatus ?? 'Aktif';
    if (prevStatus === targetStatus) return;

    if (
      !options?.skipConfirm &&
      !options?.supabaseOnly &&
      (targetStatus === 'Isolir' || (prevStatus === 'Isolir' && targetStatus === 'Aktif'))
    ) {
      const isIsolir = targetStatus === 'Isolir';
      const linkedRouter =
        routers.find((r) => r.id === customer.routerId) ||
        routers.find((r) => r.lastSyncStatus === 'connected') ||
        routers[0];
      const safeOrig = resolveSafeOriginalProfile(customer, linkedRouter, packages);
      setConfirmDialog({
        isOpen: true,
        title: isIsolir ? 'Konfirmasi Isolir Pelanggan' : 'Konfirmasi Buka Isolir',
        message: isIsolir
          ? `Alihkan layanan "${customer.name}" ke profil isolir di MikroTik dan putuskan sesi aktifnya sekarang?`
          : `Buka isolir "${customer.name}" dan kembalikan profil PPPoE ke "${safeOrig || 'paket asal'}" di MikroTik?`,
        confirmLabel: isIsolir ? 'Ya, Isolir Sekarang' : 'Ya, Buka Isolir',
        variant: isIsolir ? 'danger' : 'warning',
        onConfirm: () => {
          void executeChangeCustomerStatus(customer, targetStatus).catch((err) => {
            if (isIsolir && (err as { canFallbackSupabaseOnly?: boolean })?.canFallbackSupabaseOnly) {
              setConfirmDialog({
                isOpen: true,
                title: 'Isolir di Aplikasi/Supabase Saja?',
                message: `${err instanceof Error ? err.message : 'Gagal mengubah profil di MikroTik.'}\n\nIngin tetap mengubah status "${customer.name}" menjadi Isolir di Aplikasi/Supabase saja?`,
                confirmLabel: 'Isolir di Aplikasi/Supabase Saja',
                variant: 'danger',
                onConfirm: () => {
                  void executeChangeCustomerStatus(customer, 'Isolir', { supabaseOnly: true }).catch(() => {});
                },
              });
            }
          });
        },
      });
      return;
    }

    await executeChangeCustomerStatus(customer, targetStatus, {
      supabaseOnly: options?.supabaseOnly,
    });
  };

  const handleRefreshCustomerConnection = async (
    customer: Customer
  ): Promise<{ ok: boolean; summary: string }> => {
    const linkedRouter =
      routers.find((r) => r.id === customer.routerId) ||
      routers.find((r) => r.lastSyncStatus === 'connected') ||
      routers[0] ||
      null;

    const pppoe = (customer.pppoeUsername || '').trim().toLowerCase();
    const custName = customer.name.trim().toLowerCase();
    let matchedOlt: { olt: OltDevice; ont: OltOntRecord } | null = null;
    for (const olt of oltDevices) {
      const list = olt.ontList || [];
      const found =
        (pppoe
          ? list.find(
              (o) =>
                (o.pppoeUsername || '').trim().toLowerCase() === pppoe ||
                o.customerName.trim().toLowerCase() === pppoe
            )
          : undefined) || list.find((o) => o.customerName.trim().toLowerCase() === custName);
      if (found) {
        matchedOlt = { olt, ont: found };
        break;
      }
    }

    if (!linkedRouter && !matchedOlt && oltDevices.length === 0) {
      const msg = 'Belum ada router MikroTik atau perangkat OLT yang terkonfigurasi.';
      showToast(msg, 'warning');
      return { ok: false, summary: msg };
    }

    const parts: string[] = [];
    let anySuccess = false;

    if (linkedRouter) {
      const routerOk = await handleConnectRouter(linkedRouter, { silent: true });
      if (routerOk) {
        anySuccess = true;
        parts.push(`MikroTik (${linkedRouter.name}) tersinkron`);
      } else {
        parts.push(`MikroTik (${linkedRouter.name}) gagal terhubung`);
      }
    }

    const targetOlt = matchedOlt?.olt || oltDevices[0] || null;
    if (targetOlt) {
      const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
      if (matchedOlt && activeToken) {
        try {
          await fetch('/api/olt/ont-action', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${activeToken}`,
            },
            body: JSON.stringify({
              olt: matchedOlt.olt,
              action: 'refresh',
              ponPort: matchedOlt.ont.ponPort,
              ontIndex: matchedOlt.ont.ontIndex,
              ontSn: matchedOlt.ont.sn,
            }),
          });
        } catch {
          // fallback to full OLT sync below
        }
      }
      await handleSyncOltDevice(targetOlt, { silent: true });
      anySuccess = true;
      parts.push(`OLT (${targetOlt.name}) diperbarui`);
    }

    const summary = parts.join(' · ') || 'Pemeriksaan selesai.';
    showToast(summary, anySuccess ? 'success' : 'warning');
    return { ok: anySuccess, summary };
  };

  const handleRebootCustomerOnt = async (
    olt: OltDevice,
    ont: OltOntRecord,
    customer: Customer
  ): Promise<boolean> => {
    const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));
    if (!activeToken) {
      showToast('Sesi server belum aktif, silakan ulangi beberapa saat lagi.', 'error');
      return false;
    }
    try {
      const res = await fetch('/api/olt/ont-action', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${activeToken}`,
        },
        body: JSON.stringify({
          olt,
          action: 'reboot',
          ponPort: ont.ponPort,
          ontIndex: ont.ontIndex,
          ontSn: ont.sn,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        showToast(json.error || `Gagal reboot ONT ${ont.sn}`, 'error');
        return false;
      }
      recordActivity(
        'Reboot ONT Pelanggan',
        `${customer.name} · SN ${ont.sn} (${olt.name})`,
        'olt'
      );
      showToast(`Perintah Reboot ONT ${ont.sn} (${customer.name}) terkirim ke OLT.`);
      return true;
    } catch {
      showToast('Gagal menghubungi backend untuk reboot ONT.', 'error');
      return false;
    }
  };

  // Auto-isolir dijalankan terpusat oleh scheduler backend 24/7 (server.ts) setiap hari pukul 01:00 WIB (Asia/Jakarta).
  // Tidak ada trigger otomatis dari browser agar tidak konflik atau dieksekusi ganda.

  const handleRequestBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') {
      showToast('Browser tidak mendukung notifikasi desktop/HP', 'info');
      return;
    }
    const perm = await Notification.requestPermission();
    setBrowserNotifPermission(perm);
    if (perm === 'granted') {
      showToast('Notifikasi status pelanggan aktif');
    }
  };

  // --- CUSTOMER CRUD ---
  const suggestedCustomerId = useMemo(() => {
    const usedUpper = new Set(customers.map((c) => c.id.trim().toUpperCase()));
    let idx = parseMaxBrkCodeNumber(customers.map((c) => c.id)) + 1;
    let candidate = `BRK-${String(idx).padStart(3, '0')}`;
    while (usedUpper.has(candidate.toUpperCase())) {
      idx++;
      candidate = `BRK-${String(idx).padStart(3, '0')}`;
    }
    return candidate;
  }, [customers]);

  const openAddCustomerModal = () => {
    if (isKasirOnlyRestrictedUser(currentUser)) {
      showToast('Peran Kasir tidak diizinkan menambah pelanggan baru', 'warning');
      return;
    }
    setEditingCustomer(null);
    setCustomerModalOpen(true);
  };

  const openEditCustomerModal = (customer: Customer) => {
    setEditingCustomer(customer);
    setCustomerModalOpen(true);
  };

  const handleSaveCustomer = async (
    rawData: Customer,
    previousId?: string,
    mikrotikOptions?: { syncToMikrotik: boolean; previousPppoeUsername?: string }
  ): Promise<string | null> => {
    const nowIso = new Date().toISOString();

    if (isKasirOnlyRestrictedUser(currentUser)) {
      if (!previousId) {
        return 'Peran Kasir tidak diizinkan menambah pelanggan baru.';
      }
      const existing = customers.find((c) => c.id === previousId);
      if (!existing) {
        return 'Data pelanggan tidak ditemukan.';
      }
      rawData = {
        ...existing,
        address: rawData.address.trim(),
        whatsapp: rawData.whatsapp.trim(),
      };
    }

    const data: Customer = { ...rawData, id: rawData.id.trim() };
    const normalizedNewId = data.id.toLowerCase();

    if (previousId) {
      const targetExisting = customers.find(
        (c) =>
          c.id === previousId ||
          (Boolean(data.supabaseId) && c.supabaseId === data.supabaseId)
      );
      const isDuplicateOther = customers.some((c) => {
        const isSelf =
          c.id === previousId ||
          (Boolean(targetExisting?.supabaseId) && c.supabaseId === targetExisting?.supabaseId);
        return !isSelf && c.id.trim().toLowerCase() === normalizedNewId;
      });
      if (isDuplicateOther) {
        return 'No. Registrasi / ID Pelanggan sudah digunakan oleh pelanggan lain.';
      }
    } else if (customers.some((c) => c.id.trim().toLowerCase() === normalizedNewId)) {
      return 'No. Registrasi / ID Pelanggan sudah terdaftar.';
    }

    let syncedToMikrotik = false;
    if (mikrotikOptions?.syncToMikrotik && !isKasirOnlyRestrictedUser(currentUser)) {
      const linkedRouter = routers.find((r) => r.id === data.routerId);
      if (!linkedRouter) {
        return 'Pilih Router MikroTik tujuan terlebih dahulu untuk sinkronisasi PPPoE.';
      }
      if (!data.pppoeUsername) {
        return 'Username PPPoE wajib diisi untuk sinkronisasi ke MikroTik.';
      }
      const targetStatus = data.mikrotikStatus ?? 'Aktif';
      const effectiveProfile =
        targetStatus === 'Isolir'
          ? linkedRouter.isolirProfile || profile.isolirProfile || 'isolir'
          : data.pppoeProfile || undefined;
      try {
        const res = await fetch('/api/mikrotik/secret/upsert', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            router: linkedRouter,
            secret: {
              name: data.pppoeUsername,
              previousName: mikrotikOptions.previousPppoeUsername,
              password: data.pppoePassword || undefined,
              profile: effectiveProfile,
              localAddress: data.localAddress || undefined,
              remoteAddress: data.remoteAddress || undefined,
              disabled: targetStatus === 'Non Aktif',
            },
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          message?: string;
          mode?: 'created' | 'updated';
        };
        if (!res.ok || !json.ok) {
          return (
            json.message ||
            'Gagal menyimpan PPPoE Secret ke router MikroTik. Cek koneksi router.'
          );
        }
        syncedToMikrotik = true;
      } catch {
        return 'Gagal menghubungi server untuk sinkronisasi PPPoE ke MikroTik.';
      }
    }

    let savedCustomer: Customer = { ...data };
    if (previousId) {
      const existing = customers.find(
        (c) =>
          c.id === previousId ||
          (Boolean(savedCustomer.supabaseId) && c.supabaseId === savedCustomer.supabaseId)
      );
      if (existing) {
        if (existing.supabaseId && !savedCustomer.supabaseId) {
          savedCustomer.supabaseId = existing.supabaseId;
        }
        // Preserve original registration code if blank on edit
        if (!savedCustomer.id.trim()) {
          savedCustomer.id = existing.id;
        }
        savedCustomer = applyCustomerOfflineTransition(
          {
            ...existing,
            ...savedCustomer,
            offlineSinceAt: existing.offlineSinceAt,
            lastOnlineAt: existing.lastOnlineAt,
            lastOfflineAt: existing.lastOfflineAt,
            offlineReason: existing.offlineReason,
            connectedDevicesCount:
              savedCustomer.connectedDevicesCount !== undefined
                ? savedCustomer.connectedDevicesCount
                : existing.connectedDevicesCount,
            connectedDevicesUpdatedAt:
              savedCustomer.connectedDevicesUpdatedAt || existing.connectedDevicesUpdatedAt,
            installationDate: savedCustomer.installationDate,
            installationFee:
              typeof savedCustomer.installationFee === 'number' &&
              Number.isFinite(savedCustomer.installationFee) &&
              savedCustomer.installationFee >= 0
                ? Math.round(savedCustomer.installationFee)
                : existing.installationFee ?? 0,
            activationStatus: savedCustomer.activationStatus ?? existing.activationStatus ?? 'Menunggu',
          },
          savedCustomer.mikrotikStatus ?? 'Aktif',
          nowIso,
          { keepExistingReason: true }
        );
      }
    } else {
      savedCustomer = applyCustomerOfflineTransition(
        savedCustomer,
        savedCustomer.mikrotikStatus ?? 'Aktif',
        nowIso
      );
    }

    if (supabaseSession?.user?.id) {
      const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession.user.id;
      customerEditInFlightRef.current = true;
      bumpMutationSeq();
      setCloudSyncStatus('syncing');
      try {
        if (isOwnerWorkspaceUser) {
          const uuid = await upsertCustomerToSupabase(
            supabaseSession.user.id,
            savedCustomer,
            { isEdit: Boolean(previousId) }
          );
          savedCustomer = { ...savedCustomer, supabaseId: uuid };
        } else if (authToken) {
          await mutateSharedWorkspaceOnServer(authToken, 'upsert_customer', {
            previousId,
            customer: savedCustomer,
          });
        }
        deletedCustomerIdsRef.current.delete(savedCustomer.id);
        if (savedCustomer.supabaseId) {
          deletedCustomerIdsRef.current.delete(savedCustomer.supabaseId);
          rememberFrozenCustomerCode(effectiveWorkspaceId, savedCustomer.supabaseId, savedCustomer.id);
          recentCustomerEditsRef.current.set(savedCustomer.supabaseId, {
            savedAtMs: Date.now(),
            customer: { ...savedCustomer },
          });
        }
        // Flush updated customerExtras (registration code) BEFORE broadcasting Realtime reload
        // so incoming fetches never read the stale old code from Supabase user_metadata.
        if (isOwnerWorkspaceUser) {
          const updatedListForMeta = previousId
            ? (() => {
                const matchedIdx = customersRef.current.findIndex(
                  (c) =>
                    c.id === previousId ||
                    (Boolean(savedCustomer.supabaseId) && c.supabaseId === savedCustomer.supabaseId)
                );
                if (matchedIdx < 0) return customersRef.current;
                return customersRef.current
                  .map((c, i) => (i === matchedIdx ? savedCustomer : c))
                  .filter(
                    (c, i) =>
                      i === matchedIdx ||
                      !(
                        c.id === savedCustomer.id ||
                        (Boolean(savedCustomer.supabaseId) &&
                          c.supabaseId === savedCustomer.supabaseId)
                      )
                  )
                  .sort(compareCustomerCode);
              })()
            : [...customersRef.current, savedCustomer].sort(compareCustomerCode);
          await saveUserWorkspaceMetaToSupabase(supabaseSession.user.id, {
            profile,
            packages,
            routers,
            oltDevices,
            kasirDeposits,
            expenses,
            tickets,
            remoteDevices,
            topology,
            customers: updatedListForMeta,
          }).catch(() => {});
        }
        bumpMutationSeq();
        setCloudSyncStatus('synced');
        setLastCloudSyncAt(new Date().toISOString());
        void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'customer');
      } catch (err) {
        setCloudSyncStatus('error');
        return err instanceof Error
          ? `Gagal menyimpan pelanggan ke cloud: ${err.message}`
          : 'Gagal menyimpan pelanggan ke cloud.';
      } finally {
        customerEditInFlightRef.current = false;
      }
    }

    if (previousId) {
      const existing = customers.find((c) => c.id === previousId);
      const prevStatus = existing?.mikrotikStatus ?? 'Aktif';
      const newStatus = savedCustomer.mikrotikStatus ?? 'Aktif';

      setCustomers((prev) => {
        const matchedIdx = prev.findIndex(
          (c) =>
            c.id === previousId ||
            (Boolean(savedCustomer.supabaseId) && c.supabaseId === savedCustomer.supabaseId)
        );
        if (matchedIdx < 0) return prev;
        return prev
          .map((c, i) => (i === matchedIdx ? savedCustomer : c))
          .filter(
            (c, i) =>
              i === matchedIdx ||
              !(
                c.id === savedCustomer.id ||
                (Boolean(savedCustomer.supabaseId) && c.supabaseId === savedCustomer.supabaseId)
              )
          )
          .sort(compareCustomerCode);
      });
      if (savedCustomer.id !== previousId) {
        setPayments((prev) =>
          prev.map((p) =>
            p.customerId === previousId ? { ...p, customerId: savedCustomer.id } : p
          )
        );
      }
      if (syncedToMikrotik) {
        showToast(
          `Pelanggan ${savedCustomer.name} disimpan & disinkronkan ke MikroTik`
        );
      } else if (prevStatus !== newStatus) {
        recordStatusEvents([
          {
            id: `EVT-${Date.now()}-${savedCustomer.id}`,
            customerId: savedCustomer.id,
            customerName: savedCustomer.name,
            pppoeUsername: savedCustomer.pppoeUsername,
            prevStatus,
            newStatus,
            timestamp: nowIso,
            read: false,
            source: 'manual',
          },
        ]);
      } else {
        showToast('Data pelanggan diperbarui');
      }
      recordActivity(
        syncedToMikrotik ? 'Edit Pelanggan + MikroTik' : 'Edit Pelanggan',
        `${savedCustomer.name} (${savedCustomer.id})${
          savedCustomer.pppoeUsername
            ? ` · PPPoE ${savedCustomer.pppoeUsername}`
            : ''
        }`,
        syncedToMikrotik ? 'mikrotik' : 'customer'
      );
      setCustomerModalOpen(false);
      return null;
    }

    setCustomers((prev) => [...prev, savedCustomer].sort(compareCustomerCode));
    setCustomerModalOpen(false);
    recordActivity(
      syncedToMikrotik ? 'Tambah Pelanggan + MikroTik' : 'Tambah Pelanggan',
      `${savedCustomer.name} (${savedCustomer.id}) · WA ${savedCustomer.whatsapp || '-'}`,
      syncedToMikrotik ? 'mikrotik' : 'customer'
    );
    if (syncedToMikrotik) {
      showToast(
        `Pelanggan ${savedCustomer.name} disimpan & PPPoE dibuat di MikroTik`
      );
    } else {
      recordStatusEvents([
        {
          id: `EVT-${Date.now()}-${savedCustomer.id}`,
          customerId: savedCustomer.id,
          customerName: savedCustomer.name,
          pppoeUsername: savedCustomer.pppoeUsername,
          newStatus: savedCustomer.mikrotikStatus ?? 'Aktif',
          timestamp: nowIso,
          read: false,
          source: 'manual',
        },
      ]);
    }
    return null;
  };

  const requestDeleteCustomer = (customer: Customer) => {
    if (!isOwnerWorkspaceUser) {
      showToast('Hanya Admin atau Super Admin yang dapat menghapus data pelanggan', 'warning');
      return;
    }
    setConfirmDialog({
      isOpen: true,
      title: 'Hapus Pelanggan',
      message: `Hapus data pelanggan "${customer.name}" (${customer.id}) beserta seluruh riwayat pembayarannya?`,
      confirmLabel: 'Hapus',
      variant: 'danger',
      onConfirm: () => {
        void (async () => {
          const prevCustomersSnapshot = customers;
          const prevPaymentsSnapshot = payments;
          const prevTransactionsSnapshot = transactions;
          bumpMutationSeq();
          deletedCustomerIdsRef.current.add(customer.id);
          if (customer.supabaseId) deletedCustomerIdsRef.current.add(customer.supabaseId);

          setCustomers((prev) => prev.filter((c) => c.id !== customer.id));
          setPayments((prev) => prev.filter((p) => p.customerId !== customer.id));
          if (customer.supabaseId) {
            setTransactions((prev) =>
              prev.filter((tx) => tx.customerId !== customer.supabaseId)
            );
          }

          if (supabaseSession?.user?.id && customer.supabaseId) {
            const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession.user.id;
            setCloudSyncStatus('syncing');
            try {
              await deleteCustomerFromSupabase(supabaseSession.user.id, customer.supabaseId);
              setCloudSyncStatus('synced');
              setLastCloudSyncAt(new Date().toISOString());
              void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'customer');
            } catch (err) {
              deletedCustomerIdsRef.current.delete(customer.id);
              if (customer.supabaseId) deletedCustomerIdsRef.current.delete(customer.supabaseId);
              setCustomers(prevCustomersSnapshot);
              setPayments(prevPaymentsSnapshot);
              setTransactions(prevTransactionsSnapshot);
              setCloudSyncStatus('error');
              showToast(
                err instanceof Error
                  ? `Gagal menghapus pelanggan dari Supabase: ${err.message}`
                  : 'Gagal menghapus pelanggan dari Supabase',
                'error'
              );
              return;
            }
          }

          recordActivity('Hapus Pelanggan', `${customer.name} (${customer.id})`, 'customer');
          showToast('Pelanggan berhasil dihapus', 'info');
        })();
      },
    });
  };

  const handleSaveReceiptSettings = useCallback(
    async (next: ReceiptSettings) => {
      const wsKey = currentUser?.workspaceId || supabaseSession?.user?.id || currentUser?.id;
      const normalized = normalizeReceiptSettings(next, profile);

      if (supabaseSession?.user?.id && isOwnerWorkspaceUser) {
        const res = await saveReceiptSettingsToSupabase(supabaseSession.user.id, normalized);
        if (!res.savedToSupabase) {
          // Do not pretend a failed cloud QRIS write succeeded across devices
          return { ...res, reloaded: null };
        }
        // Reload authoritative record from Supabase so all devices share the exact DB URL
        const freshRes = await loadReceiptSettingsWithDiagnostics(supabaseSession.user.id);
        const freshRemote = freshRes.status === 'ok' ? freshRes.settings : null;
        const authoritative = freshRemote
          ? normalizeReceiptSettings(freshRemote, profile)
          : normalized;
        setReceiptSettings(authoritative);
        saveLocalReceiptSettings(wsKey, authoritative);
        if (!profileSaveInFlightRef.current) {
          setProfile((prev) => {
            const nextName = authoritative.businessName.trim();
            const nextWa = authoritative.whatsapp.trim();
            const nextLogo = authoritative.logoUrl.trim();
            const nextFooter = authoritative.footerNote.trim();
            const updated: BusinessProfile = {
              ...prev,
              ...(nextName ? { businessName: nextName } : {}),
              ...(nextWa ? { adminWa: nextWa } : {}),
              ...(nextLogo ? { logoUrl: nextLogo } : {}),
              ...(nextFooter ? { receiptFooter: nextFooter } : {}),
              ...(freshRemote?.qrisUrl !== undefined
                ? { qrisUrl: freshRemote.qrisUrl || '' }
                : {}),
            };
            const unchanged =
              updated.businessName === prev.businessName &&
              updated.adminWa === prev.adminWa &&
              (updated.logoUrl || '') === (prev.logoUrl || '') &&
              (updated.receiptFooter || '') === (prev.receiptFooter || '') &&
              (updated.qrisUrl || '') === (prev.qrisUrl || '');
            if (!unchanged) {
              recentProfileEditRef.current = { profile: updated, savedAt: Date.now() };
            }
            return unchanged ? prev : updated;
          });
        }
        void broadcastSupabaseWorkspaceChange(wsKey || supabaseSession.user.id, 'meta');
        recordActivity(
          'Pengaturan Kuitansi Resmi',
          `Prefix ${authoritative.receiptPrefix} · ${authoritative.businessName}`,
          'settings'
        );
        return {
          ...res,
          reloaded: authoritative,
          ...(freshRes.status === 'error' ? { reloadError: freshRes.error } : {}),
        };
      }

      setReceiptSettings(normalized);
      saveLocalReceiptSettings(wsKey, normalized);
      recordActivity(
        'Pengaturan Kuitansi Resmi',
        `Prefix ${normalized.receiptPrefix} · ${normalized.businessName} (lokal)`,
        'settings'
      );
      return { savedToSupabase: false, reloaded: normalized };
    },
    [currentUser?.id, currentUser?.workspaceId, isOwnerWorkspaceUser, profile, supabaseSession?.user?.id]
  );

  const handleSaveBusinessProfile = useCallback(
    async (
      next: BusinessProfile,
      opts?: {
        activityAction?: string;
        activityDetail?: string;
        successMessage?: string;
        skipToast?: boolean;
      }
    ): Promise<{ ok: boolean; error?: string; profile?: BusinessProfile }> => {
      const normalizedNext: BusinessProfile = {
        ...DEFAULT_PROFILE,
        ...profile,
        ...next,
        businessName: next.businessName.trim(),
        waBrandName: next.waBrandName.trim(),
        adminWa: next.adminWa.trim(),
        logoUrl: (next.logoUrl ?? '').trim(),
        bankName: (next.bankName ?? '').trim(),
        bankAccountNumber: (next.bankAccountNumber ?? '').trim(),
        bankAccountHolder: (next.bankAccountHolder ?? '').trim(),
        bankInfo: (next.bankInfo ?? '').trim(),
        receiptFooter: (next.receiptFooter ?? '').trim(),
        qrisUrl: (next.qrisUrl ?? '').trim(),
        paymentMethodLabels: {
          bri: next.paymentMethodLabels?.bri?.trim() || DEFAULT_PAYMENT_METHOD_LABELS.bri,
          dana: next.paymentMethodLabels?.dana?.trim() || DEFAULT_PAYMENT_METHOD_LABELS.dana,
          tunai: next.paymentMethodLabels?.tunai?.trim() || DEFAULT_PAYMENT_METHOD_LABELS.tunai,
        },
      };

      const actAction = opts?.activityAction || 'Perbarui Pengaturan Usaha';
      const actDetail =
        opts?.activityDetail ||
        `${normalizedNext.businessName} · Admin WA ${normalizedNext.adminWa}`;
      const okMsg = opts?.successMessage || 'Pengaturan usaha berhasil disimpan ke Cloud';

      if (!supabaseSession?.user?.id || !isOwnerWorkspaceUser) {
        const errMsg = !supabaseSession?.user?.id
          ? 'Sesi login Supabase tidak aktif. Silakan masuk kembali.'
          : 'Hanya Owner / Admin utama yang dapat mengubah profil usaha di Supabase.';
        return { ok: false, error: errMsg };
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const errMsg = 'Tidak ada koneksi internet. Perubahan belum dapat disimpan ke Supabase.';
        setCloudSyncStatus('offline');
        setCloudSyncError(errMsg);
        return { ok: false, error: errMsg };
      }

      profileSaveInFlightRef.current = true;
      recentProfileEditRef.current = { profile: normalizedNext, savedAt: Date.now() };
      setCloudSyncStatus('syncing');
      try {
        const saveMetaRes = await saveUserWorkspaceMetaToSupabase(supabaseSession.user.id, {
          profile: normalizedNext,
          packages,
          routers,
          oltDevices,
          kasirDeposits,
          expenses,
          tickets,
          remoteDevices,
          topology,
          customers,
        });

        // Merge authoritative Supabase Auth response (keeping local data-URL logo if stripped for JWT size limits)
        const serverProfile = saveMetaRes.savedProfile || {};
        const confirmedProfile: BusinessProfile = {
          ...normalizedNext,
          ...serverProfile,
          logoUrl:
            serverProfile.logoUrl && serverProfile.logoUrl.trim()
              ? serverProfile.logoUrl
              : normalizedNext.logoUrl,
          qrisUrl:
            serverProfile.qrisUrl && serverProfile.qrisUrl.trim()
              ? serverProfile.qrisUrl
              : normalizedNext.qrisUrl,
          paymentMethodLabels: {
            bri:
              serverProfile.paymentMethodLabels?.bri?.trim() ||
              normalizedNext.paymentMethodLabels?.bri ||
              DEFAULT_PAYMENT_METHOD_LABELS.bri,
            dana:
              serverProfile.paymentMethodLabels?.dana?.trim() ||
              normalizedNext.paymentMethodLabels?.dana ||
              DEFAULT_PAYMENT_METHOD_LABELS.dana,
            tunai:
              serverProfile.paymentMethodLabels?.tunai?.trim() ||
              normalizedNext.paymentMethodLabels?.tunai ||
              DEFAULT_PAYMENT_METHOD_LABELS.tunai,
          },
        };

        recentProfileEditRef.current = { profile: confirmedProfile, savedAt: Date.now() };
        skipNextMetaSaveRef.current = true;
        setProfile(confirmedProfile);

        // Mirror confirmed profile to server app-store.json so Teknisi/Kasir & reload never read stale data
        const effWsId = currentUser?.workspaceId || supabaseSession.user.id;
        try {
          const activeToken =
            serverApiToken || (await ensureServerApiToken(false).catch(() => '')) || authToken;
          let pushedOk = true;
          if (activeToken) {
            pushedOk = await pushOwnerWorkspaceWithRetry(
              activeToken,
              {
                customers,
                payments,
                transactions,
                kasirDeposits,
                expenses,
                packages,
                tickets,
                profile: confirmedProfile,
                routers,
                oltDevices,
                remoteDevices,
                topology,
                activities,
              },
              'profile-save',
              () => {
                lastServerSnapshotSigRef.current = '';
              }
            );
          }
          if (!pushedOk) {
            return {
              ok: false,
              error:
                'Data workspace berubah di perangkat/sesi lain. Perubahan sebelumnya belum tersimpan — data terbaru sedang dimuat ulang.',
            };
          }
        } catch (mirrorErr) {
          console.error('[WorkspaceSync] Gagal menyinkronkan profil ke server workspace:', mirrorErr);
        }

        void broadcastSupabaseWorkspaceChange(effWsId, 'meta');
        setCloudSyncStatus('synced');
        setCloudSyncError('');
        setLastCloudSyncAt(new Date().toISOString());
        recordActivity(actAction, actDetail, 'settings');
        if (!opts?.skipToast) {
          showToast(okMsg, 'success');
        }
        return { ok: true, profile: confirmedProfile };
      } catch (err) {
        const errMsg =
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan pengaturan usaha ke Supabase.';
        console.error('Gagal menyimpan profil usaha ke Supabase:', err);
        recentProfileEditRef.current = null;
        setCloudSyncStatus('error');
        setCloudSyncError(errMsg);
        return { ok: false, error: errMsg };
      } finally {
        profileSaveInFlightRef.current = false;
      }
    },
    [
      activities,
      authToken,
      currentUser?.workspaceId,
      customers,
      expenses,
      isOwnerWorkspaceUser,
      kasirDeposits,
      oltDevices,
      packages,
      payments,
      profile,
      remoteDevices,
      routers,
      serverApiToken,
      showToast,
      supabaseSession?.user?.id,
      tickets,
      topology,
      transactions,
    ]
  );

  const handleSaveExtraFeesForPayment = useCallback(
    (
      customerId: string,
      billingYear: number,
      billingMonth: number,
      extraFees: ReceiptExtraFeeItem[]
    ) => {
      const wsKey = currentUser?.workspaceId || supabaseSession?.user?.id || currentUser?.id;
      const key = buildPaymentExtraFeeKey(customerId, billingYear, billingMonth);
      const cleaned = normalizeExtraFees(extraFees);
      setExtraFeesByPaymentKey((prev) => {
        const next = { ...prev };
        if (cleaned.length > 0) {
          next[key] = cleaned;
        } else {
          delete next[key];
        }
        saveExtraFeesMap(wsKey, next);
        return next;
      });
      setPayments((prev) =>
        prev.map((p) =>
          p.customerId === customerId &&
          p.billingYear === billingYear &&
          p.billingMonth === billingMonth
            ? { ...p, extraFees: cleaned.length > 0 ? cleaned : undefined }
            : p
        )
      );
    },
    [currentUser?.id, currentUser?.workspaceId, supabaseSession?.user?.id]
  );

  // --- PAYMENT HANDLERS ---
  const handleConfirmPayment = async (
    method: PaymentMethod,
    paidDate: string,
    extraFees?: ReceiptExtraFeeItem[]
  ) => {
    if (!payingTarget) return;
    if (!isKasirUser(currentUser)) {
      showToast('Peran Anda tidak memiliki izin mencatat pembayaran', 'warning');
      return;
    }
    const target = payingTarget;
    const paymentLockKey = `${target.id}::${selectedYear}-${selectedMonth}`;
    if (paymentInFlightKeysRef.current.has(paymentLockKey)) {
      showToast('Pembayaran untuk periode ini sedang diproses...', 'warning');
      return;
    }
    paymentInFlightKeysRef.current.add(paymentLockKey);
    try {
      const paidName = target.name;
      const paidAmt = Number(target.monthlyFee) || 0;
      const cleanedExtras = normalizeExtraFees(extraFees);
      const collectorIsAdmin = isAdminUser(currentUser);
      const collectorRole: 'admin' | 'kasir' = collectorIsAdmin ? 'admin' : 'kasir';
      const depositStatus: DepositStatus = collectorIsAdmin ? 'direct_admin' : 'held_kasir';
      const confirmedByName =
        currentUser?.displayName || currentUser?.username || currentUser?.email || 'Admin';

      const existingPayment = payments.find(
        (p) =>
          p.customerId === target.id &&
          p.billingMonth === selectedMonth &&
          p.billingYear === selectedYear
      );

      // Persist optional extra fees locally keyed by customer + billing period (no schema change)
      if (cleanedExtras.length > 0) {
        const wsKey = currentUser?.workspaceId || supabaseSession?.user?.id || currentUser?.id;
        const extraKey = buildPaymentExtraFeeKey(target.id, selectedYear, selectedMonth);
        setExtraFeesByPaymentKey((prev) => {
          const next = { ...prev, [extraKey]: cleanedExtras };
          saveExtraFeesMap(wsKey, next);
          return next;
        });
      }

      const prevCustomersSnapshot = customers;
      const prevPaymentsSnapshot = payments;
      const prevTransactionsSnapshot = transactions;

      bumpMutationSeq();

    const tempPaymentId = `PAY-${Date.now()}`;
    const newPayment: PaymentRecord = {
      id: tempPaymentId,
      supabaseInvoiceId: existingPayment?.supabaseInvoiceId,
      customerId: target.id,
      billingMonth: selectedMonth,
      billingYear: selectedYear,
      amount: paidAmt,
      method,
      paidDate,
      confirmedByUserId: currentUser?.id,
      confirmedByName,
      confirmedByEmail: currentUser?.email,
      collectorRole,
      depositStatus,
      ...(cleanedExtras.length > 0 ? { extraFees: cleanedExtras } : {}),
    };

    setPayments((prev) => [
      ...prev.filter(
        (p) =>
          !(
            p.customerId === target.id &&
            p.billingMonth === selectedMonth &&
            p.billingYear === selectedYear
          )
      ),
      newPayment,
    ]);
    setPayingTarget(null);

    // Restore PPPoE profile automatically if customer was isolated AND has no other unpaid overdue bills past tolerance
    let restoredCustomer = target;
    let keptIsolirForOtherOverdue = false;
    let mikrotikUnlockOk = false;
    const activeToken = authToken || (await ensureServerApiToken(false).catch(() => ''));

    if (target.mikrotikStatus === 'Isolir') {
      const hasOtherOverdue = hasOtherOverdueBillPastTolerance(
        target,
        selectedMonth,
        selectedYear,
        payments,
        profile.dueDay,
        profile.toleranceDays ?? 0
      );

      if (hasOtherOverdue) {
        keptIsolirForOtherOverdue = true;
      } else {
        const linkedRouter =
          routers.find((r) => r.id === target.routerId) ||
          routers.find((r) => r.lastSyncStatus === 'connected') ||
          routers[0];
        const isolirProfileName =
          (linkedRouter?.isolirProfile || profile.isolirProfile || 'isolir').trim() || 'isolir';
        const restoredProfile = resolveSafeOriginalProfile(target, linkedRouter, packages);
        const nowIso = new Date().toISOString();
        const cleanPppoeUsername = (target.pppoeUsername || '').trim();

        if (!linkedRouter || !cleanPppoeUsername || !activeToken) {
          const reason = !linkedRouter
            ? 'Router MikroTik belum terhubung.'
            : !cleanPppoeUsername
            ? 'Username PPPoE pelanggan kosong.'
            : 'Sesi autentikasi backend belum siap.';
          console.error('[Buka Isolir Otomatis gagal]', {
            customerId: target.id,
            pppoeUsername: cleanPppoeUsername,
            reason,
          });
          showToast(
            `Pembayaran dicatat, namun gagal Buka Isolir otomatis di MikroTik: ${reason}`,
            'error'
          );
        } else {
          try {
            const mtRes = await fetch('/api/mikrotik/set-status', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${activeToken}`,
              },
              body: JSON.stringify({
                router: {
                  id: linkedRouter.id,
                  name: linkedRouter.name,
                  host: linkedRouter.host,
                  port: linkedRouter.port,
                  mode: linkedRouter.mode,
                  username: linkedRouter.username,
                  password: linkedRouter.password,
                  isolirProfile: isolirProfileName,
                },
                pppoeUsername: cleanPppoeUsername,
                targetStatus: 'Aktif',
                normalProfile: restoredProfile,
              }),
            });
            const mtJson = (await mtRes.json().catch(() => ({}))) as {
              ok?: boolean;
              error?: string;
              appliedProfile?: string;
              resolvedPppoeName?: string;
              kickedSessions?: number;
            };
            if (!mtRes.ok || !mtJson.ok) {
              const errMsg =
                mtJson?.error || `HTTP ${mtRes.status} saat Buka Isolir di MikroTik.`;
              console.error('[Buka Isolir Otomatis gagal]', {
                customerId: target.id,
                pppoeUsername: cleanPppoeUsername,
                restoredProfile,
                httpStatus: mtRes.status,
                response: mtJson,
              });
              showToast(
                `Pembayaran dicatat, namun Buka Isolir MikroTik gagal: ${errMsg}`,
                'error'
              );
            } else {
              mikrotikUnlockOk = true;
              const finalProfile =
                mtJson.appliedProfile &&
                !isIsolirProfileName(mtJson.appliedProfile, isolirProfileName)
                  ? mtJson.appliedProfile.trim()
                  : restoredProfile;

              restoredCustomer = applyCustomerOfflineTransition(
                {
                  ...target,
                  ...(finalProfile ? { pppoeProfile: finalProfile } : {}),
                  previousPppoeProfile: undefined,
                  ...(mtJson.resolvedPppoeName && !target.pppoeUsername
                    ? { pppoeUsername: mtJson.resolvedPppoeName }
                    : {}),
                },
                'Aktif',
                nowIso
              );
              setCustomers((prev) => {
                const next = prev.map((c) => (c.id === target.id ? restoredCustomer : c));
                const cacheKey = currentUser?.workspaceId || currentUser?.id || '';
                writeCustomerOfflineCache(cacheKey, next);
                return next;
              });

              const targetUserKey = (
                mtJson.resolvedPppoeName ||
                restoredCustomer.pppoeUsername ||
                ''
              )
                .trim()
                .toLowerCase();
              if (targetUserKey) {
                setRouters((prev) =>
                  prev.map((r) => {
                    if (r.id !== linkedRouter.id || !Array.isArray(r.syncedSecrets)) return r;
                    const nextSecrets = r.syncedSecrets.map((sec) =>
                      sec.name.trim().toLowerCase() === targetUserKey
                        ? {
                            ...sec,
                            disabled: false,
                            isIsolir: false,
                            online: false,
                            uptime: '',
                            profile: restoredCustomer.pppoeProfile || sec.profile,
                          }
                        : sec
                    );
                    return {
                      ...r,
                      syncedSecrets: nextSecrets,
                      isolirCount: nextSecrets.filter((s) => s.isIsolir).length,
                    };
                  })
                );
              }

              recordActivity(
                'Buka Isolir Otomatis',
                `${target.name} (${target.id}) · Pembayaran ${getMonthYearLabel(selectedMonth, selectedYear)} terkonfirmasi -> Status Aktif${restoredCustomer.pppoeProfile ? ` (Profil ${restoredCustomer.pppoeProfile})` : ''}${
                  (mtJson.kickedSessions ?? 0) > 0 ? ' · Sesi aktif diputus' : ''
                }`,
                'mikrotik'
              );

              // Refresh MikroTik state after short delay so status badge does not stay stuck on Isolir
              window.setTimeout(() => {
                void handleConnectRouter(linkedRouter, {
                  silent: true,
                  ephemeral: linkedRouter.ephemeral,
                }).catch((refreshErr) => {
                  console.error('[Buka Isolir Otomatis refresh]', refreshErr);
                });
              }, 1500);
            }
          } catch (unlockErr) {
            const errMsg =
              unlockErr instanceof Error
                ? unlockErr.message
                : 'Gagal menghubungi backend MikroTik.';
            console.error('[Buka Isolir Otomatis exception]', {
              customerId: target.id,
              pppoeUsername: cleanPppoeUsername,
              restoredProfile,
              error: unlockErr,
            });
            showToast(
              `Pembayaran dicatat, namun Buka Isolir MikroTik gagal: ${errMsg}`,
              'error'
            );
          }
        }
      }
    }

    if (supabaseSession?.user?.id) {
      const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession.user.id;
      setCloudSyncStatus('syncing');
      try {
        if (isOwnerWorkspaceUser) {
          if (restoredCustomer !== target) {
            await upsertCustomerToSupabase(supabaseSession.user.id, restoredCustomer);
          }
          const res = await recordPaymentToSupabase({
            userId: supabaseSession.user.id,
            customer: restoredCustomer,
            month: selectedMonth,
            year: selectedYear,
            dueDay: profile.dueDay,
            method,
            paidDate,
            existingInvoiceId: existingPayment?.supabaseInvoiceId,
            confirmedByName,
            collectorRole,
            depositStatus,
          });

          setCustomers((prev) =>
            prev.map((c) =>
              c.id === target.id && !c.supabaseId ? { ...c, supabaseId: res.customerUuid } : c
            )
          );
          setPayments((prev) =>
            prev.map((p) =>
              p.id === tempPaymentId
                ? {
                    ...p,
                    id: res.transactionId,
                    supabaseInvoiceId: res.invoiceId,
                    supabaseTransactionId: res.transactionId,
                  }
                : p
            )
          );
          const periodTag = `(${selectedYear}-${String(selectedMonth).padStart(2, '0')})`;
          const matchCustIds = new Set([target.id, target.supabaseId || '', res.customerUuid].filter(Boolean));
          setTransactions((prev) => [
            {
              id: res.transactionId,
              customerId: res.customerUuid,
              customerName: paidName,
              invoiceId: res.invoiceId,
              amount: paidAmt,
              paymentMethod: method,
              notes: `Pembayaran WiFi ${paidName} ${periodTag} · Tgl ${paidDate}`,
              createdAt: new Date().toISOString(),
              confirmedByName,
              collectorRole,
              depositStatus,
            },
            ...prev.filter(
              (tx) =>
                tx.id !== res.transactionId &&
                tx.id !== existingPayment?.id &&
                tx.id !== existingPayment?.supabaseTransactionId &&
                (!res.invoiceId || tx.invoiceId !== res.invoiceId) &&
                !(
                  matchCustIds.has(tx.customerId || '') &&
                  String(tx.notes || '').includes(periodTag)
                )
            ),
          ]);
        } else if (activeToken) {
          if (restoredCustomer !== target) {
            await mutateSharedWorkspaceOnServer(activeToken, 'upsert_customer', {
              previousId: target.id,
              customer: restoredCustomer,
            });
          }
          const periodTag = `(${selectedYear}-${String(selectedMonth).padStart(2, '0')})`;
          const matchCustIds = new Set([target.id, target.supabaseId || ''].filter(Boolean));
          const txEntry: TransactionEntry = {
            id: tempPaymentId,
            customerId: target.supabaseId || target.id,
            customerName: paidName,
            amount: paidAmt,
            paymentMethod: method,
            notes: `Pembayaran WiFi ${paidName} ${periodTag} · Tgl ${paidDate}`,
            createdAt: new Date().toISOString(),
            confirmedByName,
            collectorRole,
            depositStatus,
          };
          setTransactions((prev) => [
            txEntry,
            ...prev.filter(
              (tx) =>
                tx.id !== txEntry.id &&
                tx.id !== existingPayment?.id &&
                tx.id !== existingPayment?.supabaseTransactionId &&
                (!existingPayment?.supabaseInvoiceId ||
                  tx.invoiceId !== existingPayment.supabaseInvoiceId) &&
                !(
                  matchCustIds.has(tx.customerId || '') &&
                  String(tx.notes || '').includes(periodTag)
                )
            ),
          ]);
          const paymentActivityEntry: ActivityLogEntry = {
            id: generateUuid(),
            username: currentUser?.username || confirmedByName,
            action: 'Pembayaran Lunas',
            detail: `${paidName} · ${method} · Rp ${paidAmt.toLocaleString('id-ID')} (${getMonthYearLabel(
              selectedMonth,
              selectedYear
            )}) · Dikonfirmasi oleh ${confirmedByName}`,
            category: 'payment',
            deviceLabel: detectBrowserDeviceLabel(),
            timestamp: new Date().toISOString(),
          };
          await mutateSharedWorkspaceOnServer(activeToken, 'record_payment', {
            customer: restoredCustomer,
            payment: newPayment,
            transaction: txEntry,
            activity: paymentActivityEntry,
          });
        }
        setCloudSyncStatus('synced');
        setLastCloudSyncAt(new Date().toISOString());
        void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'payment');
        if (restoredCustomer !== target) {
          void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'customer');
        }
      } catch (err) {
        setCustomers(prevCustomersSnapshot);
        setPayments(prevPaymentsSnapshot);
        setTransactions(prevTransactionsSnapshot);
        setCloudSyncStatus('error');
        showToast(
          err instanceof Error
            ? `Gagal menyimpan tagihan/transaksi: ${err.message}`
            : 'Gagal menyimpan transaksi ke cloud',
          'error'
        );
        return;
      }
    }

    recordActivity(
      'Pembayaran Lunas',
      `${paidName} · ${method} · Rp ${paidAmt.toLocaleString('id-ID')} (${getMonthYearLabel(
        selectedMonth,
        selectedYear
      )}) · Dikonfirmasi oleh ${confirmedByName}`,
      'payment'
    );
      showToast(
        restoredCustomer !== target
          ? mikrotikUnlockOk
            ? `Pembayaran ${paidName} dikonfirmasi Lunas & isolir MikroTik otomatis dibuka!`
            : `Pembayaran ${paidName} dikonfirmasi Lunas & status pelanggan dipulihkan ke Aktif.`
          : keptIsolirForOtherOverdue
          ? `${paidName} ditandai Lunas (status Isolir tetap aktif karena masih ada tunggakan periode lain).`
          : `${paidName} ditandai Lunas`
      );
    } finally {
      paymentInFlightKeysRef.current.delete(paymentLockKey);
    }
  };

  // --- KASIR DEPOSIT & CLOUD ACCOUNT DELETION HANDLERS ---
  const handleSubmitKasirDeposit = async (payload: {
    paymentIds: string[];
    transactionIds: string[];
    totalAmount: number;
    note: string;
  }) => {
    if (!authToken) return;
    bumpMutationSeq();
    try {
      const deposit = await submitKasirDepositOnServer(authToken, {
        paymentIds: payload.paymentIds,
        transactionIds: payload.transactionIds,
        amount: payload.totalAmount,
        note: payload.note,
      });

      const idSet = new Set([...payload.paymentIds, ...payload.transactionIds]);
      const matchingInvoiceIds = payments
        .filter(
          (p) =>
            p.supabaseInvoiceId &&
            (idSet.has(p.id) ||
              idSet.has(p.supabaseInvoiceId) ||
              (p.supabaseTransactionId && idSet.has(p.supabaseTransactionId)))
        )
        .map((p) => p.supabaseInvoiceId as string);

      if (isOwnerWorkspaceUser && supabaseSession?.user?.id) {
        await updateTransactionsDepositStatusInSupabase({
          userId: supabaseSession.user.id,
          paymentIds: payload.paymentIds,
          transactionIds: payload.transactionIds,
          invoiceIds: matchingInvoiceIds,
          depositStatus: 'pending_deposit',
          depositId: deposit.id,
        });
      }

      setKasirDeposits((prev) => [deposit, ...prev]);
      setPayments((prev) =>
        prev.map((p) =>
          idSet.has(p.id) ||
          (p.supabaseInvoiceId && idSet.has(p.supabaseInvoiceId)) ||
          (p.supabaseTransactionId && idSet.has(p.supabaseTransactionId))
            ? { ...p, depositStatus: 'pending_deposit', depositId: deposit.id }
            : p
        )
      );
      setTransactions((prev) =>
        prev.map((tx) =>
          idSet.has(tx.id) || (tx.invoiceId && idSet.has(tx.invoiceId))
            ? { ...tx, depositStatus: 'pending_deposit', depositId: deposit.id }
            : tx
        )
      );

      const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession?.user?.id || '';
      if (effectiveWorkspaceId) {
        void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'deposit');
      }

      recordActivity(
        'Ajukan Setoran Kasir',
        `Rp ${payload.totalAmount.toLocaleString('id-ID')} (${payload.paymentIds.length} transaksi)`,
        'payment'
      );
      showToast('Setoran kasir diajukan ke Admin. Menunggu konfirmasi penerimaan.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal mengirim setoran kasir', 'error');
    }
  };

  const handleConfirmKasirDeposit = async (depositId: string) => {
    if (!authToken) return;
    bumpMutationSeq();
    try {
      const deposit = await confirmKasirDepositOnServer(authToken, depositId);
      const idSet = new Set(deposit.paymentIds);
      const matchingTxIds = transactions
        .filter((tx) => idSet.has(tx.id) || (tx.invoiceId && idSet.has(tx.invoiceId)) || tx.depositId === depositId)
        .map((tx) => tx.id);
      const matchingInvIds = payments
        .filter(
          (p) =>
            p.supabaseInvoiceId &&
            (idSet.has(p.id) ||
              idSet.has(p.supabaseInvoiceId) ||
              (p.supabaseTransactionId && idSet.has(p.supabaseTransactionId)) ||
              p.depositId === depositId)
        )
        .map((p) => p.supabaseInvoiceId as string);

      if (isOwnerWorkspaceUser && supabaseSession?.user?.id) {
        await updateTransactionsDepositStatusInSupabase({
          userId: supabaseSession.user.id,
          paymentIds: deposit.paymentIds,
          transactionIds: matchingTxIds,
          invoiceIds: matchingInvIds,
          depositStatus: 'deposited',
          depositId,
          matchDepositId: depositId,
        });
      }

      setKasirDeposits((prev) => prev.map((d) => (d.id === depositId ? deposit : d)));
      setPayments((prev) =>
        prev.map((p) =>
          idSet.has(p.id) ||
          (p.supabaseInvoiceId && idSet.has(p.supabaseInvoiceId)) ||
          (p.supabaseTransactionId && idSet.has(p.supabaseTransactionId)) ||
          p.depositId === depositId
            ? { ...p, depositStatus: 'deposited', depositId }
            : p
        )
      );
      setTransactions((prev) =>
        prev.map((tx) =>
          idSet.has(tx.id) ||
          (tx.invoiceId && idSet.has(tx.invoiceId)) ||
          tx.depositId === depositId
            ? { ...tx, depositStatus: 'deposited', depositId }
            : tx
        )
      );

      const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession?.user?.id || '';
      if (effectiveWorkspaceId) {
        void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'deposit');
      }

      recordActivity(
        'Konfirmasi Terima Setoran Kasir',
        `${deposit.kasirName} · Rp ${deposit.amount.toLocaleString('id-ID')}`,
        'payment'
      );
      showToast(`Setoran dari ${deposit.kasirName} diterima & masuk Saldo Utama Admin`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal mengonfirmasi setoran', 'error');
    }
  };

  const handleRejectKasirDeposit = async (depositId: string) => {
    if (!authToken) return;
    bumpMutationSeq();
    try {
      const deposit = await rejectKasirDepositOnServer(authToken, depositId);
      const idSet = new Set(deposit.paymentIds);
      const matchingTxIds = transactions
        .filter((tx) => idSet.has(tx.id) || (tx.invoiceId && idSet.has(tx.invoiceId)) || tx.depositId === depositId)
        .map((tx) => tx.id);
      const matchingInvIds = payments
        .filter(
          (p) =>
            p.supabaseInvoiceId &&
            (idSet.has(p.id) ||
              idSet.has(p.supabaseInvoiceId) ||
              (p.supabaseTransactionId && idSet.has(p.supabaseTransactionId)) ||
              p.depositId === depositId)
        )
        .map((p) => p.supabaseInvoiceId as string);

      if (isOwnerWorkspaceUser && supabaseSession?.user?.id) {
        await updateTransactionsDepositStatusInSupabase({
          userId: supabaseSession.user.id,
          paymentIds: deposit.paymentIds,
          transactionIds: matchingTxIds,
          invoiceIds: matchingInvIds,
          depositStatus: 'held_kasir',
          matchDepositId: depositId,
        });
      }

      setKasirDeposits((prev) => prev.map((d) => (d.id === depositId ? deposit : d)));
      setPayments((prev) =>
        prev.map((p) =>
          idSet.has(p.id) ||
          (p.supabaseInvoiceId && idSet.has(p.supabaseInvoiceId)) ||
          (p.supabaseTransactionId && idSet.has(p.supabaseTransactionId)) ||
          p.depositId === depositId
            ? { ...p, depositStatus: 'held_kasir', depositId: undefined }
            : p
        )
      );
      setTransactions((prev) =>
        prev.map((tx) =>
          idSet.has(tx.id) ||
          (tx.invoiceId && idSet.has(tx.invoiceId)) ||
          tx.depositId === depositId
            ? { ...tx, depositStatus: 'held_kasir', depositId: undefined }
            : tx
        )
      );

      const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession?.user?.id || '';
      if (effectiveWorkspaceId) {
        void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'deposit');
      }

      recordActivity(
        'Tolak Setoran Kasir',
        `${deposit.kasirName} · Rp ${deposit.amount.toLocaleString('id-ID')}`,
        'payment'
      );
      showToast(`Setoran ${deposit.kasirName} ditolak & dikembalikan ke saldo tertahan kasir`, 'warning');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal menolak setoran', 'error');
    }
  };

  const handleDeleteAllAccountData = async () => {
    if (!supabaseSession?.user?.id || !authToken) {
      throw new Error('Sesi akun tidak ditemukan.');
    }
    const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession.user.id;
    bumpMutationSeq();
    setCloudSyncStatus('syncing');
    await deleteAllAccountDataFromCloud(supabaseSession.user.id, authToken);
    skipNextMetaSaveRef.current = true;
    deletedCustomerIdsRef.current.clear();
    setCustomers([]);
    setPayments([]);
    setTransactions([]);
    setKasirDeposits([]);
    setRouters([]);
    setOltDevices([]);
    setSyncingOltId(null);
    setBackgroundSyncingOltId(null);
    setNotifications([]);
    setExpenses([]);
    setPackages([]);
    setTickets([]);
    setRemoteDevices([]);
    setRemoteOntPrefill(null);
    setTopology({ nodes: [], edges: [], orientation: 'horizontal' });
    setActivities([]);
    setProfile(DEFAULT_PROFILE);
    clearLocalReceiptSettings(effectiveWorkspaceId);
    try {
      if (typeof window !== 'undefined' && effectiveWorkspaceId) {
        window.localStorage.removeItem(`barokahnet_olt_cache_${effectiveWorkspaceId}`);
        window.localStorage.removeItem(`barokahnet_cust_offline_${effectiveWorkspaceId}`);
      }
    } catch {
      // Ignore storage errors
    }
    setReceiptSettings(createDefaultReceiptSettings(null));
    setExtraFeesByPaymentKey({});
    setCloudSyncStatus('synced');
    setLastCloudSyncAt(new Date().toISOString());
    void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'delete_all');
    showToast('Seluruh data cloud akun berhasil dihapus permanen', 'info');
  };

  const handleDeleteAllCustomers = async () => {
    if (!isOwnerWorkspaceUser || !supabaseSession?.user?.id || !authToken) {
      throw new Error('Hanya Admin atau Super Admin yang dapat menghapus seluruh pelanggan.');
    }
    const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession.user.id;
    const deletedCount = customers.length;
    bumpMutationSeq();
    setCloudSyncStatus('syncing');
    try {
      await deleteAllCustomersFromCloud(supabaseSession.user.id, authToken);
      deletedCustomerIdsRef.current.clear();
      setCustomers([]);
      setPayments([]);
      setTransactions([]);
      setKasirDeposits([]);
      recordActivity(
        'Hapus Seluruh Pelanggan',
        `${deletedCount} pelanggan beserta tagihan dan transaksinya dihapus permanen.`,
        'customer'
      );
      setCloudSyncStatus('synced');
      setLastCloudSyncAt(new Date().toISOString());
      void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'delete_all');
      showToast(`Seluruh ${deletedCount} pelanggan berhasil dihapus permanen`, 'info');
    } catch (err) {
      setCloudSyncStatus('error');
      throw err;
    }
  };

  const handleGenerateMonthlyInvoices = async () => {
    const periodLabel = getMonthYearLabel(selectedMonth, selectedYear);
    if (!supabaseSession?.user?.id || !isOwnerWorkspaceUser) {
      const billableCount = billingRecords.length;
      showToast(
        `Tagihan ${periodLabel}: ${billableCount} pelanggan aktif tertagih, ${deferredCustomerCount} belum masuk periode.`
      );
      return;
    }
    const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession.user.id;
    bumpMutationSeq();
    setCloudSyncStatus('syncing');
    try {
      const summary = await generateMonthlyInvoicesInSupabase({
        userId: supabaseSession.user.id,
        customers,
        month: selectedMonth,
        year: selectedYear,
        dueDay: profile.dueDay,
      });
      setCloudSyncStatus('synced');
      setLastCloudSyncAt(new Date().toISOString());
      void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'payment');
      recordActivity(
        'Generate Tagihan Bulanan',
        `${periodLabel}: ${summary.createdCount} dibuat, ${summary.skippedExistingCount} sudah ada, ${summary.skippedFutureCount} dilewati (mulai bulan berikutnya)`,
        'payment'
      );
      showToast(
        summary.createdCount > 0
          ? `${summary.createdCount} tagihan ${periodLabel} dibuat (${summary.skippedFutureCount} belum masuk periode dilewati).`
          : `Semua tagihan ${periodLabel} sudah sinkron (${summary.skippedFutureCount} belum masuk periode dilewati).`
      );
    } catch (err) {
      setCloudSyncStatus('error');
      showToast(
        err instanceof Error ? err.message : 'Gagal men-generate tagihan ke Supabase',
        'error'
      );
    }
  };

  const requestCancelPayment = (customer: Customer) => {
    if (!isKasirUser(currentUser)) {
      showToast('Peran Anda tidak memiliki izin membatalkan pembayaran', 'warning');
      return;
    }
    const periodLabel = getMonthYearLabel(selectedMonth, selectedYear);
    const existingPayment = payments.find(
      (p) =>
        p.customerId === customer.id &&
        p.billingMonth === selectedMonth &&
        p.billingYear === selectedYear
    );
    setConfirmDialog({
      isOpen: true,
      title: 'Batalkan Status Lunas',
      message: `Batalkan pembayaran "${customer.name}" untuk periode ${periodLabel}?`,
      confirmLabel: 'Batalkan Lunas',
      variant: 'warning',
      onConfirm: () => {
        void (async () => {
          const prevPaymentsSnapshot = payments;
          const prevTransactionsSnapshot = transactions;
          bumpMutationSeq();

          setPayments((prev) =>
            prev.filter(
              (p) =>
                !(
                  p.customerId === customer.id &&
                  p.billingMonth === selectedMonth &&
                  p.billingYear === selectedYear
                )
            )
          );
          if (existingPayment) {
            setTransactions((prev) =>
              prev.filter(
                (tx) =>
                  tx.id !== existingPayment.id &&
                  tx.id !== existingPayment.supabaseTransactionId &&
                  (!existingPayment.supabaseInvoiceId ||
                    tx.invoiceId !== existingPayment.supabaseInvoiceId)
              )
            );
          }

          if (supabaseSession?.user?.id) {
            const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession.user.id;
            setCloudSyncStatus('syncing');
            try {
              if (isOwnerWorkspaceUser) {
                await cancelPaymentInSupabase({
                  userId: supabaseSession.user.id,
                  customerUuid: customer.supabaseId,
                  month: selectedMonth,
                  year: selectedYear,
                  invoiceId: existingPayment?.supabaseInvoiceId,
                  transactionId: existingPayment?.supabaseTransactionId,
                });
              } else if (authToken) {
                await mutateSharedWorkspaceOnServer(authToken, 'cancel_payment', {
                  customerId: customer.id,
                  customerUuid: customer.supabaseId,
                  month: selectedMonth,
                  year: selectedYear,
                  invoiceId: existingPayment?.supabaseInvoiceId,
                  transactionId: existingPayment?.supabaseTransactionId,
                });
              }
              setCloudSyncStatus('synced');
              setLastCloudSyncAt(new Date().toISOString());
              void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'payment');
            } catch (err) {
              setPayments(prevPaymentsSnapshot);
              setTransactions(prevTransactionsSnapshot);
              setCloudSyncStatus('error');
              showToast(
                err instanceof Error
                  ? `Gagal membatalkan tagihan di cloud: ${err.message}`
                  : 'Gagal membatalkan tagihan di cloud',
                'error'
              );
              return;
            }
          }

          recordActivity('Batalkan Pembayaran', `${customer.name} (${periodLabel})`, 'payment');
          showToast(`Status lunas ${customer.name} dibatalkan`, 'info');
        })();
      },
    });
  };

  // --- IMPORT / EXPORT CSV, EXCEL & FULL BACKUP ---
  const handleDownloadTemplate = async () => {
    if (!isOwnerWorkspaceUser) {
      showToast('Template import hanya untuk Admin atau Super Admin', 'warning');
      return;
    }
    try {
      await exportCustomerTemplateXlsx(routers);
      showToast('Template Excel lengkap (16 kolom) berhasil diunduh');
    } catch {
      showToast('Gagal memuat modul Excel untuk mengunduh template', 'error');
    }
  };

  const handleImportCustomers = async (
    parsedRows: ParsedCustomerImportRow[],
    mode: CustomerImportMode,
    options: { syncToRouter: boolean }
  ): Promise<void> => {
    if (!isOwnerWorkspaceUser) {
      const msg = 'Import massal hanya dapat dilakukan oleh Admin atau Super Admin';
      showToast(msg, 'warning');
      throw new Error(msg);
    }

    const preview = buildCustomerImportPreview(customers, parsedRows, mode);
    if (!preview.nextCustomers.length) {
      const msg = 'Tidak ada baris pelanggan valid untuk diimpor.';
      showToast(msg, 'error');
      throw new Error(msg);
    }

    const prevCustomersSnapshot = customers;
    const prevPaymentsSnapshot = payments;
    const prevTransactionsSnapshot = transactions;
    const prevStatusById = new Map<string, MikrotikCustomerStatus>(
      prevCustomersSnapshot.map((c) => [c.id.trim().toLowerCase(), c.mikrotikStatus ?? 'Aktif'])
    );
    const prevStatusByPppoe = new Map<string, MikrotikCustomerStatus>();
    prevCustomersSnapshot.forEach((c) => {
      if (c.pppoeUsername) {
        prevStatusByPppoe.set(c.pppoeUsername.trim().toLowerCase(), c.mikrotikStatus ?? 'Aktif');
      }
    });

    const sortedNextCustomers = [...preview.nextCustomers].sort(compareCustomerCode);
    const removedIds = new Set(
      mode === 'replace' ? preview.removedCustomers.map((c) => c.id) : []
    );
    const removedSupabaseUuids =
      mode === 'replace'
        ? preview.removedCustomers
            .map((c) => c.supabaseId || '')
            .filter((uuid) => Boolean(uuid))
        : [];
    const nextPaymentsList =
      mode === 'replace' && removedIds.size > 0
        ? payments.filter((p) => !removedIds.has(p.customerId))
        : payments;
    const nextTransactionsList =
      mode === 'replace' && removedIds.size > 0
        ? transactions.filter((t) => !t.customerId || !removedIds.has(t.customerId))
        : transactions;

    bumpMutationSeq();
    setCustomers(sortedNextCustomers);
    if (mode === 'replace' && removedIds.size > 0) {
      setPayments(nextPaymentsList);
      setTransactions(nextTransactionsList);
    }

    let finalCustomers = sortedNextCustomers;

    if (supabaseSession?.user?.id) {
      const effectiveWorkspaceId = currentUser?.workspaceId || supabaseSession.user.id;
      setCloudSyncStatus('syncing');
      try {
        if (mode === 'replace' && removedSupabaseUuids.length > 0) {
          await deleteRemovedCustomersFromSupabase(
            supabaseSession.user.id,
            removedSupabaseUuids
          );
        }
        const syncedList = await batchUpsertCustomersToSupabase(
          supabaseSession.user.id,
          sortedNextCustomers
        );
        finalCustomers = [...syncedList].sort(compareCustomerCode);
        setCustomers(finalCustomers);
        setCloudSyncStatus('synced');
        setLastCloudSyncAt(new Date().toISOString());

        const activeToken =
          serverApiToken || (await ensureServerApiToken(false).catch(() => '')) || authToken;
        if (activeToken) {
          void pushOwnerWorkspaceWithRetry(
            activeToken,
            {
              customers: finalCustomers,
              payments: nextPaymentsList,
              transactions: nextTransactionsList,
              kasirDeposits,
              expenses,
              packages,
              tickets,
              profile,
              routers,
              oltDevices,
              remoteDevices,
              topology,
              activities,
            },
            mode === 'replace' ? 'customer-import-replace' : 'customer-import-merge',
            () => {
              lastServerSnapshotSigRef.current = '';
            }
          );
        }
        void broadcastSupabaseWorkspaceChange(effectiveWorkspaceId, 'customer');
        recordActivity(
          mode === 'replace'
            ? 'Replace All Pelanggan Excel/CSV'
            : 'Import Pelanggan Excel/CSV (Gabung)',
          mode === 'replace'
            ? `${preview.addedCount} ditambah, ${preview.updatedCount} diperbarui, ${preview.removedCount} dihapus`
            : `${preview.addedCount} ditambah, ${preview.updatedCount} diperbarui${preview.duplicateInFileCount ? `, ${preview.duplicateInFileCount} duplikat file dilewati` : ''}`,
          'customer'
        );
      } catch (err) {
        setCustomers(prevCustomersSnapshot);
        setPayments(prevPaymentsSnapshot);
        setTransactions(prevTransactionsSnapshot);
        setCloudSyncStatus('error');
        const message =
          err instanceof Error
            ? `Gagal sinkron import ke Supabase: ${err.message}`
            : 'Gagal sinkron import ke Supabase, perubahan dibatalkan';
        setCloudSyncError(message);
        showToast(message, 'error');
        throw new Error(message);
      }
    } else {
      recordActivity(
        mode === 'replace'
          ? 'Replace All Pelanggan Excel/CSV'
          : 'Import Pelanggan Excel/CSV (Gabung)',
        mode === 'replace'
          ? `${preview.addedCount} ditambah, ${preview.updatedCount} diperbarui, ${preview.removedCount} dihapus`
          : `${preview.addedCount} ditambah, ${preview.updatedCount} diperbarui`,
        'customer'
      );
    }

    // Never touch MikroTik router secrets/profiles during Replace All unless explicitly checked
    if (mode === 'replace' && options.syncToRouter) {
      let routerOk = 0;
      let routerFail = 0;
      const targets = finalCustomers.filter((c) => {
        if (!c.pppoeUsername) return false;
        const hasRouter =
          routers.some((r) => r.id === c.routerId) ||
          routers.some((r) => r.lastSyncStatus === 'connected') ||
          routers.length > 0;
        return hasRouter;
      });
      for (const c of targets) {
        const desiredStatus: MikrotikCustomerStatus = c.mikrotikStatus ?? 'Aktif';
        const prevStatus =
          prevStatusById.get(c.id.trim().toLowerCase()) ??
          (c.pppoeUsername
            ? prevStatusByPppoe.get(c.pppoeUsername.trim().toLowerCase())
            : undefined);
        // Only call router when status actually differs or new non-active customer needs applying
        if (prevStatus === desiredStatus) continue;
        if (prevStatus === undefined && desiredStatus === 'Aktif') continue;
        try {
          await handleChangeCustomerStatus(
            { ...c, mikrotikStatus: prevStatus ?? 'Aktif' },
            desiredStatus,
            { skipConfirm: true }
          );
          routerOk += 1;
        } catch {
          routerFail += 1;
        }
      }
      if (routerOk > 0 || routerFail > 0) {
        showToast(
          `Sinkron MikroTik selesai: ${routerOk} berhasil${routerFail > 0 ? `, ${routerFail} gagal` : ''}`,
          routerFail > 0 ? 'warning' : 'success'
        );
      }
    }

    showToast(
      mode === 'replace'
        ? `Ganti semua data selesai: ${finalCustomers.length} pelanggan aktif (${preview.removedCount} lama dihapus)`
        : `Import selesai: ${preview.addedCount} ditambah, ${preview.updatedCount} diperbarui${preview.duplicateInFileCount ? ` (${preview.duplicateInFileCount} duplikat dilewati)` : ''}`
    );
  };

  const handleExportCustomersExcel = async (
    list?: Customer[],
    opts?: { includePppoePassword?: boolean }
  ) => {
    if (!isOwnerWorkspaceUser) {
      showToast('Ekspor data pelanggan hanya untuk Admin atau Super Admin', 'warning');
      return;
    }
    const target = list ?? filteredCustomers;
    if (!target.length) {
      showToast('Tidak ada data pelanggan untuk diexport', 'error');
      return;
    }
    try {
      await exportCustomersToXlsx(target, routers, opts);
      showToast(
        opts?.includePppoePassword
          ? 'Data pelanggan Excel (.xlsx) dengan Password PPPoE berhasil diunduh'
          : 'Data pelanggan Excel (.xlsx) berhasil diunduh'
      );
    } catch {
      showToast('Gagal memuat modul Excel untuk export data pelanggan', 'error');
    }
  };

  const handleExportCustomersCSV = async (
    list?: Customer[],
    opts?: { includePppoePassword?: boolean }
  ) => {
    if (!isOwnerWorkspaceUser) {
      showToast('Ekspor data pelanggan hanya untuk Admin atau Super Admin', 'warning');
      return;
    }
    const target = list ?? filteredCustomers;
    if (!target.length) {
      showToast('Tidak ada data pelanggan untuk diexport', 'error');
      return;
    }
    try {
      await exportCustomersToCsv(target, routers, opts);
      showToast(
        opts?.includePppoePassword
          ? 'Data pelanggan CSV (.csv) dengan Password PPPoE berhasil diunduh'
          : 'Data pelanggan CSV (.csv) berhasil diunduh'
      );
    } catch {
      showToast('Gagal memuat modul CSV untuk export data pelanggan', 'error');
    }
  };

  const handleExportFullBackup = async (opts?: { includePppoePassword?: boolean }) => {
    if (!isOwnerWorkspaceUser) {
      showToast('Backup lengkap hanya dapat dilakukan oleh Admin atau Super Admin', 'warning');
      return;
    }
    try {
      const visibleActivities = isSuperAdminUser(currentUser)
        ? activities
        : activities.filter((a) => !isLoginActivityEntry(a));
      await exportFullWorkspaceBackupXlsx({
        customers,
        billingRecords,
        payments,
        transactions,
        packages,
        activities: visibleActivities,
        routers,
        selectedMonth,
        selectedYear,
        businessName: profile.businessName,
        includePppoePassword: Boolean(opts?.includePppoePassword),
      });
      recordActivity(
        'Export Backup Lengkap (.xlsx)',
        `${customers.length} pelanggan, ${payments.length} pembayaran, ${transactions.length} transaksi, ${packages.length} paket, ${visibleActivities.length} log`,
        'settings'
      );
      showToast('Backup lengkap multi-sheet (.xlsx) berhasil diunduh');
    } catch {
      showToast('Gagal membuat file Backup Lengkap (.xlsx)', 'error');
    }
  };

  const buildBillingExportRows = () => {
    const usage = getUsagePeriod(selectedMonth, selectedYear);
    const periodeLabel = getMonthYearLabel(selectedMonth, selectedYear);
    const pemakaianLabel = getMonthYearLabel(usage.month, usage.year);

    return filteredRecords.map((rec) => ({
      'ID Pelanggan': rec.customer.id,
      Nama: rec.customer.name,
      Alamat: rec.customer.address,
      'Nomor WhatsApp': rec.customer.whatsapp,
      'Paket WiFi': rec.customer.packageName,
      'Periode Bayar': periodeLabel,
      'Pemakaian Bulan': pemakaianLabel,
      'Tagihan Bulanan': rec.customer.monthlyFee,
      Status: rec.status,
      'Metode Pembayaran': rec.payment ? rec.payment.method : '-',
      'Tanggal Bayar': rec.payment ? formatTanggalLengkap(rec.payment.paidDate) : '-',
    }));
  };

  const handleExportBillingExcel = async () => {
    const rows = buildBillingExportRows();
    if (!rows.length) {
      showToast('Tidak ada data tagihan untuk diexport', 'error');
      return;
    }
    try {
      const XLSX = await import('xlsx');
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Tagihan_WiFi');
      XLSX.writeFile(
        wb,
        `Tagihan_AbrizamBilling_${BULAN_INDO[selectedMonth - 1]}_${selectedYear}.xlsx`
      );
      showToast('Laporan Excel (.xlsx) berhasil diunduh');
    } catch {
      showToast('Gagal memuat modul Excel untuk export laporan tagihan', 'error');
    }
  };

  const handleExportBillingCSV = async () => {
    const rows = buildBillingExportRows();
    if (!rows.length) {
      showToast('Tidak ada data tagihan untuk diexport', 'error');
      return;
    }
    try {
      const XLSX = await import('xlsx');
      const ws = XLSX.utils.json_to_sheet(rows);
      const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Tagihan_AbrizamBilling_${BULAN_INDO[selectedMonth - 1]}_${selectedYear}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      showToast('Laporan CSV (.csv) berhasil diunduh');
    } catch {
      showToast('Gagal memuat modul CSV untuk export laporan tagihan', 'error');
    }
  };

  const allowedNavTabs = useMemo(
    () => getAllowedNavTabs(currentUser),
    [currentUser]
  );

  useEffect(() => {
    if (currentUser && !allowedNavTabs.includes(activeTab)) {
      setActiveTab('dashboard');
    }
  }, [activeTab, allowedNavTabs, currentUser]);

  if (customerPortalData) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen flex flex-col items-center justify-center gap-2 text-xs font-medium text-slate-500">
            <RefreshCw className="w-5 h-5 animate-spin text-emerald-700" />
            <span>Memuat portal pelanggan...</span>
          </div>
        }
      >
        <CustomerPortalView
          customerToken={customerToken}
          portalData={customerPortalData}
          onUpdatePortal={setCustomerPortalData}
          onLogout={handleCustomerLogout}
        />
      </Suspense>
    );
  }

  if (passwordRecoveryState !== 'none' || !currentUser || !supabaseSession) {
    return (
      <>
        <LoginScreen
          isCheckingAuth={isCheckingAuth}
          authBannerError={authBannerError}
          recoveryState={passwordRecoveryState}
          recoveryError={passwordRecoveryError}
          onExitRecovery={() => {
            clearAuthRecoveryUrlParams();
            passwordRecoveryModeRef.current = 'none';
            setPasswordRecoveryState('none');
            setPasswordRecoveryError('');
            setCachedServerApiToken('');
            setServerApiToken('');
            setSupabaseSession(null);
            setCurrentUser(null);
          }}
          onClearAuthBannerError={() => setAuthBannerError('')}
          onSupabaseAuthSuccess={(session) => void handleSupabaseAuthSuccess(session)}
          onCustomerAuthSuccess={(token, portal) => {
            setCustomerToken(token);
            setCustomerPortalData(portal);
          }}
        />
        <SplashScreen
          visible={splashMounted}
          exiting={splashExiting}
          logoUrl={profile.logoUrl}
          brandName={profile.businessName || APP_NAME}
        />
      </>
    );
  }

  if (currentUser.status !== 'approved') {
    const badges = getUserRoleBadges(currentUser);
    const isDisabled = currentUser.status === 'disabled';
    const isRejected = currentUser.status === 'rejected';
    return (
      <div className="min-h-screen bg-gradient-to-br from-emerald-950 via-emerald-900 to-emerald-800 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-emerald-400/20 shadow-xl p-6 space-y-4 text-center">
          <div
            className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center ${
              isDisabled || isRejected
                ? 'bg-red-50 text-red-600 border border-red-200'
                : 'bg-amber-50 text-amber-600 border border-amber-200'
            }`}
          >
            {isDisabled || isRejected ? (
              <ShieldAlert className="w-7 h-7" />
            ) : (
              <Clock className="w-7 h-7" />
            )}
          </div>

          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-900">
              {isDisabled
                ? 'Akun Dinonaktifkan'
                : isRejected
                ? 'Pendaftaran Ditolak'
                : 'Menunggu Persetujuan Akun'}
            </h1>
            <p className="text-xs text-slate-600 font-mono">{currentUser.email}</p>
            <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
              {badges.map((r) => (
                <span
                  key={r}
                  className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200"
                >
                  {formatRoleLabel(r)}
                </span>
              ))}
            </div>
          </div>

          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3.5 leading-relaxed">
            {isDisabled
              ? 'Akses akun Anda sedang dinonaktifkan oleh Super Admin atau Admin Induk.'
              : isRejected
              ? 'Permintaan pendaftaran akun ini tidak disetujui. Hubungi Admin Induk atau Super Admin untuk informasi lebih lanjut.'
              : currentUser.parentAdminEmail
              ? `Akun Anda menunggu persetujuan dari Admin Induk (${currentUser.parentAdminEmail}) atau Super Admin sebelum dapat mengakses data.`
              : 'Akun Admin Anda sedang menunggu persetujuan dari Super Admin sebelum dapat menggunakan aplikasi.'}
          </p>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleRefreshAccountStatus()}
              className="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Periksa Status Terbaru
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
            >
              Ganti Akun
            </button>
          </div>
        </div>
        <OfflineIndicator />
      </div>
    );
  }

  const isExpiredAdminAccount =
    !isSuperAdminUser(currentUser) &&
    isAdminUser(currentUser) &&
    currentUser.subscriptionStatus === 'expired' &&
    !currentUser.subscriptionPermanent;

  if (isExpiredAdminAccount) {
    const expiredWaRaw = superAdminRenewalWa || ADMIN_WA;
    const expiredWaDigits = normalizePhoneForWA(expiredWaRaw);
    const planLabel =
      currentUser.subscriptionPlan === 'yearly'
        ? 'Paket Tahunan'
        : currentUser.subscriptionPlan === 'monthly'
        ? 'Paket Bulanan'
        : 'Gratis / Trial';
    const renewalWaHref = expiredWaDigits
      ? `https://wa.me/${expiredWaDigits}?text=${encodeURIComponent(
          `Halo Super Admin, saya ingin memperpanjang langganan Admin Induk Abrizam Billing.\n` +
            `Nama: ${currentUser.displayName}\n` +
            `Email: ${currentUser.email}\n` +
            `Paket Terakhir: ${planLabel}\n` +
            `Terima kasih.`
        )}`
      : '';

    return (
      <div className="min-h-screen bg-gradient-to-br from-emerald-950 via-emerald-900 to-emerald-800 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-amber-300/60 shadow-xl p-6 space-y-4 text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl flex items-center justify-center bg-amber-50 text-amber-700 border border-amber-200">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-900">Masa Aktif Langganan Berakhir</h1>
            <p className="text-xs text-slate-600 font-mono">{currentUser.email}</p>
            <p className="text-[11px] font-semibold text-amber-800">
              {planLabel}
              {currentUser.subscriptionExpiresAt
                ? ` · Berakhir ${formatDateTimeIndo(currentUser.subscriptionExpiresAt)}`
                : ''}
            </p>
          </div>
          <p className="text-xs text-slate-600 bg-amber-50 border border-amber-200 rounded-xl p-3.5 leading-relaxed">
            Akses kelola operasional sementara dibatasi karena masa aktif paket Admin Anda sudah berakhir.{' '}
            <strong className="text-slate-900">
              Seluruh data pelanggan, riwayat transaksi, dan kuitansi Anda tetap aman dan tidak dihapus.
            </strong>{' '}
            Silakan hubungi Super Admin untuk perpanjangan.
          </p>
          <div className="flex flex-col gap-2 pt-1">
            {renewalWaHref && (
              <a
                href={renewalWaHref}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition"
              >
                Hubungi Super Admin via WA ({expiredWaRaw})
              </a>
            )}
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => void handleRefreshAccountStatus()}
                className="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Periksa Status Terbaru
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Ganti Akun
              </button>
            </div>
          </div>
        </div>
        <OfflineIndicator />
      </div>
    );
  }

  const visibleNavItems = NAV_ITEMS.filter((item) => allowedNavTabs.includes(item.id));
  const visibleMobileNavItems = MOBILE_NAV_ITEMS.filter((item) =>
    allowedNavTabs.includes(item.id)
  );
  const mobileGridClass =
    visibleMobileNavItems.length <= 3
      ? 'grid-cols-3'
      : visibleMobileNavItems.length === 4
      ? 'grid-cols-4'
      : visibleMobileNavItems.length === 5
      ? 'grid-cols-5'
      : visibleMobileNavItems.length === 6
      ? 'grid-cols-6'
      : 'grid-cols-7';
  const isKasirRestricted = isKasirOnlyRestrictedUser(currentUser);
  const yearOptions = Array.from({ length: 7 }, (_, i) => wibNowInit.year - 2 + i);
  const activeTabTitle =
    activeTab === 'packages'
      ? 'Daftar Paket WiFi'
      : (visibleNavItems.find((item) => item.id === activeTab) || visibleNavItems[0] || NAV_ITEMS[0]).label;

  const openRemoteOntForTarget = (target: {
    name: string;
    host: string;
    customerId?: string;
    pppoeUsername?: string;
    routerId?: string;
  }) => {
    setRemoteOntPrefill(target);
    setActiveTab('remote-ont');
  };

  return (
    <div className="min-h-screen theme-app-bg flex flex-col lg:flex-row print:bg-white">
      <SplashScreen
        visible={splashMounted}
        exiting={splashExiting}
        logoUrl={profile.logoUrl}
        brandName={profile.businessName || APP_NAME}
      />
      {/* TOAST NOTIFICATION */}
      {toast && (
        <div
          role="status"
          className="fixed top-4 right-4 left-4 sm:left-auto sm:w-80 z-50 no-print"
        >
          <div
            className={`px-4 py-3 rounded-xl shadow-lg text-white text-xs font-semibold flex items-center gap-2.5 ${
              toast.type === 'error'
                ? 'bg-red-600'
                : toast.type === 'warning'
                ? 'bg-amber-600'
                : toast.type === 'info'
                ? 'bg-blue-600'
                : 'theme-btn-primary'
            }`}
          >
            {toast.type === 'error' || toast.type === 'warning' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
        </div>
      )}

      {/* DESKTOP SIDEBAR NAVIGATION (Tombol Keluar hanya di menu Akun) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 theme-shell no-print">
        <div className="h-16 px-5 flex items-center gap-3 border-b theme-shell-divider">
          <AppLogo
            src={profile.logoUrl}
            alt={`Logo ${profile.businessName || 'Usaha'}`}
            allowEmptyPlaceholder
            placeholderText={profile.businessName ? profile.businessName.slice(0, 2) : ''}
            className="w-9 h-9 rounded-xl bg-white/10 p-0.5 overflow-hidden flex items-center justify-center shrink-0 theme-keep-light"
            imgClassName="w-full h-full object-contain rounded-lg"
          />
          <div className="min-w-0">
            <span className="font-bold text-base tracking-tight block truncate">
              {profile.businessName || (
                <span className="opacity-60 font-normal italic text-sm">Belum diatur</span>
              )}
            </span>
            <span className="text-[11px] theme-shell-muted font-mono block truncate">
              {getUserRoleBadges(currentUser).map((r) => formatRoleLabel(r)).join(' · ')}
            </span>
          </div>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm font-medium transition cursor-pointer ${
                  active
                    ? 'theme-nav-active font-semibold'
                    : 'theme-nav-idle'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="whitespace-nowrap">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t theme-shell-divider space-y-2">
          <PWAInstallButton variant="sidebar" />
        </div>
      </aside>

      {/* MOBILE TOP APP BAR (Tombol Keluar hanya di menu Akun) */}
      <header className="lg:hidden sticky top-0 z-30 h-13 theme-shell px-3.5 flex items-center justify-between gap-2 no-print">
        <div className="flex items-center gap-2 min-w-0">
          <AppLogo
            src={profile.logoUrl}
            alt={`Logo ${profile.businessName || 'Usaha'}`}
            allowEmptyPlaceholder
            placeholderText={profile.businessName ? profile.businessName.slice(0, 2) : ''}
            className="w-7 h-7 rounded-lg bg-white/10 p-0.5 overflow-hidden flex items-center justify-center shrink-0 theme-keep-light"
            imgClassName="w-full h-full object-contain rounded-md"
          />
          <span className="font-bold text-sm sm:text-base tracking-tight whitespace-nowrap truncate">
            {profile.businessName || (
              <span className="opacity-60 font-normal italic text-xs">Belum diatur</span>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <ThemeSwitcherButton
            themeId={themeId}
            onChangeTheme={handleChangeTheme}
            variant="topbar"
          />
          <PWAInstallButton variant="topbar" />
        </div>
      </header>

      {/* MAIN CONTENT SHELL */}
      <div className="flex-1 lg:pl-64 pb-18 lg:pb-6 print:pl-0 print:pb-0">
        <div className="max-w-6xl mx-auto px-2.5 sm:px-6 lg:px-8 py-2 sm:py-4 space-y-2 sm:space-y-3 print-container">
          <div className="flex items-center justify-between gap-2 pb-1.5 sm:pb-2.5 border-b border-slate-200 no-print">
            <div className="min-w-0">
              <h1 className="text-base sm:text-xl font-bold text-slate-900 tracking-tight truncate">
                {activeTabTitle}
              </h1>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {(activeTab === 'dashboard' || activeTab === 'billing') && (
                <>
                  <div className="relative">
                    <select
                      aria-label="Pilih Bulan"
                      value={selectedMonth}
                      onChange={(e) => setSelectedMonth(Number(e.target.value))}
                      className="appearance-none min-h-[36px] sm:min-h-[40px] bg-white border border-slate-200 text-slate-900 font-semibold text-xs sm:text-sm rounded-xl pl-2.5 sm:pl-3.5 pr-7 sm:pr-8 py-1.5 outline-none focus:border-emerald-700 cursor-pointer"
                    >
                      {BULAN_INDO.map((bulan, idx) => (
                        <option key={bulan} value={idx + 1}>
                          {bulan}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>

                  <div className="relative">
                    <select
                      aria-label="Pilih Tahun"
                      value={selectedYear}
                      onChange={(e) => setSelectedYear(Number(e.target.value))}
                      className="appearance-none min-h-[36px] sm:min-h-[40px] bg-white border border-slate-200 text-slate-900 font-semibold font-mono text-xs sm:text-sm rounded-xl pl-2.5 sm:pl-3.5 pr-7 sm:pr-8 py-1.5 outline-none focus:border-emerald-700 cursor-pointer"
                    >
                      {yearOptions.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </>
              )}

              <div className="hidden lg:block">
                <ThemeSwitcherButton
                  themeId={themeId}
                  onChangeTheme={handleChangeTheme}
                  variant="header"
                />
              </div>

              {(isAdminUser(currentUser) || isKasirUser(currentUser) || isTeknisiUser(currentUser)) && (
                <button
                  type="button"
                  onClick={() => setNotifOpen(true)}
                  aria-label="Buka notifikasi"
                  title="Notifikasi Realtime"
                  className="relative min-h-[36px] min-w-[36px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-slate-700 hover:text-emerald-800 flex items-center justify-center transition cursor-pointer shrink-0"
                >
                  <Bell className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                  {unreadNotifBadgeCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold font-mono flex items-center justify-center shadow-xs">
                      {unreadNotifBadgeCount > 99 ? '99+' : unreadNotifBadgeCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>

          <Suspense
            fallback={
              <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs font-medium text-slate-500">
                <RefreshCw className="w-5 h-5 animate-spin text-emerald-700" />
                <span>Memuat halaman...</span>
              </div>
            }
          >
          {activeTab === 'dashboard' && (
            <DashboardView
              themeId={themeId}
              stats={dashboardStats}
              customers={customers}
              billingRecords={billingRecords}
              payments={payments}
              routers={routers}
              profile={profile}
              expenses={expenses}
              tickets={tickets}
              recentNotifications={notifications}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              waBrandName={profile.waBrandName}
              dueDay={profile.dueDay}
              paymentMethodLabels={profile.paymentMethodLabels}
              canAccessOlt={allowedNavTabs.includes('olt')}
              canAccessTopology={allowedNavTabs.includes('topology')}
              canAccessRemoteOnt={allowedNavTabs.includes('remote-ont')}
              canManageBookkeeping={isAdminUser(currentUser) || isKasirUser(currentUser)}
              canManageTickets={isTeknisiUser(currentUser)}
              canManageIsolir={isTeknisiUser(currentUser)}
              canEditBillingPeriod={isAdminUser(currentUser)}
              onOpenPayModal={setPayingTarget}
              onOpenQuickPay={() => setQuickPayOpen(true)}
              onOpenNotifications={() => setNotifOpen(true)}
              onNavigateTab={setActiveTab}
              onUpdateProfile={(next) => {
                void handleSaveBusinessProfile(next, {
                  activityAction: 'Perbarui Periode Tagihan & Auto-Isolir',
                  activityDetail: `Jatuh tempo Tgl ${next.dueStartDay ?? 1}–${next.dueDay}${
                    next.autoIsolirEnabled ? ` · Auto-Isolir +${next.toleranceDays ?? 0} hr` : ''
                  }`,
                  successMessage: 'Periode tagihan & pengaturan isolir disimpan ke Cloud',
                }).then((res) => {
                  if (!res.ok && res.error) {
                    showToast(res.error, 'error');
                  }
                });
              }}
              onChangeBillingPeriod={(month, year) => {
                setSelectedMonth(month);
                setSelectedYear(year);
                recordActivity(
                  'Ubah Periode Tagihan',
                  getMonthYearLabel(month, year),
                  'settings'
                );
              }}
              onAddExpense={(exp) => {
                setExpenses((prev) => [exp, ...prev]);
                recordActivity(
                  exp.type === 'income' ? 'Catat Pendapatan' : 'Catat Pengeluaran',
                  `${exp.title} (${exp.category}) · Rp ${exp.amount.toLocaleString('id-ID')}`,
                  'payment'
                );
                showToast(
                  exp.type === 'income'
                    ? 'Pendapatan dicatat ke pembukuan'
                    : 'Pengeluaran dicatat ke pembukuan'
                );
              }}
              onDeleteExpense={(id) =>
                setExpenses((prev) => prev.filter((e) => e.id !== id))
              }
              onAddTicket={(t) => {
                setTickets((prev) => [t, ...prev]);
                recordActivity('Buat Tiket Gangguan', `${t.customerName}: ${t.issue}`, 'settings');
                showToast('Tiket gangguan dibuat');
              }}
              onToggleTicketStatus={(id) =>
                setTickets((prev) =>
                  prev.map((t) =>
                    t.id === id
                      ? {
                          ...t,
                          status:
                            t.status === 'Terbuka'
                              ? 'Proses'
                              : t.status === 'Proses'
                              ? 'Selesai'
                              : 'Terbuka',
                        }
                      : t
                  )
                )
              }
              onDeleteTicket={(id) =>
                setTickets((prev) => prev.filter((t) => t.id !== id))
              }
              onChangeCustomerStatus={(c, st) =>
                void handleChangeCustomerStatus(c, st).catch(() => {})
              }
              onShowToast={showToast}
            />
          )}

          {activeTab === 'customers' && (
            <CustomersView
              customers={sortedCustomers}
              totalCount={customers.length}
              searchResetToken={customerSearchResetToken}
              statusFilter={customerStatusFilter}
              statusCounts={customerStatusCounts}
              oltDevices={oltDevices}
              billingRecords={billingRecords}
              payments={payments}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              waBrandName={profile.waBrandName}
              dueDay={profile.dueDay}
              receiptFooter={profile.receiptFooter}
              canImportExport={isOwnerWorkspaceUser}
              canAddCustomer={!isKasirRestricted}
              canDeleteCustomer={isOwnerWorkspaceUser}
              canManageIsolir={isTeknisiUser(currentUser)}
              canManageBilling={allowedNavTabs.includes('billing')}
              canCollectPayment={isKasirUser(currentUser)}
              canAccessOlt={allowedNavTabs.includes('olt')}
              isKasirRestricted={isKasirRestricted}
              onStatusFilterChange={setCustomerStatusFilter}
              onAddCustomer={openAddCustomerModal}
              onEditCustomer={openEditCustomerModal}
              onDeleteCustomer={requestDeleteCustomer}
              onImportCustomers={isOwnerWorkspaceUser ? handleImportCustomers : undefined}
              onExportFullBackup={isOwnerWorkspaceUser ? handleExportFullBackup : undefined}
              routers={routers}
              defaultFirstBillingDate={getDefaultFirstBillingDate()}
              onExportCustomersExcel={handleExportCustomersExcel}
              onExportCustomersCSV={handleExportCustomersCSV}
              onDownloadTemplate={handleDownloadTemplate}
              onOpenRemoteOnt={(c) =>
                openRemoteOntForTarget({
                  name: c.name,
                  host: c.lastIpAddress || '',
                  customerId: c.id,
                  pppoeUsername: c.pppoeUsername,
                  routerId: c.routerId,
                })
              }
              onDeleteAllCustomers={
                isOwnerWorkspaceUser ? handleDeleteAllCustomers : undefined
              }
              onChangeCustomerStatus={(c, st, opts) => handleChangeCustomerStatus(c, st, opts)}
              onRefreshCustomerConnection={handleRefreshCustomerConnection}
              onRebootCustomerOnt={handleRebootCustomerOnt}
              onOpenBillingHistory={(c) => {
                setStatusFilter('Semua');
                setSearchQuery(c.name);
                setActiveTab('billing');
              }}
              onOpenPayModal={setPayingTarget}
              onNavigateToOlt={() => setActiveTab('olt')}
              canUpdateConnectedDevices={isTeknisiUser(currentUser)}
              onUpdateConnectedDevices={async (cust, count) => {
                if (!isTeknisiUser(currentUser)) {
                  throw new Error('Hanya Admin atau Teknisi yang dapat memperbarui jumlah perangkat.');
                }
                const nowIso = new Date().toISOString();
                const updated: Customer = {
                  ...cust,
                  connectedDevicesCount: count,
                  connectedDevicesUpdatedAt: nowIso,
                };
                const nextList = customersRef.current.map((item) =>
                  item.id === cust.id && item.supabaseId === cust.supabaseId ? updated : item
                );
                const cacheKey = currentUser?.workspaceId || currentUser?.id || '';
                setCustomers(nextList);
                if (cacheKey) writeCustomerOfflineCache(cacheKey, nextList);

                if (supabaseSession?.user?.id) {
                  const effWsId = currentUser?.workspaceId || supabaseSession.user.id;
                  if (isOwnerWorkspaceUser) {
                    await saveUserWorkspaceMetaToSupabase(supabaseSession.user.id, {
                      profile,
                      packages,
                      routers,
                      oltDevices,
                      kasirDeposits,
                      expenses,
                      tickets,
                      remoteDevices,
                      topology,
                      customers: nextList,
                    });
                    const activeToken =
                      serverApiToken ||
                      (await ensureServerApiToken(false).catch(() => '')) ||
                      authToken;
                    let pushedOk = true;
                    if (activeToken) {
                      pushedOk = await pushOwnerWorkspaceWithRetry(
                        activeToken,
                        {
                          customers: nextList,
                          payments,
                          transactions,
                          kasirDeposits,
                          expenses,
                          packages,
                          tickets,
                          profile,
                          routers,
                          oltDevices,
                          remoteDevices,
                          topology,
                          activities,
                        },
                        'connected-devices-update',
                        () => {
                          lastServerSnapshotSigRef.current = '';
                        }
                      );
                    }
                    if (!pushedOk) {
                      return;
                    }
                    void broadcastSupabaseWorkspaceChange(effWsId, 'customer');
                  } else if (authToken) {
                    await mutateSharedWorkspaceOnServer(authToken, 'upsert_customer', {
                      previousId: cust.id,
                      customer: updated,
                    });
                    void broadcastSupabaseWorkspaceChange(effWsId, 'customer');
                  }
                }
                showToast(
                  count === null
                    ? `Jumlah perangkat ${cust.name} dikosongkan`
                    : `Perangkat terhubung ${cust.name} diperbarui: ${count} device`,
                  'success'
                );
              }}
            />
          )}

          {activeTab === 'packages' && (
            <PackagesView
              key={currentUser.workspaceId || currentUser.id}
              authToken={authToken}
              packages={packages}
              routers={routers}
              onSavePackage={(pkg, isEdit) => {
                setPackages((prev) =>
                  isEdit ? prev.map((p) => (p.id === pkg.id ? pkg : p)) : [...prev, pkg]
                );
                recordActivity(
                  isEdit ? 'Edit Paket WiFi' : 'Tambah Paket WiFi',
                  `${pkg.name} · ${pkg.speed}${pkg.pppoeProfile ? ` · Profil ${pkg.pppoeProfile}` : ''}`,
                  'settings'
                );
                showToast(
                  isEdit ? 'Paket WiFi diperbarui' : 'Paket WiFi ditambahkan'
                );
              }}
              onDeletePackage={(id) => {
                const target = packages.find((p) => p.id === id);
                setPackages((prev) => prev.filter((p) => p.id !== id));
                if (target) {
                  recordActivity('Hapus Paket WiFi', target.name, 'settings');
                }
                showToast('Paket WiFi dihapus', 'info');
              }}
              onShowToast={showToast}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {activeTab === 'billing' && (
            <BillingView
              currentUser={currentUser}
              records={filteredRecords}
              periodRecords={billingRecords}
              transactions={transactions}
              kasirDeposits={kasirDeposits}
              packages={packages}
              totalCustomerCount={customers.length}
              deferredCustomerCount={deferredCustomerCount}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              businessName={profile.businessName}
              brandName={profile.waBrandName}
              logoUrl={profile.logoUrl}
              dueDay={profile.dueDay}
              receiptFooter={profile.receiptFooter}
              receiptSettings={receiptSettings}
              workspaceId={currentUser?.workspaceId || currentUser?.id}
              paymentMethodLabels={profile.paymentMethodLabels}
              onSaveExtraFees={handleSaveExtraFeesForPayment}
              totals={{
                totalBRI: dashboardStats.totalBRI,
                totalDana: dashboardStats.totalDana,
                totalTunai: dashboardStats.totalTunai,
                briCount: dashboardStats.briCount,
                danaCount: dashboardStats.danaCount,
                tunaiCount: dashboardStats.tunaiCount,
                totalIncome: dashboardStats.totalIncome,
                adminMainBalance: dashboardStats.adminMainBalance,
                kasirHeldBalance: dashboardStats.kasirHeldBalance,
                kasirPendingDepositBalance: dashboardStats.kasirPendingDepositBalance,
              }}
              onOpenPayModal={setPayingTarget}
              onCancelPayment={requestCancelPayment}
              onGenerateMonthlyInvoices={
                isOwnerWorkspaceUser ? handleGenerateMonthlyInvoices : undefined
              }
              onSubmitKasirDeposit={handleSubmitKasirDeposit}
              onConfirmKasirDeposit={handleConfirmKasirDeposit}
              onRejectKasirDeposit={handleRejectKasirDeposit}
              onGoToCustomers={() => setActiveTab('customers')}
              onExportExcel={handleExportBillingExcel}
              onExportCSV={handleExportBillingCSV}
              onShowToast={showToast}
            />
          )}

          {activeTab === 'hotspot' && (
            <HotspotView
              key={currentUser.workspaceId || currentUser.id}
              authToken={authToken}
              currentUser={currentUser}
              profile={profile}
              canManageRouters={isTeknisiUser(currentUser)}
              onNavigateToMikrotik={() => setActiveTab('mikrotik')}
              onBack={() => setActiveTab('dashboard')}
              onTransactionRecorded={(tx) => {
                setTransactions((prev) =>
                  prev.some((t) => t.id === tx.id) ? prev : [tx, ...prev]
                );
              }}
              onShowToast={showToast}
            />
          )}

          {activeTab === 'mikrotik' && (
            <MikrotikView
              key={currentUser.workspaceId || currentUser.id}
              authToken={authToken}
              routers={routers}
              customers={customers}
              notifications={notifications}
              autoSyncSeconds={normalizeAutoSyncSeconds(profile.autoSyncSeconds)}
              isSyncing={isSyncing}
              onAutoSyncChange={(seconds) =>
                setProfile((prev) => ({
                  ...prev,
                  autoSyncSeconds: normalizeAutoSyncSeconds(seconds),
                }))
              }
              onSaveRouterOnly={handleSaveRouterOnly}
              onConnectRouter={(r, opts) => handleConnectRouter(r, opts)}
              onDeleteRouter={handleDeleteRouter}
              onChangeCustomerStatus={(c, st) =>
                void handleChangeCustomerStatus(c, st).catch(() => {})
              }
              onChangeSecretStatus={(r, u, st) => void handleChangeSecretStatus(r, u, st)}
              onRequestBrowserNotifications={() => void handleRequestBrowserNotifications()}
              browserNotifPermission={browserNotifPermission}
              onShowToast={showToast}
              onOpenRemoteOnt={openRemoteOntForTarget}
              onNavigateToCustomers={(filter) => {
                setCustomerStatusFilter(filter);
                setCustomerSearchResetToken((n) => n + 1);
                setActiveTab('customers');
              }}
            />
          )}

          {activeTab === 'olt' && (
            <OltView
              key={currentUser.workspaceId || currentUser.id}
              authToken={authToken}
              oltDevices={oltDevices}
              routers={routers}
              syncingOltId={syncingOltId}
              backgroundSyncingOltId={backgroundSyncingOltId}
              onSyncOltDevice={(device) => handleSyncOltDevice(device)}
              onSaveOltDevice={(device, isEdit) => {
                setOltDevices((prev) =>
                  isEdit
                    ? prev.map((d) =>
                        d.id === device.id
                          ? {
                              ...device,
                              password: device.password ? device.password : d.password,
                            }
                          : d
                      )
                    : [...prev, device]
                );
                recordActivity(
                  isEdit ? 'Edit Perangkat OLT' : 'Tambah Perangkat OLT',
                  `${device.name} (${device.host}:${device.port})`,
                  'olt'
                );
              }}
              onUpdateOltDevice={(device) => {
                setOltDevices((prev) =>
                  prev.map((d) => (d.id === device.id ? device : d))
                );
              }}
              onDeleteOltDevice={(device) => {
                setConfirmDialog({
                  isOpen: true,
                  title: 'Hapus Perangkat OLT',
                  message: `Hapus konfigurasi OLT "${device.name}" (${device.host}) dari cloud?`,
                  confirmLabel: 'Hapus',
                  variant: 'danger',
                  onConfirm: () => {
                    const cacheKey = currentUserRef.current?.workspaceId || currentUserRef.current?.id;
                    setOltDevices((prev) => {
                      const nextList = prev.filter((d) => d.id !== device.id);
                      writeOltTelemetryCache(cacheKey, nextList);
                      return nextList;
                    });
                    recordActivity(
                      'Hapus Perangkat OLT',
                      `${device.name} (${device.host})`,
                      'olt'
                    );
                    showToast('Perangkat OLT dihapus', 'info');
                  },
                });
              }}
              onShowToast={showToast}
            />
          )}

          {activeTab === 'topology' && (
            <TopologyErrorBoundary
              onResetLocal={() => {
                const cacheKey = currentUser?.workspaceId || currentUser?.id;
                const emptyTopo: NetworkTopology = {
                  nodes: [],
                  edges: [],
                  orientation: 'horizontal',
                  updatedAt: new Date().toISOString(),
                };
                setTopology(emptyTopo);
                if (cacheKey) {
                  writeLocalTopologyCache(cacheKey, emptyTopo);
                  writeTopologyPendingSyncFlag(cacheKey, false);
                }
                showToast('Data topologi lokal direset.', 'info');
              }}
            >
              <TopologyView
                key={currentUser?.workspaceId || currentUser?.id || 'no-workspace'}
                topology={topology}
                routers={routers}
                oltDevices={oltDevices}
                customers={customers}
                businessName={profile.businessName}
                canEdit={isTeknisiUser(currentUser)}
                syncStatus={topologySyncStatus}
                syncError={topologySyncError}
                onRefreshTopology={() => {
                  void syncTopologyOnlyFromSupabase();
                }}
                onRetrySync={() => {
                  const canonical = ensureTopologyUuids(topologyRef.current);
                  void persistTopologyToSupabaseTables(canonical, {
                    allowEmptyClear: canonical.nodes.length === 0,
                  }).then((ok) => {
                    if (ok) {
                      showToast('Topologi berhasil disinkronkan ke database.', 'success');
                    } else {
                      showToast('Sinkronisasi topologi masih gagal. Periksa detail error.', 'error');
                    }
                  });
                }}
                onResetTopology={async (opts) => {
                  if (topologySaveTimerRef.current) {
                    clearTimeout(topologySaveTimerRef.current);
                    topologySaveTimerRef.current = null;
                  }
                  const activeWsKey = currentUserRef.current?.workspaceId || currentUserRef.current?.id;
                  const nextTopoRaw: NetworkTopology = opts?.rebuildAuto
                    ? buildStarterTopologyFromLiveData({
                        businessName: profile.businessName,
                        routers: routersRef.current,
                        oltDevices: oltDevicesRef.current,
                        customers: customersRef.current,
                        orientation: topologyRef.current.orientation || 'horizontal',
                      })
                    : {
                        nodes: [],
                        edges: [],
                        orientation: topologyRef.current.orientation || 'horizontal',
                        updatedAt: new Date().toISOString(),
                      };
                  const nextTopo = ensureTopologyUuids(nextTopoRaw);
                  setTopology(nextTopo);
                  if (activeWsKey) {
                    writeLocalTopologyCache(activeWsKey, nextTopo);
                  }
                  const synced = await persistTopologyToSupabaseTables(nextTopo, {
                    allowEmptyClear: !opts?.rebuildAuto,
                  });
                  recordActivity(
                    opts?.rebuildAuto ? 'Bangun Ulang Topologi Otomatis' : 'Reset / Hapus Topologi',
                    opts?.rebuildAuto
                      ? `${nextTopo.nodes.length} node · ${nextTopo.edges.length} jalur`
                      : 'Seluruh node & jalur topologi dihapus',
                    'settings'
                  );
                  if (synced) {
                    showToast(
                      opts?.rebuildAuto
                        ? `Topologi dibangun ulang (${nextTopo.nodes.length} node, ${nextTopo.edges.length} jalur)`
                        : 'Seluruh node & jalur topologi dihapus dari perangkat & database.',
                      opts?.rebuildAuto ? 'success' : 'info'
                    );
                  } else {
                    showToast(
                      'Topologi lokal diperbarui, namun sinkronisasi ke database belum berhasil.',
                      'warning'
                    );
                  }
                }}
                onChangeTopology={(next) => {
                  const canonical = ensureTopologyUuids(next);
                  setTopology(canonical);
                  const actionWsKey = currentUserRef.current?.workspaceId || currentUserRef.current?.id;
                  if (actionWsKey) {
                    writeLocalTopologyCache(actionWsKey, canonical);
                  }
                  if (topologySaveTimerRef.current) {
                    clearTimeout(topologySaveTimerRef.current);
                  }
                  topologySaveTimerRef.current = setTimeout(() => {
                    const currentWsKey =
                      currentUserRef.current?.workspaceId || currentUserRef.current?.id;
                    if (actionWsKey && currentWsKey !== actionWsKey) return;
                    void persistTopologyToSupabaseTables(canonical, {
                      allowEmptyClear: canonical.nodes.length === 0,
                    });
                  }, 380);
                }}
                onNavigateTab={(tab) => setActiveTab(tab)}
                onOpenRemoteOnt={openRemoteOntForTarget}
                onShowToast={showToast}
              />
            </TopologyErrorBoundary>
          )}

          {activeTab === 'remote-ont' && (
            <RemoteOntView
              key={currentUser.workspaceId || currentUser.id}
              authToken={authToken}
              remoteDevices={remoteDevices}
              customers={customers}
              routers={routers}
              prefillTarget={remoteOntPrefill}
              onClearPrefill={() => setRemoteOntPrefill(null)}
              onSaveDevice={(device, isEdit) => {
                setRemoteDevices((prev) =>
                  isEdit ? prev.map((d) => (d.id === device.id ? device : d)) : [device, ...prev]
                );
                recordActivity(
                  isEdit ? 'Edit Perangkat Remote ONT' : 'Tambah Perangkat Remote ONT',
                  `${device.name} (${device.protocol}://${device.host}:${device.port})`,
                  'remote-ont'
                );
              }}
              onDeleteDevice={(id) => {
                const target = remoteDevices.find((d) => d.id === id);
                setRemoteDevices((prev) => prev.filter((d) => d.id !== id));
                if (target) {
                  recordActivity(
                    'Hapus Perangkat Remote ONT',
                    `${target.name} (${target.host})`,
                    'remote-ont'
                  );
                }
              }}
              onRecordActivity={recordActivity}
              onShowToast={showToast}
            />
          )}

          {activeTab === 'account' && (
            <AccountView
              key={currentUser.workspaceId || currentUser.id}
              currentUser={currentUser}
              authToken={authToken}
              profile={profile}
              receiptSettings={receiptSettings}
              onSaveReceiptSettings={handleSaveReceiptSettings}
              activities={activities}
              cloudSyncStatus={cloudSyncStatus}
              cloudSyncError={cloudSyncError}
              lastCloudSyncAt={lastCloudSyncAt}
              cloudCounts={{
                customers: customers.length,
                invoices: payments.length,
                transactions: transactions.length,
                activities: activities.length,
              }}
              onSyncCloudNow={() => void handleManualSyncNow()}
              onUpdateProfile={(next) => handleSaveBusinessProfile(next)}
              onAccountProfileUpdated={(displayName, username) => {
                setCurrentUser((prev) =>
                  prev ? { ...prev, displayName, username } : prev
                );
                recordActivity(
                  'Ubah Profil / Password Akun',
                  `Akun diperbarui (${displayName} · @${username})`,
                  'auth'
                );
              }}
              onShowToast={showToast}
              onDeleteAllAccountData={
                isOwnerWorkspaceUser ? handleDeleteAllAccountData : undefined
              }
              onExportFullBackup={
                isOwnerWorkspaceUser ? handleExportFullBackup : undefined
              }
              onLogout={() => void handleLogout()}
            />
          )}
          </Suspense>
        </div>
      </div>

      {/* MOBILE BOTTOM NAVIGATION BAR */}
      <nav
        aria-label="Navigasi utama"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 theme-bottom-nav backdrop-blur-md border-t no-print"
      >
        <div className={`grid ${mobileGridClass} h-[56px]`}>
          {visibleMobileNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] px-0.5 transition cursor-pointer ${
                  active ? 'theme-accent-text font-bold' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" />
                <span className="text-[9.5px] leading-none truncate max-w-full">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* MODALS */}
      <CustomerFormModal
        isOpen={customerModalOpen}
        authToken={authToken}
        editingCustomer={editingCustomer}
        suggestedId={suggestedCustomerId}
        routers={routers}
        packages={packages}
        isKasirFieldRestricted={isKasirRestricted}
        onClose={() => setCustomerModalOpen(false)}
        onSave={handleSaveCustomer}
      />

      <PaymentModal
        target={payingTarget}
        selectedMonth={selectedMonth}
        selectedYear={selectedYear}
        paymentMethodLabels={profile.paymentMethodLabels}
        onClose={() => setPayingTarget(null)}
        onConfirm={handleConfirmPayment}
      />

      <QuickPayModal
        isOpen={quickPayOpen}
        unpaidCustomers={unpaidCustomers}
        onClose={() => setQuickPayOpen(false)}
        onSelectCustomer={setPayingTarget}
      />

      <NotificationDrawerModal
        isOpen={notifOpen}
        events={notifications}
        activities={activities}
        readIds={notifReadIds}
        soundPrefs={notifSoundPrefs}
        counts={{
          total: customers.length,
          aktif: dashboardStats.mikrotikAktif,
          nonAktif: dashboardStats.mikrotikNonAktif,
          isolir: dashboardStats.mikrotikIsolir,
        }}
        onClose={() => setNotifOpen(false)}
        onMarkAllRead={handleMarkAllNotifRead}
        onClearAll={() => setNotifications([])}
        onChangeSoundPrefs={handleChangeNotifSoundPrefs}
        onTestSound={handleTestNotifSound}
      />

      <ConfirmDialogModal
        dialog={confirmDialog}
        onClose={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
      />
      <OfflineIndicator />
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Coins,
  Globe,
  LayoutDashboard,
  Plus,
  Receipt,
  Router,
  User,
  Users,
  Wifi,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import type {
  ActivityCategory,
  ActivityLogEntry,
  AuthUser,
  BillingRecord,
  BusinessProfile,
  ConfirmDialogState,
  Customer,
  CustomerPortalData,
  DepositRecord,
  ExpenseRecord,
  MikrotikCustomerStatus,
  MikrotikInterfaceItem,
  MikrotikPppoeSecret,
  MikrotikRouter,
  NavTab,
  PaymentMethod,
  PaymentMethodSlot,
  PaymentRecord,
  RemoteOntDevice,
  RoleTag,
  StatusFilter,
  StatusNotificationEvent,
  SupportTicket,
  ToastMessage,
  TrafficHistoryPoint,
  WifiPackage,
} from './types/billing';
import {
  ADMIN_WA,
  BULAN_INDO,
  compareRemoteAddress,
  DEFAULT_LOGO_URL,
  detectBrowserDeviceLabel,
  formatDateTimeIndo,
  formatTanggalLengkap,
  getBillStatus,
  getMonthYearLabel,
  getUsagePeriod,
} from './utils/billing';
import { LoginScreen } from './components/LoginScreen';
import { DashboardView } from './components/DashboardView';
import { BillingView } from './components/BillingView';
import { CustomersView } from './components/CustomersView';
import { MikrotikView } from './components/MikrotikView';
import { PackagesView } from './components/PackagesView';
import { CustomerPortalView } from './components/CustomerPortalView';
import { RemoteOntView } from './components/RemoteOntView';
import { SetoranView } from './components/SetoranView';
import { AccountView, type AccountModalType } from './components/AccountView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import {
  ConfirmDialogModal,
  CustomerFormModal,
  NotificationDrawerModal,
  PaymentModal,
  QuickPayModal,
  type PaymentMethodOption,
} from './components/Modals';
import {
  fetchFirebaseCloudActivities,
  isFirebaseConfigured,
  loadWorkspaceFromFirebaseCloud,
  pushActivityToFirebaseCloud,
  saveWorkspaceToFirebaseCloud,
  signInGoogleCloud,
  signOutGoogleCloud,
  subscribeFirebaseAuth,
  type ManagedUserBackupRecord,
} from './services/firebaseCloud';

const DEFAULT_PROFILE: BusinessProfile = {
  businessName: 'Barokah.Net',
  waBrandName: 'Abrizam.Net',
  adminWa: ADMIN_WA,
  logoUrl: DEFAULT_LOGO_URL,
  dueStartDay: 1,
  dueDay: 5,
  lateToleranceDays: 3,
  autoIsolirEnabled: false,
  isolirProfile: 'isolir',
  bankInfo: 'Transfer BRI / Transfer Dana / Tunai',
  bankMethodLabel: 'Transfer BRI',
  ewalletMethodLabel: 'Transfer Dana',
  cashMethodLabel: 'Tunai',
  bankName: 'BRI',
  bankAccountNumber: '',
  bankAccountHolder: '',
  qrisUrl: '',
  receiptFooter: 'Layanan Anda tetap aktif. Sampai jumpa bulan depan!',
  autoSyncSeconds: 0,
};

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'customers', label: 'Pelanggan', icon: Users },
  { id: 'packages', label: 'Daftar Paket', icon: Wifi },
  { id: 'billing', label: 'Tagihan', icon: Receipt },
  { id: 'deposits', label: 'Setoran', icon: Coins },
  { id: 'mikrotik', label: 'MikroTik', icon: Router },
  { id: 'remote-ont', label: 'Remote ONT', icon: Globe },
  { id: 'account', label: 'Akun', icon: User },
];

const MOBILE_NAV_ITEMS = NAV_ITEMS.filter(
  (item) => item.id !== 'remote-ont' && item.id !== 'packages' && item.id !== 'deposits'
);

interface WorkspacePayload {
  updatedAt?: string;
  customers?: Customer[];
  payments?: PaymentRecord[];
  routers?: MikrotikRouter[];
  notifications?: StatusNotificationEvent[];
  expenses?: ExpenseRecord[];
  packages?: WifiPackage[];
  tickets?: SupportTicket[];
  remoteDevices?: RemoteOntDevice[];
  deposits?: DepositRecord[];
  activities?: ActivityLogEntry[];
  profile?: Partial<BusinessProfile>;
}

export default function App() {
  // --- AUTH STATE (Cookie session auto-restores last login; token kept in JS memory) ---
  const [authToken, setAuthToken] = useState<string>('');
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [customerToken, setCustomerToken] = useState<string>('');
  const [customerPortalData, setCustomerPortalData] = useState<CustomerPortalData | null>(
    null
  );
  const [needsAdminSetup, setNeedsAdminSetup] = useState<boolean>(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(true);
  const workspaceReadyRef = useRef<boolean>(false);
  const skipNextSaveRef = useRef<boolean>(false);
  const hasPendingLocalSaveRef = useRef<boolean>(false);
  const lastServerUpdatedAtRef = useRef<string>('');

  // --- WORKSPACE DATA STATE (Cloud-persisted & shared per Admin cloud) ---
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [routers, setRouters] = useState<MikrotikRouter[]>([]);
  const [notifications, setNotifications] = useState<StatusNotificationEvent[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [packages, setPackages] = useState<WifiPackage[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [remoteDevices, setRemoteDevices] = useState<RemoteOntDevice[]>([]);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [activities, setActivities] = useState<ActivityLogEntry[]>([]);
  const [profile, setProfile] = useState<BusinessProfile>(DEFAULT_PROFILE);

  // --- FIREBASE CLOUD BACKUP STATE ---
  const firebaseEnabled = isFirebaseConfigured();
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState<boolean>(false);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const [cloudPromptDismissed, setCloudPromptDismissed] = useState<boolean>(false);
  const autoRestoredCloudRef = useRef<string>('');
  const initialAutoSyncedUserRef = useRef<string>('');
  const autoIsolirCheckedRef = useRef<string>('');
  const routerFailCountRef = useRef<Record<string, number>>({});

  const [remoteOntPrefill, setRemoteOntPrefill] = useState<{
    name: string;
    host: string;
    customerId?: string;
    pppoeUsername?: string;
    routerId?: string;
  } | null>(null);

  const hydrateWorkspace = useCallback((ws?: WorkspacePayload | null) => {
    skipNextSaveRef.current = true;
    hasPendingLocalSaveRef.current = false;
    lastServerUpdatedAtRef.current = ws?.updatedAt || '';
    setCustomers(Array.isArray(ws?.customers) ? ws.customers : []);
    setPayments(Array.isArray(ws?.payments) ? ws.payments : []);
    setRouters(Array.isArray(ws?.routers) ? ws.routers : []);
    setNotifications(Array.isArray(ws?.notifications) ? ws.notifications : []);
    setExpenses(Array.isArray(ws?.expenses) ? ws.expenses : []);
    setPackages(Array.isArray(ws?.packages) ? ws.packages : []);
    setTickets(Array.isArray(ws?.tickets) ? ws.tickets : []);
    setRemoteDevices(Array.isArray(ws?.remoteDevices) ? ws.remoteDevices : []);
    setDeposits(Array.isArray(ws?.deposits) ? ws.deposits : []);
    setActivities(Array.isArray(ws?.activities) ? ws.activities : []);
    setProfile({ ...DEFAULT_PROFILE, ...(ws?.profile || {}) });
    workspaceReadyRef.current = true;
  }, []);

  const fetchManagedUsersForBackup = useCallback(async (): Promise<ManagedUserBackupRecord[]> => {
    if (!authToken || currentUser?.role !== 'admin') return [];
    try {
      const res = await fetch('/api/admin/users/export-registry', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const json = (await res.json()) as {
        ok?: boolean;
        users?: ManagedUserBackupRecord[];
      };
      return res.ok && json.ok && Array.isArray(json.users) ? json.users : [];
    } catch {
      return [];
    }
  }, [authToken, currentUser?.role]);

  // Subscribe to Firebase Google Cloud auth
  useEffect(() => {
    return subscribeFirebaseAuth((user) => {
      setFirebaseUser(user);
    });
  }, []);

  // Debounced server cloud persistence per Admin cloud
  useEffect(() => {
    if (!authToken || !currentUser || !workspaceReadyRef.current) return;
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }

    const rolesNow =
      currentUser.roles && currentUser.roles.length > 0
        ? currentUser.roles
        : currentUser.role === 'admin'
        ? (['admin'] as RoleTag[])
        : (['teknisi', 'kasir'] as RoleTag[]);
    const canSendRouters =
      currentUser.role === 'admin' || rolesNow.includes('admin') || rolesNow.includes('teknisi');
    const persistableRouters = routers.filter((r) => !r.ephemeral);

    hasPendingLocalSaveRef.current = true;
    const timer = setTimeout(() => {
      void fetch('/api/workspace', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          customers,
          payments,
          ...(canSendRouters ? { routers: persistableRouters } : {}),
          notifications,
          expenses,
          packages,
          tickets,
          remoteDevices,
          activities,
          profile,
        }),
      })
        .then((res) => res.json())
        .then((json: { ok?: boolean; updatedAt?: string }) => {
          if (json.ok && json.updatedAt) {
            lastServerUpdatedAtRef.current = json.updatedAt;
          }
        })
        .catch(() => {})
        .finally(() => {
          hasPendingLocalSaveRef.current = false;
        });
    }, 400);

    return () => clearTimeout(timer);
  }, [
    authToken,
    currentUser,
    customers,
    payments,
    routers,
    notifications,
    expenses,
    packages,
    tickets,
    remoteDevices,
    activities,
    profile,
  ]);

  // Debounced automatic backup to Firebase Cloud when Google Cloud is connected
  useEffect(() => {
    if (
      !firebaseEnabled ||
      !firebaseUser?.emailVerified ||
      !currentUser ||
      !workspaceReadyRef.current
    ) {
      return;
    }

    const timer = setTimeout(() => {
      void (async () => {
        try {
          const managedUsers = await fetchManagedUsersForBackup();
          const saved = await saveWorkspaceToFirebaseCloud(
            currentUser.username,
            currentUser.displayName,
            currentUser.role,
            {
              customers,
              payments,
              expenses,
              packages,
              tickets,
              routers,
              notifications,
              remoteDevices,
              deposits,
              managedUsers,
              profile,
            }
          );
          if (saved) setLastCloudSyncAt(new Date().toISOString());
        } catch {
          // Server persistence remains primary; ignore transient Firebase backup errors
        }
      })();
    }, 2000);

    return () => clearTimeout(timer);
  }, [
    firebaseEnabled,
    firebaseUser,
    currentUser,
    customers,
    payments,
    expenses,
    packages,
    tickets,
    routers,
    notifications,
    remoteDevices,
    deposits,
    profile,
    fetchManagedUsersForBackup,
  ]);

  // --- NAVIGATION & FILTERS ---
  const now = new Date();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('Semua');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [accountModalTarget, setAccountModalTarget] = useState<AccountModalType>(null);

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
    (text: string, type: ToastMessage['type'] = 'success') => {
      const id = Date.now() + Math.random();
      setToast({ id, text, type });
      setTimeout(() => {
        setToast((current) => (current?.id === id ? null : current));
      }, 3600);
    },
    []
  );

  const recordActivity = useCallback(
    (action: string, detail: string, category: ActivityCategory) => {
      if (!currentUser) return;
      const entry: ActivityLogEntry = {
        id: `ACT-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        username: currentUser.username,
        action,
        detail,
        category,
        deviceLabel: detectBrowserDeviceLabel(),
        timestamp: new Date().toISOString(),
      };
      setActivities((prev) => [entry, ...prev].slice(0, 300));
      if (authToken) {
        void fetch('/api/workspace/activity', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(entry),
        }).catch(() => {});
      }
      if (firebaseEnabled && firebaseUser?.emailVerified) {
        void pushActivityToFirebaseCloud(currentUser.username, entry).catch(() => {});
      }
    },
    [authToken, currentUser, firebaseEnabled, firebaseUser]
  );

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
      setNotifications((prev) => [...newEvents, ...prev].slice(0, 120));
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
  const handleAuthSuccess = useCallback(
    async (token: string, user: AuthUser) => {
      setAuthToken(token);
      setCurrentUser(user);
      setNeedsAdminSetup(false);
      workspaceReadyRef.current = false;

      try {
        const res = await fetch('/api/workspace', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = (await res.json()) as {
          ok?: boolean;
          workspace?: WorkspacePayload;
        };
        if (res.ok && json.ok) {
          hydrateWorkspace(json.workspace);
        } else {
          hydrateWorkspace(null);
        }
      } catch {
        hydrateWorkspace(null);
      }
    },
    [hydrateWorkspace]
  );

  // Restore last active session automatically on app launch/reload
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/auth/status', {
          credentials: 'same-origin',
        });
        const json = (await res.json()) as {
          needsAdminSetup?: boolean;
          authenticated?: boolean;
          kind?: 'user' | 'customer' | null;
          token?: string;
          user?: AuthUser;
          customerToken?: string;
          portal?: CustomerPortalData;
        };
        if (!active) return;
        setNeedsAdminSetup(Boolean(json.needsAdminSetup));
        if (json.authenticated && json.kind === 'user' && json.token && json.user) {
          await handleAuthSuccess(json.token, json.user);
        } else if (
          json.authenticated &&
          json.kind === 'customer' &&
          json.customerToken &&
          json.portal
        ) {
          setCustomerToken(json.customerToken);
          setCustomerPortalData(json.portal);
        }
      } catch {
        // Ignore transient boot network errors
      } finally {
        if (active) setIsCheckingAuth(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [handleAuthSuccess]);

  const handleLogout = useCallback(async () => {
    if (authToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { Authorization: `Bearer ${authToken}` },
        });
      } catch {
        // Ignore logout network error
      }
    }
    workspaceReadyRef.current = false;
    hasPendingLocalSaveRef.current = false;
    lastServerUpdatedAtRef.current = '';
    autoRestoredCloudRef.current = '';
    initialAutoSyncedUserRef.current = '';
    autoIsolirCheckedRef.current = '';
    setCloudPromptDismissed(false);
    setAuthToken('');
    setCurrentUser(null);
    setActiveTab('dashboard');
    setAccountModalTarget(null);
    setCustomers([]);
    setPayments([]);
    setRouters([]);
    setNotifications([]);
    setExpenses([]);
    setPackages([]);
    setTickets([]);
    setRemoteDevices([]);
    setDeposits([]);
    setActivities([]);
    setRemoteOntPrefill(null);
    setProfile(DEFAULT_PROFILE);
  }, [authToken]);

  const handleCustomerLogout = useCallback(() => {
    void fetch('/api/auth/customer-logout', {
      method: 'POST',
      credentials: 'same-origin',
    }).catch(() => {});
    setCustomerToken('');
    setCustomerPortalData(null);
  }, []);

  const restoreFromCloudIfNeeded = useCallback(
    async (user: AuthUser, forceRestore = false): Promise<boolean> => {
      try {
        const [snapshot, cloudActs] = await Promise.all([
          loadWorkspaceFromFirebaseCloud(user.username),
          fetchFirebaseCloudActivities(user.username),
        ]);
        if (!snapshot) return false;

        if (user.role === 'admin' && snapshot.managedUsers?.length && authToken) {
          void fetch('/api/admin/users/restore-registry', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`,
            },
            body: JSON.stringify({ users: snapshot.managedUsers }),
          }).catch(() => {});
        }

        const cloudHasData =
          (snapshot.customers?.length || 0) > 0 ||
          (snapshot.payments?.length || 0) > 0 ||
          (snapshot.packages?.length || 0) > 0 ||
          (snapshot.routers?.length || 0) > 0 ||
          (snapshot.deposits?.length || 0) > 0;

        const localIsEmpty =
          customers.length === 0 &&
          payments.length === 0 &&
          deposits.length === 0 &&
          packages.length === 0;

        if (forceRestore || (localIsEmpty && cloudHasData)) {
          hydrateWorkspace({
            customers: snapshot.customers || [],
            payments: snapshot.payments || [],
            expenses: snapshot.expenses || [],
            packages: snapshot.packages || [],
            tickets: snapshot.tickets || [],
            routers: snapshot.routers?.length ? snapshot.routers : routers,
            notifications: snapshot.notifications || [],
            remoteDevices: snapshot.remoteDevices || [],
            deposits: snapshot.deposits || [],
            activities: cloudActs.length > 0 ? cloudActs : activities,
            profile: snapshot.profile || profile,
          });
          skipNextSaveRef.current = false;
          setLastCloudSyncAt(new Date().toISOString());
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
    [
      activities,
      authToken,
      customers.length,
      deposits.length,
      hydrateWorkspace,
      packages.length,
      payments.length,
      profile,
      routers,
    ]
  );

  // Auto-restore from Google Cloud right when Firebase auth connects on fresh device
  useEffect(() => {
    if (
      !firebaseEnabled ||
      !firebaseUser?.emailVerified ||
      !currentUser ||
      !workspaceReadyRef.current
    ) {
      return;
    }
    const key = `${currentUser.username}:${firebaseUser.uid}`;
    if (autoRestoredCloudRef.current === key) return;
    autoRestoredCloudRef.current = key;

    void restoreFromCloudIfNeeded(currentUser, false).then((restored) => {
      if (restored) {
        showToast('Data & akun user otomatis dipulihkan dari Google Cloud Anda');
      }
    });
  }, [firebaseEnabled, firebaseUser, currentUser, restoreFromCloudIfNeeded, showToast]);

  const handleConnectFirebaseCloud = useCallback(async () => {
    if (!firebaseEnabled) {
      showToast('Konfigurasi Firebase Cloud belum aktif.', 'warning');
      return;
    }
    setCloudSyncing(true);
    try {
      const user = await signInGoogleCloud();
      if (user) {
        setFirebaseUser(user);
        setCloudPromptDismissed(true);
        showToast(`Google Cloud terhubung (${user.email || user.displayName})`);
        if (currentUser && user.emailVerified) {
          const restored = await restoreFromCloudIfNeeded(currentUser, false);
          if (restored) {
            showToast('Data usaha & user berhasil dipulihkan otomatis dari Google Cloud');
          } else {
            const managedUsers = await fetchManagedUsersForBackup();
            const saved = await saveWorkspaceToFirebaseCloud(
              currentUser.username,
              currentUser.displayName,
              currentUser.role,
              {
                customers,
                payments,
                expenses,
                packages,
                tickets,
                routers,
                notifications,
                remoteDevices,
                deposits,
                managedUsers,
                profile,
              }
            );
            if (saved) setLastCloudSyncAt(new Date().toISOString());
          }
        }
      }
    } catch {
      showToast('Gagal menghubungkan Google Cloud Backup.', 'error');
    } finally {
      setCloudSyncing(false);
    }
  }, [
    currentUser,
    customers,
    deposits,
    expenses,
    fetchManagedUsersForBackup,
    firebaseEnabled,
    notifications,
    packages,
    payments,
    profile,
    remoteDevices,
    restoreFromCloudIfNeeded,
    routers,
    showToast,
    tickets,
  ]);

  const handleDisconnectFirebaseCloud = useCallback(async () => {
    setCloudSyncing(true);
    try {
      await signOutGoogleCloud();
      setFirebaseUser(null);
      showToast('Koneksi Google Cloud diputus', 'info');
    } catch {
      showToast('Gagal memutus koneksi Google Cloud', 'error');
    } finally {
      setCloudSyncing(false);
    }
  }, [showToast]);

  const handleBackupFirebaseCloud = useCallback(async () => {
    if (!currentUser || !firebaseUser?.emailVerified) return;
    setCloudSyncing(true);
    try {
      const managedUsers = await fetchManagedUsersForBackup();
      const ok = await saveWorkspaceToFirebaseCloud(
        currentUser.username,
        currentUser.displayName,
        currentUser.role,
        {
          customers,
          payments,
          expenses,
          packages,
          tickets,
          routers,
          notifications,
          remoteDevices,
          deposits,
          managedUsers,
          profile,
        }
      );
      if (ok) {
        setLastCloudSyncAt(new Date().toISOString());
        recordActivity(
          'Backup ke Google Cloud',
          `${customers.length} pelanggan & ${payments.length} pembayaran disimpan ke Firestore`,
          'settings'
        );
        showToast('Cadangan cloud berhasil disimpan');
      }
    } catch {
      showToast('Gagal menyimpan cadangan ke Google Cloud', 'error');
    } finally {
      setCloudSyncing(false);
    }
  }, [
    currentUser,
    customers,
    deposits,
    expenses,
    fetchManagedUsersForBackup,
    firebaseUser,
    notifications,
    packages,
    payments,
    profile,
    recordActivity,
    remoteDevices,
    routers,
    showToast,
    tickets,
  ]);

  const handleRestoreFirebaseCloud = useCallback(async () => {
    if (!currentUser || !firebaseUser) return;
    setCloudSyncing(true);
    try {
      const restored = await restoreFromCloudIfNeeded(currentUser, true);
      if (!restored) {
        showToast(
          `Belum ada cadangan cloud untuk username @${currentUser.username}`,
          'info'
        );
        return;
      }
      showToast('Data cloud berhasil dipulihkan ke perangkat ini');
    } catch {
      showToast('Gagal memulihkan data dari Google Cloud', 'error');
    } finally {
      setCloudSyncing(false);
    }
  }, [currentUser, firebaseUser, restoreFromCloudIfNeeded, showToast]);

  // --- BILLING RECORDS FOR SELECTED MONTH/YEAR ---
  const billingRecords = useMemo<BillingRecord[]>(() => {
    return [...customers]
      .sort((a, b) => compareRemoteAddress(a.lastIpAddress, b.lastIpAddress))
      .map((customer) => {
        const payment =
          payments.find(
            (p) =>
              p.customerId === customer.id &&
              p.billingMonth === selectedMonth &&
              p.billingYear === selectedYear
          ) ?? null;
        const status = getBillStatus(
          payment,
          selectedMonth,
          selectedYear,
          profile.dueDay
        );
        return { customer, payment, status };
      });
  }, [customers, payments, selectedMonth, selectedYear, profile.dueDay]);

  // --- PAYMENT METHOD LABELS & DASHBOARD STATS ---
  const bankLabel = profile.bankMethodLabel?.trim() || 'Transfer BRI';
  const ewalletLabel = profile.ewalletMethodLabel?.trim() || 'Transfer Dana';
  const cashLabel = profile.cashMethodLabel?.trim() || 'Tunai';

  const paymentMethodOptions = useMemo<PaymentMethodOption[]>(
    () => [
      { slot: 'bank', label: bankLabel },
      { slot: 'ewallet', label: ewalletLabel },
      { slot: 'cash', label: cashLabel },
    ],
    [bankLabel, ewalletLabel, cashLabel]
  );

  const methodLabelsObj = useMemo(
    () => ({ bankLabel, ewalletLabel, cashLabel }),
    [bankLabel, ewalletLabel, cashLabel]
  );

  const dashboardStats = useMemo(() => {
    let lunasCount = 0;
    let belumBayarCount = 0;
    let terlambatCount = 0;
    let totalBRI = 0;
    let totalDana = 0;
    let totalTunai = 0;
    let countBRI = 0;
    let countDana = 0;
    let countTunai = 0;
    const lateList: BillingRecord[] = [];

    const bankLower = bankLabel.toLowerCase();
    const ewalletLower = ewalletLabel.toLowerCase();
    const cashLower = cashLabel.toLowerCase();

    billingRecords.forEach((rec) => {
      if (rec.status === 'Lunas') {
        lunasCount++;
        const amt = Number(rec.payment?.amount || 0);
        const slot = rec.payment?.methodSlot;
        const m = (rec.payment?.method || '').toLowerCase();

        if (slot === 'ewallet') {
          totalDana += amt;
          countDana++;
        } else if (slot === 'cash') {
          totalTunai += amt;
          countTunai++;
        } else if (slot === 'bank') {
          totalBRI += amt;
          countBRI++;
        } else if (
          m === ewalletLower ||
          m.includes('dana') ||
          m.includes('ovo') ||
          m.includes('gopay') ||
          m.includes('shopeepay') ||
          m.includes('qris') ||
          m.includes('ewallet')
        ) {
          totalDana += amt;
          countDana++;
        } else if (m === cashLower || m.includes('tunai') || m.includes('cash')) {
          totalTunai += amt;
          countTunai++;
        } else if (m === bankLower || m.length > 0) {
          totalBRI += amt;
          countBRI++;
        }
      } else if (rec.status === 'Belum Bayar') {
        belumBayarCount++;
      } else {
        terlambatCount++;
        lateList.push(rec);
      }
    });

    const totalExpenses = expenses.reduce((sum, ex) => {
      const [y, m] = ex.date.split('-').map(Number);
      if (y === selectedYear && m === selectedMonth) {
        return sum + (Number(ex.amount) || 0);
      }
      return sum;
    }, 0);

    const totalIncome = totalBRI + totalDana + totalTunai;
    const estimatedTotalIncome = customers.reduce(
      (sum, c) => sum + (Number(c.monthlyFee) || 0),
      0
    );

    let totalKasirTertahan = 0;
    let totalMasukAdmin = 0;
    billingRecords.forEach((rec) => {
      if (rec.status !== 'Lunas' || !rec.payment) return;
      const amt = Number(rec.payment.amount || 0);
      if (rec.payment.collectedByIsAdmin === false && !rec.payment.settledToAdmin) {
        totalKasirTertahan += amt;
      } else {
        totalMasukAdmin += amt;
      }
    });

    let mikrotikAktif = 0;
    let mikrotikNonAktif = 0;
    let mikrotikIsolir = 0;
    let mikrotikTotalPppoe = 0;

    const connectedRouters = routers.filter(
      (r) => r.lastSyncStatus === 'connected' && typeof r.totalSecrets === 'number'
    );

    if (connectedRouters.length > 0) {
      connectedRouters.forEach((r) => {
        const total = r.totalSecrets ?? 0;
        const isolir = r.isolirCount ?? 0;
        const aktif = r.activeCount ?? r.onlineCount ?? 0;
        const nonAktif = r.nonActiveCount ?? Math.max(0, total - aktif - isolir);
        mikrotikTotalPppoe += total;
        mikrotikAktif += aktif;
        mikrotikNonAktif += nonAktif;
        mikrotikIsolir += isolir;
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
      lunasCount,
      belumBayarCount,
      terlambatCount,
      totalBRI,
      totalDana,
      totalTunai,
      countBRI,
      countDana,
      countTunai,
      totalIncome,
      estimatedTotalIncome,
      totalMasukAdmin,
      totalKasirTertahan,
      totalExpenses,
      netIncome: totalIncome - totalExpenses,
      mikrotikAktif,
      mikrotikNonAktif,
      mikrotikIsolir,
      mikrotikTotalPppoe,
      hasConnectedMikrotik: connectedRouters.length > 0,
      lateList,
    };
  }, [
    billingRecords,
    customers,
    expenses,
    routers,
    selectedMonth,
    selectedYear,
    bankLabel,
    ewalletLabel,
    cashLabel,
  ]);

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

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const sorted = [...customers].sort((a, b) =>
      compareRemoteAddress(a.lastIpAddress, b.lastIpAddress)
    );
    if (!q) return sorted;
    return sorted.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q) ||
        c.whatsapp.includes(q) ||
        (c.lastIpAddress && c.lastIpAddress.toLowerCase().includes(q)) ||
        (c.pppoeUsername && c.pppoeUsername.toLowerCase().includes(q))
    );
  }, [customers, searchQuery]);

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

      setRouters((prev) => {
        const exists = prev.some((r) => r.id === router.id);
        return exists
          ? prev.map((r) => (r.id === router.id ? { ...router, ephemeral } : r))
          : [...prev, { ...router, ephemeral }];
      });

      setIsSyncing(true);
      try {
        const res = await fetch('/api/mikrotik/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(router),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          error?: string;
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
        };
        const nowIso = new Date().toISOString();

        if (!res.ok || !json.ok || !json.secrets) {
          const nextFailCount = (routerFailCountRef.current[router.id] || 0) + 1;
          routerFailCountRef.current[router.id] = nextFailCount;
          const keepConnected =
            silent && router.lastSyncStatus === 'connected' && nextFailCount < 3;
          const syncStatus = json.winboxReachable ? 'winbox-only' : 'error';
          setRouters((prev) =>
            prev.map((r) =>
              r.id === router.id
                ? {
                    ...r,
                    lastSyncAt: keepConnected ? r.lastSyncAt : nowIso,
                    lastSyncStatus: keepConnected ? 'connected' : syncStatus,
                    lastSyncError: keepConnected
                      ? r.lastSyncError
                      : json.error || 'Gagal terhubung ke router MikroTik',
                  }
                : r
            )
          );
          if (!silent) {
            showToast(json.error || 'Koneksi MikroTik gagal', 'error');
          }
          return false;
        }

        routerFailCountRef.current[router.id] = 0;

        const totalSecrets = json.totalSecrets ?? json.secrets.length;
        const isolirCount =
          json.isolirCount ?? json.secrets.filter((s) => s.isIsolir).length;
        const activeCount =
          json.activeCount ??
          json.secrets.filter((s) => !s.isIsolir && s.online && !s.disabled).length;
        const nonActiveCount =
          json.nonActiveCount ?? Math.max(0, totalSecrets - activeCount - isolirCount);
        const routerLabel = router.name || json.routerIdentity || router.host;
        const prevRouterSecrets = router.syncedSecrets ?? [];

        setRouters((prev) =>
          prev.map((r) =>
            r.id === router.id
              ? {
                  ...r,
                  name: routerLabel,
                  port: json.detectedPort ?? r.port,
                  lastSyncAt: nowIso,
                  lastSyncStatus: 'connected',
                  lastSyncError: undefined,
                  routerIdentity: json.routerIdentity,
                  routerVersion: json.routerVersion,
                  cpuLoad: json.cpuLoad,
                  ramPercent: json.ramPercent,
                  storagePercent: json.storagePercent,
                  freeStorageText: json.freeStorageText,
                  temperatureC: json.temperatureC,
                  routerUptime: json.routerUptime,
                  boardName: json.boardName,
                  totalSecrets,
                  onlineCount: json.onlineCount ?? activeCount,
                  activeCount,
                  nonActiveCount,
                  isolirCount,
                  ispInterfaceName: json.ispInterfaceName,
                  ispDownloadMbps: json.ispDownloadMbps,
                  ispUploadMbps: json.ispUploadMbps,
                  interfaces: json.interfaces,
                  trafficHistory: json.trafficHistory,
                  syncedSecrets: json.secrets,
                }
              : r
          )
        );

        // Detect status transitions on MikroTik PPPoE secrets ONLY (DO NOT modify billing customers!)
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
              : prevSec.disabled || !prevSec.online
              ? 'Non Aktif'
              : 'Aktif';
            const newSt: MikrotikCustomerStatus = sec.isIsolir
              ? 'Isolir'
              : sec.disabled || !sec.online
              ? 'Non Aktif'
              : 'Aktif';

            if (prevSt !== newSt) {
              events.push({
                id: `EVT-${Date.now()}-SEC-${sec.name}`,
                customerId: sec.name,
                customerName: sec.name,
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
          recordStatusEvents(events);
        } else if (!silent) {
          showToast(
            `Terhubung ke ${routerLabel}: ${activeCount} Aktif · ${nonActiveCount} Tidak Aktif`
          );
        }
        return true;
      } catch {
        if (!silent) {
          showToast('Gagal menghubungi backend MikroTik', 'error');
        }
        return false;
      } finally {
        setIsSyncing(false);
      }
    },
    [authToken, recordStatusEvents, showToast]
  );

  const handleChangeSecretStatus = useCallback(
    async (
      router: MikrotikRouter,
      pppoeUsername: string,
      targetStatus: MikrotikCustomerStatus
    ) => {
      setIsSyncing(true);
      try {
        const res = await fetch('/api/mikrotik/set-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            router,
            pppoeUsername,
            targetStatus,
          }),
        });
        const json = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !json.ok) {
          showToast(json.error || `Gagal mengubah status ${pppoeUsername}`, 'error');
          return;
        }
        showToast(`Status PPPoE "${pppoeUsername}" diubah ke ${targetStatus}`);
        recordActivity(
          'Ubah Status PPPoE',
          `${pppoeUsername} -> ${targetStatus} (${router.name})`,
          'mikrotik'
        );
        await handleConnectRouter(router, { silent: true, ephemeral: router.ephemeral });
      } catch {
        showToast('Gagal menghubungi backend MikroTik', 'error');
      } finally {
        setIsSyncing(false);
      }
    },
    [authToken, handleConnectRouter, recordActivity, showToast]
  );

  // Auto-polling MikroTik (CPU, Traffic, Health, Status) when enabled
  const routersRef = useRef(routers);
  routersRef.current = routers;

  // Shared Admin Cloud Sync Polling (keeps customers, payments & branding synced across Admin/Teknisi/Kasir)
  useEffect(() => {
    if (!authToken || !currentUser || !workspaceReadyRef.current) return;

    const timer = setInterval(() => {
      if (isSyncing || hasPendingLocalSaveRef.current) return;
      void fetch('/api/workspace', {
        headers: { Authorization: `Bearer ${authToken}` },
      })
        .then((res) => res.json())
        .then((json: { ok?: boolean; workspace?: WorkspacePayload }) => {
          if (!json.ok || !json.workspace) return;
          if (hasPendingLocalSaveRef.current) return;
          const ws = json.workspace;
          if (ws.updatedAt && ws.updatedAt === lastServerUpdatedAtRef.current) return;

          skipNextSaveRef.current = true;
          lastServerUpdatedAtRef.current = ws.updatedAt || '';
          if (Array.isArray(ws.customers)) setCustomers(ws.customers);
          if (Array.isArray(ws.payments)) setPayments(ws.payments);
          if (Array.isArray(ws.expenses)) setExpenses(ws.expenses);
          if (Array.isArray(ws.packages)) setPackages(ws.packages);
          if (Array.isArray(ws.tickets)) setTickets(ws.tickets);
          if (Array.isArray(ws.remoteDevices)) setRemoteDevices(ws.remoteDevices);
          if (Array.isArray(ws.deposits)) setDeposits(ws.deposits);
          if (Array.isArray(ws.activities)) setActivities(ws.activities);
          if (Array.isArray(ws.notifications)) setNotifications(ws.notifications);
          if (ws.profile) setProfile({ ...DEFAULT_PROFILE, ...ws.profile });
          if (Array.isArray(ws.routers)) {
            const localById = new Map(routersRef.current.map((r) => [r.id, r]));
            const mergedRouters = ws.routers.map((serverRouter) => {
              const local = localById.get(serverRouter.id);
              const localSyncMs = local?.lastSyncAt
                ? new Date(local.lastSyncAt).getTime()
                : 0;
              const serverSyncMs = serverRouter.lastSyncAt
                ? new Date(serverRouter.lastSyncAt).getTime()
                : 0;
              if (
                local &&
                local.lastSyncStatus === 'connected' &&
                localSyncMs >= serverSyncMs
              ) {
                return {
                  ...serverRouter,
                  lastSyncStatus: local.lastSyncStatus,
                  lastSyncAt: local.lastSyncAt,
                  cpuLoad: local.cpuLoad,
                  ramPercent: local.ramPercent,
                  storagePercent: local.storagePercent,
                  freeStorageText: local.freeStorageText,
                  temperatureC: local.temperatureC,
                  routerUptime: local.routerUptime,
                  boardName: local.boardName,
                  ispDownloadMbps: local.ispDownloadMbps,
                  ispUploadMbps: local.ispUploadMbps,
                  interfaces: local.interfaces,
                  trafficHistory: local.trafficHistory,
                  syncedSecrets: local.syncedSecrets,
                };
              }
              return serverRouter;
            });
            const ephemeralLocal = routersRef.current.filter((r) => r.ephemeral);
            setRouters([...mergedRouters, ...ephemeralLocal]);
          }
        })
        .catch(() => {});
    }, 8000);

    return () => clearInterval(timer);
  }, [authToken, currentUser, isSyncing]);

  const isSyncingRef = useRef(isSyncing);
  isSyncingRef.current = isSyncing;

  const syncConfiguredRouters = useCallback(
    async (silent = true) => {
      const list = routersRef.current.filter((r) => Boolean(r.host && r.username));
      if (list.length === 0) return;
      for (const r of list) {
        await handleConnectRouter(r, { silent, ephemeral: r.ephemeral });
      }
    },
    [handleConnectRouter]
  );

  // One-time initial sync right after login/hydration so saved MikroTik routers stay connected
  const hasConfiguredRouters = routers.some((r) => Boolean(r.host && r.username));

  useEffect(() => {
    if (!currentUser || !workspaceReadyRef.current || !hasConfiguredRouters) return;
    const syncKey = `${currentUser.username}:${routers.map((r) => r.id).join(',')}`;
    if (initialAutoSyncedUserRef.current === syncKey) return;
    initialAutoSyncedUserRef.current = syncKey;
    void syncConfiguredRouters(true);
  }, [currentUser, hasConfiguredRouters, routers, syncConfiguredRouters]);

  // Automatic overdue isolir check once per session when autoIsolirEnabled is active
  useEffect(() => {
    if (
      !authToken ||
      !currentUser ||
      !workspaceReadyRef.current ||
      !profile.autoIsolirEnabled
    ) {
      return;
    }
    const rolesNow =
      currentUser.roles && currentUser.roles.length > 0
        ? currentUser.roles
        : currentUser.role === 'admin'
        ? (['admin'] as RoleTag[])
        : (['teknisi', 'kasir'] as RoleTag[]);
    const canIsolir =
      currentUser.role === 'admin' || rolesNow.includes('admin') || rolesNow.includes('teknisi');
    if (!canIsolir) return;

    const todayKey = `${currentUser.workspaceId}:${new Date().toISOString().slice(0, 10)}`;
    if (autoIsolirCheckedRef.current === todayKey) return;
    autoIsolirCheckedRef.current = todayKey;

    void fetch('/api/mikrotik/run-auto-isolir', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({}),
    })
      .then((res) => res.json())
      .then(
        (json: {
          ok?: boolean;
          isolatedCount?: number;
          cutoffDay?: number;
          customers?: Customer[];
          notifications?: StatusNotificationEvent[];
        }) => {
          if (!json.ok) return;
          if (Array.isArray(json.customers) && (json.isolatedCount || 0) > 0) {
            skipNextSaveRef.current = true;
            setCustomers(json.customers);
            if (Array.isArray(json.notifications)) {
              setNotifications(json.notifications);
            }
            showToast(
              `${json.isolatedCount} pelanggan terlambat (>Tgl ${json.cutoffDay}) otomatis di-isolir`,
              'warning'
            );
          }
        }
      )
      .catch(() => {});
  }, [authToken, currentUser, profile.autoIsolirEnabled, showToast]);

  useEffect(() => {
    if (!currentUser || profile.autoSyncSeconds <= 0) {
      return;
    }
    const syncAll = () => {
      if (document.visibilityState === 'hidden') return;
      void syncConfiguredRouters(true);
    };

    syncAll();
    const timer = setInterval(syncAll, profile.autoSyncSeconds * 1000);
    return () => clearInterval(timer);
  }, [currentUser, profile.autoSyncSeconds, syncConfiguredRouters]);

  // Real-time usage auto-sync while viewing Pelanggan tab (when global autoSyncSeconds is off)
  useEffect(() => {
    if (
      !currentUser ||
      !hasConfiguredRouters ||
      activeTab !== 'customers' ||
      profile.autoSyncSeconds > 0
    ) {
      return;
    }

    const syncNow = () => {
      if (document.visibilityState === 'hidden' || isSyncingRef.current) return;
      void syncConfiguredRouters(true);
    };

    syncNow();
    const timer = setInterval(syncNow, 8000);
    return () => clearInterval(timer);
  }, [
    currentUser,
    hasConfiguredRouters,
    activeTab,
    profile.autoSyncSeconds,
    syncConfiguredRouters,
  ]);

  const handleChangeCustomerStatus = async (
    customer: Customer,
    targetStatus: MikrotikCustomerStatus
  ) => {
    const prevStatus = customer.mikrotikStatus ?? 'Aktif';
    if (prevStatus === targetStatus) return;

    const nowIso = new Date().toISOString();
    const linkedRouter = routers.find((r) => r.id === customer.routerId) || routers[0];

    if (linkedRouter && customer.pppoeUsername && authToken) {
      try {
        const res = await fetch('/api/mikrotik/set-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            router: linkedRouter,
            pppoeUsername: customer.pppoeUsername,
            targetStatus,
          }),
        });
        const json = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !json.ok) {
          showToast(
            `Status lokal diubah (${json.error || 'Router tidak terjangkau'})`,
            'warning'
          );
        }
      } catch {
        // Fallback local status change logged cleanly
      }
    }

    setCustomers((prev) =>
      prev.map((c) =>
        c.id === customer.id
          ? {
              ...c,
              mikrotikStatus: targetStatus,
              lastStatusAt: nowIso,
            }
          : c
      )
    );

    recordStatusEvents([
      {
        id: `EVT-${Date.now()}-${customer.id}`,
        customerId: customer.id,
        customerName: customer.name,
        pppoeUsername: customer.pppoeUsername,
        routerName: linkedRouter?.name,
        prevStatus,
        newStatus: targetStatus,
        timestamp: nowIso,
        read: false,
        source: 'manual',
      },
    ]);
  };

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
    let idx = customers.length + 1;
    let candidate = `BRK-${String(idx).padStart(3, '0')}`;
    while (customers.some((c) => c.id === candidate)) {
      idx++;
      candidate = `BRK-${String(idx).padStart(3, '0')}`;
    }
    return candidate;
  }, [customers]);

  const openAddCustomerModal = () => {
    setEditingCustomer(null);
    setCustomerModalOpen(true);
  };

  const openEditCustomerModal = (customer: Customer) => {
    setEditingCustomer(customer);
    setCustomerModalOpen(true);
  };

  const handleSaveCustomer = async (
    data: Customer,
    previousId?: string,
    mikrotikOptions?: { syncToMikrotik: boolean; previousPppoeUsername?: string }
  ): Promise<string | null> => {
    const nowIso = new Date().toISOString();

    if (previousId) {
      if (data.id !== previousId && customers.some((c) => c.id === data.id)) {
        return 'ID Pelanggan sudah digunakan oleh pelanggan lain.';
      }
    } else if (customers.some((c) => c.id === data.id)) {
      return 'ID Pelanggan sudah terdaftar.';
    }

    let syncedToMikrotik = false;
    if (mikrotikOptions?.syncToMikrotik) {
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
      const routeInfo = [
        data.address,
        data.monthlyFee ? `Rp ${Number(data.monthlyFee).toLocaleString('id-ID')}` : '',
      ]
        .filter(Boolean)
        .join(' - ');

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
              remoteAddress: data.remoteAddress || undefined,
              callerId: data.whatsapp || undefined,
              routes: routeInfo || undefined,
              disabled: targetStatus === 'Non Aktif',
              comment: `${data.id} - ${data.name}`,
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

    if (previousId) {
      const existing = customers.find((c) => c.id === previousId);
      const prevStatus = existing?.mikrotikStatus ?? 'Aktif';
      const newStatus = data.mikrotikStatus ?? 'Aktif';

      setCustomers((prev) => prev.map((c) => (c.id === previousId ? data : c)));
      if (data.id !== previousId) {
        setPayments((prev) =>
          prev.map((p) =>
            p.customerId === previousId ? { ...p, customerId: data.id } : p
          )
        );
      }
      if (syncedToMikrotik) {
        showToast(`Pelanggan ${data.name} disimpan & disinkronkan ke MikroTik`);
      } else if (prevStatus !== newStatus) {
        recordStatusEvents([
          {
            id: `EVT-${Date.now()}-${data.id}`,
            customerId: data.id,
            customerName: data.name,
            pppoeUsername: data.pppoeUsername,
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
        `${data.name} (${data.id})${data.pppoeUsername ? ` · PPPoE ${data.pppoeUsername}` : ''}`,
        syncedToMikrotik ? 'mikrotik' : 'customer'
      );
      setCustomerModalOpen(false);
      return null;
    }

    setCustomers((prev) => [...prev, data]);
    setCustomerModalOpen(false);
    recordActivity(
      syncedToMikrotik ? 'Tambah Pelanggan + MikroTik' : 'Tambah Pelanggan',
      `${data.name} (${data.id}) · WA ${data.whatsapp || '-'}`,
      syncedToMikrotik ? 'mikrotik' : 'customer'
    );
    if (syncedToMikrotik) {
      showToast(`Pelanggan ${data.name} disimpan & PPPoE dibuat di MikroTik`);
    } else {
      recordStatusEvents([
        {
          id: `EVT-${Date.now()}-${data.id}`,
          customerId: data.id,
          customerName: data.name,
          pppoeUsername: data.pppoeUsername,
          newStatus: data.mikrotikStatus ?? 'Aktif',
          timestamp: nowIso,
          read: false,
          source: 'manual',
        },
      ]);
    }
    return null;
  };

  const requestDeleteCustomer = (customer: Customer) => {
    setConfirmDialog({
      isOpen: true,
      title: 'Hapus Pelanggan',
      message: `Hapus data pelanggan "${customer.name}" (${customer.id}) beserta seluruh riwayat pembayarannya?`,
      confirmLabel: 'Hapus',
      variant: 'danger',
      onConfirm: () => {
        setCustomers((prev) => prev.filter((c) => c.id !== customer.id));
        setPayments((prev) => prev.filter((p) => p.customerId !== customer.id));
        recordActivity('Hapus Pelanggan', `${customer.name} (${customer.id})`, 'customer');
        showToast('Pelanggan berhasil dihapus', 'info');
      },
    });
  };

  // --- PAYMENT HANDLERS (Atomic shared cloud sync with collector user) ---
  const handleConfirmPayment = async (
    method: PaymentMethod,
    methodSlot: PaymentMethodSlot,
    paidDate: string
  ) => {
    if (!payingTarget || !currentUser) return;
    const targetCust = payingTarget;
    const paidAmt = Number(targetCust.monthlyFee) || 0;
    const collectorRoles =
      currentUser.roles && currentUser.roles.length > 0
        ? currentUser.roles
        : currentUser.role === 'admin'
        ? (['admin'] as const)
        : (['teknisi', 'kasir'] as const);

    const payload = {
      customerId: targetCust.id,
      billingMonth: selectedMonth,
      billingYear: selectedYear,
      amount: paidAmt,
      method,
      methodSlot,
      paidDate,
    };

    setPayingTarget(null);

    try {
      let res = await fetch('/api/workspace/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });

      // If customer was just added locally within the 400ms debounce window, flush customers first then retry once
      if (res.status === 404) {
        await fetch('/api/workspace', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ customers }),
        });
        res = await fetch('/api/workspace/payments', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(payload),
        });
      }

      const json = (await res.json()) as {
        ok?: boolean;
        payments?: PaymentRecord[];
        customers?: Customer[];
        notifications?: StatusNotificationEvent[];
        mikrotikRestored?: boolean;
        mikrotikRestoreError?: string;
        activities?: ActivityLogEntry[];
        error?: string;
      };

      if (res.ok && json.ok && Array.isArray(json.payments)) {
        skipNextSaveRef.current = true;
        setPayments(json.payments);
        if (Array.isArray(json.customers)) {
          setCustomers(json.customers);
        }
        if (Array.isArray(json.notifications)) {
          setNotifications(json.notifications);
        }
        if (Array.isArray(json.activities)) {
          setActivities(json.activities);
        }
        if (json.mikrotikRestored) {
          showToast(
            `${targetCust.name} Lunas · Layanan WiFi otomatis dinyalakan kembali!`
          );
        } else if (json.mikrotikRestoreError) {
          showToast(
            `${targetCust.name} Lunas (Info MikroTik: ${json.mikrotikRestoreError})`,
            'warning'
          );
        } else {
          showToast(`${targetCust.name} ditandai Lunas oleh ${currentUser.displayName}`);
        }
        return;
      }
    } catch {
      // Fallback below updates local state and persists via debounced PUT
    }

    const fallbackIsAdmin =
      currentUser.role === 'admin' || Boolean(currentUser.roles?.includes('admin'));
    const fallbackPayment: PaymentRecord = {
      id: `PAY-${Date.now()}`,
      customerId: targetCust.id,
      billingMonth: selectedMonth,
      billingYear: selectedYear,
      amount: paidAmt,
      method,
      methodSlot,
      paidDate,
      collectedByUsername: currentUser.username,
      collectedByName: currentUser.displayName,
      collectedByRoles: [...collectorRoles],
      collectedByIsAdmin: fallbackIsAdmin,
      settledToAdmin: fallbackIsAdmin,
    };
    setPayments((prev) => [
      ...prev.filter(
        (p) =>
          !(
            p.customerId === targetCust.id &&
            p.billingMonth === selectedMonth &&
            p.billingYear === selectedYear
          )
      ),
      fallbackPayment,
    ]);
    recordActivity(
      'Pembayaran Lunas',
      `${targetCust.name} · ${method} · Rp ${paidAmt.toLocaleString('id-ID')} (${getMonthYearLabel(
        selectedMonth,
        selectedYear
      )}) oleh @${currentUser.username}`,
      'payment'
    );
    showToast(`${targetCust.name} ditandai Lunas`);
  };

  // --- DEPOSIT (SETORAN KASIR KE ADMIN) HANDLERS ---
  const handleSubmitDeposit = async (payload: {
    paymentIds: string[];
    billingMonth: number;
    billingYear: number;
    note?: string;
  }): Promise<boolean> => {
    try {
      const res = await fetch('/api/workspace/deposits', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        payments?: PaymentRecord[];
        deposits?: DepositRecord[];
        activities?: ActivityLogEntry[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        showToast(json.error || 'Gagal mengajukan setoran', 'error');
        return false;
      }
      skipNextSaveRef.current = true;
      if (Array.isArray(json.payments)) setPayments(json.payments);
      if (Array.isArray(json.deposits)) setDeposits(json.deposits);
      if (Array.isArray(json.activities)) setActivities(json.activities);
      showToast('Setoran diajukan ke Admin, menunggu konfirmasi');
      return true;
    } catch {
      showToast('Gagal menghubungi server untuk setoran', 'error');
      return false;
    }
  };

  const handleConfirmDeposit = async (depositId: string) => {
    try {
      const res = await fetch(
        `/api/workspace/deposits/${encodeURIComponent(depositId)}/confirm`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
        }
      );
      const json = (await res.json()) as {
        ok?: boolean;
        payments?: PaymentRecord[];
        deposits?: DepositRecord[];
        activities?: ActivityLogEntry[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        showToast(json.error || 'Gagal mengonfirmasi setoran', 'error');
        return;
      }
      skipNextSaveRef.current = true;
      if (Array.isArray(json.payments)) setPayments(json.payments);
      if (Array.isArray(json.deposits)) setDeposits(json.deposits);
      if (Array.isArray(json.activities)) setActivities(json.activities);
      showToast('Setoran diterima dan masuk ke kas Admin');
    } catch {
      showToast('Gagal menghubungi server', 'error');
    }
  };

  const handleCancelDeposit = async (depositId: string) => {
    try {
      const res = await fetch(`/api/workspace/deposits/${encodeURIComponent(depositId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const json = (await res.json()) as {
        ok?: boolean;
        payments?: PaymentRecord[];
        deposits?: DepositRecord[];
        activities?: ActivityLogEntry[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        showToast(json.error || 'Gagal membatalkan setoran', 'error');
        return;
      }
      skipNextSaveRef.current = true;
      if (Array.isArray(json.payments)) setPayments(json.payments);
      if (Array.isArray(json.deposits)) setDeposits(json.deposits);
      if (Array.isArray(json.activities)) setActivities(json.activities);
      showToast('Pengajuan setoran dibatalkan', 'info');
    } catch {
      showToast('Gagal menghubungi server', 'error');
    }
  };

  const requestCancelPayment = (customer: Customer) => {
    const periodLabel = getMonthYearLabel(selectedMonth, selectedYear);
    setConfirmDialog({
      isOpen: true,
      title: 'Batalkan Status Lunas',
      message: `Batalkan pembayaran "${customer.name}" untuk periode ${periodLabel}?`,
      confirmLabel: 'Batalkan Lunas',
      variant: 'warning',
      onConfirm: () => {
        void (async () => {
          try {
            const res = await fetch(
              `/api/workspace/payments/${encodeURIComponent(
                customer.id
              )}/${selectedMonth}/${selectedYear}`,
              {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${authToken}` },
              }
            );
            const json = (await res.json()) as {
              ok?: boolean;
              payments?: PaymentRecord[];
              activities?: ActivityLogEntry[];
            };
            if (res.ok && json.ok && Array.isArray(json.payments)) {
              skipNextSaveRef.current = true;
              setPayments(json.payments);
              if (Array.isArray(json.activities)) {
                setActivities(json.activities);
              }
              showToast(`Status lunas ${customer.name} dibatalkan`, 'info');
              return;
            }
          } catch {
            // Fallback local cancel below
          }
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
          recordActivity('Batalkan Pembayaran', `${customer.name} (${periodLabel})`, 'payment');
          showToast(`Status lunas ${customer.name} dibatalkan`, 'info');
        })();
      },
    });
  };

  // --- IMPORT / EXPORT CSV & EXCEL ---
  const handleDownloadTemplate = () => {
    const templateData = [
      {
        ID: 'BRK-001',
        Nama: 'Khoirimah',
        Alamat: 'Jl. Merdeka No. 10',
        'Nomor WhatsApp': '085233334444',
        'Paket/Kecepatan WiFi': '10 Mbps',
        'Tagihan Bulanan': 150000,
        'Username PPPoE': 'khoirimah',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Template_Pelanggan');
    XLSX.writeFile(wb, 'Template_Import_Pelanggan_BarokahNet.xlsx');
    showToast('Template Excel berhasil diunduh');
  };

  const handleImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const buffer = evt.target?.result;
        if (!(buffer instanceof ArrayBuffer)) {
          showToast('Format file tidak dapat dibaca', 'error');
          return;
        }
        const data = new Uint8Array(buffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, {
          defval: '',
        });

        if (!rows.length) {
          showToast('File kosong atau format kolom tidak sesuai', 'error');
          return;
        }

        let addedCount = 0;
        let updatedCount = 0;
        const nextCustomers = [...customers];
        const nowIso = new Date().toISOString();

        rows.forEach((rawRow, index) => {
          const normalizedRow: Record<string, unknown> = {};
          Object.keys(rawRow).forEach((key) => {
            normalizedRow[key.toLowerCase().trim()] = rawRow[key];
          });

          const rawId =
            normalizedRow['id'] ??
            normalizedRow['id pelanggan'] ??
            normalizedRow['kode'] ??
            '';
          const rawName =
            normalizedRow['nama'] ??
            normalizedRow['nama pelanggan'] ??
            normalizedRow['pelanggan'] ??
            '';
          const rawAddress = normalizedRow['alamat'] ?? '';
          const rawWa =
            normalizedRow['nomor whatsapp'] ??
            normalizedRow['no wa'] ??
            normalizedRow['whatsapp'] ??
            normalizedRow['no_wa'] ??
            normalizedRow['telepon'] ??
            normalizedRow['hp'] ??
            '';
          const rawPkg =
            normalizedRow['paket/kecepatan wifi'] ??
            normalizedRow['paket wifi'] ??
            normalizedRow['paket'] ??
            normalizedRow['kecepatan'] ??
            '';
          const rawFee =
            normalizedRow['tagihan bulanan'] ??
            normalizedRow['tagihan'] ??
            normalizedRow['nominal'] ??
            normalizedRow['harga'] ??
            0;
          const rawPppoe =
            normalizedRow['username pppoe'] ?? normalizedRow['pppoe'] ?? '';

          const name = String(rawName).trim();
          if (!name) return;

          let id = String(rawId).trim();
          if (!id) {
            let seq = nextCustomers.length + index + 1;
            id = `BRK-${String(seq).padStart(3, '0')}`;
            while (nextCustomers.some((c) => c.id === id)) {
              seq++;
              id = `BRK-${String(seq).padStart(3, '0')}`;
            }
          }

          const monthlyFee = Number(String(rawFee).replace(/[^0-9]/g, '')) || 0;

          const parsedCustomer: Customer = {
            id,
            name,
            address: String(rawAddress).trim(),
            whatsapp: String(rawWa).trim(),
            packageName: String(rawPkg).trim(),
            monthlyFee,
            pppoeUsername: String(rawPppoe).trim() || undefined,
            mikrotikStatus: 'Aktif',
            lastStatusAt: nowIso,
          };

          const existingIdx = nextCustomers.findIndex((c) => c.id === id);
          if (existingIdx >= 0) {
            nextCustomers[existingIdx] = {
              ...nextCustomers[existingIdx],
              ...parsedCustomer,
            };
            updatedCount++;
          } else {
            nextCustomers.push(parsedCustomer);
            addedCount++;
          }
        });

        if (addedCount === 0 && updatedCount === 0) {
          showToast('Tidak ada baris pelanggan yang valid ditemukan', 'error');
          return;
        }

        setCustomers(nextCustomers);
        showToast(
          `Import berhasil: ${addedCount} ditambah, ${updatedCount} diperbarui`
        );
      } catch {
        showToast('Gagal membaca file CSV/Excel', 'error');
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const buildCustomerExportRows = () => {
    return filteredCustomers.map((c) => ({
      ID: c.id,
      Nama: c.name,
      Alamat: c.address,
      'Nomor WhatsApp': c.whatsapp,
      'Paket/Kecepatan WiFi': c.packageName,
      'Tagihan Bulanan': c.monthlyFee,
      'Username PPPoE': c.pppoeUsername || '-',
      'Status MikroTik': c.mikrotikStatus ?? 'Aktif',
    }));
  };

  const handleExportCustomersExcel = () => {
    const rows = buildCustomerExportRows();
    if (!rows.length) {
      showToast('Tidak ada data pelanggan untuk diexport', 'error');
      return;
    }
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Data_Pelanggan');
    XLSX.writeFile(wb, 'Pelanggan_BarokahNet.xlsx');
    showToast('Data pelanggan Excel (.xlsx) berhasil diunduh');
  };

  const handleExportCustomersCSV = () => {
    const rows = buildCustomerExportRows();
    if (!rows.length) {
      showToast('Tidak ada data pelanggan untuk diexport', 'error');
      return;
    }
    const ws = XLSX.utils.json_to_sheet(rows);
    const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Pelanggan_BarokahNet.csv';
    link.click();
    URL.revokeObjectURL(url);
    showToast('Data pelanggan CSV (.csv) berhasil diunduh');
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
      'Petugas Transaksi': rec.payment
        ? rec.payment.collectedByName ||
          (rec.payment.collectedByUsername ? `@${rec.payment.collectedByUsername}` : '-')
        : '-',
    }));
  };

  const handleExportBillingExcel = () => {
    const rows = buildBillingExportRows();
    if (!rows.length) {
      showToast('Tidak ada data tagihan untuk diexport', 'error');
      return;
    }
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Tagihan_WiFi');
    XLSX.writeFile(
      wb,
      `Tagihan_BarokahNet_${BULAN_INDO[selectedMonth - 1]}_${selectedYear}.xlsx`
    );
    showToast('Laporan Excel (.xlsx) berhasil diunduh');
  };

  const handleExportBillingCSV = () => {
    const rows = buildBillingExportRows();
    if (!rows.length) {
      showToast('Tidak ada data tagihan untuk diexport', 'error');
      return;
    }
    const ws = XLSX.utils.json_to_sheet(rows);
    const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Tagihan_BarokahNet_${BULAN_INDO[selectedMonth - 1]}_${selectedYear}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Laporan CSV (.csv) berhasil diunduh');
  };

  const handlePrint = () => {
    window.print();
  };

  if (customerToken && customerPortalData) {
    return (
      <CustomerPortalView
        customerToken={customerToken}
        portalData={customerPortalData}
        onUpdatePortal={setCustomerPortalData}
        onLogout={handleCustomerLogout}
      />
    );
  }

  if (!currentUser || !authToken) {
    return (
      <LoginScreen
        needsAdminSetup={needsAdminSetup}
        isCheckingAuth={isCheckingAuth}
        onAuthSuccess={(token, user) => void handleAuthSuccess(token, user)}
        onCustomerAuthSuccess={(token, portal) => {
          setCustomerToken(token);
          setCustomerPortalData(portal);
        }}
      />
    );
  }

  const currentUserRoles: RoleTag[] =
    currentUser.roles && currentUser.roles.length > 0
      ? currentUser.roles
      : currentUser.role === 'admin'
      ? ['admin']
      : ['teknisi', 'kasir'];
  const isAdmin = currentUser.role === 'admin' || currentUserRoles.includes('admin');
  const isTeknisi = currentUserRoles.includes('teknisi');
  const isKasir = currentUserRoles.includes('kasir');
  const isKasirOnly = isKasir && !isAdmin && !isTeknisi;
  const canAccessMikrotik = isAdmin || isTeknisi;
  const canAccessRemoteOnt = isAdmin || isTeknisi || isKasir;
  const canFullManageCustomers = !isKasirOnly;
  const pendingDepositCount = deposits.filter((d) => d.status === 'Menunggu').length;

  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (item.id === 'packages') return isAdmin;
    if (item.id === 'mikrotik') return canAccessMikrotik;
    if (item.id === 'remote-ont') return canAccessRemoteOnt;
    return true;
  });

  const visibleMobileNavItems = MOBILE_NAV_ITEMS.filter((item) => {
    if (item.id === 'mikrotik') return canAccessMikrotik;
    return true;
  });

  const effectiveTab: NavTab = visibleNavItems.some((item) => item.id === activeTab)
    ? activeTab
    : 'dashboard';

  const yearOptions = Array.from({ length: 7 }, (_, i) => now.getFullYear() - 2 + i);
  const activeNavMeta =
    visibleNavItems.find((item) => item.id === effectiveTab) || visibleNavItems[0];
  const unreadNotifCount = notifications.filter((n) => !n.read).length;

  const openRemoteOntForTarget = (target: {
    name: string;
    host: string;
    customerId?: string;
    pppoeUsername?: string;
    routerId?: string;
  }) => {
    if (!canAccessRemoteOnt) return;
    setRemoteOntPrefill(target);
    setActiveTab('remote-ont');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row print:bg-white">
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
                : 'bg-emerald-800'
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

      {/* DESKTOP SIDEBAR NAVIGATION */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-emerald-950 text-white no-print">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-emerald-900">
          <img
            src={profile.logoUrl || DEFAULT_LOGO_URL}
            alt={`Logo ${profile.businessName}`}
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.src = DEFAULT_LOGO_URL;
            }}
            className="w-9 h-9 rounded-xl bg-white p-0.5 object-contain shrink-0"
          />
          <div className="min-w-0">
            <span className="font-bold text-base tracking-tight block truncate">
              {profile.businessName}
            </span>
            <span className="text-[11px] text-emerald-300/80 font-mono block truncate">
              @{currentUser.username}
            </span>
          </div>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = effectiveTab === item.id;
            const showBadge = item.id === 'deposits' && pendingDepositCount > 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 text-sm font-medium transition cursor-pointer ${
                  active
                    ? 'bg-emerald-800 text-white font-semibold'
                    : 'text-emerald-200/80 hover:bg-emerald-900/70 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-300' : ''}`} />
                  <span className="whitespace-nowrap truncate">{item.label}</span>
                </span>
                {showBadge && (
                  <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-emerald-950 text-[10px] font-bold font-mono shrink-0">
                    {pendingDepositCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-emerald-900">
          <PWAInstallButton variant="sidebar" />
        </div>
      </aside>

      {/* MOBILE TOP APP BAR */}
      <header className="lg:hidden sticky top-0 z-30 h-14 bg-emerald-950 text-white px-4 flex items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src={profile.logoUrl || DEFAULT_LOGO_URL}
            alt={`Logo ${profile.businessName}`}
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.src = DEFAULT_LOGO_URL;
            }}
            className="w-8 h-8 rounded-lg bg-white p-0.5 object-contain shrink-0"
          />
          <span className="font-bold text-base tracking-tight whitespace-nowrap truncate">
            {profile.businessName}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <PWAInstallButton variant="topbar" />
          <button
            type="button"
            onClick={() => setNotifOpen(true)}
            aria-label="Notifikasi MikroTik"
            className="relative min-h-[40px] min-w-[40px] rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center transition cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            {unreadNotifCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
                {unreadNotifCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* MAIN CONTENT SHELL */}
      <div className="flex-1 lg:pl-64 pb-20 lg:pb-8 print:pl-0 print:pb-0">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5 space-y-4 print-container">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-slate-200 no-print">
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                {activeNavMeta.label}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(effectiveTab === 'dashboard' || effectiveTab === 'billing') && (
                <>
                  <div className="relative">
                    <select
                      aria-label="Pilih Bulan"
                      value={selectedMonth}
                      onChange={(e) => setSelectedMonth(Number(e.target.value))}
                      className="appearance-none min-h-[42px] bg-white border border-slate-200 text-slate-900 font-semibold text-xs sm:text-sm rounded-xl pl-3.5 pr-8 py-2 outline-none focus:border-emerald-700 cursor-pointer"
                    >
                      {BULAN_INDO.map((bulan, idx) => (
                        <option key={bulan} value={idx + 1}>
                          {bulan}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>

                  <div className="relative">
                    <select
                      aria-label="Pilih Tahun"
                      value={selectedYear}
                      onChange={(e) => setSelectedYear(Number(e.target.value))}
                      className="appearance-none min-h-[42px] bg-white border border-slate-200 text-slate-900 font-semibold font-mono text-xs sm:text-sm rounded-xl pl-3.5 pr-8 py-2 outline-none focus:border-emerald-700 cursor-pointer"
                    >
                      {yearOptions.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </>
              )}

              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                className="hidden lg:inline-flex relative min-h-[42px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold items-center gap-1.5 transition cursor-pointer"
              >
                <Bell className="w-4 h-4 text-emerald-700" />
                <span>Notifikasi ({customers.length})</span>
                {unreadNotifCount > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold">
                    {unreadNotifCount}
                  </span>
                )}
              </button>

              {effectiveTab === 'dashboard' && canFullManageCustomers && (
                <button
                  type="button"
                  onClick={openAddCustomerModal}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  Tambah Pelanggan
                </button>
              )}
            </div>
          </div>

          {effectiveTab === 'dashboard' && (
            <DashboardView
              stats={dashboardStats}
              payments={payments}
              recentNotifications={notifications}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              waBrandName={profile.waBrandName}
              dueStartDay={profile.dueStartDay ?? 1}
              dueDay={profile.dueDay}
              paymentMethods={methodLabelsObj}
              isAdmin={isAdmin}
              canAccessMikrotik={canAccessMikrotik}
              canAccessRemoteOnt={canAccessRemoteOnt}
              canFullManageCustomers={canFullManageCustomers}
              pendingDepositCount={pendingDepositCount}
              onEditPaymentMethods={() => {
                setAccountModalTarget('branding');
                setActiveTab('account');
              }}
              onOpenPayModal={setPayingTarget}
              onOpenQuickPay={() => setQuickPayOpen(true)}
              onOpenAddCustomer={openAddCustomerModal}
              onOpenNotifications={() => setNotifOpen(true)}
              onNavigateTab={setActiveTab}
              onOpenAccountSection={(section) => {
                setAccountModalTarget(section);
                setActiveTab('account');
              }}
              onOpenCloudModal={() => {
                setAccountModalTarget('cloud');
                setActiveTab('account');
              }}
            />
          )}

          {effectiveTab === 'customers' && (
            <CustomersView
              isAdmin={isAdmin}
              canFullManage={canFullManageCustomers}
              canAccessRemoteOnt={canAccessRemoteOnt}
              customers={filteredCustomers}
              routers={routers}
              isSyncing={isSyncing}
              totalCount={customers.length}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onRefreshRealtime={() => void syncConfiguredRouters(false)}
              onAddCustomer={openAddCustomerModal}
              onEditCustomer={openEditCustomerModal}
              onDeleteCustomer={requestDeleteCustomer}
              onImportFile={handleImportFile}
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
            />
          )}

          {effectiveTab === 'packages' && isAdmin && (
            <PackagesView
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
            />
          )}

          {effectiveTab === 'billing' && (
            <BillingView
              records={filteredRecords}
              totalCustomerCount={customers.length}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              brandName={profile.waBrandName}
              dueDay={profile.dueDay}
              receiptFooter={profile.receiptFooter}
              totals={{
                totalBRI: dashboardStats.totalBRI,
                totalDana: dashboardStats.totalDana,
                totalTunai: dashboardStats.totalTunai,
                totalIncome: dashboardStats.totalIncome,
              }}
              methodLabels={methodLabelsObj}
              onOpenPayModal={setPayingTarget}
              onCancelPayment={requestCancelPayment}
              onGoToCustomers={() => setActiveTab('customers')}
              onExportExcel={handleExportBillingExcel}
              onExportCSV={handleExportBillingCSV}
              onPrint={handlePrint}
            />
          )}

          {effectiveTab === 'deposits' && (
            <SetoranView
              currentUser={currentUser}
              isAdmin={isAdmin}
              customers={customers}
              payments={payments}
              deposits={deposits}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              onSubmitDeposit={handleSubmitDeposit}
              onConfirmDeposit={handleConfirmDeposit}
              onCancelDeposit={handleCancelDeposit}
            />
          )}

          {effectiveTab === 'mikrotik' && canAccessMikrotik && (
            <MikrotikView
              authToken={authToken}
              routers={routers}
              customers={customers}
              notifications={notifications}
              autoSyncSeconds={profile.autoSyncSeconds}
              isSyncing={isSyncing}
              onAutoSyncChange={(seconds) =>
                setProfile((prev) => ({ ...prev, autoSyncSeconds: seconds }))
              }
              onSaveRouterOnly={handleSaveRouterOnly}
              onConnectRouter={(r, opts) => handleConnectRouter(r, opts)}
              onDeleteRouter={handleDeleteRouter}
              onChangeCustomerStatus={(c, st) => void handleChangeCustomerStatus(c, st)}
              onChangeSecretStatus={(r, u, st) => void handleChangeSecretStatus(r, u, st)}
              onRequestBrowserNotifications={() => void handleRequestBrowserNotifications()}
              browserNotifPermission={browserNotifPermission}
              onShowToast={showToast}
              onOpenRemoteOnt={openRemoteOntForTarget}
            />
          )}

          {effectiveTab === 'remote-ont' && canAccessRemoteOnt && (
            <RemoteOntView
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

          {effectiveTab === 'account' && (
            <AccountView
              key={accountModalTarget ?? 'default'}
              currentUser={currentUser}
              authToken={authToken}
              profile={profile}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              packages={packages}
              expenses={expenses}
              tickets={tickets}
              activities={activities}
              routers={routers}
              canAccessRemoteOnt={canAccessRemoteOnt}
              firebaseUser={firebaseUser}
              firebaseEnabled={firebaseEnabled}
              cloudSyncing={cloudSyncing}
              lastCloudSyncAt={lastCloudSyncAt}
              onConnectFirebaseCloud={() => void handleConnectFirebaseCloud()}
              onDisconnectFirebaseCloud={() => void handleDisconnectFirebaseCloud()}
              onBackupFirebaseCloud={() => void handleBackupFirebaseCloud()}
              onRestoreFirebaseCloud={() => void handleRestoreFirebaseCloud()}
              initialModal={accountModalTarget}
              onUpdateProfile={(next) => {
                setProfile(next);
                recordActivity(
                  'Perbarui Pengaturan Usaha',
                  `${next.businessName} · Admin WA ${next.adminWa}`,
                  'settings'
                );
                showToast('Pengaturan usaha disimpan');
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
              onAddPackage={(pkg) => {
                setPackages((prev) => [...prev, pkg]);
                recordActivity('Tambah Paket WiFi', `${pkg.name} (${pkg.speed})`, 'settings');
                showToast('Paket WiFi ditambahkan');
              }}
              onDeletePackage={(id) =>
                setPackages((prev) => prev.filter((p) => p.id !== id))
              }
              onAddExpense={(exp) => {
                setExpenses((prev) => [exp, ...prev]);
                recordActivity(
                  'Catat Pengeluaran',
                  `${exp.title} · Rp ${exp.amount.toLocaleString('id-ID')}`,
                  'payment'
                );
                showToast('Pengeluaran dicatat');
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
              onCredentialsUpdated={(nextToken, nextUser) => {
                setAuthToken(nextToken);
                setCurrentUser(nextUser);
                recordActivity(
                  'Ubah Username / Password',
                  `Akun diperbarui ke @${nextUser.username}`,
                  'auth'
                );
              }}
              onIsolirStateChanged={(nextCustomers, nextNotifs) => {
                skipNextSaveRef.current = true;
                setCustomers(nextCustomers);
                if (Array.isArray(nextNotifs)) {
                  setNotifications(nextNotifs);
                }
              }}
              onShowToast={showToast}
              onGoToMikrotik={() => setActiveTab('mikrotik')}
              onGoToRemoteOnt={() => setActiveTab('remote-ont')}
              onGoToPackages={() => setActiveTab('packages')}
              onGoToDeposits={() => setActiveTab('deposits')}
              onLogout={() => void handleLogout()}
            />
          )}
        </div>
      </div>

      {/* MOBILE BOTTOM NAVIGATION BAR */}
      <nav
        aria-label="Navigasi utama"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 no-print"
      >
        <div
          className={`grid h-[58px] ${
            visibleMobileNavItems.length === 4 ? 'grid-cols-4' : 'grid-cols-5'
          }`}
        >
          {visibleMobileNavItems.map((item) => {
            const Icon = item.icon;
            const active = effectiveTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setAccountModalTarget(null);
                  setActiveTab(item.id);
                }}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition cursor-pointer ${
                  active ? 'text-emerald-800 font-bold' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className={`w-5 h-5 ${active ? 'text-emerald-700' : ''}`} />
                <span className="text-[10px] leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* MANDATORY GOOGLE CLOUD BACKUP CONSENT MODAL FOR ADMIN */}
      {isAdmin &&
        firebaseEnabled &&
        !firebaseUser &&
        !cloudPromptDismissed &&
        workspaceReadyRef.current && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 no-print">
            <div className="bg-white w-full max-w-md rounded-2xl p-6 shadow-xl border border-slate-200 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                  <Cloud className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-slate-900">
                    Aktifkan Backup &amp; Restore Google Cloud
                  </h3>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Hubungkan akun Google Anda{' '}
                    {currentUser.googleEmail ? (
                      <strong className="font-mono text-emerald-800">
                        ({currentUser.googleEmail})
                      </strong>
                    ) : (
                      'yang terdaftar'
                    )}{' '}
                    agar seluruh data pelanggan, pembayaran, user terdaftar, dan aktivitas otomatis tersimpan serta langsung terpulihkan saat berpindah HP atau perangkat.
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-[11px] text-emerald-900 space-y-1">
                <p className="font-semibold">Persetujuan Backup &amp; Restore Otomatis:</p>
                <p>
                  • Backup otomatis saat ada transaksi atau perubahan data.
                  <br />• Restore otomatis saat Admin masuk di perangkat baru.
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  disabled={cloudSyncing}
                  onClick={() => void handleConnectFirebaseCloud()}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Cloud className="w-4 h-4" />
                  {cloudSyncing
                    ? 'Menghubungkan Akun Google...'
                    : 'Setujui & Hubungkan Google Backup Otomatis'}
                </button>
                <button
                  type="button"
                  onClick={() => setCloudPromptDismissed(true)}
                  className="w-full min-h-[38px] px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-semibold cursor-pointer"
                >
                  Ingatkan Nanti (Tetap Bisa dari Menu Akun)
                </button>
              </div>
            </div>
          </div>
        )}

      {/* MODALS */}
      <CustomerFormModal
        isOpen={customerModalOpen}
        authToken={authToken}
        editingCustomer={editingCustomer}
        suggestedId={suggestedCustomerId}
        routers={routers}
        packages={packages}
        kasirEditOnly={isKasirOnly}
        onClose={() => setCustomerModalOpen(false)}
        onSave={handleSaveCustomer}
      />

      <PaymentModal
        target={payingTarget}
        selectedMonth={selectedMonth}
        selectedYear={selectedYear}
        paymentMethods={paymentMethodOptions}
        onClose={() => setPayingTarget(null)}
        onConfirm={(method, methodSlot, paidDate) =>
          void handleConfirmPayment(method, methodSlot, paidDate)
        }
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
        counts={{
          total: customers.length,
          aktif: dashboardStats.mikrotikAktif,
          nonAktif: dashboardStats.mikrotikNonAktif,
          isolir: dashboardStats.mikrotikIsolir,
        }}
        onClose={() => setNotifOpen(false)}
        onMarkAllRead={() =>
          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
        }
        onClearAll={() => setNotifications([])}
      />

      <ConfirmDialogModal
        dialog={confirmDialog}
        onClose={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
      />
      <OfflineIndicator />
    </div>
  );
}

export type PaymentMethod = string;

export type PaymentMethodSlot = 'bank' | 'ewallet' | 'cash';

export type BillStatus = 'Lunas' | 'Belum Bayar' | 'Tunggakan/Terlambat';

export type StatusFilter = 'Semua' | BillStatus;

export type NavTab =
  | 'dashboard'
  | 'customers'
  | 'billing'
  | 'deposits'
  | 'packages'
  | 'mikrotik'
  | 'remote-ont'
  | 'account';

export type MikrotikCustomerStatus = 'Aktif' | 'Non Aktif' | 'Isolir';

export type MikrotikConnectionMode =
  | 'auto'
  | 'api'
  | 'api-ssl'
  | 'rest-http'
  | 'rest-https'
  | 'winbox';

export type UserRole = 'admin' | 'user';
export type RoleTag = 'admin' | 'teknisi' | 'kasir';
export type UserStatus = 'pending' | 'approved' | 'rejected';

export interface UserCloudStats {
  customersCount: number;
  paymentsCount: number;
  activitiesCount: number;
  updatedAt?: string;
}

export interface AuthUser {
  id: string;
  username: string;
  email?: string;
  authProvider?: 'supabase' | 'local';
  displayName: string;
  whatsapp?: string;
  role: UserRole;
  roles?: RoleTag[];
  isSuperAdmin?: boolean;
  googleEmail?: string;
  parentAdminId?: string;
  adminPassword?: string | null;
  status: UserStatus;
  workspaceId: string;
  createdAt: string;
  approvedAt?: string;
  firstLoginAt?: string;
  cloudStats?: UserCloudStats | null;
}

export interface MikrotikServiceItem {
  id: string;
  name: string;
  port: number;
  disabled: boolean;
  address: string;
  certificate: string;
  tlsVersion: string;
}

export interface MikrotikInterfaceItem {
  name: string;
  type: string;
  running: boolean;
  disabled: boolean;
  rxBytes: number;
  txBytes: number;
  rxMbps: number;
  txMbps: number;
  comment?: string;
}

export interface TrafficHistoryPoint {
  timestamp: string;
  downloadMbps: number;
  uploadMbps: number;
}

export interface MikrotikPingEntry {
  seq: number;
  host: string;
  size?: number;
  ttl?: number;
  time?: string;
  status?: string;
}

export interface MikrotikLogEntry {
  id: string;
  time: string;
  topics: string;
  message: string;
}

export interface Customer {
  id: string;
  name: string;
  address: string;
  whatsapp: string;
  packageName: string;
  monthlyFee: number;
  pppoeUsername?: string;
  pppoePassword?: string;
  pppoeProfile?: string;
  previousPppoeProfile?: string;
  remoteAddress?: string;
  routerId?: string;
  mikrotikStatus?: MikrotikCustomerStatus;
  lastStatusAt?: string;
  lastIpAddress?: string;
  lastUptime?: string;
  ontBrand?: string;
  ontProtocol?: 'http' | 'https';
  ontPort?: number;
}

export interface PaymentRecord {
  id: string;
  customerId: string;
  billingMonth: number; // 1-12
  billingYear: number;
  amount: number;
  method: PaymentMethod;
  methodSlot?: PaymentMethodSlot;
  paidDate: string; // YYYY-MM-DD
  collectedByUsername?: string;
  collectedByName?: string;
  collectedByRoles?: RoleTag[];
  collectedByIsAdmin?: boolean;
  depositId?: string;
  settledToAdmin?: boolean;
}

export interface DepositRecord {
  id: string;
  kasirUserId?: string;
  kasirUsername: string;
  kasirName: string;
  amount: number;
  paymentIds: string[];
  paymentCount: number;
  billingMonth?: number;
  billingYear?: number;
  note?: string;
  status: 'Menunggu' | 'Diterima';
  submittedAt: string;
  confirmedAt?: string;
  confirmedByUsername?: string;
  confirmedByName?: string;
}

export interface BillingRecord {
  customer: Customer;
  payment: PaymentRecord | null;
  status: BillStatus;
}

export interface MikrotikPppoeSecret {
  id: string;
  name: string;
  profile: string;
  disabled: boolean;
  isIsolir: boolean;
  online: boolean;
  address: string;
  remoteAddress?: string;
  routes?: string;
  uptime: string;
  callerId?: string;
  downloadBytes?: number;
  uploadBytes?: number;
  totalBytes?: number;
  downloadMbps?: number;
  uploadMbps?: number;
}

export interface MikrotikRouter {
  id: string;
  name: string;
  host: string;
  port: number;
  mode: MikrotikConnectionMode;
  connectionLabel?: string;
  username: string;
  password: string;
  isolirProfile: string;
  keepPassword?: boolean;
  ephemeral?: boolean;
  lastSyncAt?: string;
  lastSyncStatus?: 'connected' | 'error' | 'winbox-only' | 'idle';
  lastSyncError?: string;
  routerIdentity?: string;
  routerVersion?: string;
  cpuLoad?: number;
  ramPercent?: number;
  storagePercent?: number;
  freeStorageText?: string;
  temperatureC?: number | null;
  routerUptime?: string;
  boardName?: string;
  totalSecrets?: number;
  onlineCount?: number;
  activeCount?: number;
  nonActiveCount?: number;
  isolirCount?: number;
  ispInterfaceName?: string;
  ispDownloadMbps?: number;
  ispUploadMbps?: number;
  interfaces?: MikrotikInterfaceItem[];
  trafficHistory?: TrafficHistoryPoint[];
  syncedSecrets?: MikrotikPppoeSecret[];
  services?: MikrotikServiceItem[];
}

export interface StatusNotificationEvent {
  id: string;
  customerId: string;
  customerName: string;
  pppoeUsername?: string;
  routerName?: string;
  prevStatus?: MikrotikCustomerStatus;
  newStatus: MikrotikCustomerStatus;
  timestamp: string; // ISO string
  read: boolean;
  source: 'mikrotik' | 'manual';
}

export interface ExpenseRecord {
  id: string;
  title: string;
  category: string;
  amount: number;
  date: string; // YYYY-MM-DD
}

export interface WifiPackage {
  id: string;
  name: string;
  speed: string;
  uploadSpeed?: string;
  downloadSpeed?: string;
  pppoeProfile?: string;
  description?: string;
  price: number;
}

export interface SupportTicket {
  id: string;
  customerName: string;
  issue: string;
  status: 'Terbuka' | 'Proses' | 'Selesai';
  createdAt: string; // ISO string
}

export interface BusinessProfile {
  businessName: string;
  waBrandName: string;
  adminWa: string;
  logoUrl?: string;
  dueStartDay?: number;
  dueDay: number;
  lateToleranceDays?: number;
  autoIsolirEnabled?: boolean;
  isolirProfile: string;
  bankInfo: string;
  bankMethodLabel?: string;
  ewalletMethodLabel?: string;
  cashMethodLabel?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountHolder?: string;
  qrisUrl?: string;
  receiptFooter: string;
  autoSyncSeconds: number;
}

export interface ToastMessage {
  id: number;
  text: string;
  type: 'success' | 'error' | 'info' | 'warning';
}

export interface ConfirmDialogState {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  variant: 'danger' | 'warning';
  onConfirm: () => void;
}

export type ActivityCategory =
  | 'auth'
  | 'customer'
  | 'payment'
  | 'mikrotik'
  | 'remote-ont'
  | 'settings';

export interface ActivityLogEntry {
  id: string;
  username: string;
  action: string;
  detail: string;
  category: ActivityCategory;
  deviceLabel: string;
  timestamp: string;
}

export interface RemoteOntDevice {
  id: string;
  name: string;
  customerId?: string;
  pppoeUsername?: string;
  host: string;
  protocol: 'http' | 'https';
  port: number;
  brand: string;
  ontUsername?: string;
  ontPassword?: string;
  routerId?: string;
  wanForwardPort?: number;
  notes?: string;
  lastCheckedAt?: string;
  lastReachable?: boolean;
  lastLatencyMs?: number;
  lastHttpStatus?: number | null;
}

export interface MikrotikPppProfile {
  id: string;
  name: string;
  rateLimit?: string;
  localAddress?: string;
  remoteAddress?: string;
}

export interface CustomerPortalUsage {
  updatedAt: string;
  online: boolean;
  uptime: string;
  address: string;
  downloadBytes: number;
  uploadBytes: number;
  totalBytes: number;
  downloadMbps: number;
  uploadMbps: number;
  routerAvailable: boolean;
}

export interface CustomerPortalData {
  customer: Customer;
  packageInfo: WifiPackage | null;
  billingPeriod: {
    month: number;
    year: number;
    label: string;
    usageLabel: string;
    dueDateIso: string;
    status: BillStatus;
    currentPayment: PaymentRecord | null;
  };
  payments: PaymentRecord[];
  tickets: SupportTicket[];
  branding: {
    businessName: string;
    waBrandName: string;
    adminWa: string;
    logoUrl: string;
    bankName: string;
    bankAccountNumber: string;
    bankAccountHolder: string;
    bankInfo: string;
    qrisUrl: string;
  };
  usage: CustomerPortalUsage;
}

export type PaymentMethod = 'Transfer BRI' | 'Transfer Dana' | 'Tunai';

export type BillStatus = 'Lunas' | 'Belum Bayar' | 'Tunggakan/Terlambat';

export type StatusFilter = 'Semua' | BillStatus;

export type NavTab =
  | 'dashboard'
  | 'customers'
  | 'billing'
  | 'hotspot'
  | 'packages'
  | 'mikrotik'
  | 'olt'
  | 'topology'
  | 'remote-ont'
  | 'account';

export type MikrotikCustomerStatus = 'Aktif' | 'Non Aktif' | 'Isolir';

export type ActivationStatus = 'Menunggu' | 'Aktif' | 'Gratis';

export type MikrotikConnectionMode =
  | 'auto'
  | 'api'
  | 'api-ssl'
  | 'rest-http'
  | 'rest-https'
  | 'winbox';

export type AppRole = 'super_admin' | 'admin' | 'teknisi' | 'kasir';
export type SelectableRole = 'admin' | 'teknisi' | 'kasir';
export type StaffRoleTag = 'kasir' | 'penagih' | 'teknisi';
export type UserRole = AppRole;
export type UserStatus = 'pending' | 'approved' | 'rejected' | 'disabled';

export interface UserCloudStats {
  customersCount: number;
  paymentsCount: number;
  activitiesCount: number;
  updatedAt?: string;
}

export type CloudSyncStatus = 'synced' | 'syncing' | 'offline' | 'error';

export type SubscriptionPlanType = 'free' | 'monthly' | 'yearly';
export type SubscriptionStatus = 'pending' | 'active' | 'expired';

export interface SubscriptionSettings {
  monthlyPrice: number;
  yearlyPrice: number;
  allowFreeRegistration: boolean;
  freeTrialPermanent: boolean;
  freeTrialDays: number;
  paymentWaNumber: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  username: string;
  displayName: string;
  whatsapp?: string;
  role: AppRole;
  roles: AppRole[];
  status: UserStatus;
  workspaceId: string;
  parentAdminId?: string;
  parentAdminEmail?: string;
  parentAdminName?: string;
  businessName?: string;
  staffTags?: StaffRoleTag[];
  assignedArea?: string;
  collectionFee?: number;
  collectionFeeType?: 'fixed' | 'percent';
  accessVersion?: number;
  createdAt: string;
  approvedAt?: string;
  firstLoginAt?: string;
  lastLoginAt?: string;
  subscriptionPlan?: SubscriptionPlanType;
  subscriptionStatus?: SubscriptionStatus;
  subscriptionExpiresAt?: string | null;
  subscriptionPermanent?: boolean;
  subscriptionPrice?: number;
  cloudStats?: UserCloudStats | null;
}

export interface ApprovedAdminSummary {
  id: string;
  email: string;
  maskedEmail?: string;
  displayName: string;
  businessName: string;
}

export interface LoginAuditEntry {
  id: string;
  userId: string;
  email: string;
  username: string;
  displayName: string;
  roles: AppRole[];
  action: string;
  detail: string;
  deviceLabel: string;
  timestamp: string;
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
  supabaseId?: string;
  name: string;
  address: string;
  whatsapp: string;
  packageName: string;
  monthlyFee: number;
  pppoeUsername?: string;
  pppoePassword?: string;
  pppoeProfile?: string;
  previousPppoeProfile?: string;
  localAddress?: string;
  remoteAddress?: string;
  routerId?: string;
  mikrotikStatus?: MikrotikCustomerStatus;
  firstBillingDate?: string; // YYYY-MM-DD — Tanggal / periode mulai ditagih
  installationDate?: string; // YYYY-MM-DD — Tanggal pemasangan awal (opsional)
  installationFee?: number; // Biaya awal pemasangan (Rupiah, default 0)
  activationStatus?: ActivationStatus; // Status aktivasi pemasangan awal
  lastStatusAt?: string;
  offlineSinceAt?: string;
  lastOnlineAt?: string;
  lastOfflineAt?: string;
  offlineReason?: string;
  lastIpAddress?: string;
  lastUptime?: string;
  usageDownloadBytes?: number;
  usageUploadBytes?: number;
  usageTotalBytes?: number;
  usageDownloadMbps?: number;
  usageUploadMbps?: number;
  usageUpdatedAt?: string;
  ontBrand?: string;
  ontProtocol?: 'http' | 'https';
  ontPort?: number;
  connectedDevicesCount?: number | null;
  connectedDevicesUpdatedAt?: string;
}

export type DepositStatus = 'direct_admin' | 'held_kasir' | 'pending_deposit' | 'deposited';

export interface ReceiptExtraFeeItem {
  label: string;
  period: string;
  amount: number;
}

export interface ExtraBankAccount {
  id?: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  note?: string;
}

export interface ReceiptSettings {
  businessName: string;
  tagline: string;
  accentColor: string;
  logoUrl: string;
  address: string;
  whatsapp: string;
  email: string;
  receiptPrefix: string;
  signerName: string;
  signatureUrl: string;
  footerNote: string;
  showPaidStamp: boolean;
  showTerbilang: boolean;
  qrisUrl?: string;
  qrisPath?: string;
  extraBanks?: ExtraBankAccount[];
  updatedAt?: string;
}

export interface PaymentRecord {
  id: string;
  supabaseInvoiceId?: string;
  supabaseTransactionId?: string;
  customerId: string;
  billingMonth: number; // 1-12
  billingYear: number;
  amount: number;
  method: PaymentMethod;
  paidDate: string; // YYYY-MM-DD
  confirmedByUserId?: string;
  confirmedByName?: string;
  confirmedByEmail?: string;
  collectorRole?: 'admin' | 'kasir';
  depositStatus?: DepositStatus;
  depositId?: string;
  extraFees?: ReceiptExtraFeeItem[];
  receiptNumber?: string;
}

export interface CashierDeposit {
  id: string;
  kasirUserId: string;
  kasirName: string;
  kasirEmail?: string;
  paymentIds: string[];
  amount: number;
  note?: string;
  status: 'pending' | 'confirmed' | 'rejected';
  submittedAt: string;
  reviewedAt?: string;
  reviewedByUserId?: string;
  reviewedByName?: string;
}

export interface TransactionEntry {
  id: string;
  customerId?: string | null;
  customerName?: string;
  invoiceId?: string | null;
  amount: number;
  paymentMethod: string;
  notes: string;
  createdAt: string;
  confirmedByName?: string;
  collectorRole?: 'admin' | 'kasir';
  depositStatus?: DepositStatus;
  depositId?: string;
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
  lastLoggedOut?: string;
  callerId?: string;
  downloadBytes?: number;
  uploadBytes?: number;
  totalBytes?: number;
  downloadMbps?: number;
  uploadMbps?: number;
}

export interface MikrotikDiagnosticAttempt {
  mode: string;
  host: string;
  port: number;
  protocol: string;
  httpStatus?: number | null;
  rawError: string;
  durationMs: number;
}

export interface MikrotikDiagnostics {
  timestamp: string;
  host: string;
  port: number;
  mode: string;
  username: string;
  httpStatus?: number | null;
  rawError?: string;
  responsePreview?: string;
  attempts?: MikrotikDiagnosticAttempt[];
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
  lastSyncDiagnostics?: MikrotikDiagnostics;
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
  type?: 'income' | 'expense';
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
  burstLimit?: string;
  serviceType?: 'pppoe' | 'hotspot' | 'both';
  pppoeProfile?: string;
  isolirProfile?: string;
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

export interface PaymentMethodLabels {
  bri: string;
  dana: string;
  tunai: string;
}

export interface BusinessProfile {
  businessName: string;
  waBrandName: string;
  adminWa: string;
  logoUrl?: string;
  dueStartDay?: number;
  dueDay: number;
  toleranceDays?: number;
  autoIsolirEnabled?: boolean;
  isolirProfile: string;
  bankInfo: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountHolder?: string;
  paymentMethodLabels?: PaymentMethodLabels;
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
  | 'hotspot'
  | 'olt'
  | 'topology'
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

export type OltVendor = 'zte' | 'huawei' | 'hioso' | 'vsol' | 'cdata' | 'hsgq' | 'generic';
export type OltConnectionMode = 'http' | 'https' | 'telnet';
export type OltAccessType = 'direct' | 'vpn-remote' | 'vpn-mikrotik';
export type OltVpnType = 'hostddns' | 'l2tp' | 'pptp' | 'sstp' | 'wireguard' | 'openvpn';

export interface OltPonPort {
  portName: string;
  status: 'Aktif' | 'Down';
  txPowerDbm?: number | null;
  temperatureC?: number | null;
  onlineOntCount: number;
  totalOntCount: number;
}

export interface OltOntRecord {
  id: string;
  ponPort: string;
  ontIndex: string;
  sn: string;
  customerName: string;
  pppoeUsername?: string;
  rxPowerDbm: number | null;
  txPowerDbm: number | null;
  distanceMeters: number | null;
  status: 'Aktif' | 'Tidak Aktif';
  inactiveReason?: 'LOS' | 'Power Off' | 'Dying Gasp' | 'Offline' | '-';
  rawInactiveReason?: string;
  offlineSinceAt?: string;
  lastActiveAt?: string;
  lastInactiveAt?: string;
  uptime?: string;
}

export interface OltDevice {
  id: string;
  name: string;
  vendor: OltVendor;
  host: string;
  port: number;
  mode: OltConnectionMode;
  accessType?: OltAccessType;
  vpnType?: OltVpnType;
  vpnRouterId?: string;
  localHost?: string;
  localPort?: number;
  wanForwardPort?: number;
  autoSyncSeconds?: number;
  username: string;
  password: string;
  keepPassword?: boolean;
  notes?: string;
  lastSyncAt?: string;
  lastSyncStatus?: 'connected' | 'error' | 'idle';
  lastSyncError?: string;
  lastSyncDiagnostics?: MikrotikDiagnostics;
  lastAutoSyncError?: string;
  lastAutoSyncErrorAt?: string;
  cpuPercent?: number | null;
  memoryPercent?: number | null;
  temperatureC?: number | null;
  uptime?: string;
  ponPorts?: OltPonPort[];
  ontList?: OltOntRecord[];
}

export interface CustomerProviderSummary {
  workspaceId: string;
  businessName: string;
  logoUrl: string;
  adminWa: string;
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
    status: BillStatus | 'Belum Masuk Periode';
    firstBillingDate?: string;
    firstBillingLabel?: string;
    currentPayment: PaymentRecord | null;
  };
  payments: PaymentRecord[];
  tickets: SupportTicket[];
  branding: {
    workspaceId?: string;
    businessName: string;
    waBrandName: string;
    adminWa: string;
    logoUrl: string;
    bankName: string;
    bankAccountNumber: string;
    bankAccountHolder: string;
    bankInfo: string;
    extraBanks?: ExtraBankAccount[];
    qrisUrl: string;
  };
  usage: CustomerPortalUsage;
}

export type TopologyNodeType =
  | 'isp'
  | 'mikrotik'
  | 'olt'
  | 'htb'
  | 'joint_box'
  | 'splitter'
  | 'odp'
  | 'ont';

export interface TopologyWaypoint {
  x: number;
  y: number;
  lat?: number;
  lng?: number;
}

export interface TopologyNode {
  id: string;
  type: TopologyNodeType;
  label: string;
  subtitle?: string;
  x: number;
  y: number;
  lat?: number | null;
  lng?: number | null;
  linkedRouterId?: string;
  linkedOltId?: string;
  linkedCustomerId?: string;
  linkedOntId?: string;
  pppoeUsername?: string;
  ipAddress?: string;
  ponPort?: string;
  splitterPorts?: number;
  attenuationDbm?: number | null;
  uplinkInfo?: string;
  manualStatus?: 'auto' | 'online' | 'offline' | 'los';
  notes?: string;
}

export interface TopologyEdge {
  id: string;
  sourceId: string;
  targetId: string;
  label?: string;
  sourcePort?: number;
  attenuationDbm?: number | null;
  cableType?: string;
  waypoints?: TopologyWaypoint[];
}

export interface NetworkTopology {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  orientation?: 'horizontal' | 'vertical';
  updatedAt?: string;
}

export type HotspotVoucherStatus = 'Aktif' | 'Online' | 'Terpakai' | 'Nonaktif';

export type HotspotExpireAction = 'isolir' | 'disable' | 'remove';

export interface HotspotRouterSummary {
  id: string;
  name: string;
  address: string;
  port?: number;
  mode?: MikrotikConnectionMode;
}

export interface HotspotProfileOption {
  name: string;
  rateLimit?: string;
  sessionTimeout?: string;
  sharedUsers?: string;
  source?: 'user-profile' | 'server-profile';
}

export interface HotspotVoucher {
  id: string;
  routerId?: string;
  routerName?: string;
  username: string;
  password: string;
  profile: string;
  durationLabel: string;
  limitUptime?: string;
  price: number;
  status: HotspotVoucherStatus;
  prefix?: string;
  comment?: string;
  notes?: string;
  disabled?: boolean;
  expiresAt?: string;
  expireAction?: HotspotExpireAction;
  isolirProfile?: string;
  expiredHandledAt?: string;
  expiredResult?: string;
  previousProfile?: string;
  customerPhone?: string;
  portalToken?: string;
  isIsolated?: boolean;
  uptime?: string;
  bytesIn?: number;
  bytesOut?: number;
  macAddress?: string;
  ipAddress?: string;
  activeId?: string;
  soldAt?: string;
  createdAt: string;
  createdByName?: string;
  syncedToMikrotik: boolean;
  source: 'mikrotik' | 'generated';
}

export interface HotspotSaleLog {
  id: string;
  voucherUsernames: string[];
  batchLabel: string;
  profile: string;
  durationLabel: string;
  price: number;
  count: number;
  totalAmount: number;
  paymentMethod: string;
  soldByName: string;
  soldAt: string;
  routerId?: string;
  routerName?: string;
  syncedToMikrotik: boolean;
  syncedToSupabase?: boolean;
}

export interface HotspotSummary {
  totalActive: number;
  soldTodayCount: number;
  soldTodayRevenue: number;
  onlineCount: number;
  routerStatus: 'connected' | 'offline' | 'unconfigured';
  routerMessage: string;
  routerName?: string;
  syncMode?: string;
  lastSyncedAt?: string;
  profilesError?: string;
}



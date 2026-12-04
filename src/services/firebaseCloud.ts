import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  ActivityLogEntry,
  BusinessProfile,
  Customer,
  DepositRecord,
  ExpenseRecord,
  MikrotikRouter,
  PaymentRecord,
  RemoteOntDevice,
  StatusNotificationEvent,
  SupportTicket,
  UserRole,
  WifiPackage,
} from '../types/billing';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const isConfigReady =
  Boolean(firebaseConfig?.projectId) &&
  firebaseConfig.projectId !== 'remixed-project-id' &&
  Boolean(firebaseConfig?.firestoreDatabaseId) &&
  firebaseConfig.firestoreDatabaseId !== 'remixed-firestore-database-id';

const app = isConfigReady
  ? getApps().length
    ? getApp()
    : initializeApp(firebaseConfig)
  : null;

export const db = app
  ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
  : null;
export const firebaseAuth = app ? getAuth(app) : null;

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = firebaseAuth?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export function toUsernameKey(username: string): string {
  const cleaned = String(username || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 64);
  return cleaned.length >= 3 ? cleaned : `${cleaned}_usr`.slice(0, 64);
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

export interface ManagedUserBackupRecord {
  id: string;
  username: string;
  displayName: string;
  whatsapp?: string;
  passwordHash: string;
  passwordVault?: string;
  role: 'admin' | 'user';
  roles?: Array<'admin' | 'teknisi' | 'kasir'>;
  isSuperAdmin?: boolean;
  googleEmail?: string;
  parentAdminId?: string;
  status: 'pending' | 'approved' | 'rejected';
  workspaceId: string;
  createdAt: string;
  approvedAt?: string;
  firstLoginAt?: string;
}

export interface CloudWorkspaceSnapshot {
  customers: Customer[];
  payments: PaymentRecord[];
  expenses: ExpenseRecord[];
  packages: WifiPackage[];
  tickets: SupportTicket[];
  routers: MikrotikRouter[];
  notifications: StatusNotificationEvent[];
  remoteDevices: RemoteOntDevice[];
  deposits?: DepositRecord[];
  managedUsers?: ManagedUserBackupRecord[];
  profile: BusinessProfile;
}

export function isFirebaseConfigured(): boolean {
  return Boolean(db && firebaseAuth);
}

export function subscribeFirebaseAuth(
  cb: (user: FirebaseUser | null) => void
): Unsubscribe {
  if (!firebaseAuth) {
    cb(null);
    return () => {};
  }
  void getRedirectResult(firebaseAuth)
    .then(async (res) => {
      if (res?.user) {
        await ensureFirebaseUserProfile(res.user);
      }
    })
    .catch(() => {});
  return onAuthStateChanged(firebaseAuth, cb);
}

export async function signInGoogleCloud(): Promise<FirebaseUser | null> {
  if (!firebaseAuth) return null;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(firebaseAuth, provider);
    if (cred.user) {
      await ensureFirebaseUserProfile(cred.user);
    }
    return cred.user;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(firebaseAuth, provider);
      return null;
    }
    throw err;
  }
}

export async function signOutGoogleCloud(): Promise<void> {
  if (!firebaseAuth) return;
  await signOut(firebaseAuth);
}

async function ensureFirebaseUserProfile(user: FirebaseUser): Promise<void> {
  if (!db) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerUid: user.uid,
        email: (user.email || '').slice(0, 200),
        displayName: (user.displayName || user.email || 'Pengguna').slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveWorkspaceToFirebaseCloud(
  username: string,
  displayName: string,
  role: UserRole,
  payload: CloudWorkspaceSnapshot
): Promise<boolean> {
  if (!db || !firebaseAuth?.currentUser) return false;
  const user = firebaseAuth.currentUser;
  if (!user.emailVerified) return false;

  await ensureFirebaseUserProfile(user);

  const usernameKey = toUsernameKey(username);
  const path = `users/${user.uid}/workspaces/${usernameKey}`;
  const wsRef = doc(db, 'users', user.uid, 'workspaces', usernameKey);

  // Sanitize routers & notifications bounded to rule limits
  const safeRouters = payload.routers
    .filter((r) => !r.ephemeral)
    .slice(0, 50)
    .map((r) => stripUndefined({ ...r, syncedSecrets: [], interfaces: [], trafficHistory: [] }));

  const safeRemoteDevices = payload.remoteDevices
    .slice(0, 500)
    .map((d) => stripUndefined({ ...d, ontPassword: '' }));

  const cleanData = stripUndefined({
    ownerUid: user.uid,
    usernameKey,
    displayName: (displayName || username).slice(0, 120),
    role,
    customerCount: payload.customers.length,
    paymentCount: payload.payments.length,
    customers: payload.customers.slice(0, 1500),
    payments: payload.payments.slice(0, 5000),
    expenses: payload.expenses.slice(0, 1000),
    packages: payload.packages.slice(0, 200),
    tickets: payload.tickets.slice(0, 500),
    routers: safeRouters,
    notifications: payload.notifications.slice(0, 200),
    remoteDevices: safeRemoteDevices,
    deposits: (payload.deposits || []).slice(0, 1000),
    managedUsers: (payload.managedUsers || []).slice(0, 500),
    profile: {
      ...payload.profile,
      // Avoid exceeding Firestore 1MB doc limit if user uploaded a large base64 logo/QRIS
      logoUrl:
        payload.profile.logoUrl && payload.profile.logoUrl.length > 150_000
          ? ''
          : payload.profile.logoUrl || '',
      qrisUrl:
        payload.profile.qrisUrl && payload.profile.qrisUrl.length > 150_000
          ? ''
          : payload.profile.qrisUrl || '',
    },
  });

  try {
    const existingSnap = await getDoc(wsRef);
    if (!existingSnap.exists()) {
      await setDoc(wsRef, {
        ...cleanData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(wsRef, {
        displayName: cleanData.displayName,
        role: cleanData.role,
        customerCount: cleanData.customerCount,
        paymentCount: cleanData.paymentCount,
        customers: cleanData.customers,
        payments: cleanData.payments,
        expenses: cleanData.expenses,
        packages: cleanData.packages,
        tickets: cleanData.tickets,
        routers: cleanData.routers,
        notifications: cleanData.notifications,
        remoteDevices: cleanData.remoteDevices,
        deposits: cleanData.deposits,
        managedUsers: cleanData.managedUsers,
        profile: cleanData.profile,
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadWorkspaceFromFirebaseCloud(
  username: string
): Promise<Partial<CloudWorkspaceSnapshot> | null> {
  if (!db || !firebaseAuth?.currentUser) return null;
  const user = firebaseAuth.currentUser;
  const usernameKey = toUsernameKey(username);
  const path = `users/${user.uid}/workspaces/${usernameKey}`;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid, 'workspaces', usernameKey));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      customers: Array.isArray(data.customers) ? (data.customers as Customer[]) : [],
      payments: Array.isArray(data.payments) ? (data.payments as PaymentRecord[]) : [],
      expenses: Array.isArray(data.expenses) ? (data.expenses as ExpenseRecord[]) : [],
      packages: Array.isArray(data.packages) ? (data.packages as WifiPackage[]) : [],
      tickets: Array.isArray(data.tickets) ? (data.tickets as SupportTicket[]) : [],
      routers: Array.isArray(data.routers) ? (data.routers as MikrotikRouter[]) : [],
      notifications: Array.isArray(data.notifications)
        ? (data.notifications as StatusNotificationEvent[])
        : [],
      remoteDevices: Array.isArray(data.remoteDevices)
        ? (data.remoteDevices as RemoteOntDevice[])
        : [],
      deposits: Array.isArray(data.deposits) ? (data.deposits as DepositRecord[]) : [],
      managedUsers: Array.isArray(data.managedUsers)
        ? (data.managedUsers as ManagedUserBackupRecord[])
        : [],
      profile:
        data.profile && typeof data.profile === 'object'
          ? (data.profile as BusinessProfile)
          : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function pushActivityToFirebaseCloud(
  username: string,
  entry: ActivityLogEntry
): Promise<void> {
  if (!db || !firebaseAuth?.currentUser || !firebaseAuth.currentUser.emailVerified) return;
  const user = firebaseAuth.currentUser;
  await ensureFirebaseUserProfile(user);
  const usernameKey = toUsernameKey(username);
  const activityId = entry.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${user.uid}/workspaces/${usernameKey}/activities/${activityId}`;
  try {
    await setDoc(doc(db, 'users', user.uid, 'workspaces', usernameKey, 'activities', activityId), {
      ownerUid: user.uid,
      usernameKey,
      username: username.slice(0, 64),
      action: entry.action.slice(0, 140),
      detail: entry.detail.slice(0, 500),
      category: entry.category,
      deviceLabel: entry.deviceLabel.slice(0, 120),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchFirebaseCloudActivities(
  username: string
): Promise<ActivityLogEntry[]> {
  if (!db || !firebaseAuth?.currentUser) return [];
  const user = firebaseAuth.currentUser;
  const usernameKey = toUsernameKey(username);
  const path = `users/${user.uid}/workspaces/${usernameKey}/activities`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'workspaces', usernameKey, 'activities'),
      where('ownerUid', '==', user.uid),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const snaps = await getDocs(q);
    return snaps.docs.map((d) => {
      const data = d.data();
      const ts = data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString();
      return {
        id: d.id,
        username: String(data.username || username),
        action: String(data.action || ''),
        detail: String(data.detail || ''),
        category: (data.category || 'settings') as ActivityLogEntry['category'],
        deviceLabel: String(data.deviceLabel || 'Cloud'),
        timestamp: ts,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeWorkspaceCloudChanges(
  username: string,
  onRemoteUpdate: (snapshot: Partial<CloudWorkspaceSnapshot>) => void
): Unsubscribe {
  if (!db || !firebaseAuth?.currentUser) return () => {};
  const user = firebaseAuth.currentUser;
  const usernameKey = toUsernameKey(username);
  const path = `users/${user.uid}/workspaces/${usernameKey}`;
  const ref = doc(db, 'users', user.uid, 'workspaces', usernameKey);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      onRemoteUpdate({
        customers: Array.isArray(data.customers) ? (data.customers as Customer[]) : [],
        payments: Array.isArray(data.payments) ? (data.payments as PaymentRecord[]) : [],
        expenses: Array.isArray(data.expenses) ? (data.expenses as ExpenseRecord[]) : [],
        packages: Array.isArray(data.packages) ? (data.packages as WifiPackage[]) : [],
        tickets: Array.isArray(data.tickets) ? (data.tickets as SupportTicket[]) : [],
        routers: Array.isArray(data.routers) ? (data.routers as MikrotikRouter[]) : [],
        notifications: Array.isArray(data.notifications)
          ? (data.notifications as StatusNotificationEvent[])
          : [],
        remoteDevices: Array.isArray(data.remoteDevices)
          ? (data.remoteDevices as RemoteOntDevice[])
          : [],
        deposits: Array.isArray(data.deposits) ? (data.deposits as DepositRecord[]) : [],
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

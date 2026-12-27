import type { ActivityLogEntry, AppRole, AuthUser, NavTab, SelectableRole } from '../types/billing';

export const SUPER_ADMIN_EMAIL = 'oraireng90@gmail.com';

export const SELECTABLE_ROLE_META: {
  id: SelectableRole;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: 'admin',
    label: 'Admin',
    shortLabel: 'Admin',
    description: 'Kelola penuh usaha WiFi, profil, paket, keuangan & setujui Teknisi/Kasir.',
  },
  {
    id: 'teknisi',
    label: 'Teknisi',
    shortLabel: 'Teknisi',
    description: 'Kelola pelanggan, PPPoE MikroTik, Remote ONT & tiket gangguan.',
  },
  {
    id: 'kasir',
    label: 'Kasir / Penagihan',
    shortLabel: 'Kasir',
    description: 'Catat pembayaran tagihan, cetak/kirim kuitansi & pantau penagihan.',
  },
];

export function normalizeRolesList(
  rawRoles: unknown,
  fallbackRole?: AppRole,
  email?: string
): AppRole[] {
  const valid = new Set<AppRole>(['super_admin', 'admin', 'teknisi', 'kasir']);
  const collected: AppRole[] = [];
  if (Array.isArray(rawRoles)) {
    for (const r of rawRoles) {
      if (typeof r === 'string' && valid.has(r as AppRole) && !collected.includes(r as AppRole)) {
        collected.push(r as AppRole);
      }
    }
  }
  if (fallbackRole && valid.has(fallbackRole) && !collected.includes(fallbackRole)) {
    collected.push(fallbackRole);
  }
  if (email && email.trim().toLowerCase() === SUPER_ADMIN_EMAIL) {
    for (const required of ['super_admin', 'admin', 'teknisi', 'kasir'] as AppRole[]) {
      if (!collected.includes(required)) collected.push(required);
    }
  }
  if (collected.length === 0) {
    collected.push('admin');
  }
  return collected;
}

export function getPrimaryRole(roles: AppRole[]): AppRole {
  if (roles.includes('super_admin')) return 'super_admin';
  if (roles.includes('admin')) return 'admin';
  if (roles.includes('teknisi')) return 'teknisi';
  if (roles.includes('kasir')) return 'kasir';
  return 'admin';
}

export function hasRole(user: AuthUser | null | undefined, role: AppRole): boolean {
  if (!user) return false;
  if (user.email?.trim().toLowerCase() === SUPER_ADMIN_EMAIL) return true;
  if (Array.isArray(user.roles) && user.roles.includes(role)) return true;
  return user.role === role;
}

export function isSuperAdminUser(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  if (user.email?.trim().toLowerCase() === SUPER_ADMIN_EMAIL) return true;
  return user.role === 'super_admin' || Boolean(user.roles?.includes('super_admin'));
}

export function isAdminUser(user: AuthUser | null | undefined): boolean {
  return isSuperAdminUser(user) || hasRole(user, 'admin');
}

export function isTeknisiUser(user: AuthUser | null | undefined): boolean {
  return isAdminUser(user) || hasRole(user, 'teknisi');
}

export function isKasirUser(user: AuthUser | null | undefined): boolean {
  return isAdminUser(user) || hasRole(user, 'kasir');
}

export function formatRoleLabel(role: AppRole): string {
  switch (role) {
    case 'super_admin':
      return 'Super Admin';
    case 'admin':
      return 'Admin';
    case 'teknisi':
      return 'Teknisi';
    case 'kasir':
      return 'Kasir/Penagihan';
    default:
      return role;
  }
}

export function getUserRoleBadges(user: AuthUser | null | undefined): AppRole[] {
  if (!user) return [];
  const roles = normalizeRolesList(user.roles, user.role, user.email);
  if (roles.includes('super_admin')) {
    return ['super_admin'];
  }
  return roles;
}

export function isKasirOnlyRestrictedUser(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  return hasRole(user, 'kasir') && !isAdminUser(user) && !hasRole(user, 'teknisi');
}

export function getAllowedNavTabs(user: AuthUser | null | undefined): NavTab[] {
  if (!user) return ['dashboard', 'account'];
  if (isAdminUser(user)) {
    return [
      'dashboard',
      'customers',
      'packages',
      'billing',
      'hotspot',
      'mikrotik',
      'olt',
      'topology',
      'remote-ont',
      'account',
    ];
  }
  const tabs: NavTab[] = ['dashboard', 'customers', 'packages'];
  if (isKasirUser(user)) {
    tabs.push('billing', 'hotspot');
  }
  if (isTeknisiUser(user)) {
    tabs.push('mikrotik', 'olt', 'topology', 'remote-ont');
  }
  tabs.push('account');
  return tabs;
}

export function isLoginActivityEntry(entry: Pick<ActivityLogEntry, 'category' | 'action'>): boolean {
  if (entry.category === 'auth') return true;
  const actionLower = String(entry.action || '').toLowerCase();
  return (
    actionLower.includes('login') ||
    actionLower.includes('logout') ||
    actionLower.includes('keluar dari aplikasi') ||
    actionLower.includes('masuk ke aplikasi') ||
    actionLower.includes('registrasi akun')
  );
}

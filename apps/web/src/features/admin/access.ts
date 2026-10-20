import { create } from 'zustand';
import {
  BarChart3,
  ClipboardList,
  CreditCard,
  FileText,
  Landmark,
  Gauge,
  Images,
  Bug,
  LayoutDashboard,
  Megaphone,
  Target,
  MessageCircle,
  Package,
  ScrollText,
  Settings,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { hasPermission, type AdminMeResponse, type Permission } from '@casecapture/shared';
import { isApiError } from '@/features/auth/api';
import { adminApi } from './api';

/* ------------------------------ what each person may see ------------------------------ */

export type NavGroupId = 'business' | 'product' | 'growth' | 'admin';

export interface NavItem {
  id: string;
  /** Route inside the console (`/admin/...`). */
  to: string;
  /** i18n key under `console.nav`. */
  labelKey: string;
  icon: LucideIcon;
  group: NavGroupId;
  /** The permission that unlocks this item (the server checks it again on every call). */
  permission: Permission;
  /** Other permissions that unlock it too (Settings: the Developer only has the read-only feature switches). */
  orPermission?: readonly Permission[];
  /** Only the account whose role is `owner` sees it (the server refuses everybody else); `permission` is then just the baseline. */
  ownerOnly?: boolean;
  /** Only these roles see it (the server checks the role again on every call). */
  roles?: readonly string[];
  /** Reserved slot for a later release: shown greyed out with a "Coming soon" tag. */
  soon?: boolean;
  end?: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'overview', to: '/admin', labelKey: 'overview', icon: LayoutDashboard, group: 'business', permission: 'overview.view', end: true },
  { id: 'users', to: '/admin/users', labelKey: 'users', icon: Users, group: 'business', permission: 'users.view' },
  { id: 'requests', to: '/admin/requests', labelKey: 'requests', icon: ClipboardList, group: 'business', permission: 'requests.view' },
  { id: 'subscriptions', to: '/admin/subscriptions', labelKey: 'subscriptions', icon: CreditCard, group: 'business', permission: 'subscriptions.view' },
  { id: 'plans', to: '/admin/plans', labelKey: 'plans', icon: Package, group: 'business', permission: 'plans.edit' },
  { id: 'finance', to: '/admin/finance', labelKey: 'finance', icon: Landmark, group: 'business', permission: 'overview.view', ownerOnly: true },
  { id: 'support', to: '/admin/support', labelKey: 'support', icon: MessageCircle, group: 'business', permission: 'support.reply' },
  { id: 'content', to: '/admin/content', labelKey: 'content', icon: FileText, group: 'product', permission: 'content.edit' },
  { id: 'settings', to: '/admin/settings', labelKey: 'settings', icon: Settings, group: 'product', permission: 'settings.view', orPermission: ['settings.features'] },
  { id: 'insights', to: '/admin/insights', labelKey: 'insights', icon: BarChart3, group: 'growth', permission: 'insights.view' },
  { id: 'marketing', to: '/admin/marketing', labelKey: 'marketing', icon: Target, group: 'growth', permission: 'overview.view', ownerOnly: true },
  { id: 'messaging', to: '/admin/messaging', labelKey: 'messaging', icon: Megaphone, group: 'growth', permission: 'messaging.send' },
  { id: 'team', to: '/admin/team', labelKey: 'team', icon: UserCog, group: 'admin', permission: 'team.manage' },
  { id: 'usage', to: '/admin/usage', labelKey: 'usage', icon: Gauge, group: 'admin', permission: 'usage.view' },
  { id: 'portfolios', to: '/admin/portfolios', labelKey: 'portfolios', icon: Images, group: 'admin', permission: 'users.contact' },
  { id: 'issues', to: '/admin/issues', labelKey: 'issues', icon: Bug, group: 'admin', permission: 'issues.view' },
  { id: 'audit', to: '/admin/audit', labelKey: 'audit', icon: ScrollText, group: 'admin', permission: 'audit.view' },
];

export const NAV_GROUPS: readonly NavGroupId[] = ['business', 'product', 'growth', 'admin'];

export const can = (permissions: readonly string[] | undefined, permission: Permission): boolean => !!permissions && hasPermission(permissions, permission);

/** Does this person hold the item's permission (or one of the other permissions that unlock it)? */
const allowed = (permissions: readonly string[] | undefined, item: NavItem): boolean => can(permissions, item.permission) || !!item.orPermission?.some((p) => can(permissions, p));

/** The menu for someone with these permissions (and this role): items they cannot use are left out; empty groups disappear. Owner-only items need the role `owner`. */
export function visibleNav(permissions: readonly string[] | undefined, role?: string): { group: NavGroupId; items: NavItem[] }[] {
  return NAV_GROUPS.map((group) => ({ group, items: NAV_ITEMS.filter((i) => i.group === group && allowed(permissions, i) && (!i.ownerOnly || role === 'owner') && (!i.roles || (!!role && i.roles.includes(role)))) })).filter((g) => g.items.length > 0);
}

/** The menu item a console address belongs to (`/admin/users/abc` belongs to Dentists), or undefined for an address that is no page of the menu. */
export function itemForPath(pathname: string): NavItem | undefined {
  const path = pathname.replace(/\/+$/, '') || '/';
  return NAV_ITEMS.filter((i) => (i.end ? path === i.to : path === i.to || path.startsWith(`${i.to}/`))).sort((a, b) => b.to.length - a.to.length)[0];
}

/** May this person open this console address? A page the menu does not show them is not reachable by typing its address either (the server refuses its data as well). */
export function canOpenPath(permissions: readonly string[] | undefined, role: string | undefined, pathname: string): boolean {
  const item = itemForPath(pathname);
  if (!item) return true;
  return visibleNav(permissions, role).some((g) => g.items.some((i) => i.id === item.id));
}

/** Where `/admin` should send someone: the first real (not "coming soon") page they may open, or null if none. */
export function firstAllowedPath(permissions: readonly string[] | undefined): string | null {
  for (const { items } of visibleNav(permissions)) {
    const hit = items.find((i) => !i.soon);
    if (hit) return hit.to;
  }
  return null;
}

/** Settings groups are shown to anyone who can view settings; only `settings.edit` may change them. A role with only `settings.features` sees the feature switches, read-only. */
export const canEditSettings = (permissions: readonly string[] | undefined) => can(permissions, 'settings.edit');

/* ------------------------------ who is signed in to the console ------------------------------ */

export type AdminStatus = 'idle' | 'loading' | 'ready' | 'mfa_setup' | 'forbidden' | 'error';

interface AdminState {
  status: AdminStatus;
  me: AdminMeResponse | null;
  error: string | null;
  /** Payment requests waiting for a decision (the menu badge); null = unknown. */
  pending: number | null;
  load: () => Promise<void>;
  refreshPending: () => Promise<void>;
  setMfaEnabled: () => void;
  reset: () => void;
}

export const useAdmin = create<AdminState>((set, get) => ({
  status: 'idle',
  me: null,
  error: null,
  pending: null,

  async load() {
    set({ status: 'loading', error: null });
    try {
      const me = await adminApi.me();
      set({ status: 'ready', me });
      void get().refreshPending();
    } catch (e) {
      if (isApiError(e) && e.status === 403 && e.code === 'mfa_setup_required') set({ status: 'mfa_setup', me: null });
      else if (isApiError(e) && e.status === 403) set({ status: 'forbidden', me: null, error: e.code });
      else set({ status: 'error', error: isApiError(e) ? e.code : 'unknown' });
    }
  },

  async refreshPending() {
    const perms = get().me?.permissions;
    try {
      if (can(perms, 'overview.view')) set({ pending: (await adminApi.overview()).pending.requests });
      else if (can(perms, 'requests.view')) set({ pending: (await adminApi.requests.list({ status: 'pending', limit: 100 })).items.length });
    } catch {
      /* the badge is a nicety */
    }
  },

  setMfaEnabled: () => set((s) => (s.me ? { me: { ...s.me, mfa: { enabled: true } } } : s)),
  reset: () => set({ status: 'idle', me: null, error: null, pending: null }),
}));

/** A 403 answer that means "you may not do this" (as opposed to "set up two-step login first"). */
export const isPermissionError = (e: unknown): boolean => isApiError(e) && e.status === 403 && e.code !== 'mfa_setup_required';
export const isMfaSetupRequired = (e: unknown): boolean => isApiError(e) && e.status === 403 && e.code === 'mfa_setup_required';

import { useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import * as RDialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'motion/react';
import { useMotionMode } from '@/features/motion/motion';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight, Languages, LogOut, Menu as MenuIcon, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun, SunMoon, X } from 'lucide-react';
import { BrandLogo } from '@/ui/BrandLogo';
import { IconButton, Kbd, cx } from '@/ui/primitives';
import { Menu, type MenuItem } from '@/ui/overlays';
import { setLang } from '@/i18n';
import { useTheme } from '@/app/stores';
import { useMediaQuery } from '@/lib/hooks';
import { useSession } from '@/features/auth/session';
import { useLogout } from '@/features/auth/useLogout';
import { MaintenanceBanner } from '@/features/appconfig/MaintenanceBanner';
import { NAV_ITEMS, canOpenPath, firstAllowedPath, useAdmin, visibleNav, type NavItem } from './access';
import { NoAccess } from './ui/States';
import { CommandPalette } from './CommandPalette';
import { useCrumb } from './crumb';
import { initials } from './format';
import { RoleBadge } from './ui/badges';
import { titleWithBadge } from './supportLogic';
import { startSupportBadgePolling, useSupportBadge } from './supportStore';

const RAIL_KEY = 'cc.console.rail';

/** The menu: grouped, permission-filtered, with "coming soon" slots greyed out. Used in the sidebar and in the phone drawer. */
function NavList({ compact, onNavigate }: { compact: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const permissions = useAdmin((s) => s.me?.permissions);
  const role = useAdmin((s) => s.me?.role);
  const pending = useAdmin((s) => s.pending);
  const supportUnread = useSupportBadge((s) => s.unread);
  const groups = visibleNav(permissions, role);

  return (
    <nav aria-label={t('console.nav.label')} className="flex flex-col gap-4">
      {groups.map(({ group, items }) => (
        <div key={group}>
          <div className={cx('mb-1.5 px-3 text-[11px] font-bold uppercase tracking-[0.08em] text-rail-text/70', compact && 'sr-only')}>{t(`console.nav.group.${group}`)}</div>
          {compact && <div aria-hidden className="mx-3 mb-1.5 h-px bg-white/10" />}
          <ul className="flex flex-col gap-0.5">
            {items.map((item) => (
              <li key={item.id}>
                <NavEntry item={item} compact={compact} badge={item.id === 'requests' && pending ? pending : item.id === 'support' && supportUnread ? supportUnread : 0} badgeKey={item.id === 'support' ? 'console.nav.supportBadge' : 'console.nav.pendingBadge'} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function NavEntry({ item, compact, badge, badgeKey, onNavigate }: { item: NavItem; compact: boolean; badge: number; badgeKey: string; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const Icon = item.icon;
  const label = t(`console.nav.${item.labelKey}`);
  const base = cx('relative flex h-11 items-center gap-3 rounded-xl px-3 text-[14.5px] font-medium', compact ? 'justify-center' : 'justify-start');

  if (item.soon) {
    return (
      <span aria-disabled="true" title={`${label} — ${t('console.nav.soon')}`} className={cx(base, 'cursor-not-allowed text-rail-text/45')}>
        <Icon className="size-5 shrink-0" aria-hidden />
        <span className={cx('min-w-0 flex-1 truncate', compact && 'sr-only')}>{label}</span>
        {!compact && <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-rail-text/80">{t('console.nav.soon')}</span>}
        {compact && <span className="sr-only">{t('console.nav.soon')}</span>}
      </span>
    );
  }

  return (
    <NavLink
      to={item.to}
      end={item.end}
      title={label}
      onClick={onNavigate}
      className={({ isActive }) => cx(base, 'transition-[background-color,color] duration-150', isActive ? 'bg-rail-active text-white' : 'text-rail-text hover:bg-rail-active/70 hover:text-white')}
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      <span className={cx('min-w-0 flex-1 truncate', compact && 'sr-only')}>{label}</span>
      {badge > 0 && (
        <span
          className={cx('grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-bold leading-5 text-on-accent tnum', compact && 'absolute end-1.5 top-1.5 !min-w-4 !px-1 !text-[10px] !leading-4')}
          aria-label={t(badgeKey, { count: badge })}
        >
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </NavLink>
  );
}

/** Breadcrumb: Console › Section › (name of the thing being viewed). */
function Breadcrumb() {
  const { t } = useTranslation();
  const loc = useLocation();
  const detail = useCrumb((s) => s.label);
  const parts = loc.pathname.replace(/^\/admin\/?/, '').split('/').filter(Boolean);
  const section = NAV_ITEMS.find((i) => i.id === (parts[0] ?? 'overview'));
  const sectionLabel = section ? t(`console.nav.${section.labelKey}`) : t('console.nav.overview');
  return (
    <nav aria-label={t('console.breadcrumb')} className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-[14px]">
        <li className="hidden shrink-0 text-ink-3 sm:block">{t('console.title')}</li>
        <li aria-hidden className="hidden text-ink-3 sm:block">
          <ChevronRight className="size-4 rtl:rotate-180" />
        </li>
        <li className={cx('min-w-0 truncate', detail ? 'text-ink-3' : 'font-semibold text-ink')} aria-current={detail ? undefined : 'page'}>
          {detail && section ? (
            <Link to={section.to} className="hover:text-ink hover:underline">
              {sectionLabel}
            </Link>
          ) : (
            sectionLabel
          )}
        </li>
        {detail && (
          <>
            <li aria-hidden className="text-ink-3">
              <ChevronRight className="size-4 rtl:rotate-180" />
            </li>
            <li className="min-w-0 truncate font-semibold text-ink" aria-current="page">
              {detail}
            </li>
          </>
        )}
      </ol>
    </nav>
  );
}

export function AdminLayout() {
  const { t, i18n } = useTranslation();
  const m = useMotionMode();
  // The drawer opens from the start side: the left in English, the right in Arabic. Gentle motion: it fades in from 12 px away instead of travelling its width.
  const rtlDir = i18n.dir() === 'rtl';
  const drawerFrom = m.gentle ? (rtlDir ? '12px' : '-12px') : rtlDir ? '100%' : '-100%';
  const me = useAdmin((s) => s.me);
  const { mode, setMode } = useTheme();
  const user = useSession((s) => s.user);
  const wideScreen = useMediaQuery('(min-width: 1024px)');
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState(false);
  const loc = useLocation();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(RAIL_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(RAIL_KEY, collapsed ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [collapsed]);
  useEffect(() => setDrawer(false), [loc.pathname]);

  // Ctrl+K (or Cmd+K) opens the quick finder from anywhere in the console.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearch(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Conversations waiting in the support inbox: a badge in the menu, "(n)" in the tab title and an optional soft sound.
  const canReply = me?.permissions.includes('support.reply') ?? false;
  const supportUnread = useSupportBadge((s) => s.unread);
  useEffect(() => (canReply ? startSupportBadgePolling() : undefined), [canReply]);

  // A new tab title so several console tabs are easy to tell apart; the support count leads it.
  useEffect(() => {
    const prev = document.title;
    document.title = titleWithBadge(`${t('console.title')} · CaseCapture`, canReply ? (supportUnread ?? 0) : 0);
    return () => {
      document.title = prev;
    };
  }, [t, canReply, supportUnread]);

  const railCompact = collapsed || !wideScreen;
  const nextMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : SunMoon;
  const name = me?.user.name ?? user?.name ?? '';
  const role = me?.role ?? user?.role ?? 'viewer';

  return (
    <div className="min-h-dvh bg-bg md:flex">
      {/* Sidebar: tablet and desktop */}
      <aside
        className={cx(
          'sticky top-0 z-[var(--z-nav)] hidden h-dvh shrink-0 flex-col bg-rail py-4 md:flex',
          'transition-[width] duration-200 ease-out',
          railCompact ? 'w-[76px] px-2.5' : 'w-[256px] px-3',
        )}
      >
        <SidebarHead compact={railCompact} />
        <div className="scroll-thin mt-5 min-h-0 flex-1 overflow-y-auto">
          <NavList compact={railCompact} />
        </div>
        <div className="mt-2 border-t border-white/10 pt-3">
          <RailLogout compact={railCompact} />
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          title={collapsed ? t('nav.expand') : t('nav.collapse')}
          className="mt-3 hidden h-10 items-center gap-3 rounded-xl px-3 text-[13.5px] font-medium text-rail-text transition-colors duration-150 hover:bg-rail-active/70 hover:text-white lg:flex"
        >
          {collapsed ? <PanelLeftOpen className="size-5 rtl:rotate-180" aria-hidden /> : <PanelLeftClose className="size-5 rtl:rotate-180" aria-hidden />}
          <span className={cx(collapsed && 'sr-only')}>{collapsed ? t('nav.expand') : t('nav.collapse')}</span>
        </button>
      </aside>

      {/* Sidebar: phone drawer */}
      <RDialog.Root open={drawer} onOpenChange={setDrawer}>
        <AnimatePresence>
          {drawer && (
            <RDialog.Portal forceMount>
              <RDialog.Overlay asChild forceMount>
                <motion.div
                  className="fixed inset-0 z-[var(--z-modal)] bg-[rgb(8_12_18/0.55)] md:hidden"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: m.d(0.16) }}
                />
              </RDialog.Overlay>
              <RDialog.Content asChild forceMount aria-label={t('console.nav.label')}>
                <motion.div
                  className="fixed inset-y-0 start-0 z-[var(--z-modal)] flex w-[288px] max-w-[86vw] flex-col bg-rail px-3 py-4 shadow-lg outline-none md:hidden"
                  initial={{ x: drawerFrom, opacity: m.gentle ? 0 : 1 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: drawerFrom, opacity: m.gentle ? 0 : 1, transition: { duration: m.d(0.14), ease: 'easeIn' } }}
                  transition={{ duration: m.d(0.22), ease: [0.2, 0.8, 0.2, 1] }}
                >
                  <RDialog.Title className="sr-only">{t('console.nav.label')}</RDialog.Title>
                  <RDialog.Description className="sr-only">{t('console.title')}</RDialog.Description>
                  <div className="flex items-center justify-between">
                    <SidebarHead compact={false} />
                    <RDialog.Close asChild>
                      <IconButton label={t('common.close')} className="text-rail-text hover:!bg-rail-active hover:!text-white">
                        <X className="size-5" />
                      </IconButton>
                    </RDialog.Close>
                  </div>
                  <div className="scroll-thin mt-5 min-h-0 flex-1 overflow-y-auto">
                    <NavList compact={false} onNavigate={() => setDrawer(false)} />
                  </div>
                  <div className="mt-2 border-t border-white/10 pt-3">
                    <RailLogout compact={false} onBeforeLogout={() => setDrawer(false)} />
                  </div>
                </motion.div>
              </RDialog.Content>
            </RDialog.Portal>
          )}
        </AnimatePresence>
      </RDialog.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        <MaintenanceBanner />
        <header className="sticky top-0 z-[var(--z-sticky)] flex h-14 items-center gap-2 border-b border-line bg-surface/90 px-3 backdrop-blur sm:px-5">
          <IconButton label={t('console.nav.open')} className="md:hidden" onClick={() => setDrawer(true)}>
            <MenuIcon className="size-5" />
          </IconButton>
          <Breadcrumb />
          <div className="ms-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSearch(true)}
              className="flex h-10 min-w-10 items-center gap-2.5 rounded-[10px] border border-line bg-surface px-3 text-[13.5px] text-ink-3 transition-colors duration-150 hover:border-line-strong hover:bg-surface-2 sm:min-w-56"
              aria-label={t('console.search.open')}
            >
              <Search className="size-4 shrink-0" aria-hidden />
              <span className="hidden flex-1 text-start sm:block">{t('console.search.short')}</span>
              <span className="hidden items-center gap-1 lg:flex">
                <Kbd>Ctrl</Kbd>
                <Kbd>K</Kbd>
              </span>
            </button>
            <span className="hidden items-center gap-1.5 sm:flex">
              <IconButton label={i18n.language === 'ar' ? 'English' : 'العربية'} onClick={() => setLang(i18n.language === 'ar' ? 'en' : 'ar')}>
                <Languages className="size-[18px]" />
              </IconButton>
              <IconButton label={t(`settings.${mode}`)} onClick={() => setMode(nextMode)}>
                <ThemeIcon className="size-[18px]" />
              </IconButton>
            </span>
            <div className="ms-1 border-s border-line ps-2 sm:ps-3">
              <AccountMenu name={name} email={me?.user.email ?? user?.email ?? ''} role={role} />
            </div>
          </div>
        </header>

        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          <div className="mx-auto w-full max-w-[1320px]">
            {canOpenPath(me?.permissions, me?.role, loc.pathname) ? (
              <Outlet />
            ) : (
              // A page the role may not use cannot be reached by typing its address: send them to the first page they can use.
              (() => {
                const first = firstAllowedPath(me?.permissions);
                return first && first !== loc.pathname ? <Navigate to={first} replace /> : <NoAccess />;
              })()
            )}
          </div>
        </main>
      </div>

      <CommandPalette open={search} onOpenChange={setSearch} permissions={me?.permissions ?? []} />
    </div>
  );
}

/**
 * The signed-in person, as a small menu: who they are, and Log out. On a phone the header has no room for the language and
 * theme buttons, so the menu offers them too.
 */
function AccountMenu({ name, email, role }: { name: string; email: string; role: string }) {
  const { t, i18n } = useTranslation();
  const { mode, setMode } = useTheme();
  const logout = useLogout();
  const smUp = useMediaQuery('(min-width: 640px)');
  const nextMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : SunMoon;
  const items: MenuItem[] = [];
  if (!smUp) {
    items.push(
      { label: i18n.language === 'ar' ? 'English' : 'العربية', icon: <Languages />, onSelect: () => setLang(i18n.language === 'ar' ? 'en' : 'ar') },
      { label: t(`settings.${mode}`), icon: <ThemeIcon />, onSelect: () => setMode(nextMode) },
    );
  }
  items.push({ label: t('account.logout'), icon: <LogOut className="rtl:-scale-x-100" />, onSelect: logout, danger: true, separatorBefore: items.length > 0 });

  return (
    <Menu
      align="end"
      header={
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[14px] font-semibold text-ink">{name}</span>
          {email && (
            <span dir="ltr" className="truncate text-start text-[12.5px] text-ink-3 rtl:text-right">
              {email}
            </span>
          )}
        </div>
      }
      trigger={
        <button
          type="button"
          aria-label={t('console.account.menu')}
          className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-[10px] px-1.5 transition-colors duration-150 hover:bg-surface-2 data-[state=open]:bg-surface-2 sm:h-10"
        >
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-bold text-accent-text">
            {initials(name)}
          </span>
          <span className="hidden min-w-0 flex-col items-start leading-tight md:flex">
            <span className="max-w-40 truncate text-[13.5px] font-semibold text-ink">{name}</span>
            <RoleBadge role={role} />
          </span>
          <ChevronDown className="hidden size-4 shrink-0 text-ink-3 md:block" aria-hidden />
        </button>
      }
      items={items}
    />
  );
}

/** "Log out" at the bottom of the console's side menu (the same look as the dentist app's rail). */
function RailLogout({ compact, onBeforeLogout }: { compact: boolean; onBeforeLogout?: () => void }) {
  const { t } = useTranslation();
  const logout = useLogout();
  const label = t('account.logout');
  return (
    <button
      type="button"
      onClick={() => {
        onBeforeLogout?.();
        logout();
      }}
      title={label}
      aria-label={compact ? label : undefined}
      className={cx(
        'flex h-11 w-full items-center gap-3 rounded-xl px-3 text-[13.5px] font-medium text-rail-text',
        'transition-[background-color,color] duration-150 hover:!bg-white/10 hover:!text-rail-danger',
        compact ? 'justify-center' : 'justify-start',
      )}
    >
      <LogOut className="size-5 shrink-0 rtl:-scale-x-100" aria-hidden />
      {!compact && <span>{label}</span>}
    </button>
  );
}

function SidebarHead({ compact }: { compact: boolean }) {
  const { t } = useTranslation();
  return (
    <div className={cx('flex h-10 min-w-0 items-center gap-2.5 px-2', compact && 'justify-center')}>
      {compact ? (
        <BrandLogo variant="mark" tone="onDark" className="h-8 w-auto" />
      ) : (
        <span className="flex min-w-0 flex-col">
          <BrandLogo variant="full" tone="onDark" className="h-6 w-auto max-w-[170px]" />
          <span className="mt-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-rail-text/70">{t('console.title')}</span>
        </span>
      )}
    </div>
  );
}

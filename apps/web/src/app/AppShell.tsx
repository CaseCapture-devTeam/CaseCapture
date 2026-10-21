import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as RDialog from '@radix-ui/react-dialog';
import { motion } from 'motion/react';
import { useMotionMode } from '@/features/motion/motion';
import { CirclePlay, Crown, FolderOpen, Home, Images, MessageSquareHeart, Languages, LogOut, Menu as MenuIcon, MessageCircle, Moon, PanelLeftClose, PanelLeftOpen, Plus, Settings, Sun, SunMoon, UserCog, X } from 'lucide-react';
import { PageHeaderSlotProvider, cx } from '@/ui/primitives';
import { SectionFold } from '@/ui/fold';
import { Menu } from '@/ui/overlays';
import { useExitPresence } from '@/ui/useExitPresence';
import { BrandLogo } from '@/ui/BrandLogo';
import { setLang } from '@/i18n';
import { useMediaQuery } from '@/lib/hooks';
import { useNewCase } from '@/features/cases/newCase';
import { SyncIndicator } from '@/features/sync/SyncIndicator';
import { NotificationBell } from '@/features/billing/NotificationBell';
import { useSession } from '@/features/auth/session';
import { useLogout } from '@/features/auth/useLogout';
import { AnnouncementsHost } from '@/features/announcements/Host';
import { MaintenanceBanner } from '@/features/appconfig/MaintenanceBanner';
import { SyncPausedBanner } from '@/features/auth/VerifyBanner';
import { SupportHost, isCaseEditorPath } from '@/features/support/SupportHost';
import { InstallRailCard } from '@/features/install/InstallRailCard';
import { openSupport, useSupport } from '@/features/support/store';
import { useTheme } from './stores';
import { useNavMenu } from './navMenu';
import { PhoneStatus } from './PhoneStatus';
import { usePortfolioStatus } from '@/features/portfolio/store';
import { useGlobalFeatures } from '@/features/appconfig/store';

function Logo({ compact }: { compact?: boolean }) {
  return compact ? (
    <BrandLogo variant="mark" tone="onDark" className="h-8 w-auto" />
  ) : (
    <BrandLogo variant="full" tone="onDark" className="h-7 w-auto max-w-[200px]" />
  );
}

/** The logo is a link home, in the rail and in the drawer. */
function HomeLogo({ compact, onNavigate }: { compact?: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation();
  return (
    <Link to="/" aria-label={t('nav.home')} title={t('nav.home')} onClick={onNavigate} className="inline-flex rounded-lg">
      <Logo compact={compact} />
    </Link>
  );
}

const NAV = [
  { to: '/', icon: Home, key: 'nav.home', end: true },
  // Also lit on /cases/templates: "My templates" is the second tab of the Cases page, not a menu line of its own.
  { to: '/cases', icon: FolderOpen, key: 'nav.cases', end: false },
  { to: '/subscription', icon: Crown, key: 'nav.plans', end: false },
  { to: '/how-it-works', icon: CirclePlay, key: 'nav.howItWorks', end: false },
] as const;

/** The menu line of Patient feedback (what patients said about their visits): right under Cases, while the owner has the patient page on. */
const FEEDBACK_NAV = { to: '/feedback', icon: MessageSquareHeart, key: 'nav.feedback', end: false } as const;

/** The menu line of the public portfolio: only for a dentist whose portfolio is open (10 finished cases) while the owner has it on. */
const PORTFOLIO_NAV = { to: '/portfolio', icon: Images, key: 'nav.portfolio', end: false } as const;

/** How long the menu stays in the page after it closed, so it can slide out (a little more than the slide itself). */
const MENU_EXIT_MS = 200;

/**
 * Whether the menu is open, as the shell sees it. The menu always starts closed when the shell mounts (after a log-in, say) and
 * is closed again when the shell goes away (a log-out from inside the menu): it never survives a sign-out. The reset runs in a
 * layout effect, so it lands before the first paint, and until it ran the shell reports "closed" even if the store still says open.
 */
function useMenuOpen(): boolean {
  const open = useNavMenu((s) => s.open);
  const [armed, setArmed] = useState(false);
  useLayoutEffect(() => {
    const { hide } = useNavMenu.getState();
    hide();
    setArmed(true);
    return hide;
  }, []);
  return armed && open;
}

export function AppShell() {
  const { t } = useTranslation();
  const loc = useLocation();
  const showNew = useNewCase((s) => s.show);
  const logout = useLogout();
  const portfolio = usePortfolioStatus().mine;
  const patientPageOn = useGlobalFeatures().patientPage !== false;
  const navItems = useMemo(() => {
    const base = patientPageOn ? [NAV[0], NAV[1], FEEDBACK_NAV, NAV[2], NAV[3]] : [...NAV];
    return portfolio?.enabled && portfolio.unlock.open ? [...base, PORTFOLIO_NAV] : base;
  }, [portfolio, patientPageOn]);
  const inEditor = isCaseEditorPath(loc.pathname);
  // What every page header shows at the end of its title row on a phone (nothing inside a case: its top bar has its own sync icon).
  const pageSlot = useMemo(() => (inEditor ? null : <PhoneStatus />), [inEditor]);
  const isLg = useMediaQuery('(min-width: 1024px)');
  const menuOpen = useMenuOpen();
  const showMenu = useNavMenu((s) => s.show);
  const hideMenu = useNavMenu((s) => s.hide);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('cc.rail') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('cc.rail', collapsed ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [collapsed]);

  // Going to another page always closes the menu.
  useEffect(() => {
    hideMenu();
  }, [loc.pathname, hideMenu]);

  // On wide screens outside a case the rail itself grows and pushes the page. On tablets, and inside a case (where the
  // page needs every pixel), the rail stays slim and the expanded menu opens as a panel over the page instead.
  const pushMode = isLg && !inEditor;
  const compact = !pushMode || collapsed;
  const toggleExpanded = pushMode ? () => setCollapsed((c) => !c) : () => showMenu('start');
  const expanded = pushMode ? !collapsed : menuOpen;

  return (
    <div className="min-h-dvh md:flex">
      {/* Side rail — tablet & desktop */}
      <aside
        className={cx(
          'scroll-thin sticky top-0 z-[var(--z-nav)] hidden h-dvh shrink-0 flex-col overflow-y-auto overscroll-contain bg-rail px-3 py-4 md:flex',
          'transition-[width] duration-200 ease-out',
          compact ? 'w-[76px]' : 'w-[248px]',
        )}
      >
        <RailBody
          compact={compact}
          navItems={navItems}
          onNewCase={showNew}
          onLogout={logout}
          toggle={{
            label: pushMode && !collapsed ? t('nav.collapse') : t('nav.expand'),
            expanded,
            popup: !pushMode,
            onClick: toggleExpanded,
            icon: !pushMode || collapsed ? 'open' : 'close',
          }}
        />
      </aside>

      {/* Phones in the installed app: the page starts below the notch / status bar, and what scrolls under it is covered. Outside a
          case only: the case editor's own top bar carries the safe-area padding itself, so the inset is never counted twice. */}
      {!inEditor && <div aria-hidden data-testid="safe-top-cover" className="fixed inset-x-0 top-0 z-[var(--z-sticky)] h-[env(safe-area-inset-top)] bg-bg/90 backdrop-blur md:hidden" />}
      <main
        className={cx(
          'min-w-0 flex-1',
          // The room for the phone tab bar is only reserved where that bar is shown. The case editor is a full-height box with its own
          // bottom bar, so the extra 72px made the whole page taller than the screen (the page slid up, with an empty band underneath).
          !inEditor && 'pb-[calc(72px+env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)] md:pb-0 md:pt-0',
        )}
      >
        <MaintenanceBanner />
        <SyncPausedBanner />
        {/* The owner's banners and pop-ups (never inside the case editor). */}
        <AnnouncementsHost />
        {/* Phones have no rail, so no bar of its own either: the sync + bell cluster sits at the end of the first row of every page
            (the Home box, or the page header's title row through this slot). The case editor shows its own sync icon in its top bar. */}
        <PageHeaderSlotProvider value={pageSlot}>
          <Outlet />
        </PageHeaderSlotProvider>
      </main>

      {/* Bottom tab bar — phones */}
      {!inEditor && (
        <nav className="safe-bottom fixed inset-x-0 bottom-0 z-[var(--z-nav)] border-t border-line bg-surface/95 backdrop-blur md:hidden" aria-label={t('nav.main')}>
          <div className="grid h-16 grid-cols-5 items-center">
            <Tab to="/" end icon={<Home className="size-[22px]" />} label={t('nav.home')} />
            <Tab to="/settings" icon={<Settings className="size-[22px]" />} label={t('nav.settings')} />
            <button type="button" onClick={showNew} aria-label={t('nav.newCase')} className="flex h-full flex-col items-center justify-center gap-0.5 text-xs font-semibold text-accent-text">
              <span className="grid size-9 place-items-center rounded-xl bg-accent text-on-accent shadow-sm">
                <Plus className="size-5" />
              </span>
            </button>
            <Tab to="/cases" icon={<FolderOpen className="size-[22px]" />} label={t('nav.cases')} />
            <button
              type="button"
              onClick={() => showMenu('end')}
              aria-haspopup="dialog"
              aria-expanded={menuOpen}
              className="flex h-full flex-col items-center justify-center gap-0.5 text-xs font-semibold text-ink-3 transition-colors duration-150 hover:text-ink"
            >
              <MenuIcon className="size-[22px]" />
              {t('nav.menu')}
            </button>
          </div>
        </nav>
      )}

      <MenuPanel open={menuOpen} navItems={navItems} onNewCase={showNew} onLogout={logout} />
      {/* The support bubble; inside a case on a phone it gives way to the page (the menu still has a Support entry). */}
      <SupportHost />
    </div>
  );
}

type NavItem = { to: string; icon: typeof Home; key: string; end: boolean };

/** Everything the rail and the menu panel share: logo, new case, pages, sync, support, notifications and the account group. */
function RailBody({
  compact,
  navItems,
  onNewCase,
  onNavigate,
  onLogout,
  toggle,
}: {
  compact: boolean;
  navItems: readonly NavItem[];
  onNewCase: () => void;
  /** Called after a page or action was chosen (the panel closes itself). */
  onNavigate?: () => void;
  /** Opens the log-out dialog (kept by the shell so it survives the drawer closing). */
  onLogout: () => void;
  toggle?: { label: string; expanded: boolean; /** True when it opens the panel over the page instead of growing the rail. */ popup: boolean; onClick: () => void; icon: 'open' | 'close' };
}) {
  const { t, i18n } = useTranslation();
  const user = useSession((s) => s.user);
  const { mode, setMode } = useTheme();
  const navigate = useNavigate();
  const nextMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : SunMoon;
  const flip = (fn: () => void) => () => {
    fn();
    onNavigate?.();
  };
  // "Account & settings" keeps the look, the language and the settings page together, at the end of the list.
  // Closed until the dentist opens it (the choice is remembered under `cc.rail.account`, by the shared fold), so the menu stays short.
  const modeLabel = t('nav.mode', { mode: t(`settings.${mode}`) });
  const langLabel = t('nav.language', { lang: i18n.language === 'ar' ? 'العربية' : 'English' });
  const switchLang = flip(() => setLang(i18n.language === 'ar' ? 'en' : 'ar'));

  return (
    <>
      <div className={cx('flex h-10 items-center px-2', !compact && 'px-2.5')}>
        <HomeLogo compact={compact} onNavigate={onNavigate} />
      </div>

      <button
        type="button"
        onClick={flip(onNewCase)}
        title={t('nav.newCase')}
        className={cx(
          'mt-6 flex h-11 items-center justify-center gap-2 rounded-xl bg-accent font-semibold text-on-accent',
          'transition-[background-color,transform] duration-150 hover:bg-accent-hover active:translate-y-px',
        )}
      >
        <Plus className="size-5" />
        {!compact && <span>{t('nav.newCase')}</span>}
      </button>

      <nav className="mt-5 flex flex-col gap-1" aria-label={t('nav.main')}>
        {navItems.map(({ to, icon: Icon, key, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            title={t(key)}
            onClick={onNavigate}
            className={({ isActive }) =>
              cx(
                'flex h-11 items-center gap-3 rounded-xl px-3 text-[14.5px] font-medium',
                'transition-[background-color,color] duration-150',
                compact ? 'justify-center' : 'justify-start',
                isActive ? 'bg-rail-active text-white' : 'text-rail-text hover:bg-rail-active/70 hover:text-white',
              )
            }
          >
            <Icon className="size-5 shrink-0" />
            {!compact && <span>{t(key)}</span>}
          </NavLink>
        ))}
      </nav>

      <div className="mt-auto flex flex-col gap-1 pt-4">
        <div className={cx('mb-1 flex px-1', compact ? 'justify-center' : 'justify-start')}>
          <SyncIndicator tone="rail" side="top" iconOnly={compact} />
        </div>
        <SupportRailButton compact={compact} onNavigate={onNavigate} />
        <NotificationBell variant="rail" compact={compact} />
        {compact ? (
          // Slim rail: one icon that opens the three choices as a small menu.
          <Menu
            align="start"
            trigger={
              <button
                type="button"
                title={t('nav.account')}
                aria-label={t('nav.account')}
                className="flex h-11 items-center justify-center rounded-xl px-3 text-rail-text transition-[background-color,color] duration-150 hover:bg-rail-active/70 hover:text-white"
              >
                <UserCog className="size-5" />
              </button>
            }
            items={[
              { label: modeLabel, icon: <ThemeIcon />, onSelect: () => setMode(nextMode) },
              { label: langLabel, icon: <Languages />, onSelect: switchLang },
              { label: t('nav.settings'), icon: <Settings />, onSelect: () => navigate('/settings') },
            ]}
          />
        ) : (
          <SectionFold
            variant="plain"
            level="none"
            rememberKey="cc.rail.account"
            icon={<UserCog className="size-5 shrink-0" aria-hidden />}
            title={t('nav.account')}
            titleClassName="truncate text-[13.5px] font-medium"
            buttonClassName="rounded-xl px-3 text-rail-text transition-[background-color,color] duration-150 hover:bg-rail-active/70 hover:text-white"
            chevronClassName="text-rail-text"
            bodyClassName="ms-5 mt-1 flex flex-col gap-1 border-s border-white/10 ps-2"
            data={{ root: { 'data-testid': 'rail-account' } }}
          >
            {(
              <>
                <RailButton compact={false} icon={<ThemeIcon className="size-[18px]" />} label={modeLabel} onClick={() => setMode(nextMode)} />
                <RailButton compact={false} icon={<Languages className="size-[18px]" />} label={langLabel} onClick={switchLang} />
                <NavLink
                  to="/settings"
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cx(
                      'flex h-11 items-center gap-3 rounded-xl px-3 text-[13.5px] font-medium transition-[background-color,color] duration-150',
                      isActive ?'bg-rail-active text-white' : 'text-rail-text hover:bg-rail-active/70 hover:text-white',
                    )
                  }
                >
                  <Settings className="size-[18px] shrink-0" />
                  <span>{t('nav.settings')}</span>
                </NavLink>
              </>
            )}
          </SectionFold>
        )}
        <div className="mt-2 flex flex-col gap-1 border-t border-white/10 pt-3">
          <InstallRailCard compact={compact} />
          {user && <AccountRow name={user.name} email={user.email} compact={compact} onNavigate={onNavigate} />}
          <RailButton
            compact={compact}
            icon={<LogOut className="size-5 rtl:-scale-x-100" />}
            label={t('account.logout')}
            onClick={onLogout}
            className="hover:!bg-white/10 hover:!text-rail-danger"
          />
        </div>
        {/* Collapse stays the very last item, apart from Log out, so reaching for it never signs anyone out by mistake. */}
        {toggle && (
          <div className="mt-2 border-t border-white/10 pt-2">
            <RailButton
              compact={compact}
              icon={toggle.icon === 'open' ? <PanelLeftOpen className="size-5 rtl:rotate-180" /> : <PanelLeftClose className="size-5 rtl:rotate-180" />}
              label={toggle.label}
              onClick={toggle.onClick}
              aria-expanded={toggle.expanded}
              aria-haspopup={toggle.popup ? 'dialog' : undefined}
            />
          </div>
        )}
      </div>
    </>
  );
}

/**
 * The expanded menu as a panel over the page: the drawer on phones, and on tablets / inside a case the expanded rail.
 * It reuses the rail's items. Esc or a tap outside closes it, focus stays inside while it is open and returns afterwards,
 * and it slides in from the start side (left in English, right in Arabic).
 */
function MenuPanel({ open, navItems, onNewCase, onLogout }: { open: boolean; navItems: readonly NavItem[]; onNewCase: () => void; onLogout: () => void }) {
  const { t, i18n } = useTranslation();
  const side = useNavMenu((s) => s.side);
  const setOpen = useNavMenu((s) => s.set);
  const m = useMotionMode();
  const rtl = i18n.dir() === 'rtl';
  // The start side is the left in English and the right in Arabic; the end side is the opposite one.
  const fromRight = (side === 'start') === rtl;
  // Gentle motion: the menu does not travel its whole width, it fades in from 12 px away.
  const from = m.gentle ? (fromRight ? '12px' : '-12px') : fromRight ? '100%' : '-100%';
  // In the page while open and for a moment after it closed (the slide-out), then gone: a timer decides, not the animation
  // library, so a closed menu can never stay on screen (see useExitPresence). The animation only follows `open`.
  const shown = useExitPresence(open, m.ms(MENU_EXIT_MS));

  return (
    <RDialog.Root open={open} onOpenChange={setOpen}>
      {shown && (
        <RDialog.Portal forceMount>
          <RDialog.Overlay asChild forceMount>
            <motion.div
              className={cx('fixed inset-0 z-[var(--z-drawer)] bg-[rgb(8_12_18/0.55)]', !open && 'pointer-events-none')}
              initial={{ opacity: 0 }}
              animate={{ opacity: open ? 1 : 0 }}
              transition={{ duration: m.d(0.16) }}
            />
          </RDialog.Overlay>
          <RDialog.Content asChild forceMount aria-describedby={undefined}>
            <motion.aside
              data-side={side}
              className={cx(
                'fixed inset-y-0 z-[var(--z-drawer)] flex w-[min(288px,86vw)] flex-col bg-rail px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] shadow-lg outline-none',
                side === 'end' ? 'end-0' : 'start-0',
                !open && 'pointer-events-none',
              )}
              initial={{ x: from, opacity: m.gentle ? 0 : 1 }}
              animate={{ x: open ? 0 : from, opacity: m.gentle && !open ? 0 : 1 }}
              transition={open ? { duration: m.d(0.22), ease: [0.2, 0.8, 0.2, 1] } : { duration: m.d(0.14), ease: 'easeIn' }}
            >
              <RDialog.Title className="sr-only">{t('nav.menu')}</RDialog.Title>
              <RDialog.Close asChild>
                <button
                  type="button"
                  aria-label={t('common.close')}
                  title={t('common.close')}
                  className={cx(
                    'absolute top-[max(0.75rem,env(safe-area-inset-top))] grid size-11 place-items-center rounded-xl text-rail-text transition-colors duration-150 hover:bg-rail-active/70 hover:text-white',
                    side === 'end' ? 'start-2' : 'end-2',
                  )}
                >
                  <X className="size-5" />
                </button>
              </RDialog.Close>
              <div className="scroll-thin flex min-h-0 flex-1 flex-col overflow-y-auto">
                <RailBody
                  compact={false}
                  navItems={navItems}
                  onNewCase={onNewCase}
                  onNavigate={() => setOpen(false)}
                  onLogout={onLogout}
                />
              </div>
            </motion.aside>
          </RDialog.Content>
        </RDialog.Portal>
      )}
    </RDialog.Root>
  );
}

/** Who is signed in: an avatar initial with name and email (avatar only, with a tooltip, in the slim rail). Links to Settings. */
function AccountRow({ name, email, compact, onNavigate }: { name: string; email: string; compact: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const shown = name.trim() || email;
  const label = `${t('nav.settings')}: ${shown}${name.trim() ? ` (${email})` : ''}`;
  return (
    <Link
      to="/settings"
      onClick={onNavigate}
      title={label}
      aria-label={compact ? label : undefined}
      className={cx(
        'flex min-h-11 items-center gap-3 rounded-xl px-2 py-1.5 transition-[background-color] duration-150 hover:bg-rail-active/70',
        compact ? 'justify-center' : 'justify-start',
      )}
    >
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-[13px] font-bold text-on-accent">
        {shown.charAt(0).toUpperCase()}
      </span>
      {!compact && (
        <span className="min-w-0">
          {name.trim() && <span className="block truncate text-[13.5px] font-semibold text-white">{name}</span>}
          <span className="block truncate text-[12px] text-rail-text">{email}</span>
        </span>
      )}
    </Link>
  );
}

/** "Support" in the rail and in the menu drawer: opens the chat panel (with an unread dot). */
function SupportRailButton({ compact, onNavigate }: { compact: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const unread = useSupport((s) => s.unread);
  const enabled = useSupport((s) => s.enabled);
  if (!enabled) return null;
  const label = unread > 0 ? t('support.openUnread', { count: unread }) : t('support.menu');
  return (
    <RailButton
      compact={compact}
      icon={
        <span className="relative">
          <MessageCircle className="size-5" />
          {unread > 0 && <span aria-hidden className="absolute -end-1 -top-1 size-2.5 rounded-full bg-danger ring-2 ring-rail" />}
        </span>
      }
      label={t('support.menu')}
      aria-label={label}
      onClick={() => {
        onNavigate?.();
        openSupport();
      }}
    />
  );
}

function RailButton({
  compact,
  icon,
  label,
  onClick,
  className,
  ...aria
}: { compact: boolean; icon: React.ReactNode; label: string; onClick: () => void; className?: string } & React.AriaAttributes) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={compact ? label : undefined}
      {...aria}
      className={cx(
        'flex h-11 items-center gap-3 rounded-xl px-3 text-[13.5px] font-medium text-rail-text',
        'transition-[background-color,color] duration-150 hover:bg-rail-active/70 hover:text-white',
        compact ? 'justify-center' : 'justify-start',
        className,
      )}
    >
      {icon}
      {!compact && <span>{label}</span>}
    </button>
  );
}

function Tab({ to, icon, label, end }: { to: string; icon: React.ReactNode; label: string; end?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cx('flex h-full flex-col items-center justify-center gap-0.5 text-xs font-semibold transition-colors duration-150', isActive ? 'text-accent-text' : 'text-ink-3')
      }
    >
      {icon}
      {label}
    </NavLink>
  );
}

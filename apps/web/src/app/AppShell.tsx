import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Crown, FolderOpen, Home, Languages, Moon, PanelLeftClose, PanelLeftOpen, Plus, Settings, ShieldCheck, Sun, SunMoon } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { BrandLogo } from '@/ui/BrandLogo';
import { setLang } from '@/i18n';
import { useNewCase } from '@/features/cases/newCase';
import { SyncIndicator } from '@/features/sync/SyncIndicator';
import { NotificationBell } from '@/features/billing/NotificationBell';
import { isStaff } from '@casecapture/shared';
import { useSession } from '@/features/auth/session';
import { MaintenanceBanner } from '@/features/appconfig/MaintenanceBanner';
import { SyncPausedBanner } from '@/features/auth/VerifyBanner';
import { useTheme } from './stores';

function Logo({ compact }: { compact?: boolean }) {
  return compact ? (
    <BrandLogo variant="mark" tone="onDark" className="h-8 w-auto" />
  ) : (
    <BrandLogo variant="full" tone="onDark" className="h-7 w-auto max-w-[200px]" />
  );
}

const NAV = [
  { to: '/', icon: Home, key: 'nav.home', end: true },
  { to: '/cases', icon: FolderOpen, key: 'nav.cases', end: false },
  { to: '/subscription', icon: Crown, key: 'nav.plans', end: false },
  { to: '/settings', icon: Settings, key: 'nav.settings', end: false },
] as const;

/** Shown to every staff role (owner, manager, payments, …). The server checks the role and permissions on every call as well. */
const ADMIN_NAV = { to: '/admin', icon: ShieldCheck, key: 'nav.admin', end: false } as const;

export function AppShell() {
  const { t, i18n } = useTranslation();
  const loc = useLocation();
  const showNew = useNewCase((s) => s.show);
  const { mode, setMode } = useTheme();
  const isAdmin = useSession((s) => (s.user ? isStaff(s.user.role) : false));
  const navItems = isAdmin ? [...NAV, ADMIN_NAV] : NAV;
  const inEditor = /^\/cases\/[^/]+/.test(loc.pathname);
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
  const compact = collapsed || inEditor;
  const nextMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : SunMoon;

  return (
    <div className="min-h-dvh md:flex">
      {/* Side rail — tablet & desktop */}
      <aside
        className={cx(
          'sticky top-0 z-[var(--z-nav)] hidden h-dvh shrink-0 flex-col bg-rail px-3 py-4 md:flex',
          'transition-[width] duration-200 ease-out',
          compact ? 'w-[76px]' : 'w-[76px] lg:w-[248px]',
        )}
      >
        <div className={cx('flex h-10 items-center px-2', !compact && 'lg:px-2.5')}>
          <span className={cx(!compact && 'lg:hidden')}>
            <Logo compact />
          </span>
          {!compact && (
            <span className="hidden lg:block">
              <Logo />
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={showNew}
          title={t('nav.newCase')}
          className={cx(
            'mt-6 flex h-11 items-center justify-center gap-2 rounded-xl bg-accent font-semibold text-on-accent',
            'transition-[background-color,transform] duration-150 hover:bg-accent-hover active:translate-y-px',
          )}
        >
          <Plus className="size-5" />
          <span className={cx('hidden', !compact && 'lg:inline')}>{t('nav.newCase')}</span>
        </button>

        <nav className="mt-5 flex flex-col gap-1">
          {navItems.map(({ to, icon: Icon, key, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              title={t(key)}
              className={({ isActive }) =>
                cx(
                  'flex h-11 items-center gap-3 rounded-xl px-3 text-[14.5px] font-medium',
                  'transition-[background-color,color] duration-150',
                  compact ? 'justify-center' : 'justify-center lg:justify-start',
                  isActive ? 'bg-rail-active text-white' : 'text-rail-text hover:bg-rail-active/70 hover:text-white',
                )
              }
            >
              <Icon className="size-5 shrink-0" />
              <span className={cx('hidden', !compact && 'lg:inline')}>{t(key)}</span>
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto flex flex-col gap-1">
          <div className={cx('mb-1 flex px-1', compact ? 'justify-center' : 'justify-center lg:justify-start')}>
            <SyncIndicator tone="rail" side="top" iconOnly className={cx(!compact && 'lg:hidden')} />
            {!compact && <SyncIndicator tone="rail" side="top" className="max-lg:hidden" />}
          </div>
          <NotificationBell variant="rail" compact={compact} />
          <RailButton compact={compact} icon={<Languages className="size-5" />} label={i18n.language === 'ar' ? 'English' : 'العربية'} onClick={() => setLang(i18n.language === 'ar' ? 'en' : 'ar')} />
          <RailButton compact={compact} icon={<ThemeIcon className="size-5" />} label={t(`settings.${mode}`)} onClick={() => setMode(nextMode)} />
          {!inEditor && (
            <RailButton
              compact={compact}
              className="hidden lg:flex"
              icon={collapsed ? <PanelLeftOpen className="size-5 rtl:rotate-180" /> : <PanelLeftClose className="size-5 rtl:rotate-180" />}
              label={collapsed ? t('nav.expand') : t('nav.collapse')}
              onClick={() => setCollapsed((c) => !c)}
            />
          )}
        </div>
      </aside>

      <main className="min-w-0 flex-1 pb-[calc(72px+env(safe-area-inset-bottom))] md:pb-0">
        <MaintenanceBanner />
        <SyncPausedBanner />
        {/* Phones have no rail, so the sync status sits on top of the page (the editor shows its own in its top bar). */}
        {!inEditor && (
          <div className="flex items-center justify-end gap-2 px-4 pt-1 md:hidden">
            <SyncIndicator />
            <NotificationBell />
          </div>
        )}
        <Outlet />
      </main>

      {/* Bottom tab bar — phones */}
      {!inEditor && (
        <nav className="safe-bottom fixed inset-x-0 bottom-0 z-[var(--z-nav)] border-t border-line bg-surface/95 backdrop-blur md:hidden">
          <div className="grid h-16 grid-cols-4 items-center">
            <Tab to="/" end icon={<Home className="size-[22px]" />} label={t('nav.home')} />
            <Tab to="/cases" icon={<FolderOpen className="size-[22px]" />} label={t('nav.cases')} />
            <button type="button" onClick={showNew} className="flex flex-col items-center gap-0.5 text-[11px] font-semibold text-accent-text">
              <span className="grid size-9 place-items-center rounded-xl bg-accent text-on-accent shadow-sm">
                <Plus className="size-5" />
              </span>
            </button>
            <Tab to="/settings" icon={<Settings className="size-[22px]" />} label={t('nav.settings')} />
          </div>
        </nav>
      )}
    </div>
  );
}

function RailButton({ compact, icon, label, onClick, className }: { compact: boolean; icon: React.ReactNode; label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      className={cx(
        'flex h-10 items-center gap-3 rounded-xl px-3 text-[13.5px] font-medium text-rail-text',
        'transition-[background-color,color] duration-150 hover:bg-rail-active/70 hover:text-white',
        compact ? 'justify-center' : 'justify-center lg:justify-start',
        className,
      )}
    >
      {icon}
      <span className={cx('hidden', !compact && 'lg:inline')}>{label}</span>
    </button>
  );
}

function Tab({ to, icon, label, end }: { to: string; icon: React.ReactNode; label: string; end?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cx('flex flex-col items-center gap-0.5 text-[11px] font-semibold transition-colors duration-150', isActive ? 'text-accent-text' : 'text-ink-3')
      }
    >
      {icon}
      {label}
    </NavLink>
  );
}

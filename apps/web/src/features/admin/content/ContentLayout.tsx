import { useCallback, useEffect } from 'react';
import { NavLink, Outlet, useMatch } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { History as HistoryIcon, LayoutGrid, Palette, SlidersHorizontal, Smile } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { can, useAdmin } from '../access';
import { ErrorState, LoadingBlock, NoAccess } from '../ui/States';
import { CONTENT_BASE, TOOTH_CHART_PATH } from './paths';
import { ContentHeader } from './ContentHeader';
import { isUnsaved, useEditor } from './editorStore';
import { ProblemsPanel } from './ProblemsPanel';

const TABS = [
  { to: CONTENT_BASE, key: 'specialties', icon: LayoutGrid, end: true },
  { to: `${CONTENT_BASE}/access`, key: 'access', icon: Palette, end: false },
  { to: `${CONTENT_BASE}/defaults`, key: 'defaults', icon: SlidersHorizontal, end: false },
  { to: TOOTH_CHART_PATH, key: 'toothChart', icon: Smile, end: false },
  { to: `${CONTENT_BASE}/history`, key: 'history', icon: HistoryIcon, end: false },
] as const;

const PROBLEMS_ID = 'content-problems';

/**
 * `/admin/content/*`: the frame around every Content screen. It loads the draft once into the editor store (so moving
 * between screens never loses an edit), shows the status header and the problems list, and warns before the page is
 * closed while something is not saved yet.
 */
export default function ContentLayout() {
  const { t } = useTranslation();
  const permissions = useAdmin((s) => s.me?.permissions);
  const allowed = can(permissions, 'content.edit');
  const status = useEditor((s) => s.status);
  const loadError = useEditor((s) => s.loadError);
  const load = useEditor((s) => s.load);
  const doc = useEditor((s) => s.doc);
  const issues = useEditor((s) => s.issues);
  const unsaved = useEditor(isUnsaved);
  const inEditor = !!useMatch(`${CONTENT_BASE}/specialties/*`);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  // Closing or reloading the tab with edits that are not on the server yet.
  useEffect(() => {
    if (!unsaved) return;
    const onLeave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [unsaved]);

  const showProblems = useCallback(() => {
    window.setTimeout(() => document.getElementById(PROBLEMS_ID)?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }), 30);
  }, []);

  if (!allowed) return <NoAccess />;
  if (status === 'error') return <ErrorState error={loadError} onRetry={() => void load(true)} />;
  if (status !== 'ready' || !doc) return <LoadingBlock rows={3} />;

  return (
    <div className="flex flex-col gap-5">
      <ContentHeader onShowProblems={showProblems} />

      <ProblemsPanel id={PROBLEMS_ID} issues={issues} doc={doc} />

      {!inEditor && (
        <nav aria-label={t('console.content.title')} className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
          {TABS.map(({ to, key, icon: Icon, end }) => (
            <NavLink
              key={key}
              to={to}
              end={end}
              className={({ isActive }) =>
                cx(
                  'inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-[14.5px] font-semibold transition-colors duration-150',
                  isActive ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-2 hover:text-ink',
                )
              }
            >
              <Icon className="size-4" aria-hidden />
              {t(`console.content.nav.${key}`)}
            </NavLink>
          ))}
        </nav>
      )}

      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  );
}

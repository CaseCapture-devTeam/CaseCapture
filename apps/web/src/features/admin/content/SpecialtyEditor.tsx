import { useCallback, useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Camera, Eye, FileText, ListChecks, ListTree, Pencil, Puzzle, Stethoscope, Tags, TriangleAlert, type LucideIcon } from 'lucide-react';
import { Badge, Card, EmptyState, cx } from '@/ui/primitives';
import { useSetCrumb } from '../crumb';
import { isLastEnabled } from './docOps';
import { useEditor } from './editorStore';
import { CONTENT_BASE, SPECIALTY_TABS, isSpecialtyTab, issueMap, issuesByTab, specialtyRoute, type SpecialtyTab } from './paths';
import { PhotosTab } from './PhotosTab';
import { PreviewTab } from './PreviewTab';
import { BasicsTab, CaseTypesTab, FindingsTab, PlanTab, ProblemTab, StepsTab, WidgetsTab, type TabProps } from './SpecialtyTabs';
import { IconTile, LinkButton, useFocusFromLink } from './ui';

const TAB_ICONS: Record<SpecialtyTab, LucideIcon> = {
  basics: Pencil,
  problem: ListChecks,
  steps: ListTree,
  plan: FileText,
  findings: Stethoscope,
  caseTypes: Tags,
  photos: Camera,
  widgets: Puzzle,
  preview: Eye,
};

/** `/admin/content/specialties/:id` - everything about one specialty, in tabs. */
export default function SpecialtyEditor() {
  const { t, i18n } = useTranslation();
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const raw = params.get('tab');
  const tab: SpecialtyTab = isSpecialtyTab(raw) ? raw : 'basics';

  const doc = useEditor((s) => s.doc);
  const issues = useEditor((s) => s.issues);
  const editSpecialty = useEditor((s) => s.editSpecialty);
  const sp = doc?.specialties.items[id];

  const map = useMemo(() => issueMap(issues), [issues]);
  const byTab = useMemo(() => issuesByTab(issues, id), [issues, id]);
  const update = useCallback((fn: Parameters<typeof editSpecialty>[1]) => editSpecialty(id, fn), [editSpecialty, id]);

  const name = sp ? (i18n.language === 'ar' ? sp.name.ar : sp.name.en) || sp.name.en : null;
  useSetCrumb(name);
  useFocusFromLink(tab);

  if (!sp || !doc) {
    return (
      <Card>
        <EmptyState
          icon={<TriangleAlert className="size-6" aria-hidden />}
          title={t('console.content.editor.notFound')}
          body={t('console.content.editor.notFoundBody')}
          action={
            <LinkButton to={CONTENT_BASE} variant="primary">
              {t('console.content.editor.back')}
            </LinkButton>
          }
        />
      </Card>
    );
  }

  const props: TabProps = { sp, base: `specialties.items.${id}`, issues: map, update, lastEnabled: isLastEnabled(doc, id) };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link to={CONTENT_BASE} className="inline-flex min-h-11 items-center gap-1.5 text-[13.5px] font-semibold text-ink-3 hover:text-ink">
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
          {t('console.content.editor.back')}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <IconTile icon={sp.icon} id={sp.id} size="lg" />
          <div className="min-w-0">
            <h2 className="truncate text-[22px] font-bold leading-tight tracking-[-0.015em] text-ink">{name}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <Badge tone={sp.enabled ? 'ok' : 'neutral'}>{sp.enabled ? t('console.content.enabled') : t('console.content.disabled')}</Badge>
              <Badge tone={sp.builtIn ? 'neutral' : 'accent'}>{sp.builtIn ? t('console.content.builtIn') : t('console.content.custom')}</Badge>
            </div>
          </div>
        </div>
      </div>

      <nav aria-label={t('console.content.editor.tabs')} className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {SPECIALTY_TABS.map((k) => {
          const Icon = TAB_ICONS[k];
          const n = byTab[k] ?? 0;
          const on = k === tab;
          return (
            <Link
              key={k}
              to={specialtyRoute(id, k)}
              replace
              aria-current={on ? 'page' : undefined}
              className={cx(
                'inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-3.5 text-[14px] font-semibold transition-colors duration-150',
                on ? 'bg-accent-soft text-accent-text' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
              )}
            >
              <Icon className="size-4" aria-hidden />
              {t(`console.content.tabs.${k}`)}
              {n > 0 && (
                <span className="grid min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-bold leading-5 text-white tnum" aria-label={t('console.content.problemsCount', { count: n })}>
                  {n}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div key={`${id}-${tab}`} className="animate-[tab-in_180ms_ease-out] motion-reduce:animate-none">
        {tab === 'basics' && <BasicsTab {...props} />}
        {tab === 'problem' && <ProblemTab {...props} />}
        {tab === 'steps' && <StepsTab {...props} />}
        {tab === 'plan' && <PlanTab {...props} />}
        {tab === 'findings' && <FindingsTab {...props} />}
        {tab === 'caseTypes' && <CaseTypesTab {...props} />}
        {tab === 'photos' && <PhotosTab {...props} />}
        {tab === 'widgets' && <WidgetsTab {...props} />}
        {tab === 'preview' && <PreviewTab sp={sp} />}
      </div>
    </div>
  );
}

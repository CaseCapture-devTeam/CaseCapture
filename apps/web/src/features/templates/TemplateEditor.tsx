import { Suspense, lazy, useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, ArrowLeft, Camera, Check, Eye, EyeOff, FileText, ListChecks, ListTree, Redo2, Smile, Stethoscope, Tags, Trash2, TriangleAlert, Undo2, type LucideIcon } from 'lucide-react';
import { Badge, Button, Card, EmptyState, IconButton, cx } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { useContent } from '@/features/content/store';
import { useSpecialties } from '@/app/stores';
import { LoadingBlock, Callout } from '@/features/admin/ui/States';
import { CaseTypesTab, FindingsTab, PlanTab, ProblemTab, StepsTab } from '@/features/admin/content/SpecialtyTabs';
import { PhotosTab } from '@/features/admin/content/PhotosTab';
import { issuesByTab } from '@/features/admin/content/paths';
import { hasNativeUndo } from '@/features/cases/editor/keys';
import { OwnIdentity } from './OwnIdentity';
import { RemovedNotice } from './RemovedNotice';
import { UpdateBanner } from './UpdateBanner';
import { addNewItemsToMine, keepMine, standardUpdateFor } from './repo';
import { useTemplateSession } from './session';
import { useTemplateDraftAdapter } from './useTemplateAdapter';
import { loadPhotoUsage, loadUsage, removedCaseTypes, removedCategories, removedColumns, removedPlanRows, type TemplateUsage } from './usage';

export const TEMPLATE_TABS = ['problem', 'steps', 'plan', 'findings', 'caseTypes', 'photos', 'clinical', 'toothChart'] as const;
export type TemplateTab = (typeof TEMPLATE_TABS)[number];
export const isTemplateTab = (v: unknown): v is TemplateTab => typeof v === 'string' && (TEMPLATE_TABS as readonly string[]).includes(v);

const ClinicalTab = lazy(() => import('./ClinicalTab').then((m) => ({ default: m.ClinicalTab })));
/** The dentist's own tooth-chart options: its own lazy chunk (it carries the built-in option tree), saved by itself, not through this editor's draft. */
const ToothOptionsTab = lazy(() => import('./ToothOptionsTab').then((m) => ({ default: m.ToothOptionsTab })));

const TAB_ICONS: Record<TemplateTab, LucideIcon> = { problem: ListChecks, steps: ListTree, plan: FileText, findings: Stethoscope, caseTypes: Tags, photos: Camera, clinical: Activity, toothChart: Smile };

/**
 * The editor of ONE specialty template. The tabs are the very same components the Owner Console uses (problem list, steps,
 * plan, findings, case types, photos); they talk to this screen only through the draft adapter.
 */
export default function TemplateEditor({
  id,
  tab,
  onTab,
  onDone,
  onReset,
  onDelete,
  onHide,
}: {
  id: string;
  tab: TemplateTab;
  onTab: (t: TemplateTab) => void;
  onDone: () => void;
  onReset: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onHide: (id: string, hidden: boolean) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const status = useTemplateSession((s) => s.status);
  const std = useTemplateSession((s) => s.std);
  const own = useTemplateSession((s) => s.own);
  const draft = useTemplateSession((s) => s.draft);
  const issues = useTemplateSession((s) => s.issues);
  const clinicalIssues = useTemplateSession((s) => s.clinicalIssues);
  const save = useTemplateSession((s) => s.save);
  const names = useTemplateSession((s) => s.names);
  const canUndo = useTemplateSession((s) => s.past.length > 0);
  const canRedo = useTemplateSession((s) => s.future.length > 0);
  const adapter = useTemplateDraftAdapter();
  const doc = useContent((s) => s.doc);
  const custom = useSpecialties((s) => s.custom);
  const [usage, setUsage] = useState<TemplateUsage | null>(null);
  const [photoUsage, setPhotoUsage] = useState<Record<string, number> | null>(null);

  // One editing session per open screen: it saves what is pending when the screen closes.
  useEffect(() => {
    void useTemplateSession.getState().open(id);
    return () => void useTemplateSession.getState().close();
  }, [id]);

  // How many cases hold something under each column/row/type (for the gentle "your cases keep it" note).
  useEffect(() => {
    let live = true;
    setUsage(null);
    setPhotoUsage(null);
    void loadUsage(id).then((u) => live && setUsage(u)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [id]);
  useEffect(() => {
    if (tab !== 'photos' || photoUsage) return;
    let live = true;
    void loadPhotoUsage(id).then((u) => live && setPhotoUsage(u)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [id, tab, photoUsage]);

  const byTab = useMemo(() => ({ ...issuesByTab(issues, id), clinical: clinicalIssues.length, toothChart: 0 }), [issues, id, clinicalIssues]);
  const mine = custom.find((c) => c.id === id);
  const update = standardUpdateFor(mine, std ?? undefined, doc?.version ?? 0);
  const ar = i18n.language === 'ar';
  // An own template shows the name being typed; a customised standard one keeps the owner's name.
  const name = own && draft ? (ar ? draft.name.ar || draft.name.en : draft.name.en) || t('specialtyTemplates.unnamed') : std ? (ar ? std.nameAr : std.name) : '';

  const removed = useMemo(() => {
    if (!draft || !usage) return null;
    return {
      problem: removedColumns('problem', draft.problem, usage, names),
      steps: removedColumns('steps', draft.steps, usage, names),
      plan: removedPlanRows(draft.plan, usage),
      caseTypes: removedCaseTypes(draft.caseTypes, usage),
    };
  }, [draft, usage, names]);
  const removedPhotos = useMemo(() => {
    if (!draft || !photoUsage) return [];
    const labels: Record<string, string> = {};
    for (const c of [...(std?.photoCats ?? []), ...(mine?.photoCats ?? []), ...draft.photoCats]) labels[c.id] = c.label;
    return removedCategories(draft.photoCats, photoUsage, labels);
  }, [draft, photoUsage, std, mine]);

  const finish = async () => {
    const s = useTemplateSession.getState();
    if (s.issues.length + s.clinicalIssues.length > 0 && s.dirty) {
      const ok = await confirmDialog({ title: t('specialtyTemplates.leaveTitle'), body: t('specialtyTemplates.leaveBody'), confirmLabel: t('specialtyTemplates.leaveConfirm'), cancelLabel: t('specialtyTemplates.keepEditing'), danger: true });
      if (!ok) return;
    } else if (!(await s.flush())) {
      toast(t('specialtyTemplates.state.error'), { tone: 'error' });
      return;
    }
    onDone();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || hasNativeUndo(document.activeElement)) return;
    e.preventDefault();
    if (e.shiftKey) useTemplateSession.getState().redo();
    else useTemplateSession.getState().undo();
  };

  if (status === 'loading' || status === 'idle') return <LoadingBlock rows={3} />;
  if (status === 'missing' || !std || !draft || !adapter) {
    return (
      <Card>
        <EmptyState
          icon={<TriangleAlert className="size-6" aria-hidden />}
          title={t('specialtyTemplates.notFound')}
          body={t('specialtyTemplates.notFoundBody')}
          action={
            <Button variant="primary" onClick={onDone}>
              {t('specialtyTemplates.back')}
            </Button>
          }
        />
      </Card>
    );
  }

  const problems = issues.length + clinicalIssues.length;
  const stateText = save === 'invalid' ? t('specialtyTemplates.state.invalid') : t(`specialtyTemplates.state.${save}`);

  return (
    // Ctrl+Z belongs to the editor unless a text field has its own undo (same rule as the case editor).
    <div className="flex flex-col gap-5" onKeyDown={onKeyDown}>
      <div>
        <button type="button" onClick={() => void finish()} className="inline-flex min-h-11 items-center gap-1.5 text-[13.5px] font-semibold text-ink-3 hover:text-ink">
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
          {t('specialtyTemplates.back')}
        </button>
        <div className="flex flex-wrap items-center gap-3">
          <SpecialtyIcon id={std.id} size="lg" />
          <div className="min-w-0 flex-1 basis-40">
            <h2 className="truncate text-[22px] font-bold leading-tight tracking-[-0.015em] text-ink">{name}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <Badge tone={mine ? 'accent' : 'neutral'}>{own ? t('specialtyTemplates.ownBadge') : mine ? t('specialtyTemplates.customisedShort') : t('specialtyTemplates.standard')}</Badge>
              {own && mine?.hidden && (
                <Badge tone="warn">
                  <EyeOff className="size-3" aria-hidden />
                  {t('specialtyTemplates.hiddenBadge')}
                </Badge>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <IconButton label={t('specialtyTemplates.undoStep')} variant="secondary" disabled={!canUndo} onClick={() => useTemplateSession.getState().undo()}>
              <Undo2 className="size-4 rtl:-scale-x-100" />
            </IconButton>
            <IconButton label={t('specialtyTemplates.redoStep')} variant="secondary" disabled={!canRedo} onClick={() => useTemplateSession.getState().redo()}>
              <Redo2 className="size-4 rtl:-scale-x-100" />
            </IconButton>
            <Button variant="primary" icon={<Check className="size-4" aria-hidden />} onClick={() => void finish()}>
              {t('specialtyTemplates.done')}
            </Button>
          </div>
        </div>
        <p className="mt-3 max-w-[70ch] text-[13.5px] leading-relaxed text-ink-3">{t('specialtyTemplates.intro')}</p>
        <div role="status" aria-live="polite" className={cx('mt-2 flex flex-wrap items-center gap-2 text-[12.5px] font-medium', save === 'invalid' || save === 'error' ? 'text-danger' : 'text-ink-3')}>
          <span>{stateText}</span>
          {save === 'invalid' && problems > 0 && <span>· {t('specialtyTemplates.problemsCount', { count: problems })}</span>}
          {save === 'error' && (
            <Button size="sm" variant="secondary" onClick={() => void useTemplateSession.getState().flush()}>
              {t('specialtyTemplates.retrySave')}
            </Button>
          )}
        </div>
      </div>

      {own && <OwnIdentity />}

      {mine && !own && update && (
        <UpdateBanner
          std={std}
          update={update}
          disabled={problems > 0}
          onKeep={async () => {
            await useTemplateSession.getState().flush();
            await keepMine(id);
            await useTemplateSession.getState().reload();
          }}
          onAddNew={async () => {
            await useTemplateSession.getState().flush();
            const n = await addNewItemsToMine(id);
            await useTemplateSession.getState().reload();
            return n;
          }}
          onReset={() => onReset(id)}
        />
      )}

      <nav aria-label={t('specialtyTemplates.tabsLabel')} className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {TEMPLATE_TABS.map((k) => {
          const Icon = TAB_ICONS[k];
          const n = byTab[k] ?? 0;
          const on = k === tab;
          return (
            <button
              key={k}
              type="button"
              onClick={() => onTab(k)}
              aria-current={on ? 'page' : undefined}
              className={cx(
                'inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-3.5 text-[14px] font-semibold transition-colors duration-150',
                on ? 'bg-accent-soft text-accent-text' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
              )}
            >
              <Icon className="size-4" aria-hidden />
              {t(`specialtyTemplates.tabs.${k}`)}
              {n > 0 && (
                <span className="grid min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-bold leading-5 text-white tnum" aria-label={t('specialtyTemplates.problemsCount', { count: n })}>
                  {n}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {removed && tab === 'problem' && <RemovedNotice kind="columns" items={removed.problem} />}
      {removed && tab === 'steps' && <RemovedNotice kind="columns" items={removed.steps} />}
      {removed && tab === 'plan' && <RemovedNotice kind="rows" items={removed.plan} />}
      {removed && tab === 'caseTypes' && <RemovedNotice kind="types" items={removed.caseTypes} />}
      {tab === 'photos' && <RemovedNotice kind="photos" items={removedPhotos} />}
      {save === 'invalid' && problems > 0 && (
        <Callout tone="warn" className="flex items-start gap-2">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t('specialtyTemplates.state.invalid')}</span>
        </Callout>
      )}

      {tab === 'toothChart' ? (
        <div key={`${id}-${tab}`} className="animate-[tab-in_180ms_ease-out] motion-reduce:animate-none">
          <Suspense fallback={<LoadingBlock rows={3} />}>
            <ToothOptionsTab specialtyId={id} specialtyName={name} />
          </Suspense>
        </div>
      ) : (
        <fieldset disabled={!adapter.canEdit} className="m-0 min-w-0 border-0 p-0">
          <div key={`${id}-${tab}`} className="animate-[tab-in_180ms_ease-out] motion-reduce:animate-none">
            {tab === 'problem' && <ProblemTab {...adapter} />}
            {tab === 'steps' && <StepsTab {...adapter} />}
            {tab === 'plan' && <PlanTab {...adapter} />}
            {tab === 'findings' && <FindingsTab {...adapter} />}
            {tab === 'caseTypes' && <CaseTypesTab {...adapter} />}
            {tab === 'photos' && <PhotosTab {...adapter} />}
            {tab === 'clinical' && (
              <Suspense fallback={<LoadingBlock rows={3} />}>
                <ClinicalTab />
              </Suspense>
            )}
          </div>
        </fieldset>
      )}

      {own && (
        <Card as="section" className="flex flex-col gap-3 p-4 sm:p-5">
          <div>
            <h3 className="text-[15px] font-bold text-ink">{t('specialtyTemplates.manage.title')}</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
              {usage === null ? t('specialtyTemplates.manage.checking') : usage.cases > 0 ? t('specialtyTemplates.manage.inUse', { count: usage.cases }) : t('specialtyTemplates.manage.unused')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={mine?.hidden ? <Eye className="size-4" aria-hidden /> : <EyeOff className="size-4" aria-hidden />} onClick={() => void onHide(id, !mine?.hidden)}>
              {mine?.hidden ? t('specialtyTemplates.show') : t('specialtyTemplates.hide')}
            </Button>
            <Button variant="ghost" className="text-danger" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => void onDelete(id)}>
              {t('specialtyTemplates.deleteTemplate')}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

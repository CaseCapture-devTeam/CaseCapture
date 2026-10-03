import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ChevronDown, Plus, RotateCcw, Stethoscope, X } from 'lucide-react';
import { KNOWN_WIDGET_IDS, isPlanStepWidget } from '@casecapture/shared';
import { Badge, Button, Card, EmptyState, IconButton, cx } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { Callout } from '@/features/admin/ui/States';
import { widgetHelp, widgetName } from '@/features/admin/content/photoOps';
import type { ClinicalConfig } from '@/features/specialties/widgets/clinicalConfig';
import { ToolPanel } from './ClinicalToolPanel';
import { configOf, moveTool, resetToolList, setToolOn, toolListDiffers } from './clinicalOps';
import { useTemplateSession } from './session';

/**
 * Settings > My specialty templates > Clinical records: which clinical tools this specialty's Clinical step shows, in which order,
 * and how each one behaves (analyses on by default, normal values, fields shown, own fields, exports). Everything is an edit of the
 * template's draft (`clinical`), saved by the same autosave as the other tabs; nothing is written until the first edit.
 */
export function ClinicalTab() {
  const { t, i18n } = useTranslation();
  const draft = useTemplateSession((s) => s.draft);
  const std = useTemplateSession((s) => s.std);
  const issues = useTemplateSession((s) => s.clinicalIssues);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const stdWidgets = useMemo(() => std?.widgets ?? [], [std]);

  // An edit of the clinical section. The section is started from the standard list the first time anything changes; an edit that
  // changes nothing is not an edit (no autosave, no undo step).
  const change = useCallback(
    (fn: (cfg: ClinicalConfig) => ClinicalConfig) =>
      useTemplateSession.getState().edit((d) => {
        const cur = configOf(d.clinical, stdWidgets);
        const next = fn(cur);
        return next === cur ? d : { ...d, clinical: next };
      }),
    [stdWidgets],
  );

  if (!draft || !std) return null;
  const cfg = configOf(draft.clinical, stdWidgets);
  const on = cfg.tools.filter((x) => x.on);
  const onIds = new Set(on.map((x) => x.id));
  const others = KNOWN_WIDGET_IDS.filter((id) => !onIds.has(id));
  const name = lang === 'ar' ? std.nameAr : std.name;
  const hasSettings = !!draft.clinical;

  const toggleOpen = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const resetAll = async () => {
    const ok = await confirmDialog({ title: t('specialtyTemplates.clinical.resetAllTitle', { name }), body: t('specialtyTemplates.clinical.resetAllBody'), confirmLabel: t('specialtyTemplates.clinical.resetAllConfirm'), danger: true });
    if (!ok) return;
    useTemplateSession.getState().edit((d) => {
      if (!d.clinical) return d;
      const { clinical: _drop, ...rest } = d;
      return rest;
    });
    setOpen(new Set());
  };

  return (
    <div data-clinical-tab className="flex flex-col gap-5">
      <Callout tone="info" className="flex flex-col gap-1.5 font-normal">
        <p>{t('specialtyTemplates.clinical.intro')}</p>
        <p className="font-semibold">{t('specialtyTemplates.clinical.responsibility')}</p>
      </Callout>

      <section aria-labelledby="clinical-tools-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 id="clinical-tools-title" className="text-[16px] font-bold text-ink">
              {t('specialtyTemplates.clinical.toolsTitle')}
            </h3>
            <p className="text-[12.5px] text-ink-3 tnum">{t('specialtyTemplates.clinical.inUse', { count: on.length })}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {toolListDiffers(draft.clinical, stdWidgets) && (
              <Button
                variant="secondary"
                size="sm"
                icon={<RotateCcw className="size-3.5" aria-hidden />}
                className="min-h-11 sm:min-h-9"
                onClick={() => {
                  change((c) => resetToolList(c, stdWidgets));
                  toast(t('specialtyTemplates.clinical.resetToolsDone'), { tone: 'ok' });
                }}
              >
                {t('specialtyTemplates.clinical.resetTools')}
              </Button>
            )}
            {hasSettings && (
              <Button variant="ghost" size="sm" className="min-h-11 text-danger sm:min-h-9" onClick={() => void resetAll()}>
                {t('specialtyTemplates.clinical.resetAll')}
              </Button>
            )}
          </div>
        </div>

        {on.length === 0 ? (
          <Card>
            <EmptyState icon={<Stethoscope className="size-6" aria-hidden />} title={t('specialtyTemplates.clinical.emptyTools')} className="!py-8" />
          </Card>
        ) : (
          <ol className="flex flex-col gap-3">
            {on.map((tool, i) => {
              const toolName = widgetName(tool.id, lang);
              const expanded = open.has(tool.id);
              const panelId = `clinical-panel-${tool.id}`;
              const errors = issues.filter((x) => x.path.startsWith(`clinical.${tool.id}.`)).length;
              const hiddenN = tool.hide?.length ?? 0;
              const ownN = tool.own?.length ?? 0;
              return (
                <li key={tool.id} data-tool={tool.id}>
                  <Card className={cx('overflow-hidden', errors > 0 && '!border-danger')}>
                    <div className="flex flex-wrap items-center gap-2 p-2.5 sm:p-3">
                      <span aria-hidden className="hidden size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-[13px] font-bold text-accent-text tnum sm:grid">
                        {i + 1}
                      </span>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={panelId}
                        aria-label={t('specialtyTemplates.clinical.settingsOf', { name: toolName })}
                        onClick={() => toggleOpen(tool.id)}
                        className="flex min-h-11 min-w-0 flex-1 basis-48 items-center gap-2 rounded-lg px-1.5 text-start outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="text-[14.5px] font-bold text-ink">{toolName}</span>
                            {!stdWidgets.includes(tool.id) && <Badge tone="accent">{t('specialtyTemplates.clinical.addedByYou')}</Badge>}
                            {isPlanStepWidget(tool.id) && <Badge>{t('toothPlan.clinicalBadge')}</Badge>}
                            {tool.edits && Object.keys(tool.edits).length > 0 && <Badge tone="warn">{t('specialtyTemplates.clinical.badgeNorms')}</Badge>}
                            {ownN > 0 && <Badge>{t('specialtyTemplates.clinical.badgeOwn', { count: ownN })}</Badge>}
                            {hiddenN > 0 && <Badge>{t('specialtyTemplates.clinical.badgeHidden', { count: hiddenN })}</Badge>}
                            {tool.export === false && <Badge>{t('specialtyTemplates.clinical.badgeNoExport')}</Badge>}
                          </span>
                          <span className="mt-0.5 block text-[12.5px] font-normal text-ink-3">{widgetHelp(tool.id, lang)}</span>
                        </span>
                        <ChevronDown className={cx('size-4 shrink-0 text-ink-3 transition-transform duration-150', expanded && 'rotate-180')} aria-hidden />
                      </button>
                      <div className="flex items-center gap-1">
                        <IconButton label={t('specialtyTemplates.clinical.moveUp', { name: toolName })} disabled={i === 0} onClick={() => change((c) => moveTool(c, tool.id, -1))}>
                          <ArrowUp className="size-4" />
                        </IconButton>
                        <IconButton label={t('specialtyTemplates.clinical.moveDown', { name: toolName })} disabled={i === on.length - 1} onClick={() => change((c) => moveTool(c, tool.id, 1))}>
                          <ArrowDown className="size-4" />
                        </IconButton>
                        <IconButton label={t('specialtyTemplates.clinical.removeNamed', { name: toolName })} onClick={() => change((c) => setToolOn(c, tool.id, false))} className="hover:!text-danger">
                          <X className="size-4" />
                        </IconButton>
                      </div>
                    </div>
                    {expanded && (
                      <div id={panelId} data-tool-panel={tool.id}>
                        <ToolPanel id={tool.id} cfg={cfg} change={change} issues={issues} lang={lang} />
                      </div>
                    )}
                    {errors > 0 && !expanded && <p className="px-4 pb-3 text-[12.5px] font-medium text-danger">{t('specialtyTemplates.problemsCount', { count: errors })}</p>}
                  </Card>
                </li>
              );
            })}
          </ol>
        )}
        <p className="text-[12.5px] text-ink-3">{t('specialtyTemplates.clinical.removeKept')}</p>
      </section>

      <section aria-labelledby="clinical-other-title" className="flex flex-col gap-3">
        <div>
          <h3 id="clinical-other-title" className="text-[16px] font-bold text-ink">
            {t('specialtyTemplates.clinical.otherTitle')}
          </h3>
          <p className="text-[12.5px] text-ink-3">{t('specialtyTemplates.clinical.otherHint')}</p>
        </div>
        <ul className="grid gap-2 sm:grid-cols-2">
          {others.map((id) => {
            const toolName = widgetName(id, lang);
            return (
              <li key={id} data-other-tool={id} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold text-ink">{toolName}</span>
                  <span className="block text-[12.5px] text-ink-3">{widgetHelp(id, lang)}</span>
                  {stdWidgets.includes(id) && <Badge className="mt-1">{t('specialtyTemplates.clinical.standardTool')}</Badge>}
                  {isPlanStepWidget(id) && (
                    <Badge className="ms-1 mt-1">
                      {t('toothPlan.clinicalBadge')}
                    </Badge>
                  )}
                </span>
                <Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} aria-label={t('specialtyTemplates.clinical.addNamed', { name: toolName })} className="min-h-11 shrink-0" onClick={() => change((c) => setToolOn(c, id, true))}>
                  {t('specialtyTemplates.clinical.add')}
                </Button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

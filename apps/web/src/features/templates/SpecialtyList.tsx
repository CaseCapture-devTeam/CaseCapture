import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, EyeOff, Pencil, Plus, RefreshCw, RotateCcw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useSpecialties } from '@/app/stores';
import { useContent } from '@/features/content/store';
import { listSpecialties, standardSpecialty } from '@/features/content/merge';
import { useRelativeTime } from '@/lib/hooks';
import { Badge, Button, Card, EmptyState } from '@/ui/primitives';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { ErrorState, LoadingBlock } from '@/features/admin/ui/States';
import { NewTemplateDialog } from './NewTemplateDialog';
import { isLiveOwn, refreshSpecialties, standardUpdateFor } from './repo';

/**
 * Every specialty the dentist can use. Two groups: "My own templates" (made from scratch, with a New template button) and the standard
 * specialties, each saying whether it is the standard or their own version, with the actions that fit: Customise (start from the standard),
 * Edit, Reset to standard. An own template has Edit, Hide / Show and Delete instead of Reset.
 */
export default function SpecialtyList({
  onOpen,
  onReset,
  onDelete,
  onHide,
}: {
  onOpen: (id: string) => void;
  onReset: (id: string) => void;
  onDelete: (id: string) => void;
  onHide: (id: string, hidden: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  const doc = useContent((s) => s.doc);
  const custom = useSpecialties((s) => s.custom);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; error?: unknown }>({ status: 'loading' });
  const [creating, setCreating] = useState(false);
  const ar = i18n.language === 'ar';

  const load = () => {
    setState({ status: 'loading' });
    refreshSpecialties().then(
      () => setState({ status: 'ready' }),
      (error: unknown) => setState({ status: 'error', error }),
    );
  };
  useEffect(load, []);

  // The standard specialties in the owner's order; a dentist's own copy is looked up by id.
  const rows = useMemo(
    () =>
      listSpecialties(doc, []).map((sp) => {
        const mine = custom.find((c) => c.id === sp.id);
        const std = standardSpecialty(sp.id, doc) ?? sp;
        return { sp: std, mine, update: standardUpdateFor(mine, std, doc?.version ?? 0) };
      }),
    [doc, custom],
  );
  // The dentist's own templates (a deleted one is only a note kept for the other devices: never listed), by name.
  const own = useMemo(() => custom.filter(isLiveOwn).sort((a, b) => a.name.localeCompare(b.name, ar ? 'ar' : 'en')), [custom, ar]);
  const customisedCount = rows.filter((r) => r.mine).length;

  if (state.status === 'loading') return <LoadingBlock rows={4} />;
  if (state.status === 'error') return <ErrorState error={state.error} onRetry={load} />;

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="own-templates-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <h3 id="own-templates-title" className="text-[16px] font-bold text-ink">
              {t('specialtyTemplates.ownTitle')}
            </h3>
            <p className="mt-0.5 text-[13px] leading-relaxed text-ink-3">{t('specialtyTemplates.ownHint')}</p>
          </div>
          <Button variant="primary" icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>
            {t('specialtyTemplates.newTemplate')}
          </Button>
        </div>
        {own.length === 0 ? (
          <Card>
            <EmptyState icon={<Plus className="size-6" aria-hidden />} title={t('specialtyTemplates.ownEmpty')} body={t('specialtyTemplates.ownEmptyBody')} />
          </Card>
        ) : (
          <ul className="flex flex-col gap-3">
            {own.map((row) => {
              const name = ar ? row.nameAr || row.name : row.name;
              return (
                <li key={row.id}>
                  <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <SpecialtyIcon id={row.id} />
                      <div className="min-w-0">
                        <h4 className="truncate text-[15px] font-bold text-ink">{name}</h4>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Badge tone="accent">{t('specialtyTemplates.ownBadge')}</Badge>
                          {row.hidden && (
                            <Badge tone="warn">
                              <EyeOff className="size-3" aria-hidden />
                              {t('specialtyTemplates.hiddenBadge')}
                            </Badge>
                          )}
                          <span className="text-[12.5px] text-ink-3">{t('specialtyTemplates.edited', { when: rel(row.updatedAt) })}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      <Button variant="primary" icon={<Pencil className="size-4" aria-hidden />} onClick={() => onOpen(row.id)} aria-label={`${t('specialtyTemplates.edit')}: ${name}`}>
                        {t('specialtyTemplates.edit')}
                      </Button>
                      <Button
                        variant="ghost"
                        icon={row.hidden ? <Eye className="size-4" aria-hidden /> : <EyeOff className="size-4" aria-hidden />}
                        onClick={() => onHide(row.id, !row.hidden)}
                        aria-label={`${row.hidden ? t('specialtyTemplates.show') : t('specialtyTemplates.hide')}: ${name}`}
                      >
                        {row.hidden ? t('specialtyTemplates.show') : t('specialtyTemplates.hide')}
                      </Button>
                      <Button variant="ghost" className="text-danger" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => onDelete(row.id)} aria-label={`${t('specialtyTemplates.deleteTemplate')}: ${name}`}>
                        {t('specialtyTemplates.deleteTemplate')}
                      </Button>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="standard-templates-title" className="flex flex-col gap-3">
        <div>
          <h3 id="standard-templates-title" className="text-[16px] font-bold text-ink">
            {t('specialtyTemplates.standardTitle')}
          </h3>
          <p className="mt-0.5 text-[13px] font-medium text-ink-3" aria-live="polite">
            {t('specialtyTemplates.customisedCount', { count: customisedCount })}
          </p>
        </div>
        {rows.length === 0 ? (
          <Card>
            <EmptyState icon={<SlidersHorizontal className="size-6" aria-hidden />} title={t('specialtyTemplates.empty')} />
          </Card>
        ) : (
          <ul className="flex flex-col gap-3">
            {rows.map(({ sp, mine, update }) => {
              const name = ar ? sp.nameAr : sp.name;
              return (
                <li key={sp.id}>
                  <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <SpecialtyIcon id={sp.id} />
                      <div className="min-w-0">
                        <h4 className="truncate text-[15px] font-bold text-ink">{name}</h4>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {mine ? <Badge tone="accent">{t('specialtyTemplates.customised', { when: rel(mine.updatedAt) })}</Badge> : <Badge tone="neutral">{t('specialtyTemplates.standard')}</Badge>}
                          {update && (
                            <Badge tone="warn">
                              <RefreshCw className="size-3" aria-hidden />
                              {t('specialtyTemplates.updateAvailable')}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      {mine ? (
                        <>
                          <Button variant="primary" icon={<Pencil className="size-4" aria-hidden />} onClick={() => onOpen(sp.id)} aria-label={`${t('specialtyTemplates.edit')}: ${name}`}>
                            {t('specialtyTemplates.edit')}
                          </Button>
                          <Button variant="ghost" className="text-danger" icon={<RotateCcw className="size-4" aria-hidden />} onClick={() => onReset(sp.id)} aria-label={`${t('specialtyTemplates.reset')}: ${name}`}>
                            {t('specialtyTemplates.reset')}
                          </Button>
                        </>
                      ) : (
                        <Button variant="secondary" icon={<SlidersHorizontal className="size-4" aria-hidden />} onClick={() => onOpen(sp.id)} aria-label={`${t('specialtyTemplates.customise')}: ${name}`}>
                          {t('specialtyTemplates.customise')}
                        </Button>
                      )}
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <NewTemplateDialog open={creating} onOpenChange={setCreating} onCreated={onOpen} />
    </div>
  );
}

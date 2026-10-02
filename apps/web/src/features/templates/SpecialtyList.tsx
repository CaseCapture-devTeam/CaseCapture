import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, RefreshCw, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useSpecialties } from '@/app/stores';
import { useContent } from '@/features/content/store';
import { listSpecialties, standardSpecialty } from '@/features/content/merge';
import { useRelativeTime } from '@/lib/hooks';
import { Badge, Button, Card, EmptyState } from '@/ui/primitives';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { ErrorState, LoadingBlock } from '@/features/admin/ui/States';
import { refreshSpecialties, standardUpdateFor } from './repo';

/**
 * Every specialty the dentist can use, each saying whether it is the standard or their own version, with the actions that
 * fit: Customise (start from the standard), Edit, Reset to standard.
 */
export default function SpecialtyList({ onOpen, onReset }: { onOpen: (id: string) => void; onReset: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  const doc = useContent((s) => s.doc);
  const custom = useSpecialties((s) => s.custom);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; error?: unknown }>({ status: 'loading' });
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
  const customisedCount = rows.filter((r) => r.mine).length;

  if (state.status === 'loading') return <LoadingBlock rows={4} />;
  if (state.status === 'error') return <ErrorState error={state.error} onRetry={load} />;
  if (rows.length === 0) return <Card><EmptyState icon={<SlidersHorizontal className="size-6" aria-hidden />} title={t('specialtyTemplates.empty')} /></Card>;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] font-medium text-ink-3" aria-live="polite">
        {t('specialtyTemplates.customisedCount', { count: customisedCount })}
      </p>
      <ul className="flex flex-col gap-3">
        {rows.map(({ sp, mine, update }) => {
          const name = ar ? sp.nameAr : sp.name;
          return (
            <li key={sp.id}>
              <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <SpecialtyIcon id={sp.id} />
                  <div className="min-w-0">
                    <h3 className="truncate text-[15px] font-bold text-ink">{name}</h3>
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
    </div>
  );
}

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import type { Specialty } from '@/features/specialties/catalog';
import { Badge, Button, cx } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { widgetName } from '@/features/admin/content/photoOps';
import type { ListChange } from './diff';
import type { StandardUpdate } from './repo';

/** The words for one change: "Added: a, b" / "Removed: c" under the list it belongs to. */
function ChangeRow({ c }: { c: ListChange }) {
  const { t, i18n } = useTranslation();
  // The clinical tools are listed by id: name them the way the catalogue does.
  const named = (list: string[]) => (c.section === 'clinical' ? list.map((id) => widgetName(id, i18n.language)) : list);
  const where = [
    t(`specialtyTemplates.sections.${c.section}`),
    c.group,
    c.field ? t(c.field === 'why' ? 'specialtyTemplates.planField.why' : 'specialtyTemplates.planField.presets') : undefined,
  ]
    .filter(Boolean)
    .join(' › ');
  return (
    <li className="rounded-xl border border-line px-3.5 py-3">
      <p className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-ink">
        {where}
        {c.groupAdded && <Badge tone="ok">{c.section === 'plan' ? t('specialtyTemplates.newRow') : t('specialtyTemplates.newColumn')}</Badge>}
        {c.groupRemoved && <Badge tone="warn">{c.section === 'plan' ? t('specialtyTemplates.goneRow') : t('specialtyTemplates.goneColumn')}</Badge>}
      </p>
      {c.added.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[12.5px] font-semibold text-ok">{t('specialtyTemplates.added')}</span>
          {named(c.added).map((v) => (
            <span key={v} className="rounded-full bg-ok-soft px-2.5 py-1 text-[13px] font-medium text-ok">
              {v}
            </span>
          ))}
        </div>
      )}
      {c.removed.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[12.5px] font-semibold text-ink-3">{t('specialtyTemplates.removedItems')}</span>
          {named(c.removed).map((v) => (
            <span key={v} className="rounded-full bg-surface-2 px-2.5 py-1 text-[13px] font-medium text-ink-3 line-through">
              {v}
            </span>
          ))}
        </div>
      )}
    </li>
  );
}

export function ChangesDialog({ open, onOpenChange, name, update }: { open: boolean; onOpenChange: (o: boolean) => void; name: string; update: StandardUpdate }) {
  const { t } = useTranslation();
  // For a copy without a saved snapshot only what was added is reliable, so only that is listed.
  const list = update.approximate ? update.changes.map((c) => ({ ...c, removed: [], groupRemoved: false })).filter((c) => c.added.length > 0) : update.changes;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('specialtyTemplates.changesTitle', { name })}
      description={t('specialtyTemplates.changesIntro')}
      size="lg"
      footer={<Button variant="primary" onClick={() => onOpenChange(false)}>{t('specialtyTemplates.close')}</Button>}
    >
      {list.length === 0 ? <p className="py-4 text-[14px] text-ink-3">{t('specialtyTemplates.noChanges')}</p> : <ul className="flex flex-col gap-2.5 py-1">{list.map((c, i) => <ChangeRow key={i} c={c} />)}</ul>}
    </Dialog>
  );
}

/**
 * "The standard version was updated": shown above a customised specialty when the owner published newer content that
 * changes it. Nothing happens to the dentist's version until they choose one of the actions.
 */
export function UpdateBanner({
  std,
  update,
  disabled,
  onKeep,
  onAddNew,
  onReset,
  className,
}: {
  std: Pick<Specialty, 'name' | 'nameAr'>;
  update: StandardUpdate;
  /** The actions wait while the editor holds changes that could not be saved yet. */
  disabled?: boolean;
  onKeep: () => Promise<void> | void;
  onAddNew: () => Promise<number> | number;
  onReset: () => Promise<void> | void;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  const [seeing, setSeeing] = useState(false);
  const [busy, setBusy] = useState<'keep' | 'add' | 'reset' | null>(null);
  const name = i18n.language === 'ar' ? std.nameAr : std.name;

  const run = async (what: 'keep' | 'add' | 'reset') => {
    setBusy(what);
    try {
      if (what === 'keep') {
        await onKeep();
        toast(t('specialtyTemplates.keptDone'), { tone: 'ok' });
      } else if (what === 'add') {
        const n = await onAddNew();
        toast(n > 0 ? t('specialtyTemplates.addedDone', { count: n }) : t('specialtyTemplates.addedNone'), { tone: 'ok' });
      } else await onReset();
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="tpl-update-title" className={cx('rounded-2xl border border-accent/40 bg-accent-soft/60 p-4 sm:p-5', className)}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
          <RefreshCw className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id="tpl-update-title" className="text-[15.5px] font-bold text-ink">
            {t('specialtyTemplates.updatedTitle')}
          </h3>
          <p className="mt-1 max-w-[68ch] text-[13.5px] leading-relaxed text-ink-2">{t(update.approximate ? 'specialtyTemplates.updatedBodyOlder' : 'specialtyTemplates.updatedBody', { name })}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setSeeing(true)}>
              {t('specialtyTemplates.seeChanges')}
            </Button>
            <Button variant="primary" disabled={disabled || busy !== null} loading={busy === 'add'} onClick={() => void run('add')} title={t('specialtyTemplates.addNewHint')}>
              {t('specialtyTemplates.addNew')}
            </Button>
            <Button variant="secondary" disabled={disabled || busy !== null} loading={busy === 'keep'} onClick={() => void run('keep')}>
              {t('specialtyTemplates.keepMine')}
            </Button>
            <Button variant="ghost" className="text-danger" disabled={busy !== null} loading={busy === 'reset'} onClick={() => void run('reset')}>
              {t('specialtyTemplates.reset')}
            </Button>
          </div>
          <p className="mt-2 text-[12.5px] text-ink-3">{t('specialtyTemplates.addNewHint')}</p>
        </div>
      </div>
      <ChangesDialog open={seeing} onOpenChange={setSeeing} name={name} update={update} />
    </section>
  );
}

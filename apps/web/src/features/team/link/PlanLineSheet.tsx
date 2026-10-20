import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Send, X } from 'lucide-react';
import { chipKey } from '@/lib/chipAlias';
import { splitChipText } from '@/lib/text';
import { Button, Input, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { CHANGE_ITEMS_MAX, STEP_TEXT_MAX } from '../journal';

/**
 * "Edit this plan line", opened by the pencil button on a plan line of the page inside the frame: the values the line holds now (each can be taken out), and a field to add values. The change
 * goes into the case as soon as it is sent (no reason is asked: the link's changes are direct). Nothing here reads or writes the case; `onSend` does.
 */
export function PlanLineSheet({
  open,
  onOpenChange,
  label,
  values,
  onSend,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** The plan line's name ("Diagnosis", "Retention"). */
  label: string;
  /** What the line holds now. */
  values: readonly string[];
  onSend: (change: { add: string[]; remove: string[] }) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const field = useId();
  const [add, setAdd] = useState<string[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAdd([]);
    setRemove([]);
    setDraft('');
    setBusy(false);
  }, [open, label]);

  const have = new Set(values.map((v) => chipKey(v)));
  const commit = (): string[] => {
    const typed = splitChipText(draft)
      .map((x) => x.slice(0, STEP_TEXT_MAX))
      .filter((x) => !have.has(chipKey(x)) && !add.some((y) => chipKey(y) === chipKey(x)));
    const next = [...add, ...typed].slice(0, CHANGE_ITEMS_MAX);
    setAdd(next);
    setDraft('');
    return next;
  };
  // A value typed but not yet added still counts when the change is sent.
  const pending = [...add, ...splitChipText(draft).map((x) => x.slice(0, STEP_TEXT_MAX)).filter((x) => !have.has(chipKey(x)) && !add.some((y) => chipKey(y) === chipKey(x)))].slice(0, CHANGE_ITEMS_MAX);
  const ready = (pending.length > 0 || remove.length > 0) && !busy;

  const send = async () => {
    if (!ready) return;
    setBusy(true);
    const ok = await onSend({ add: pending, remove });
    setBusy(false);
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('team.link.planSheet.title', { row: label })}
      description={t('team.link.planSheet.hint')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon={<Send className="size-4 rtl:-scale-x-100" aria-hidden />} loading={busy} disabled={!ready} onClick={() => void send()} data-testid="planline-send">
            {t('team.link.planSheet.send')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 pt-1" data-testid="planline">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[13px] font-semibold text-ink-2">{t('team.link.planSheet.current')}</legend>
          {values.length === 0 ? (
            <p className="text-[13.5px] text-ink-3">{t('team.link.planSheet.none')}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {values.map((v) => {
                const out = remove.some((x) => chipKey(x) === chipKey(v));
                return (
                  <li key={v}>
                    <button
                      type="button"
                      aria-pressed={out}
                      aria-label={t('team.link.planSheet.take', { value: v })}
                      onClick={() => setRemove((cur) => (out ? cur.filter((x) => chipKey(x) !== chipKey(v)) : [...cur, v]))}
                      className={cx(
                        'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-start text-[13.5px] font-semibold transition-[background-color,border-color] duration-150',
                        out ? 'border-danger/50 bg-danger-soft text-danger line-through' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-surface-2',
                      )}
                    >
                      {v}
                      <X className="size-3.5 shrink-0" aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>
        <div className="flex flex-col gap-2">
          {add.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label={t('team.link.planSheet.add')}>
              {add.map((x) => (
                <li key={x} className="inline-flex min-h-11 items-center gap-1 rounded-full bg-accent-soft ps-3.5 pe-1 text-[13.5px] font-semibold text-accent-text">
                  {x}
                  <button type="button" aria-label={t('team.suggest.removeTyped', { step: x })} onClick={() => setAdd((cur) => cur.filter((y) => y !== x))} className="grid size-9 place-items-center rounded-full hover:bg-black/10">
                    <X className="size-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-2">
            <label htmlFor={field} className="sr-only">
              {t('team.link.planSheet.type')}
            </label>
            <Input
              id={field}
              value={draft}
              maxLength={STEP_TEXT_MAX}
              placeholder={t('team.link.planSheet.type')}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commit();
                }
              }}
              autoComplete="off"
              data-testid="planline-input"
            />
            <Button variant="secondary" icon={<Plus className="size-4" aria-hidden />} onClick={() => void commit()} disabled={!draft.trim()}>
              {t('team.link.planSheet.add')}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

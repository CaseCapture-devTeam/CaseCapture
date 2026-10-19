import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Send, X } from 'lucide-react';
import type { StepView } from '@/features/cases/journey';
import { chipKey } from '@/lib/chipAlias';
import { splitChipText } from '@/lib/text';
import { Button, Input, Textarea, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { CHANGE_ITEMS_MAX, PROPOSAL_NOTE_MAX, REASON_MAX, STEP_TEXT_MAX, type ProposalChange } from './journal';

const toggle = (list: readonly string[], v: string): string[] => (list.some((x) => chipKey(x) === chipKey(v)) ? list.filter((x) => chipKey(x) !== chipKey(v)) : [...list, v]);

/**
 * "Suggest a change" on one stage: steps to add (the stage's presets, or typed), steps to take out, a note, and ALWAYS a reason. The lead
 * decides; nothing here changes the case.
 * `direct` (the link for another app): the change goes into the case by itself, so it is not a suggestion: the words say so and no reason is asked.
 */
export function SuggestSheet({
  open,
  onOpenChange,
  stageTitle,
  steps,
  presets,
  say = (x) => x,
  onSend,
  direct = false,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  stageTitle: string;
  steps: readonly StepView[];
  presets: readonly string[];
  /** Prints a step the app wrote in the language in use; the checkbox still sends the stored text. */
  say?: (text: string) => string;
  onSend: (change: ProposalChange, reason: string) => Promise<boolean>;
  direct?: boolean;
}) {
  const { t } = useTranslation();
  const ids = { add: useId(), note: useId(), reason: useId(), reasonHint: useId() };
  const [add, setAdd] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [remove, setRemove] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const have = useMemo(() => new Set(steps.map((s) => s.key)), [steps]);
  const offered = presets.filter((p) => !have.has(chipKey(p)));

  const commitDraft = () => {
    const next = splitChipText(draft)
      .map((x) => x.slice(0, STEP_TEXT_MAX))
      .filter((x) => !have.has(chipKey(x)));
    if (!next.length) return setDraft('');
    setAdd((cur) => {
      const out = [...cur];
      for (const x of next) if (out.length < CHANGE_ITEMS_MAX && !out.some((y) => chipKey(y) === chipKey(x))) out.push(x);
      return out;
    });
    setDraft('');
  };

  // A step typed but not yet added still counts when the suggestion is sent.
  const pendingAdd = useMemo(() => {
    const typed = splitChipText(draft).map((x) => x.slice(0, STEP_TEXT_MAX));
    return [...add, ...typed.filter((x) => !have.has(chipKey(x)) && !add.some((y) => chipKey(y) === chipKey(x)))].slice(0, CHANGE_ITEMS_MAX);
  }, [add, draft, have]);
  const hasChange = pendingAdd.length > 0 || remove.length > 0 || note.trim().length > 0;
  const reasonOk = reason.trim().length > 0;
  const ready = hasChange && (direct || reasonOk) && !busy;

  const reset = () => {
    setAdd([]);
    setDraft('');
    setRemove([]);
    setNote('');
    setReason('');
  };

  const send = async () => {
    if (!ready) return;
    setBusy(true);
    const change: ProposalChange = { ...(pendingAdd.length ? { add: pendingAdd } : {}), ...(remove.length ? { remove } : {}), ...(note.trim() ? { note: note.trim() } : {}) };
    const sent = await onSend(change, direct ? t('team.link.sheet.reason') : reason.trim());
    setBusy(false);
    if (sent) {
      reset();
      onOpenChange(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={direct ? t('team.link.sheet.title', { stage: stageTitle }) : t('team.suggest.title', { stage: stageTitle })}
      description={direct ? t('team.link.sheet.hint') : t('team.suggest.hint')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon={<Send className="size-4 rtl:-scale-x-100" />} loading={busy} disabled={!ready} onClick={() => void send()} aria-describedby={ids.reasonHint}>
            {direct ? t('team.link.sheet.send') : t('team.suggest.send')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 pt-1">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[13px] font-semibold text-ink-2">{t('team.suggest.add')}</legend>
          {offered.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {offered.map((p) => {
                const on = add.some((x) => chipKey(x) === chipKey(p));
                return (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setAdd((cur) => (cur.length >= CHANGE_ITEMS_MAX && !on ? cur : toggle(cur, p)))}
                    className={cx(
                      'min-h-11 rounded-full border px-3.5 text-start text-[13.5px] font-semibold transition-[background-color,border-color] duration-150',
                      on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-surface-2',
                    )}
                  >
                    {p}
                  </button>
                );
              })}
            </div>
          )}
          {add.filter((x) => !offered.some((p) => chipKey(p) === chipKey(x))).length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label={t('team.suggest.typedSteps')}>
              {add
                .filter((x) => !offered.some((p) => chipKey(p) === chipKey(x)))
                .map((x) => (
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
            <label htmlFor={ids.add} className="sr-only">
              {t('team.suggest.typeStep')}
            </label>
            <Input
              id={ids.add}
              value={draft}
              maxLength={STEP_TEXT_MAX}
              placeholder={t('team.suggest.typeStep')}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitDraft();
                }
              }}
              autoComplete="off"
            />
            <Button variant="secondary" icon={<Plus className="size-4" />} onClick={commitDraft} disabled={!draft.trim()}>
              {t('team.suggest.addButton')}
            </Button>
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-[13px] font-semibold text-ink-2">{t('team.suggest.remove')}</legend>
          {steps.length === 0 ? (
            <p className="text-[13.5px] text-ink-3">{t('team.suggest.noSteps')}</p>
          ) : (
            steps.map((s) => (
              <label key={s.key} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-1 text-[14.5px] text-ink hover:bg-surface-2">
                <input type="checkbox" checked={remove.some((x) => chipKey(x) === s.key)} onChange={() => setRemove((cur) => toggle(cur, s.text))} className="size-[18px] rounded accent-[var(--accent)]" />
                <span className="min-w-0 break-words">{say(s.text)}</span>
              </label>
            ))
          )}
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.note} className="text-[13px] font-semibold text-ink-2">
            {t('team.suggest.note')}
          </label>
          <Input id={ids.note} value={note} maxLength={PROPOSAL_NOTE_MAX} placeholder={t('team.suggest.notePh')} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
        </div>

        {direct ? (
          <p id={ids.reasonHint} className="text-[12.5px] leading-snug text-ink-3">
            {hasChange ? t('team.link.sheet.direct') : t('team.suggest.needChange')}
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={ids.reason} className="text-[13px] font-semibold text-ink-2">
              {t('team.suggest.reason')} <span className="text-danger">*</span>
            </label>
            <Textarea id={ids.reason} value={reason} maxLength={REASON_MAX} required aria-required="true" aria-describedby={ids.reasonHint} placeholder={t('team.suggest.reasonPh')} onChange={(e) => setReason(e.target.value)} />
            <div className="flex items-start justify-between gap-3">
              <p id={ids.reasonHint} className={cx('text-[12.5px] leading-snug', !reasonOk && hasChange ? 'text-danger' : 'text-ink-3')}>
                {!hasChange ? t('team.suggest.needChange') : !reasonOk ? t('team.suggest.needReason') : t('team.suggest.reasonHint')}
              </p>
              <span className="shrink-0 text-[12.5px] text-ink-3 tnum">{t('team.counter', { n: reason.length, max: REASON_MAX })}</span>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}

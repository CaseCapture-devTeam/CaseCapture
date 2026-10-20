import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Quote } from 'lucide-react';
import { PORTFOLIO_TESTIMONIAL_MAX } from '@casecapture/shared';
import type { Patient } from '@/domain/types';
import { Dialog } from '@/ui/overlays';
import { Button, Field, cx } from '@/ui/primitives';
import { startingText, type Candidate } from './testimonials';
import { textProblem } from './testimonialText';

/**
 * "Show these words on your public page": the patient's words exactly as they wrote them, and the text the page will show. The dentist may SHORTEN it (keep one stretch, as written) and nothing else; the box tells him
 * at once when he changed a word, when the text is too long, or when it says the patient's name, phone or file number. Nothing is sent until he confirms.
 */
export function PickDialog({
  open,
  onOpenChange,
  candidate,
  patient,
  month,
  busy,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidate: Candidate | null;
  /** The case's patient, only to catch their name, phone or file number in the words (never shown, never sent). Null = the case is not on this device: nothing can be checked, so nothing can be shown. */
  patient: Patient | null;
  /** The month and year the page will show ("Oct 2026"). */
  month: string;
  busy: boolean;
  onConfirm: (text: string) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  useEffect(() => {
    if (open && candidate) setText(startingText(candidate.original));
  }, [open, candidate]);
  if (!candidate) return null;
  const problem = patient ? textProblem(candidate.original, text, patient) : 'patient_named';
  const edited = text.trim() !== candidate.original.trim();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('feedback.pick.title')}
      description={t('feedback.pick.description')}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('feedback.pick.cancel')}
          </Button>
          <Button variant="primary" disabled={problem !== null || busy} loading={busy} onClick={() => void onConfirm(text.trim())} data-testid="pick-confirm">
            {t('feedback.pick.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="pick-dialog">
        <div>
          <p className="m-0 text-[12.5px] font-semibold text-ink-2">{t('feedback.pick.original')}</p>
          <p dir="auto" className="m-0 mt-1 whitespace-pre-line break-words rounded-xl bg-surface-2 px-3.5 py-3 text-[14.5px] leading-snug text-ink" data-testid="pick-original">
            {candidate.original}
          </p>
        </div>
        <Field label={t('feedback.pick.edit')} hint={t('feedback.pick.editHint')} htmlFor="pick-text">
          <textarea
            id="pick-text"
            dir="auto"
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-invalid={problem !== null}
            aria-describedby="pick-problem"
            className="w-full resize-y rounded-[10px] border border-line bg-surface px-3.5 py-2.5 text-[15px] leading-snug text-ink focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/20 pointer-coarse:text-[16px]"
            data-testid="pick-text"
          />
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <p id="pick-problem" role={problem ? 'alert' : undefined} className={cx('m-0 min-h-5 text-[12.5px]', problem ? 'text-danger' : 'text-ink-3')} data-testid="pick-problem">
              {problem ? t(`feedback.pick.problem.${problem}`, { max: PORTFOLIO_TESTIMONIAL_MAX }) : ''}
            </p>
            <span className={cx('text-[12.5px] tabular-nums', text.trim().length > PORTFOLIO_TESTIMONIAL_MAX ? 'text-danger' : 'text-ink-3')}>{t('feedback.pick.count', { n: text.trim().length, max: PORTFOLIO_TESTIMONIAL_MAX })}</span>
          </div>
          {edited && (
            <button type="button" onClick={() => setText(startingText(candidate.original))} className="mt-1 inline-flex min-h-11 items-center text-[13px] font-semibold text-accent-text underline-offset-2 hover:underline" data-testid="pick-reset">
              {t('feedback.pick.reset')}
            </button>
          )}
        </Field>
        <div>
          <p className="m-0 text-[12.5px] font-semibold text-ink-2">{t('feedback.pick.preview')}</p>
          <div className="mt-1 rounded-2xl border border-line bg-surface p-4" data-testid="pick-preview">
            <Quote className="size-5 text-accent" aria-hidden />
            <p dir="auto" className="m-0 mt-2 whitespace-pre-line break-words text-[15px] leading-relaxed text-ink">
              {text.trim() || '…'}
            </p>
            <p className="m-0 mt-2 text-[12.5px] text-ink-3">{t('feedback.pick.from', { month })}</p>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * "Grade and extent" panel of the periodontal chart: the two numbers the grade needs (radiographic bone loss, teeth lost to
 * periodontitis) and the two PROPOSALS (grade, extent). The app suggests and says why; the dentist's choice is what is saved and printed.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { Button, Checkbox } from '@/ui/primitives';
import { FieldBlock, FormFields, OptionGroup, ValueBox } from '@/ui/formField';
import { pick, type L10n, type Lang } from '../schema';
import { StaleProposalNotice } from '../StaleProposalNotice';
import { EXTENT_OPTIONS, GRADE_OPTIONS, PERIO_NORMS } from '../norms.perio';
import type { PerioAssessment } from './staging';
import { setBoneLoss, setChoice, setPlaqueWholeMouth, setTeethLost, type PerioChartData, type StoredChoice } from './model';

interface Option {
  value: string;
  label: L10n;
  tone?: 'normal' | 'flag';
}
interface Suggestion {
  value: string;
  reason: L10n;
}

function WholeNumber({ label, hint, value, max, suffix, onSet }: { label: string; hint: string; value: number | undefined; max: number; suffix?: string; onSet: (n: number | undefined) => void }) {
  const id = useId();
  const [text, setText] = useState(value === undefined ? '' : String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value === undefined ? '' : String(value));
  }, [value]);
  return (
    <FieldBlock label={label} htmlFor={id} hint={hint}>
      <ValueBox unit={suffix} className="max-w-[9rem]">
        <input
          id={id}
          dir="ltr"
          inputMode="numeric"
          enterKeyHint="next"
          autoComplete="off"
          value={text}
          placeholder="–"
          onFocus={() => (focused.current = true)}
          onBlur={() => {
            focused.current = false;
            setText(value === undefined ? '' : String(value));
          }}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
            setText(raw);
            if (raw === '') return onSet(undefined);
            const n = Number(raw);
            if (n <= max) onSet(n);
          }}
          style={suffix ? { paddingInlineEnd: '2.1rem' } : undefined}
          className="h-11 w-full rounded-[10px] border border-line bg-surface px-3.5 text-end text-[15px] font-semibold tabular-nums text-ink outline-none placeholder:text-ink-3 focus:border-accent focus:ring-[3px] focus:ring-accent/20"
        />
      </ValueBox>
    </FieldBlock>
  );
}

function ProposalBox({ name, label, options, suggestion, missing, stored, lang, onSet }: { name: string; label: string; options: readonly Option[]; suggestion?: Suggestion; missing: readonly L10n[]; stored: StoredChoice | undefined; lang: Lang; onSet: (v: StoredChoice | undefined) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const labelOf = (v: string) => pick(options.find((o) => o.value === v)?.label, lang);
  const choose = (value: string, how: 'accepted' | 'picked') => {
    if (stored?.value === value && how === 'picked') return onSet(undefined);
    const decision = !suggestion ? 'chosen' : value === suggestion.value ? 'accepted' : 'overridden';
    onSet({ value, decision, ...(suggestion && decision !== 'chosen' ? { suggested: suggestion.value } : {}) });
  };
  const sep = lang === 'ar' ? '، ' : ', ';
  // accepted once, but the chart changed since and the suggestion moved: a visible notice, the stored value stays until the dentist decides
  const stale = !!stored && stored.decision === 'accepted' && !!suggestion && stored.value !== suggestion.value;
  return (
    <div className="flex flex-col gap-1.5" data-proposal={name}>
      <span id={id} className="text-[13px] font-semibold text-ink-2">
        {label}
      </span>
      {stale && stored && suggestion && (
        <StaleProposalNotice
          accepted={labelOf(stored.value)}
          suggested={labelOf(suggestion.value)}
          reason={pick(suggestion.reason, lang)}
          onUse={() => choose(suggestion.value, 'accepted')}
          onKeep={() => onSet({ value: stored.value, decision: 'overridden', suggested: suggestion.value })}
        />
      )}
      {suggestion && (
        <div data-proposal-suggestion className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-surface-2/60 px-3 py-2">
          <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-ink-2">{t('widgets.proposal.suggested', { value: labelOf(suggestion.value), reason: pick(suggestion.reason, lang) })}</p>
          {stored?.value !== suggestion.value && (
            <Button variant="secondary" size="sm" className="!h-auto min-h-11 !shrink !whitespace-normal !border-dashed !border-accent !bg-accent-soft/50 py-1.5 text-start !text-accent-text" icon={<Check className="size-4 shrink-0" />} onClick={() => choose(suggestion.value, 'accepted')}>
              {t('widgets.proposal.accept', { value: labelOf(suggestion.value) })}
            </Button>
          )}
        </div>
      )}
      {!suggestion && missing.length > 0 && (
        <p data-needs className="break-words text-[12.5px] text-ink-3">
          {t('widgets.proposal.needs', { items: missing.map((m) => pick(m, lang)).join(sep) })}
        </p>
      )}
      {!suggestion && missing.length === 0 && !stored && <p className="text-[12.5px] text-ink-3">{t('widgets.proposal.none')}</p>}
      <OptionGroup labelledBy={id} onToggle={(v) => choose(v, 'picked')} items={options.map((o) => ({ value: o.value, label: pick(o.label, lang), on: stored?.value === o.value, flag: o.tone === 'flag', normal: o.tone === 'normal' }))} />
      {stored && (
        <p className="text-[12.5px] text-ink-3" data-decision={stored.decision}>
          {stored.decision === 'accepted' && !stale && t('widgets.proposal.acceptedBadge')}
          {stored.decision === 'overridden' && stored.suggested && t('widgets.proposal.overridden', { value: labelOf(stored.value), suggested: labelOf(stored.suggested) })}
          {stored.decision === 'chosen' && t('widgets.proposal.yourChoice')}
        </p>
      )}
    </div>
  );
}

export function AssessmentPanel({ data, assessment, lang, commit }: { data: PerioChartData; assessment: PerioAssessment; lang: Lang; commit: (d: PerioChartData) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const g = assessment.gradeProposal;
  const e = assessment.extentProposal;
  return (
    <section aria-labelledby={`${id}-t`} data-assessment className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-3 sm:p-4">
      <div>
        <h4 id={`${id}-t`} className="text-[14px] font-bold text-ink">
          {t('widgets.perio.assess.title')}
        </h4>
        <p className="mt-0.5 text-[12.5px] text-ink-3">{t('widgets.perio.assess.hint')}</p>
      </div>
      <FormFields>
        <WholeNumber label={t('widgets.perio.assess.boneLoss')} hint={t('widgets.perio.assess.boneLossHint')} value={data.boneLossPct} max={PERIO_NORMS.maxBoneLossPct} suffix="%" onSet={(n) => commit(setBoneLoss(data, n))} />
        <WholeNumber label={t('widgets.perio.assess.teethLost')} hint={t('widgets.perio.assess.teethLostHint')} value={data.teethLost} max={PERIO_NORMS.maxTeethLost} onSet={(n) => commit(setTeethLost(data, n))} />
      </FormFields>
      <div className="flex flex-col gap-1" data-plaque-whole>
        <Checkbox checked={!!data.plaqueWholeMouth} onChange={(on) => commit(setPlaqueWholeMouth(data, on))}>
          <span className="text-[13px]">{t('widgets.perio.assess.plaqueWhole')}</span>
        </Checkbox>
        <p className="text-[12.5px] text-ink-3">{t('widgets.perio.assess.plaqueWholeHint')}</p>
      </div>
      {g.modifiers.length > 0 && (
        <p className="text-[12.5px] text-ink-2" data-modifiers>
          <span className="font-semibold">{t('widgets.perio.assess.modifiers')}</span> {g.modifiers.map((m) => pick(m.reason, lang)).join(lang === 'ar' ? '؛ ' : '; ')}
        </p>
      )}
      <ProposalBox name="grade" label={t('widgets.perio.assess.grade')} options={GRADE_OPTIONS} suggestion={g.suggested && { value: g.suggested.value, reason: g.suggested.reason }} missing={g.missing} stored={data.grade} lang={lang} onSet={(v) => commit(setChoice(data, 'grade', v))} />
      <ProposalBox name="extent" label={t('widgets.perio.assess.extent')} options={EXTENT_OPTIONS} suggestion={e.suggested && { value: e.suggested.value, reason: e.suggested.reason }} missing={[]} stored={data.extentPattern} lang={lang} onSet={(v) => commit(setChoice(data, 'extentPattern', v))} />
      <p className="text-[12px] text-ink-3">{t('widgets.proposal.hint')}</p>
    </section>
  );
}

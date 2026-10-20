import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Minus, Plus } from 'lucide-react';
import { PATIENT_REMINDER_TIMES, PATIENT_RHYTHM_GROUPS, patientReviewLinkSchema, type PatientReminders, type PatientRhythmGroup } from '@casecapture/shared';
import { useSettings } from '@/app/stores';
import { Card, Field, Input, Segmented, SectionTitle, Switch, cx } from '@/ui/primitives';

/**
 * Settings -> "Patient reminders": the dentist's choices for the patient page that brings patients back. One synced preference (`patientReminders`): the main switch, the rhythm of each
 * specialty (a visit every N weeks, a gentle note after N weeks of silence), which messages go, the Google review link and the time of day. Every change is saved at once.
 */

export const EVERY_MAX = 52;
export const AFTER_MAX = 60;

const MESSAGES = [
  ['dayBefore', 'dayBefore'],
  ['confirm', 'confirm'],
  ['checkin', 'checkin'],
  ['late', 'late'],
  ['finished', 'finished'],
] as const satisfies readonly (readonly [keyof PatientReminders['msgs'], string])[];

/** A control of "N weeks" with a minus and a plus (each 44 px). */
function Stepper({ value, min, max, onChange, what, className }: { value: number; min: number; max: number; onChange: (v: number) => void; what: string; className?: string }) {
  const { t } = useTranslation();
  const btn = 'grid h-11 w-11 shrink-0 place-items-center text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink disabled:pointer-events-none disabled:opacity-40';
  return (
    <div role="group" aria-label={what} className={cx('flex h-11 items-stretch overflow-hidden rounded-[10px] border border-line bg-surface', className)}>
      <button type="button" className={cx(btn, 'border-e border-line')} aria-label={t('patientRetention.settings.stepDown', { what })} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        <Minus className="size-4" aria-hidden />
      </button>
      <span className="grid min-w-0 flex-1 place-items-center px-2 text-[14px] font-semibold tabular-nums text-ink" aria-live="polite">
        {t('patientRetention.settings.weeks', { count: value })}
      </span>
      <button type="button" className={cx(btn, 'border-s border-line')} aria-label={t('patientRetention.settings.stepUp', { what })} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/** The Google review link: kept as typed while the dentist writes, saved when the box is left (or Enter) and only when it is empty or an https address. */
function ReviewLink({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const parsed = patientReviewLinkSchema.safeParse(shown);
  const bad = draft !== null && !parsed.success;
  const commit = () => {
    if (draft === null) return;
    if (parsed.success) {
      if (parsed.data !== value) onSave(parsed.data);
      setDraft(null);
    }
  };
  return (
    <Field label={t('patientRetention.settings.reviewLabel')} htmlFor="reminders-review" hint={t('patientRetention.settings.reviewHint')}>
      <Input
        id="reminders-review"
        type="url"
        inputMode="url"
        dir="ltr"
        autoComplete="off"
        spellCheck={false}
        maxLength={400}
        placeholder={t('patientRetention.settings.reviewPlaceholder')}
        value={shown}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? 'reminders-review-error' : undefined}
        className={bad ? '!border-danger' : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
      {bad && (
        <p id="reminders-review-error" role="alert" className="text-[12.5px] font-medium leading-snug text-danger">
          {t('patientRetention.settings.reviewError')}
        </p>
      )}
    </Field>
  );
}

function RhythmRow({ group, row, off, onChange }: { group: PatientRhythmGroup; row: PatientReminders['rhythm'][PatientRhythmGroup]; off: boolean; onChange: (p: Partial<typeof row>) => void }) {
  const { t } = useTranslation();
  const name = t(`patientRetention.settings.group.${group}.name`);
  const dim = !row.on;
  const everyLabel = t('patientRetention.settings.colEvery');
  const afterLabel = t('patientRetention.settings.colAfter');
  return (
    <li
      data-testid={`reminders-row-${group}`}
      className="flex flex-col gap-3 px-4 py-3.5 sm:grid sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_3rem] sm:items-center sm:gap-4"
    >
      <div className="flex items-start justify-between gap-3 sm:contents">
        <div className={cx('min-w-0', dim && 'opacity-55')}>
          <p className="text-[14.5px] font-semibold text-ink">{name}</p>
          <p className="text-[12.5px] leading-snug text-ink-3">{t(`patientRetention.settings.group.${group}.sub`)}</p>
        </div>
        {/* On a phone the switch sits beside the name; on a wider screen it is the last column. */}
        <div className="shrink-0 sm:order-last sm:flex sm:justify-end">
          <Switch id={`reminders-${group}-on`} checked={row.on} disabled={off} onChange={(v) => onChange({ on: v })} label={<span className="sr-only">{t('patientRetention.settings.groupSwitch', { group: name })}</span>} />
        </div>
      </div>
      <div className={cx('flex flex-col gap-1.5', dim && 'opacity-55')}>
        <span className="text-[12.5px] font-semibold text-ink-2 sm:hidden">{everyLabel}</span>
        <Stepper value={row.every} min={1} max={EVERY_MAX} what={`${name}, ${everyLabel}`} onChange={(v) => onChange({ every: v })} className="w-full sm:max-w-[10rem]" />
      </div>
      <div className={cx('flex flex-col gap-1.5', dim && 'opacity-55')}>
        <span className="text-[12.5px] font-semibold text-ink-2 sm:hidden">{afterLabel}</span>
        <Stepper value={row.after} min={1} max={AFTER_MAX} what={`${name}, ${afterLabel}`} onChange={(v) => onChange({ after: v })} className="w-full sm:max-w-[10rem]" />
      </div>
    </li>
  );
}

export function PatientRemindersTab() {
  const { t } = useTranslation();
  const prefs = useSettings((s) => s.patientReminders);
  const save = (next: PatientReminders) => useSettings.getState().patch({ patientReminders: next });
  const off = !prefs.on;
  return (
    <div className="flex flex-col gap-5" data-testid="patient-reminders">
      <Card className="p-4 sm:p-5">
        <SectionTitle title={t('patientRetention.settings.title')} subtitle={t('patientRetention.settings.intro')} />
        <div className="flex flex-col gap-1.5 border-t border-line pt-4">
          <Switch id="reminders-main" checked={prefs.on} onChange={(v) => save({ ...prefs, on: v })} label={t('patientRetention.settings.mainLabel')} />
          <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('patientRetention.settings.mainHint')}</p>
        </div>

        <fieldset disabled={off} className={cx('m-0 mt-5 min-w-0 border-0 p-0 transition-opacity duration-150', off && 'opacity-55')}>
          <legend className="mb-2 p-0 text-[13px] font-semibold text-ink-2">{t('patientRetention.settings.tableTitle')}</legend>
          <div className="overflow-hidden rounded-[var(--radius)] border border-line">
            <div className="hidden grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_3rem] items-center gap-4 border-b border-line bg-surface-2 px-4 py-2.5 text-[12.5px] font-semibold text-ink-2 sm:grid" aria-hidden>
              <span>{t('patientRetention.settings.colSpecialty')}</span>
              <span>{t('patientRetention.settings.colEvery')}</span>
              <span>{t('patientRetention.settings.colAfter')}</span>
              <span className="text-end">{t('patientRetention.settings.colOn')}</span>
            </div>
            <ul className="divide-y divide-line">
              {PATIENT_RHYTHM_GROUPS.map((g) => (
                <RhythmRow key={g} group={g} row={prefs.rhythm[g]} off={off} onChange={(p) => save({ ...prefs, rhythm: { ...prefs.rhythm, [g]: { ...prefs.rhythm[g], ...p } } })} />
              ))}
            </ul>
          </div>
          <p className="mt-2.5 text-[12.5px] leading-snug text-ink-3">{t('patientRetention.settings.tableHint')}</p>
        </fieldset>
        {off && (
          <p role="status" className="mt-3 text-[12.5px] font-medium leading-snug text-ink-2">
            {t('patientRetention.settings.offHint')}
          </p>
        )}
      </Card>

      <Card className="p-4 sm:p-5">
        <SectionTitle title={t('patientRetention.settings.receiveTitle')} />
        <fieldset disabled={off} className={cx('m-0 min-w-0 border-0 p-0 transition-opacity duration-150', off && 'opacity-55')}>
          <legend className="sr-only">{t('patientRetention.settings.receiveTitle')}</legend>
          <ul className="divide-y divide-line border-t border-line">
            {MESSAGES.map(([key, name]) => (
              <li key={key} className="flex flex-col gap-1.5 py-3.5">
                <Switch
                  id={`reminders-msg-${key}`}
                  checked={prefs.msgs[key]}
                  disabled={off}
                  onChange={(v) => save({ ...prefs, msgs: { ...prefs.msgs, [key]: v } })}
                  label={t(`patientRetention.settings.msg.${name}.label`)}
                />
                <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t(`patientRetention.settings.msg.${name}.hint`)}</p>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-5 border-t border-line pt-4">
            <ReviewLink value={prefs.review} onSave={(v) => save({ ...prefs, review: v })} />
            <Field label={t('patientRetention.settings.timeLabel')} hint={t('patientRetention.settings.timeHint')}>
              <Segmented
                value={prefs.time}
                onChange={(v) => save({ ...prefs, time: v })}
                options={PATIENT_REMINDER_TIMES.map((v) => ({ value: v, label: t(`patientRetention.settings.time.${v}`) }))}
              />
            </Field>
          </div>
        </fieldset>
      </Card>
    </div>
  );
}

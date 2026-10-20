import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Minus, Plus, Star } from 'lucide-react';
import { PATIENT_REMINDER_TIMES, PATIENT_RHYTHM_GROUPS, patientFacebookLinkSchema, patientReviewLinkSchema, type PatientReminders, type PatientRhythmGroup } from '@casecapture/shared';
import { useSettings } from '@/app/stores';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/storage/db';
import { Card, Field, Input, Segmented, SectionTitle, Switch, cx } from '@/ui/primitives';
import { UpgradeLink } from '@/features/share/ShareLimitUi';
import { isProDentist } from './context';
import { finishedThisMonth } from './finishedCount';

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

/**
 * A review link (Google or Facebook): kept as typed while the dentist writes, saved when the box is left (or Enter) and only when it is empty or a valid https address. Part of Pro: for anyone else the box is read only
 * and wears the Pro badge.
 */
function ReviewLink({ id, kind, value, locked, onSave }: { id: string; kind: 'google' | 'facebook'; value: string; locked: boolean; onSave: (v: string) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const parsed = (kind === 'google' ? patientReviewLinkSchema : patientFacebookLinkSchema).safeParse(shown);
  const bad = !locked && draft !== null && !parsed.success;
  const prefix = kind === 'google' ? 'review' : 'reviewFb';
  const commit = () => {
    if (draft === null || locked) return;
    if (parsed.success) {
      if (parsed.data !== value) onSave(parsed.data);
      setDraft(null);
    }
  };
  return (
    <Field
      label={
        <span className="inline-flex items-center gap-2">
          {t(`patientRetention.settings.${prefix}Label`)}
          {locked && <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-bold text-warn">{t('patientRetention.settings.proBadge')}</span>}
        </span>
      }
      htmlFor={id}
      hint={locked ? t('patientRetention.settings.reviewLockedHint') : t(`patientRetention.settings.${prefix}Hint`)}
    >
      <Input
        id={id}
        type="url"
        inputMode="url"
        dir="ltr"
        autoComplete="off"
        spellCheck={false}
        maxLength={400}
        placeholder={t(`patientRetention.settings.${prefix}Placeholder`)}
        value={shown}
        readOnly={locked}
        aria-readonly={locked || undefined}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? `${id}-error` : undefined}
        className={bad ? '!border-danger' : locked ? 'cursor-not-allowed opacity-70' : undefined}
        onChange={(e) => !locked && setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
      {bad && (
        <p id={`${id}-error`} role="alert" className="text-[12.5px] font-medium leading-snug text-danger">
          {t(`patientRetention.settings.${prefix}Error`)}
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
  const pro = isProDentist();
  // Patients who finished this month and would have been invited to review the clinic with Pro (counted on this device).
  const cases = useLiveQuery(() => db.cases.filter((c) => !!c.patientPage && !c.deletedAt).toArray(), [], null);
  const missed = pro || !cases ? 0 : finishedThisMonth(cases);
  return (
    <div className="flex flex-col gap-5" data-testid="patient-reminders">
      <Card className="p-4 sm:p-5">
        <SectionTitle title={t('patientRetention.settings.title')} subtitle={t('patientRetention.settings.intro')} />
        <div className="flex flex-col gap-1.5 border-t border-line pt-4">
          <Switch id="reminders-main" checked={prefs.on} onChange={(v) => save({ ...prefs, on: v })} label={t('patientRetention.settings.mainLabel')} />
          <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('patientRetention.settings.mainHint')}</p>
        </div>

        <Link to="/feedback" className="mt-3 inline-flex min-h-11 items-center gap-2 text-[13.5px] font-semibold text-accent-text underline-offset-2 hover:underline" data-testid="reminders-feedback-link">
          <Star className="size-4" aria-hidden />
          {t('feedback.seeAll')}
        </Link>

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
            <ReviewLink id="reminders-review" kind="google" value={prefs.review} locked={!pro} onSave={(v) => save({ ...prefs, review: v })} />
            <ReviewLink id="reminders-review-fb" kind="facebook" value={prefs.reviewFb ?? ''} locked={!pro} onSave={(v) => save({ ...prefs, reviewFb: v })} />
            {!pro && (
              <div className="-mt-2 rounded-xl bg-surface-2 p-3" data-testid="reminders-review-missed">
                <p className="text-[13px] leading-snug text-ink-2">{missed > 0 ? t('patientRetention.settings.missed', { count: missed }) : t('patientRetention.settings.missed_zero')}</p>
                <UpgradeLink className="mt-1 inline-flex min-h-11 items-center text-[13px] font-semibold text-accent-text underline-offset-2 hover:underline" testId="reminders-review-upgrade">
                  {t('patientRetention.settings.upgrade')}
                </UpgradeLink>
              </div>
            )}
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

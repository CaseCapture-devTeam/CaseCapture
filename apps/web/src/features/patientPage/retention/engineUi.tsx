import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Clock, Crown, Lock, Star } from 'lucide-react';
import { useSettings } from '@/app/stores';
import { db } from '@/storage/db';
import { cx } from '@/ui/primitives';
import { UpgradeLink } from '@/features/share/ShareLimitUi';
import { missedByLock, refreshEngine, useEngine, type MissedByLock } from './engine';
import { normalizeReminders } from './prefs';

/**
 * The look of the patient engine's free cases, the same everywhere it shows (Home row, Patient feedback, Settings -> Patient reminders, the portfolio card): a small meter ("Free: 2 of 3 cases", or the Pro mark) and the
 * calm locked card (what Pro would do for this dentist, the dentist's own missed numbers, Upgrade). Never a wall: the patients' private ratings are always collected.
 */

/** Ask the server where the dentist stands once when a screen that shows the meter opens (quietly; at most once in 30 s). */
export function useEngineLoaded(): ReturnType<typeof useEngine> {
  useEffect(() => refreshEngine(30_000), []);
  return useEngine();
}

/** "Free: 2 of 3 cases" with a dot for each free case, or the Pro mark. */
export function EngineMeter({ className, testId = 'engine-meter' }: { className?: string; testId?: string }) {
  const { t } = useTranslation();
  const e = useEngine();
  if (e.pro) {
    return (
      <span className={cx('inline-flex items-center gap-1.5 rounded-full bg-warn-soft px-2.5 py-1 text-[12.5px] font-bold text-warn', className)} data-testid={testId} data-pro="1" aria-label={t('patientEngine.meter.proAria')}>
        <Crown className="size-3.5 shrink-0" aria-hidden />
        {t('patientEngine.meter.pro')}
      </span>
    );
  }
  const used = Math.min(e.used, e.free);
  return (
    <span
      className={cx('inline-flex max-w-full items-center gap-2 rounded-full bg-surface-2 px-2.5 py-1 text-[12.5px] font-semibold text-ink-2', className)}
      data-testid={testId}
      data-used={used}
      data-free={e.free}
      role="img"
      aria-label={e.free === 0 ? t('patientEngine.meter.none') : t('patientEngine.meter.aria', { used, free: e.free })}
    >
      {e.free > 0 && e.free <= 8 && (
        <span className="flex shrink-0 items-center gap-1" aria-hidden>
          {Array.from({ length: e.free }, (_, i) => (
            <span key={i} className={cx('size-2 rounded-full', i < used ? 'bg-accent' : 'bg-line-strong')} />
          ))}
        </span>
      )}
      <span className="min-w-0">{e.free === 0 ? t('patientEngine.meter.none') : t('patientEngine.meter.free', { used, free: e.free })}</span>
    </span>
  );
}

/** What the engine would have done for the dentist's cases that have no free place (their own data, on this device). Null until the cases are read. */
export function useMissed(): MissedByLock | null {
  const e = useEngine();
  const cases = useLiveQuery(() => db.cases.filter((c) => !!c.patientPage && !c.deletedAt).toArray(), [], null);
  const prefsRaw = useSettings((s) => s.patientReminders);
  const prefs = useMemo(() => normalizeReminders(prefsRaw), [prefsRaw]);
  return useMemo(() => (cases ? missedByLock(cases, (id) => e.allows(id), prefs) : null), [cases, e, prefs]);
}

/** The dentist has no free case left (and is not on Pro): the engine's extras are Pro for every case that has not used it yet. */
export const engineLocked = (e: ReturnType<typeof useEngine>): boolean => !e.pro && e.used >= e.free;

/** The class of the "Upgrade to Pro" button (a link to the Plans page). */
export const upgradeButtonCls = 'inline-flex h-10 w-fit items-center justify-center gap-2 rounded-[10px] bg-accent px-4 text-sm font-semibold text-on-accent shadow-sm transition-colors duration-150 hover:bg-accent-hover pointer-coarse:h-11';

/**
 * The calm locked card: shows only when the dentist has no free case left. It says what is limited, what Pro would do for THIS dentist's patients (the dentist's own silent / finished numbers) and offers Upgrade.
 * `compact` drops the long explanation (for a card that already explains the feature around it).
 */
export function EngineLockCard({ className, compact = false, testId = 'engine-lock' }: { className?: string; compact?: boolean; testId?: string }) {
  const { t } = useTranslation();
  const e = useEngine();
  const missed = useMissed();
  if (!engineLocked(e)) return null;
  const none = !missed || (missed.silent === 0 && missed.finished === 0);
  return (
    <div role="note" className={cx('flex min-w-0 flex-col gap-2 rounded-xl border border-line bg-surface-2 p-3.5', className)} data-testid={testId}>
      <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[14px] font-bold text-ink">
        <Lock className="size-4 shrink-0 text-ink-3" aria-hidden />
        <span className="min-w-0">{e.free > 0 ? t('patientEngine.lock.title', { free: e.free }) : t('patientEngine.lock.titleZero')}</span>
      </p>
      {!compact && <p className="m-0 text-[13px] leading-snug text-ink-2">{e.free > 0 ? t('patientEngine.lock.body', { free: e.free }) : t('patientEngine.lock.bodyZero')}</p>}
      {missed && missed.silent > 0 && (
        <p className="m-0 flex items-start gap-2 text-[13px] font-medium leading-snug text-warn" data-testid={`${testId}-silent`}>
          <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0">{t('patientEngine.lock.silent', { count: missed.silent, weeks: missed.weeks ?? 0 })}</span>
        </p>
      )}
      {missed && missed.finished > 0 && (
        <p className="m-0 flex items-start gap-2 text-[13px] font-medium leading-snug text-ink-2" data-testid={`${testId}-finished`}>
          <Star className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0">{t('patientEngine.lock.finished', { count: missed.finished })}</span>
        </p>
      )}
      {none && <p className="m-0 text-[13px] leading-snug text-ink-2">{t('patientEngine.lock.gain')}</p>}
      <p className="m-0 text-[12.5px] leading-snug text-ink-3">{t('patientEngine.lock.always')}</p>
      <UpgradeLink className={upgradeButtonCls} testId={`${testId}-upgrade`}>
        {t('patientEngine.lock.upgrade')}
      </UpgradeLink>
    </div>
  );
}

/** Inside a case's patient-page window: whether THIS page uses one of the free cases, or (no free case left) the calm locked card. Nothing for a Pro dentist. */
export function CaseEngineLine({ pageId, className }: { pageId: string | null; className?: string }) {
  const { t } = useTranslation();
  const e = useEngineLoaded();
  const remindersOn = useSettings((s) => normalizeReminders(s.patientReminders).on);
  // With "Patient reminders" switched off the page is built without the engine's cards anyway: nothing to say.
  if (e.pro || !remindersOn) return null;
  if (!e.allows(pageId)) return <EngineLockCard className={className} compact testId="pp-engine-lock" />;
  return (
    <p className={cx('m-0 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-xl bg-surface-2 px-3 py-2.5 text-[13px] leading-snug text-ink-2', className)} data-testid="pp-engine-line" data-used={e.enrolled(pageId) ? '1' : '0'}>
      <EngineMeter testId="pp-engine-meter" />
      <span className="min-w-0 flex-1 basis-56">{e.enrolled(pageId) ? t('patientEngine.caseLine.used', { free: e.free }) : t('patientEngine.caseLine.open', { left: e.left, free: e.free })}</span>
    </p>
  );
}

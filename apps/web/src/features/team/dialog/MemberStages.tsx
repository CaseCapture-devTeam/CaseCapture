import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import type { TeamMember } from '../journal';

/** How long the lead can keep ticking before the change is sent: one save for a burst of taps. */
export const STAGE_SAVE_DELAY_MS = 400;

const quickLink = 'inline-flex min-h-11 items-center rounded-lg px-1 text-[13px] font-semibold text-accent-text underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50';

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

/**
 * The stages one colleague owns, changed in place. "Can edit": a tick per stage (they tick the steps and add photos on the ticked ones, and only see the
 * rest), with All / None when there are many. "Can only view": one plain line. A change is saved by itself after a short pause; while it is saved the
 * boxes rest, and if it fails the ticks go back to what the case really has. The list is kept when the colleague is switched to "Can only view".
 */
export function MemberStages({
  member,
  stages,
  disabled,
  onSave,
}: {
  member: TeamMember;
  stages: { id: string; title: string }[];
  /** Another change of this colleague (role, removal) is under way. */
  disabled: boolean;
  /** Saves the stages; true when it worked. The parent says "Saved" or the problem, and reads the people again. */
  onSave: (m: TeamMember, stageIds: string[]) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const known = member.stageIds ?? [];
  const knownKey = known.join('\n');
  const [ticks, setTicks] = useState<string[]>(known);
  const [saving, setSaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ ticks, member, stages, known, onSave });
  latest.current = { ticks, member, stages, known, onSave };
  const mounted = useRef(true);

  // What the case says (after a reload) replaces the ticks, unless a change of the lead's is waiting to be saved.
  useEffect(() => {
    if (timer.current === null && !saving) setTicks(latest.current.known);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [knownKey]);

  const flush = useCallback(async () => {
    timer.current = null;
    const { ticks: want, member: m, stages: all, known: was, onSave: save } = latest.current;
    // Only stages the case still has are sent: one that is gone is dropped here.
    const ids = all.filter((s) => want.includes(s.id)).map((s) => s.id);
    if (sameSet(ids, was)) {
      if (mounted.current) setTicks(was);
      return;
    }
    if (mounted.current) setSaving(true);
    const ok = await save(m, ids);
    if (!mounted.current) return;
    setSaving(false);
    if (!ok) setTicks(was);
  }, []);

  const change = (next: string[]) => {
    setTicks(next);
    if (timer.current) clearTimeout(timer.current);
    // `latest` is read when the timer fires, so it carries the newest ticks.
    latest.current.ticks = next;
    timer.current = setTimeout(() => void flush(), STAGE_SAVE_DELAY_MS);
  };

  // Closing the dialog right after a tick still saves it.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) {
        clearTimeout(timer.current);
        void flush();
      }
    };
  }, [flush]);

  if (member.role !== 'contributor') {
    return (
      <p className="ps-12 text-[12.5px] leading-snug text-ink-3" data-testid="team-member-viewonly">
        {t('team.dialog.memberViewOnly')}
      </p>
    );
  }
  if (stages.length === 0) return null;

  const rest = disabled || saving;
  const pick = (id: string) => change(ticks.includes(id) ? ticks.filter((x) => x !== id) : [...ticks, id]);
  return (
    <fieldset className="flex flex-col gap-0.5 ps-12" aria-busy={saving || undefined} data-testid="team-member-stages" data-saving={saving ? 'yes' : undefined}>
      <legend className="mb-1 text-[13px] font-semibold text-ink-2">{t('team.dialog.memberStages', { name: member.name })}</legend>
      <p className="mb-0.5 text-[12.5px] leading-snug text-ink-3">{t('team.dialog.memberStagesHint')}</p>
      {stages.length >= 3 && (
        <div className="flex items-center gap-3">
          <button type="button" className={quickLink} disabled={rest} onClick={() => change(stages.map((s) => s.id))}>
            {t('team.dialog.stagesAll')}
          </button>
          <button type="button" className={quickLink} disabled={rest} onClick={() => change([])}>
            {t('team.dialog.stagesNone')}
          </button>
        </div>
      )}
      {stages.map((s) => (
        <label key={s.id} className={cx('flex min-h-11 items-center gap-3 rounded-lg px-1 text-[14.5px] text-ink hover:bg-surface-2', rest ? 'cursor-not-allowed opacity-70' : 'cursor-pointer')}>
          <input type="checkbox" checked={ticks.includes(s.id)} disabled={rest} onChange={() => pick(s.id)} className="size-[18px] rounded accent-[var(--accent)]" />
          <span className="min-w-0 break-words">{s.title}</span>
        </label>
      ))}
    </fieldset>
  );
}

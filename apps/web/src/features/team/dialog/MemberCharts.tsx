import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import type { TeamMember } from '../journal';

/**
 * "May edit the tooth charts" for one colleague who can edit, changed in place. The change is saved at once; while it is saved the box rests, and if it fails the
 * tick goes back to what the case really has. Nothing for the lead and for a colleague who can only view (they never have the permission).
 */
export function MemberCharts({ member, disabled, onSave }: { member: TeamMember; disabled: boolean; onSave: (m: TeamMember, on: boolean) => Promise<boolean> }) {
  const { t } = useTranslation();
  const known = member.charts === true;
  const [on, setOn] = useState(known);
  const [saving, setSaving] = useState(false);
  // What the case says (after a reload) replaces the tick, unless a change is being saved.
  useEffect(() => {
    if (!saving) setOn(known);
  }, [known, saving]);
  if (member.role !== 'contributor') return null;
  const rest = disabled || saving;
  const change = async (next: boolean) => {
    setOn(next);
    setSaving(true);
    const ok = await onSave(member, next);
    setSaving(false);
    if (!ok) setOn(known);
  };
  return (
    <div className="flex flex-col gap-0.5 ps-12" data-testid="team-member-charts" data-saving={saving ? 'yes' : undefined}>
      <label className={cx('flex min-h-11 items-center gap-3 rounded-lg px-1 text-[14.5px] text-ink hover:bg-surface-2', rest ? 'cursor-not-allowed opacity-70' : 'cursor-pointer')}>
        <input type="checkbox" checked={on} disabled={rest} onChange={(e) => void change(e.target.checked)} className="size-[18px] rounded accent-[var(--accent)]" />
        <span className="min-w-0 break-words">{t('team.charts.perm.label')}</span>
      </label>
      <p className="ps-9 text-[12.5px] leading-snug text-ink-3">{t('team.charts.perm.memberHint')}</p>
    </div>
  );
}

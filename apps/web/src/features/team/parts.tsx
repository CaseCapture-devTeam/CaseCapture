import { useTranslation } from 'react-i18next';
import { Crown, Eye, FlaskConical, Pencil } from 'lucide-react';
import { Avatar } from '@/features/support/parts';
import { Badge, cx } from '@/ui/primitives';
import { useRelativeTime } from '@/lib/hooks';
import type { TeamMember, TeamRole } from './journal';

/** Small pieces the team screens share. */

/** "Sample": the case is made up. Said in words and with an icon, never by colour alone. */
export function SampleBadge({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <Badge tone="warn" className={cx('shrink-0', className)}>
      <FlaskConical className="size-3" aria-hidden />
      {t('team.sampleBadge')}
    </Badge>
  );
}

const ROLE_ICON = { lead: Crown, contributor: Pencil, viewer: Eye } as const;

/** What the person may do in this case. `you` is for the viewer's own role on a card ("You lead"). */
export function RoleChip({ role, you }: { role: TeamRole; you?: boolean }) {
  const { t } = useTranslation();
  const Icon = ROLE_ICON[role];
  const label = role === 'lead' ? (you ? t('team.role.youLead') : t('team.role.lead')) : t(`team.role.${role}`);
  return (
    <Badge tone={role === 'viewer' ? 'neutral' : 'accent'} className="shrink-0">
      <Icon className="size-3" aria-hidden />
      {label}
    </Badge>
  );
}

/** The team as overlapping initials, with the names for screen readers. `spread`: side by side with a small gap instead of overlapping, so no initials are covered (the case page's header). */
export function MemberStack({ members, max = 4, spread = false }: { members: readonly Pick<TeamMember, 'userId' | 'name'>[]; max?: number; spread?: boolean }) {
  const { t } = useTranslation();
  const shown = members.slice(0, max);
  const more = members.length - shown.length;
  return (
    <span className="inline-flex items-center" role="img" aria-label={t('team.membersLabel', { names: members.map((m) => m.name).join(', ') })}>
      <span className={spread ? 'flex gap-1' : 'flex -space-x-1.5 rtl:space-x-reverse'} aria-hidden>
        {shown.map((m) => (
          <span key={m.userId} className={spread ? 'rounded-full' : 'rounded-full ring-2 ring-surface'}>
            <Avatar kind="person" name={m.name} />
          </span>
        ))}
      </span>
      {more > 0 && (
        <span aria-hidden className="ms-1.5 text-[12px] font-semibold text-ink-3 tnum">
          +{more}
        </span>
      )}
    </span>
  );
}

/** "3 days ago" in the app's own wording. */
export function useWhen(): (ms: number | null) => string {
  const rel = useRelativeTime();
  const { t } = useTranslation();
  return (ms) => (ms === null || !(ms > 0) ? t('team.card.noActivity') : rel(ms));
}

/** A thin bar with the steps done out of the steps there are. */
export function StepsBar({ done, total, className }: { done: number; total: number; className?: string }) {
  const { t } = useTranslation();
  if (total <= 0) return null;
  return (
    <div className={cx('flex items-center gap-2', className)}>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={t('team.stepsLabel', { done, total })} className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full origin-left rounded-full bg-ok-fill rtl:origin-right" style={{ transform: `scaleX(${done / total})` }} />
      </div>
      <span aria-hidden className="shrink-0 text-[12px] font-semibold text-ink-2 tnum">
        {t('team.stepsShort', { done, total })}
      </span>
    </div>
  );
}

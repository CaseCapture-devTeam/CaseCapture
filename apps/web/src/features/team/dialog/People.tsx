import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Link2, Mail, Plus, Trash2, UserPlus } from 'lucide-react';
import type { TeamEmailInviteDto } from '@casecapture/shared';
import { getSpecialty } from '@/app/stores';
import { Avatar } from '@/features/support/parts';
import { formatDate } from '@/features/billing/logic';
import { useRelativeTime } from '@/lib/hooks';
import { Badge, Button, IconButton, cx } from '@/ui/primitives';
import type { TeamMember } from '../journal';
import { RoleChip } from '../parts';
import type { Invite } from '../store';
import { MemberCharts } from './MemberCharts';
import { MemberStages } from './MemberStages';

export type Loadable<T> = 'loading' | 'error' | T;

const roleWord = (t: (k: string) => string, role?: 'viewer' | 'contributor'): string => (role === 'viewer' ? t('team.dialog.roleView') : t('team.dialog.roleEdit'));

function ListShell<T>({ data, reload, empty, children }: { data: Loadable<T[]>; reload: () => void; empty: string; children: (rows: T[]) => ReactNode }) {
  const { t } = useTranslation();
  if (data === 'loading') return <div role="status" aria-busy aria-label={t('common.loading')} className="h-12 animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none" />;
  if (data === 'error')
    return (
      <p className="text-[13.5px] text-danger" role="alert">
        {t('team.dialog.loadError')}{' '}
        <button type="button" onClick={reload} className="min-h-11 font-semibold underline">
          {t('common.retry')}
        </button>
      </p>
    );
  if (data.length === 0)
    return (
      <p className="flex items-center gap-2 py-2 text-[13.5px] text-ink-3">
        <UserPlus className="size-4" aria-hidden />
        {empty}
      </p>
    );
  return <>{children(data)}</>;
}

/**
 * The links that are made and not used yet: what they give, for whom (when bound to an account), when they stop working, Copy and Revoke. A link that WAS used
 * stays here for a week and says who used it and when ("Used by Dr X, joined 5 minutes ago"), with "Make a new link" (the same terms, one tap).
 */
export function PendingLinks({
  invites,
  reload,
  onCopy,
  onRevoke,
  onAgain,
}: {
  invites: Loadable<Invite[]>;
  reload: () => void;
  onCopy: (i: Invite) => void;
  onRevoke: (i: Invite) => void;
  /** "Make a new link" on a used link: a fresh link with the same terms. */
  onAgain?: (i: Invite) => void;
}) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  return (
    <section aria-labelledby="team-pending-h" className="flex flex-col gap-1" data-testid="team-pending">
      <h3 id="team-pending-h" className="text-[15px] font-bold text-ink">
        {t('team.dialog.pendingTitle')}
      </h3>
      <ListShell data={invites} reload={reload} empty={t('team.dialog.pendingNone')}>
        {(rows) => (
          <ul className="flex flex-col divide-y divide-line">
            {rows.map((i) => {
              const what = roleWord(t, i.role);
              if (i.usedBy) {
                return (
                  <li key={i.inviteId} className="flex min-h-14 items-center gap-2 py-1.5" data-invite={i.inviteId} data-invite-used>
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ok-soft text-ok">
                      <Link2 className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-semibold text-ink" data-testid="team-link-used-by">
                        {t('team.dialog.usedBy', { name: i.usedBy.name, interpolation: { escapeValue: false } })}
                      </div>
                      <div className="text-[12.5px] text-ink-3">{t('team.dialog.usedJoined', { when: rel(i.usedBy.joinedAt), what: what.toLowerCase() })}</div>
                    </div>
                    {onAgain && (
                      <Button size="sm" variant="secondary" icon={<Plus className="size-4" aria-hidden />} className="min-h-11" onClick={() => onAgain(i)} data-testid="team-link-again">
                        {t('team.dialog.newLink')}
                      </Button>
                    )}
                  </li>
                );
              }
              return (
                <li key={i.inviteId} className="flex min-h-14 items-center gap-2 py-1.5" data-invite={i.inviteId}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 text-ink-3">
                    <Link2 className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-semibold text-ink">
                      {what}
                      {i.forUser ? ` · ${i.forUser.name ? t('team.dialog.pendingFor', { name: i.forUser.name }) : t('team.dialog.pendingForSomeone')}` : ''}
                    </div>
                    {i.expiresAt ? <div className="text-[12.5px] text-ink-3">{t('team.dialog.pendingRow', { date: formatDate(i.expiresAt, i18n.language) })}</div> : null}
                  </div>
                  <IconButton label={t('team.dialog.copyOneLabel', { role: what })} variant="ghost" onClick={() => onCopy(i)}>
                    <Copy className="size-[18px]" />
                  </IconButton>
                  <Button size="sm" variant="ghost" className="text-danger hover:text-danger" aria-label={t('team.dialog.revokeLabel', { role: what })} onClick={() => onRevoke(i)}>
                    {t('team.dialog.revoke')}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </ListShell>
    </section>
  );
}

/** The colleagues on the case: who, what they may do (changeable), the stages they own (ticked in place), since when, and Remove. */
export function MemberList({
  members,
  reload,
  stages,
  busyId,
  onRole,
  onStages,
  onCharts,
  onRemove,
  emailInvites,
  onCancelEmail,
  onDeliver,
}: {
  members: Loadable<TeamMember[]>;
  reload: () => void;
  stages: { id: string; title: string }[];
  busyId: string | null;
  onRole: (m: TeamMember, role: 'viewer' | 'contributor') => void;
  /** Saves the stages a colleague owns; true when it worked. */
  onStages: (m: TeamMember, stageIds: string[]) => Promise<boolean>;
  /** Saves "may edit the tooth charts" for a colleague; true when it worked. */
  onCharts?: (m: TeamMember, on: boolean) => Promise<boolean>;
  onRemove: (m: TeamMember) => void;
  /** Round 7: the invitations by e-mail that still wait (shown as rows under the colleagues, each with "Cancel invitation"). */
  emailInvites?: Loadable<TeamEmailInviteDto[]>;
  onCancelEmail?: (i: TeamEmailInviteDto) => void;
  /** "Deliver now" for a colleague who has no key yet: look for news and lock the key for what they have registered. Resolves what came of it. */
  onDeliver?: (m: TeamMember) => Promise<'delivered' | 'waiting' | 'failed'>;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const [delivering, setDelivering] = useState<string | null>(null);
  const [delivered, setDelivered] = useState<Record<string, 'delivered' | 'waiting' | 'failed'>>({});
  const deliver = async (m: TeamMember) => {
    if (!onDeliver || delivering) return;
    setDelivering(m.userId);
    try {
      const result = await onDeliver(m);
      setDelivered((d) => ({ ...d, [m.userId]: result }));
    } finally {
      setDelivering(null);
    }
  };
  return (
    <section aria-labelledby="team-members-h" className="flex flex-col gap-1" data-testid="team-members">
      <h3 id="team-members-h" className="text-[15px] font-bold text-ink">
        {t('team.dialog.membersTitle')}
      </h3>
      <ListShell data={members} reload={reload} empty={t('team.dialog.membersNone')}>
        {(rows) => (
          <ul className="flex flex-col divide-y divide-line">
            {rows.map((m) => {
              const sp = m.specialty ? getSpecialty(m.specialty) : null;
              return (
                <li key={m.userId} className="flex flex-col gap-2 py-2.5" data-member={m.userId}>
                  <div className="flex items-center gap-3">
                    <Avatar kind="person" name={m.name} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-semibold text-ink">{m.name}</div>
                      <div className="truncate text-[12.5px] text-ink-3">
                        {[sp ? (ar && sp.nameAr ? sp.nameAr : sp.name) : '', t('team.dialog.since', { date: formatDate(m.joinedAt, i18n.language) })].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    {m.role === 'contributor' && m.charts === true && (
                      <span data-testid="team-member-charts-label">
                        <Badge tone="neutral">{t('team.charts.perm.badge')}</Badge>
                      </span>
                    )}
                    <RoleChip role={m.role} />
                    <IconButton label={t('team.dialog.remove', { name: m.name })} variant="ghost" disabled={busyId === m.userId} onClick={() => onRemove(m)}>
                      <Trash2 className="size-[18px]" />
                    </IconButton>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 ps-12">
                    <label className="flex items-center gap-2 text-[12.5px] text-ink-3">
                      <span className="sr-only">{t('team.dialog.changeRole', { name: m.name })}</span>
                      <select
                        aria-label={t('team.dialog.changeRole', { name: m.name })}
                        value={m.role === 'viewer' ? 'viewer' : 'contributor'}
                        disabled={busyId === m.userId}
                        onChange={(e) => onRole(m, e.target.value as 'viewer' | 'contributor')}
                        className={cx('h-11 rounded-[10px] border border-line bg-surface px-2.5 text-[13.5px] font-medium text-ink outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/20')}
                      >
                        <option value="contributor">{t('team.dialog.roleEdit')}</option>
                        <option value="viewer">{t('team.dialog.roleView')}</option>
                      </select>
                    </label>
                  </div>
                  {m.keyReady === false && (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 ps-12" data-testid="team-waiting-device">
                      <Badge tone="neutral">{t('team.dialog.waitingChip')}</Badge>
                      <span className="text-[12.5px] leading-snug text-ink-3">{t('team.dialog.waitingHint')}</span>
                      {onDeliver && (
                        <Button size="sm" variant="secondary" className="min-h-11" disabled={delivering !== null} onClick={() => void deliver(m)} data-testid="team-deliver-now">
                          {delivering === m.userId ? t('team.dialog.delivering') : t('team.dialog.deliverNow')}
                        </Button>
                      )}
                      {delivered[m.userId] && (
                        <span role="status" aria-live="polite" className={cx('basis-full text-[12.5px] leading-snug', delivered[m.userId] === 'failed' ? 'text-danger' : 'text-ink-2')} data-testid="team-deliver-result">
                          {delivered[m.userId] === 'delivered' ? t('team.dialog.deliverDone') : delivered[m.userId] === 'waiting' ? t('team.dialog.deliverWait') : t('team.dialog.deliverFailed')}
                        </span>
                      )}
                    </div>
                  )}
                  <MemberStages member={m} stages={stages} disabled={busyId === m.userId} onSave={onStages} />
                  {onCharts && <MemberCharts member={m} disabled={busyId === m.userId} onSave={onCharts} />}
                </li>
              );
            })}
          </ul>
        )}
      </ListShell>
      {Array.isArray(emailInvites) && emailInvites.length > 0 && (
        <ul className="flex flex-col divide-y divide-line border-t border-line" data-testid="team-email-invites">
          {emailInvites.map((i) => (
            <li key={i.id} className="flex min-h-14 items-center gap-3 py-2" data-email-invite={i.id}>
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 text-ink-3">
                <Mail className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <div dir="ltr" className="truncate text-start text-[14px] font-semibold text-ink">
                  {i.email}
                </div>
                <div className="text-[12.5px] text-ink-3">{t('team.net.email.rowLine')}</div>
              </div>
              <Button size="sm" variant="ghost" className="text-danger hover:text-danger" aria-label={t('team.net.email.cancelFor', { email: i.email, interpolation: { escapeValue: false } })} onClick={() => onCancelEmail?.(i)}>
                {t('team.net.email.cancel')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

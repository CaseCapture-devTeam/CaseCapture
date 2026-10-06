import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Info, ShieldAlert, Trash2, UserPlus } from 'lucide-react';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { deriveJourney } from '@/features/cases/journey';
import { Avatar } from '@/features/support/parts';
import { Button, IconButton, Input, Segmented } from '@/ui/primitives';
import { Dialog, confirmDialog, toast } from '@/ui/overlays';
import type { TeamMember } from './journal';
import { RoleChip, SampleBadge } from './parts';
import { inviteUrl } from './store';
import { useTeamStore } from './useTeam';

type InviteRole = 'viewer' | 'contributor';

/**
 * "Invite a colleague" on the dentist's OWN case. While there is nowhere to keep a shared case (the choice is waiting for the Google test) the
 * dialog is a preview: the choices work, the link is shown but switched off, and instead of the button there is a calm notice. The colleague
 * list is made-up data and its Remove works on this device only.
 */
export function InviteDialog({ open, onOpenChange, c }: { open: boolean; onOpenChange: (o: boolean) => void; c: CaseRecord }) {
  const { t } = useTranslation();
  const store = useTeamStore();
  const linkId = useId();
  const [role, setRole] = useState<InviteRole>('contributor');
  const [owned, setOwned] = useState<string[]>([]);
  const [members, setMembers] = useState<TeamMember[] | 'loading' | 'error'>('loading');
  const stages = open ? deriveJourney(c, getSpecialty(c.specialty), { untitled: (n) => t('journey.untitled', { n }) }).stages : [];

  const load = useCallback(() => {
    setMembers('loading');
    store.listMembers(c.id).then(setMembers, () => setMembers('error'));
  }, [store, c.id]);
  useEffect(() => {
    if (open) load();
  }, [open, load]);

  const remove = async (m: TeamMember) => {
    const ok = await confirmDialog({ title: t('team.invite.removeTitle', { name: m.name }), body: t('team.invite.removeBody'), confirmLabel: t('team.invite.removeConfirm'), danger: true });
    if (!ok) return;
    try {
      await store.revoke(c.id, m.userId);
      setMembers((cur) => (Array.isArray(cur) ? cur.filter((x) => x.userId !== m.userId) : cur));
      toast(t('team.invite.removed', { name: m.name }), { tone: 'ok' });
    } catch {
      toast(t('team.error.write'), { tone: 'error' });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('team.invite.title')}
      description={t('team.invite.hint')}
      footer={
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-5 pt-1">
        <div className="flex flex-col gap-2">
          <div className="text-[13px] font-semibold text-ink-2">{t('team.invite.roleLabel')}</div>
          <Segmented<InviteRole>
            value={role}
            onChange={setRole}
            options={[
              { value: 'viewer', label: t('team.role.viewer') },
              { value: 'contributor', label: t('team.role.contributor') },
            ]}
          />
          <p className="text-[12.5px] leading-snug text-ink-3">{role === 'viewer' ? t('team.invite.viewerHint') : t('team.invite.contributorHint')}</p>
        </div>

        {role === 'contributor' && (
          <fieldset className="flex flex-col gap-0.5">
            <legend className="mb-1 text-[13px] font-semibold text-ink-2">{t('team.invite.ownsLabel')}</legend>
            <p className="mb-1 text-[12.5px] leading-snug text-ink-3">{t('team.invite.ownsHint')}</p>
            {stages.map((s) => (
              <label key={s.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-1 text-[14.5px] text-ink hover:bg-surface-2">
                <input
                  type="checkbox"
                  checked={owned.includes(s.id)}
                  onChange={() => setOwned((cur) => (cur.includes(s.id) ? cur.filter((x) => x !== s.id) : [...cur, s.id]))}
                  className="size-[18px] rounded accent-[var(--accent)]"
                />
                <span className="min-w-0 break-words">{s.title}</span>
              </label>
            ))}
          </fieldset>
        )}

        <p className="flex items-start gap-2 rounded-xl bg-warn-soft px-3.5 py-2.5 text-[13.5px] leading-snug text-ink">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
          {t('team.invite.consent')}
        </p>
        <p className="text-[13.5px] leading-relaxed text-ink-2">{t('team.invite.truth')}</p>

        <div className="flex flex-col gap-2 rounded-xl border border-line p-3.5">
          <label htmlFor={linkId} className="text-[13px] font-semibold text-ink-2">
            {t('team.invite.linkLabel')}
          </label>
          <Input id={linkId} readOnly disabled value={inviteUrl(typeof location === 'undefined' ? '' : location.origin, 'sample')} dir="ltr" />
          <p role="status" className="flex items-start gap-2 text-[13.5px] font-semibold leading-snug text-ink">
            <Info className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
            {t('team.invite.notReady')}
          </p>
        </div>

        <section aria-labelledby={`${linkId}-members`} className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h3 id={`${linkId}-members`} className="text-[15px] font-bold text-ink">
              {t('team.invite.members')}
            </h3>
            <SampleBadge />
          </div>
          {members === 'loading' && <div role="status" aria-busy aria-label={t('common.loading')} className="h-12 animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none" />}
          {members === 'error' && (
            <p className="text-[13.5px] text-danger">
              {t('team.error.load')}{' '}
              <button type="button" onClick={load} className="font-semibold underline">
                {t('common.retry')}
              </button>
            </p>
          )}
          {Array.isArray(members) && members.length === 0 && (
            <p className="flex items-center gap-2 py-2 text-[13.5px] text-ink-3">
              <UserPlus className="size-4" aria-hidden />
              {t('team.invite.noMembers')}
            </p>
          )}
          {Array.isArray(members) && members.length > 0 && (
            <ul className="flex flex-col divide-y divide-line">
              {members.map((m) => (
                <li key={m.userId} className="flex min-h-14 items-center gap-3 py-1.5">
                  <Avatar kind="person" name={m.name} />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">{m.name}</span>
                  <RoleChip role={m.role} />
                  <IconButton label={t('team.invite.remove', { name: m.name })} variant="ghost" onClick={() => void remove(m)}>
                    <Trash2 className="size-[18px]" />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Dialog>
  );
}

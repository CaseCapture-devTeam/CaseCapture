import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, MessageCircle, Plus, Share2, UserPlus, X } from 'lucide-react';
import { TEAM_INVITE_DAYS } from '@casecapture/shared';
import { Button, Segmented, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { copyText } from '@/features/export/deliver';
import { canWebShare, whatsappShareUrl } from '@/features/referral/logic';
import { drName } from '../names';
import type { Invite, InviteOptions, TeamStore } from '../store';
import { ProblemBox } from './bits';

type Role = 'viewer' | 'contributor';

const anchorBtn = cx(
  'inline-flex h-10 min-w-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-line bg-surface px-4 text-sm font-semibold text-ink pointer-coarse:h-11',
  'transition-[background-color,border-color,color] duration-150 ease-out hover:border-line-strong hover:bg-surface-2',
);

/**
 * The invite link of one colleague: the address (read only, always left to right), Copy, WhatsApp (a ready message with no patient data in it), the
 * system Share sheet where the device has one, and the plain rule of the link. The link carries the case key after the `#`: it is shown here, inside
 * the lead's own dialog, and leaves only by the dentist's own tap.
 */
export function InviteLinkCard({ invite, lead, title, showRule = true }: { invite: Invite; lead: string; title?: string; showRule?: boolean }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const text = t('team.dialog.whatsappText', { name: drName(lead, i18n.language), link: invite.url, interpolation: { escapeValue: false } });
  const copy = async () => {
    if (await copyText(invite.url)) toast(t('team.dialog.copied'), { tone: 'ok' });
    else toast(t('team.dialog.copyFailed'), { tone: 'error' });
  };
  const nativeShare = async () => {
    try {
      await navigator.share({ url: invite.url, text: t('team.dialog.shareTitle') });
    } catch {
      /* the dentist closed the share sheet */
    }
  };
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3" data-testid="team-link-card">
      <div className="text-[13px] font-semibold text-ink-2">{title ?? t('team.dialog.linkTitle')}</div>
      <label className="sr-only" htmlFor={`${id}-url`}>
        {t('team.dialog.linkLabel')}
      </label>
      <input
        id={`${id}-url`}
        readOnly
        dir="ltr"
        value={invite.url}
        onFocus={(e) => e.currentTarget.select()}
        data-testid="team-invite-url"
        className="h-11 w-full rounded-[10px] border border-line bg-surface-2 px-3 text-start text-[13px] text-ink-2 outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/20"
      />
      {showRule && (
        <p className="text-[13px] leading-snug text-ink-2" data-testid="team-link-rule">
          {t('team.dialog.linkRule', { days: TEAM_INVITE_DAYS })} {t('team.dialog.linkKeep')}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Button variant="primary" icon={<Copy className="size-4" aria-hidden />} onClick={() => void copy()}>
          {t('team.dialog.copy')}
        </Button>
        <a className={anchorBtn} href={whatsappShareUrl(text)} target="_blank" rel="noopener noreferrer" data-testid="team-whatsapp">
          <MessageCircle className="size-4" aria-hidden />
          {t('team.dialog.whatsapp')}
        </a>
        {canWebShare() && (
          <Button icon={<Share2 className="size-4" aria-hidden />} onClick={() => void nativeShare()}>
            {t('team.dialog.share')}
          </Button>
        )}
      </div>
    </div>
  );
}

export interface InviteFormProps {
  store: TeamStore;
  caseId: string;
  lead: string;
  stages: { id: string; title: string }[];
  /** Opened from the Specialist field: this stage ticked, and the link bound to this colleague's account. */
  stageId?: string;
  forUser?: { userId: string; name: string };
  onCreated: () => void;
}

/** "Invite a colleague": what they may do, the stages they own, and the button that makes one link for one colleague. */
export function InviteForm({ store, caseId, lead, stages, stageId, forUser: forUserProp, onCreated }: InviteFormProps) {
  const { t } = useTranslation();
  const [role, setRole] = useState<Role>('contributor');
  const [owned, setOwned] = useState<string[]>(stageId ? [stageId] : []);
  const [forUser, setForUser] = useState(forUserProp);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [made, setMade] = useState<Invite | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const linkRef = useRef<HTMLDivElement>(null);

  // Opened for one colleague (from the Specialist field): the form is where the eye should land.
  useEffect(() => {
    if (forUserProp) heading.current?.focus();
  }, [forUserProp]);

  const create = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const opts: InviteOptions = { role, stageIds: role === 'contributor' ? owned : [], ...(forUser ? { forUser } : {}) };
      const invite = await store.invite(caseId, opts);
      setMade(invite);
      onCreated();
      // The new link is focused: a keyboard user lands on it.
      requestAnimationFrame(() => linkRef.current?.querySelector<HTMLInputElement>('input')?.focus());
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="team-invite-h" className="flex flex-col gap-3" data-testid="team-invite-form">
      <h3 id="team-invite-h" ref={heading} tabIndex={-1} className="flex items-center gap-2 text-[15px] font-bold text-ink outline-none">
        <UserPlus className="size-4 text-accent" aria-hidden />
        {t('team.dialog.inviteTitle')}
      </h3>
      {made ? (
        <div className="flex flex-col gap-3" ref={linkRef}>
          <InviteLinkCard invite={made} lead={lead} title={made.forUser?.name ? t('team.dialog.linkTitleFor', { name: made.forUser.name }) : undefined} />
          <div>
            <Button
              variant="secondary"
              icon={<Plus className="size-4" aria-hidden />}
              onClick={() => {
                setMade(null);
                setForUser(undefined);
                setOwned([]);
              }}
            >
              {t('team.dialog.another')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {forUser && (
            <div className="flex items-start gap-2 rounded-xl bg-accent-soft px-3.5 py-2.5 text-[13.5px] leading-snug text-ink" data-testid="team-for-user">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{t('team.dialog.forUser', { name: forUser.name })}</div>
                <div className="text-ink-2">{t('team.dialog.forUserHint')}</div>
              </div>
              <Button size="sm" variant="ghost" icon={<X className="size-4" aria-hidden />} onClick={() => setForUser(undefined)}>
                {t('team.dialog.forUserClear')}
              </Button>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <div className="text-[13px] font-semibold text-ink-2">{t('team.dialog.roleLabel')}</div>
            <Segmented<Role>
              value={role}
              onChange={setRole}
              options={[
                { value: 'contributor', label: t('team.dialog.roleEdit') },
                { value: 'viewer', label: t('team.dialog.roleView') },
              ]}
            />
            <p className="text-[12.5px] leading-snug text-ink-3">{role === 'viewer' ? t('team.dialog.viewerHint') : t('team.dialog.contributorHint')}</p>
          </div>
          {role === 'contributor' && stages.length > 0 && (
            <fieldset className="flex flex-col gap-0.5">
              <legend className="mb-1 text-[13px] font-semibold text-ink-2">{t('team.dialog.ownsLabel')}</legend>
              <p className="mb-1 text-[12.5px] leading-snug text-ink-3">{t('team.dialog.ownsHint')}</p>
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
          {failed && (
            <ProblemBox onRetry={() => void create()} retryLabel={t('team.dialog.retry')} testId="team-invite-problem">
              {t('team.dialog.inviteError')}
            </ProblemBox>
          )}
          <div>
            <Button variant="primary" loading={busy} icon={<UserPlus className="size-4" aria-hidden />} onClick={() => void create()} data-testid="team-create-link">
              {t('team.dialog.createLink')}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

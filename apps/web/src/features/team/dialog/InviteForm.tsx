import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Link2, MessageCircle, Plus, Share2, UserPlus, X } from 'lucide-react';
import { TEAM_INVITE_DAYS, type DentistMatch } from '@casecapture/shared';
import { Button, Segmented, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { copyText } from '@/features/export/deliver';
import { canWebShare, whatsappShareUrl } from '@/features/referral/logic';
import { colleagueGovernorateName, colleagueSpecialtyName, initialsOf } from '@/features/specialist/names';
import { drName } from '../names';
import { TeamInviteError, type Invite, type InviteOptions, type TeamStore } from '../store';
import { DentistPicker, dentistPill } from './DentistPicker';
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
  /** Opened from the Specialist field: this stage is ticked for the colleague who is picked at once. */
  stageId?: string;
  forUser?: { userId: string; name: string };
  /** Somebody was added or a link was made: the lists under the form read again. */
  onCreated: () => void;
}

/** What the lead picks for one colleague: what they may do, and (for "Can edit") the stages they own. */
function RoleStages({ role, setRole, owned, setOwned, stages }: { role: Role; setRole: (r: Role) => void; owned: string[]; setOwned: (f: (cur: string[]) => string[]) => void; stages: { id: string; title: string }[] }) {
  const { t } = useTranslation();
  return (
    <>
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
    </>
  );
}

const inviteWords = (e: unknown, name: string, t: (k: string, o?: Record<string, unknown>) => string): string => {
  const why = e instanceof TeamInviteError ? e.why : 'error';
  if (why === 'exists') return t('team.dialog.addExists', { name });
  if (why === 'not_dentist') return t('team.dialog.addNotDentist', { name });
  if (why === 'full') return t('team.dialog.addFull');
  if (why === 'offline') return t('team.dialog.addOffline');
  return t('team.dialog.addError');
};

/**
 * "Invite a colleague", two ways. The first is inside the app: search a dentist by name, pick them, say what they may do and which stages they own, and
 * "Invite" adds them at once (they get a notification and find the case in Shared with me; no link). The second, folded away under "Not on CaseCapture
 * yet? Send a link", is the invite link of old: one link for one colleague, sent by WhatsApp or copied.
 */
export function InviteForm({ store, caseId, lead, stages, stageId, forUser, onCreated }: InviteFormProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  /* ---- way 1: a dentist on CaseCapture ---- */
  const [picked, setPicked] = useState<{ id: string; name: string; line?: string } | null>(forUser ? { id: forUser.userId, name: forUser.name } : null);
  const [role, setRole] = useState<Role>('contributor');
  const [owned, setOwned] = useState<string[]>(stageId ? [stageId] : []);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<{ words: string; retry: boolean } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // Opened for one colleague (from the Specialist field): the form is where the eye should land.
  useEffect(() => {
    if (forUser) heading.current?.focus();
  }, [forUser]);

  const pick = (m: DentistMatch) => {
    setProblem(null);
    setPicked({ id: m.id, name: m.name, line: [colleagueSpecialtyName(m.specialty, lang), colleagueGovernorateName(m.governorate)].filter(Boolean).join(' · ') });
  };
  const add = async () => {
    if (!picked || adding) return;
    setAdding(true);
    setProblem(null);
    try {
      await store.inviteDentist(caseId, { userId: picked.id, name: picked.name, role, stageIds: role === 'contributor' ? owned : [] });
      toast(t('team.dialog.added', { name: picked.name }), { tone: 'ok' });
      setPicked(null);
      setOwned([]);
      setRole('contributor');
      onCreated();
    } catch (e) {
      setProblem({ words: inviteWords(e, picked.name, t), retry: !(e instanceof TeamInviteError) || e.why === 'offline' || e.why === 'error' });
    } finally {
      setAdding(false);
    }
  };

  /* ---- way 2: a link ---- */
  const [linkRole, setLinkRole] = useState<Role>('contributor');
  const [linkOwned, setLinkOwned] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [made, setMade] = useState<Invite | null>(null);
  const linkRef = useRef<HTMLDivElement>(null);

  const create = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const opts: InviteOptions = { role: linkRole, stageIds: linkRole === 'contributor' ? linkOwned : [] };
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
      {picked ? (
        <div className="flex flex-col gap-3" data-testid="team-add">
          <div className="flex items-center gap-2.5 rounded-xl border border-accent/40 bg-accent-soft/40 p-1.5 ps-2" data-testid="team-picked">
            <span aria-hidden className={dentistPill}>
              {initialsOf(picked.name)}
            </span>
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="text-[12px] font-semibold text-ink-3">{t('team.dialog.pickedLabel')}</span>
              <span className="truncate text-[14px] font-semibold text-ink">{picked.name}</span>
              {picked.line && <span className="truncate text-[12px] text-ink-3">{picked.line}</span>}
            </span>
            <button
              type="button"
              aria-label={t('team.dialog.pickedClear')}
              disabled={adding}
              onClick={() => {
                setPicked(null);
                setProblem(null);
              }}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/30"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <RoleStages role={role} setRole={setRole} owned={owned} setOwned={setOwned} stages={stages} />
          {problem && (
            <ProblemBox onRetry={problem.retry ? () => void add() : undefined} retryLabel={t('team.dialog.retry')} testId="team-add-problem">
              {problem.words}
            </ProblemBox>
          )}
          <div>
            <Button variant="primary" loading={adding} icon={<UserPlus className="size-4" aria-hidden />} onClick={() => void add()} data-testid="team-add-dentist">
              {t('team.dialog.addButton')}
            </Button>
          </div>
        </div>
      ) : (
        <DentistPicker onPick={pick} />
      )}

      <details className="mt-1 border-t border-line pt-3" data-testid="team-link-way">
        <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 rounded-lg text-[14px] font-semibold text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/30">
          <Link2 className="size-4" aria-hidden />
          {t('team.dialog.linkWay')}
        </summary>
        <div className="flex flex-col gap-3 pt-2">
          <p className="text-[12.5px] leading-snug text-ink-3">{t('team.dialog.linkWayHint')}</p>
          {made ? (
            <div className="flex flex-col gap-3" ref={linkRef}>
              <InviteLinkCard invite={made} lead={lead} />
              <div>
                <Button
                  variant="secondary"
                  icon={<Plus className="size-4" aria-hidden />}
                  onClick={() => {
                    setMade(null);
                    setLinkOwned([]);
                  }}
                >
                  {t('team.dialog.another')}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <RoleStages role={linkRole} setRole={setLinkRole} owned={linkOwned} setOwned={setLinkOwned} stages={stages} />
              {failed && (
                <ProblemBox onRetry={() => void create()} retryLabel={t('team.dialog.retry')} testId="team-invite-problem">
                  {t('team.dialog.inviteError')}
                </ProblemBox>
              )}
              <div>
                <Button variant="secondary" loading={busy} icon={<Link2 className="size-4" aria-hidden />} onClick={() => void create()} data-testid="team-create-link">
                  {t('team.dialog.createLink')}
                </Button>
              </div>
            </>
          )}
        </div>
      </details>
    </section>
  );
}

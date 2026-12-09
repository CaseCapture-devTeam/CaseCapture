import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link2, Plus, UserPlus, X } from 'lucide-react';
import type { DentistMatch } from '@casecapture/shared';
import { Button } from '@/ui/primitives';
import { SectionFold } from '@/ui/fold';
import { toast } from '@/ui/overlays';
import { colleagueGovernorateName, colleagueSpecialtyName, initialsOf } from '@/features/specialist/names';
import { TeamInviteError, type Invite, type InviteOptions, type TeamStore } from '../store';
import { DentistPicker, dentistPill } from './DentistPicker';
import { ProblemBox } from './bits';
import { EmailInvite } from './EmailInvite';
import { InviteLinkCard } from './InviteLinkCard';
import { RoleStages, type Role } from './RoleStages';

export { InviteLinkCard } from './InviteLinkCard';

export interface InviteFormProps {
  store: TeamStore;
  caseId: string;
  lead: string;
  stages: { id: string; title: string }[];
  /** Opened from the Specialist field: this stage is ticked for the colleague who is picked at once. */
  stageId?: string;
  forUser?: { userId: string; name: string };
  /** Opened from a colleague's suggestion of a dentist found by name (`forUser`) or typed as an e-mail address (`forEmail`): the suggestion is approved with the invitation. */
  forEmail?: string;
  suggestionId?: string;
  /** Somebody was added or a link was made: the lists under the form read again. */
  onCreated: () => void;
  /** A dentist was added by name or an invitation by e-mail went (not for a link): the dialog around the form may close. */
  onInvited?: () => void;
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
 * "Invite" sends a named invitation they must accept (they get a notification; the key is stored for their devices). The second, folded away under "Not on CaseCapture
 * yet? Send a link", is the invite link of old: one link for one colleague, sent by WhatsApp or copied.
 */
export function InviteForm({ store, caseId, lead, stages, stageId, forUser, forEmail, suggestionId, onCreated, onInvited }: InviteFormProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  /* ---- way 1: a dentist on CaseCapture ---- */
  const [picked, setPicked] = useState<{ id: string; name: string; line?: string } | null>(forUser ? { id: forUser.userId, name: forUser.name } : null);
  const [role, setRole] = useState<Role>('contributor');
  const [owned, setOwned] = useState<string[]>(stageId ? [stageId] : []);
  const [charts, setCharts] = useState(true);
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
      await store.inviteDentist(caseId, { userId: picked.id, name: picked.name, role, stageIds: role === 'contributor' ? owned : [], ...(role === 'contributor' ? { charts } : {}), ...(suggestionId ? { suggestionId } : {}) });
      toast(t('team.dialog.added', { name: picked.name }), { tone: 'ok' });
      setPicked(null);
      setOwned([]);
      setCharts(true);
      setRole('contributor');
      onCreated();
      onInvited?.();
    } catch (e) {
      setProblem({ words: inviteWords(e, picked.name, t), retry: !(e instanceof TeamInviteError) || e.why === 'offline' || e.why === 'error' });
    } finally {
      setAdding(false);
    }
  };

  /* ---- way 2: a link ---- */
  const [linkRole, setLinkRole] = useState<Role>('contributor');
  const [linkOwned, setLinkOwned] = useState<string[]>([]);
  const [linkCharts, setLinkCharts] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [made, setMade] = useState<Invite | null>(null);
  const linkRef = useRef<HTMLDivElement>(null);

  const create = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const opts: InviteOptions = { role: linkRole, stageIds: linkRole === 'contributor' ? linkOwned : [], ...(linkRole === 'contributor' ? { charts: linkCharts } : {}) };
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
          <RoleStages role={role} setRole={setRole} owned={owned} setOwned={setOwned} stages={stages} charts={charts} setCharts={setCharts} />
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

      <EmailInvite
        store={store}
        caseId={caseId}
        lead={lead}
        stages={stages}
        stageId={stageId}
        onLinkMade={onCreated}
        {...(forEmail ? { initialEmail: forEmail } : {})}
        {...(suggestionId ? { suggestionId } : {})}
        onCreated={() => {
          onCreated();
          onInvited?.();
        }}
      />

      <SectionFold
        variant="subtle"
        level={4}
        keepMounted="always"
        icon={<Link2 className="size-4 shrink-0" aria-hidden />}
        title={t('team.dialog.linkWay')}
        titleClassName="text-[14px] font-semibold text-ink-2"
        className="mt-1 pt-3"
        data={{ root: { 'data-testid': 'team-link-way' } }}
      >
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
                    setLinkCharts(true);
                  }}
                >
                  {t('team.dialog.another')}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <RoleStages role={linkRole} setRole={setLinkRole} owned={linkOwned} setOwned={setLinkOwned} stages={stages} charts={linkCharts} setCharts={setLinkCharts} />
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
      </SectionFold>
    </section>
  );
}

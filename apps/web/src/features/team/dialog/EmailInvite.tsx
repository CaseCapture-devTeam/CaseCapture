import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck, Mail, MessageCircle, Send } from 'lucide-react';
import { isEmail } from '@casecapture/shared';
import { Button, Input, cx } from '@/ui/primitives';
import { SectionFold } from '@/ui/fold';
import { TeamInviteError, type Invite, type InviteOptions, type TeamStore } from '../store';
import { InviteLinkCard } from './InviteLinkCard';
import { ProblemBox } from './bits';
import { RoleStages, type Role } from './RoleStages';

export interface EmailInviteProps {
  store: TeamStore;
  caseId: string;
  /** The lead's name, for the words of the WhatsApp message. */
  lead: string;
  stages: { id: string; title: string }[];
  /** Opened from a colleague's suggestion: this address is filled in, the way opens at once, and the suggestion is approved with the invitation. */
  initialEmail?: string;
  suggestionId?: string;
  /** Opened from the Specialist field: this stage is ticked. */
  stageId?: string;
  /** An invitation went: the lists under the form read again. */
  onCreated: () => void;
  /** The lead made a link of their own for the same colleague ("Also send the link on WhatsApp"): the lists read again, nothing else changes. */
  onLinkMade?: () => void;
}

/** The screen's words for a refusal. */
const wordsOf = (e: unknown, t: (k: string) => string): { words: string; retry: boolean } => {
  const why = e instanceof TeamInviteError ? e.why : 'error';
  if (why === 'email_full') return { words: t('team.net.email.full'), retry: false };
  if (why === 'email_daily') return { words: t('team.net.email.daily'), retry: false };
  if (why === 'full') return { words: t('team.dialog.addFull'), retry: false };
  if (why === 'offline') return { words: t('team.net.email.offline'), retry: true };
  return { words: t('team.net.email.error'), retry: true };
};

/**
 * "Invite by e-mail": the third way to bring a colleague in, for a dentist who may not be on CaseCapture yet. An address, what they may do and which stages they
 * own, and "Send invitation". The server's answer is always the same, so this screen says the same sentence whether or not the address has an account (it cannot
 * know). The e-mail carries the lead's name, never the case key or anything about the patient.
 */
export function EmailInvite({ store, caseId, lead, stages, initialEmail, suggestionId, stageId, onCreated, onLinkMade }: EmailInviteProps) {
  const { t } = useTranslation();
  const id = useId();
  const [email, setEmail] = useState(initialEmail ?? '');
  const [role, setRole] = useState<Role>('contributor');
  const [owned, setOwned] = useState<string[]>(stageId ? [stageId] : []);
  const [charts, setCharts] = useState(true);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<{ words: string; retry: boolean } | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  /** What the last invitation gave, so a one-use link with the same terms can be made for the same colleague (the e-mail itself never holds a link). */
  const [sentTerms, setSentTerms] = useState<InviteOptions | null>(null);
  const [alsoLink, setAlsoLink] = useState<Invite | null>(null);
  const [alsoBusy, setAlsoBusy] = useState(false);
  const [alsoFailed, setAlsoFailed] = useState(false);
  const [checked, setChecked] = useState(false);
  // The form is drawn only while the way is open (a folded way holds no fields at all).
  // open when an e-mail address came with the dialog (a suggestion), and again whenever one arrives
  const [shown, setShown] = useState(!!initialEmail);
  const [seenInitial, setSeenInitial] = useState(initialEmail);
  if (initialEmail !== seenInitial) {
    setSeenInitial(initialEmail);
    setShown(!!initialEmail);
  }

  const clean = email.trim().toLowerCase();
  const valid = isEmail(clean);
  const showInvalid = checked && !valid;

  const send = async () => {
    if (sending) return;
    setChecked(true);
    if (!valid) return;
    setSending(true);
    setProblem(null);
    try {
      await store.inviteByEmail(caseId, {
        email: clean,
        role,
        stageIds: role === 'contributor' ? owned : [],
        ...(role === 'contributor' ? { charts } : {}),
        ...(suggestionId ? { suggestionId } : {}),
      });
      setSentTo(clean);
      setSentTerms({ role, stageIds: role === 'contributor' ? owned : [], ...(role === 'contributor' ? { charts } : {}) });
      setAlsoLink(null);
      setAlsoFailed(false);
      setEmail('');
      setOwned([]);
      setCharts(true);
      setRole('contributor');
      setChecked(false);
      onCreated();
    } catch (e) {
      setProblem(wordsOf(e, t as (k: string) => string));
    } finally {
      setSending(false);
    }
  };

  /** The link is made here, on this device (with the case key after the #); only its id is known to the server. */
  const alsoWhatsapp = async () => {
    if (!sentTerms || alsoBusy) return;
    setAlsoBusy(true);
    setAlsoFailed(false);
    try {
      setAlsoLink(await store.invite(caseId, sentTerms));
      onLinkMade?.();
    } catch {
      setAlsoFailed(true);
    } finally {
      setAlsoBusy(false);
    }
  };

  return (
    <SectionFold
      variant="subtle"
      level={4}
      icon={<Mail className="size-4 shrink-0" aria-hidden />}
      title={t('team.net.email.way')}
      titleClassName="text-[14px] font-semibold text-ink-2"
      className="mt-1 pt-3"
      open={shown}
      onOpenChange={setShown}
      data={{ root: { 'data-testid': 'team-email-way' } }}
    >
      {(
        <div className="flex flex-col gap-3 pt-2">
          <p className="text-[12.5px] leading-snug text-ink-3">{t('team.net.email.hint')}</p>
          {sentTo && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl bg-ok-soft px-3.5 py-2.5 text-[13.5px] leading-snug text-ink"
              data-testid="team-email-sent"
            >
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
              <span>{t('team.net.email.sent', { email: sentTo, interpolation: { escapeValue: false } })}</span>
            </div>
          )}
          {sentTo && sentTerms && !alsoLink && (
            <div className="flex flex-col gap-2" data-testid="team-email-also">
              <p className="text-[12.5px] leading-snug text-ink-3">{t('team.net.email.alsoHint')}</p>
              {alsoFailed && (
                <ProblemBox testId="team-email-also-problem">{t('team.dialog.inviteError')}</ProblemBox>
              )}
              <div>
                <Button variant="secondary" loading={alsoBusy} icon={<MessageCircle className="size-4" aria-hidden />} onClick={() => void alsoWhatsapp()} data-testid="team-email-also-whatsapp">
                  {t('team.net.email.alsoWhatsapp')}
                </Button>
              </div>
            </div>
          )}
          {sentTo && alsoLink && <InviteLinkCard invite={alsoLink} lead={lead} title={t('team.net.email.alsoTitle', { email: sentTo, interpolation: { escapeValue: false } })} />}
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-email`} className="text-[13px] font-semibold text-ink-2">
              {t('team.net.email.label')}
            </label>
            <Input
              id={`${id}-email`}
              type="email"
              inputMode="email"
              dir="ltr"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={254}
              value={email}
              aria-invalid={showInvalid}
              aria-describedby={showInvalid ? `${id}-bad` : undefined}
              data-testid="team-email-input"
              className={cx('text-start', showInvalid && 'border-danger')}
              onChange={(e) => {
                setEmail(e.target.value);
                setProblem(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            {showInvalid && (
              <p id={`${id}-bad`} role="alert" className="text-[12.5px] leading-snug text-danger" data-testid="team-email-invalid">
                {t('team.net.email.invalid')}
              </p>
            )}
          </div>
          <RoleStages role={role} setRole={setRole} owned={owned} setOwned={setOwned} stages={stages} charts={charts} setCharts={setCharts} />
          <p className="text-[12.5px] leading-snug text-ink-3" data-testid="team-email-new-hint">
            {t('team.net.email.newHint')}
          </p>
          {problem && (
            <ProblemBox
              onRetry={problem.retry ? () => void send() : undefined}
              retryLabel={t('team.dialog.retry')}
              testId="team-email-problem"
            >
              {problem.words}
            </ProblemBox>
          )}
          <div>
            <Button
              variant="primary"
              loading={sending}
              icon={<Send className="size-4 rtl:-scale-x-100" aria-hidden />}
              onClick={() => void send()}
              data-testid="team-email-send"
            >
              {t('team.net.email.send')}
            </Button>
          </div>
        </div>
      )}
    </SectionFold>
  );
}

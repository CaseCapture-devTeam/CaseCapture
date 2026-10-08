import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, UserPlus, X } from 'lucide-react';
import type { TeamSuggestionDto } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { colleagueGovernorateName, colleagueSpecialtyName, initialsOf } from '@/features/specialist/names';
import { Button, Card } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { dentistPill } from '../dialog/DentistPicker';
import { InviteDialog } from '../InviteDialog';
import { ledCaseOf } from '../keys';
import { drName } from '../names';
import { targetLabel } from '../suggestions';
import { useTeamStore } from '../useTeam';
import type { PageData } from './ctx';
import { Rich, bold } from './rich';

/** `data-testid` of the box. */
export const SUGGESTIONS_ID = 'team-suggestions';

/**
 * For the LEAD: the colleagues the team suggested ("Dr Nour suggests adding Dr Sara Adel · Endodontics, Cairo", or an e-mail address), each with **Approve** and
 * **Decline**. Approve opens the invite form of the sharing dialog already filled in with that dentist (or that address) and the suggestion's id, so the lead only
 * picks what the colleague may do and the stages, and presses Invite; the server marks the suggestion approved in the same step. Decline asks the server to close it.
 * Renders nothing for anybody else, and nothing when no suggestion waits. Mount it where the page shows what waits for the lead (the Overview's waiting area).
 */
export function SuggestionsWaiting({ data }: { data: Pick<PageData, 'teamCaseId' | 'c' | 'isLead' | 'lang'> }) {
  const { t } = useTranslation();
  const store = useTeamStore();
  const { teamCaseId, isLead, lang } = data;
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [approving, setApproving] = useState<TeamSuggestionDto | null>(null);
  // The lead's own copy of the case lives on the device that made it: the invite form works on that copy.
  const [leadCase, setLeadCase] = useState<CaseRecord | null | undefined>(undefined);
  useEffect(() => {
    if (!isLead) return;
    let live = true;
    void ledCaseOf(teamCaseId).then(
      (x) => live && setLeadCase(x ?? null),
      () => live && setLeadCase(null),
    );
    return () => {
      live = false;
    };
  }, [isLead, teamCaseId]);

  const rows = useMemo(() => (data.c.suggestions ?? []).filter((s) => !gone.has(s.id)), [data.c.suggestions, gone]);
  if (!isLead || rows.length === 0) return null;

  const hide = (id: string) => setGone((cur) => new Set(cur).add(id));
  const nameOf = (s: TeamSuggestionDto): string => ('email' in s.target ? s.target.email : drName(s.target.name, lang));
  const moreOf = (s: TeamSuggestionDto): string => ('email' in s.target ? '' : [colleagueSpecialtyName(s.target.specialty, lang), colleagueGovernorateName(s.target.governorate)].filter(Boolean).join(', '));

  const decline = async (s: TeamSuggestionDto) => {
    setBusy(s.id);
    try {
      await store.declineSuggestion(teamCaseId, s.id);
      hide(s.id);
      toast(t('team.net.waiting.declined'), { tone: 'ok' });
    } catch {
      toast(t('team.net.waiting.declineError'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const approved = approving;
  return (
    <>
      <Card as="section" aria-labelledby="team-suggestions-h" className="flex flex-col gap-3 p-4 sm:p-5" data-testid={SUGGESTIONS_ID}>
        <div className="flex flex-wrap items-center gap-2.5">
          <UserPlus className="size-5 shrink-0 text-accent" aria-hidden />
          <h2 id="team-suggestions-h" className="min-w-0 flex-1 text-[16px] font-bold leading-tight text-ink">
            {t('team.net.waiting.title')}
          </h2>
          <span className="text-[12.5px] font-semibold text-ink-3">{t('team.net.waiting.count', { count: rows.length })}</span>
        </div>
        <ul className="flex flex-col divide-y divide-line">
          {rows.map((s) => {
            const more = moreOf(s);
            const target = nameOf(s);
            return (
              <li key={s.id} className="flex flex-col gap-2.5 py-3 sm:flex-row sm:items-center" data-suggestion={s.id}>
                <span aria-hidden className={dentistPill}>
                  {initialsOf(targetLabel(s))}
                </span>
                <div className="min-w-0 flex-1">
                  <p dir="auto" className="text-[14px] leading-snug text-ink-2">
                    <Rich text={t('team.net.waiting.line', { by: bold(drName(s.by.name, lang)), target: bold(target) })} />
                  </p>
                  {more && <p className="text-[12.5px] text-ink-3">{more}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    icon={<Check className="size-4" aria-hidden />}
                    disabled={busy === s.id || !leadCase}
                    aria-label={t('team.net.waiting.approveFor', { target, interpolation: { escapeValue: false } })}
                    data-testid="team-suggestion-approve"
                    onClick={() => setApproving(s)}
                  >
                    {t('team.net.waiting.approve')}
                  </Button>
                  <Button
                    variant="secondary"
                    icon={<X className="size-4" aria-hidden />}
                    loading={busy === s.id}
                    aria-label={t('team.net.waiting.declineFor', { target, interpolation: { escapeValue: false } })}
                    data-testid="team-suggestion-decline"
                    onClick={() => void decline(s)}
                  >
                    {t('team.net.waiting.decline')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
        {leadCase === null && (
          <p className="text-[12.5px] leading-snug text-ink-3" data-testid="team-suggestions-elsewhere">
            {t('team.net.waiting.otherDevice')}
          </p>
        )}
      </Card>
      {approved && leadCase && (
        <InviteDialog
          key={approved.id}
          open
          onOpenChange={(o) => !o && setApproving(null)}
          c={leadCase}
          suggestionId={approved.id}
          {...('email' in approved.target ? { forEmail: approved.target.email } : { forUser: { userId: approved.target.userId, name: approved.target.name } })}
          note={t('team.net.waiting.approveNote', { by: drName(approved.by.name, lang), target: nameOf(approved), interpolation: { escapeValue: false } })}
          onInvited={() => {
            hide(approved.id);
            setApproving(null);
            // A dentist added by name already got the form's own "added" message; an invitation by e-mail closes the form, so it is said here.
            if ('email' in approved.target) toast(t('team.net.email.sent', { email: approved.target.email, interpolation: { escapeValue: false } }), { tone: 'ok' });
          }}
        />
      )}
    </>
  );
}

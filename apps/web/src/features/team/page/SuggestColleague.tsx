import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Send, UserPlus, X } from 'lucide-react';
import { isEmail, type DentistMatch } from '@casecapture/shared';
import { colleagueGovernorateName, colleagueSpecialtyName, initialsOf } from '@/features/specialist/names';
import { Badge, Button, Input, Segmented, cx } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { DentistPicker, dentistPill } from '../dialog/DentistPicker';
import { ProblemBox } from '../dialog/bits';
import { drName } from '../names';
import { TeamSuggestError } from '../store';
import { rememberSuggested, suggestedLabels } from '../suggestions';
import { useTeamStore } from '../useTeam';
import type { PageData } from './ctx';

/** How many of the member's own suggestions are listed. */
const RECENT = 5;

type Way = 'name' | 'email';
type Picked = { id: string; name: string; line: string };

const STATE_TONE = { open: 'warn', approved: 'ok', declined: 'neutral' } as const;

/**
 * For a colleague who is NOT the lead: **Suggest a colleague**. The button opens a small dialog: find a dentist by name or type an e-mail address, and send. The
 * lead decides who joins (the dialog says so); the server tells the lead, and nothing about the case or the patient goes with the suggestion. Under the button the
 * member sees their own recent suggestions and where each stands (Waiting / Approved / Declined). The names come from this device (the server only keeps who and a
 * state), so a suggestion made on another device reads "A colleague you suggested".
 * Renders nothing for the lead. Mount it in the Overview's team block.
 */
export function SuggestColleague({ data }: { data: Pick<PageData, 'teamCaseId' | 'c' | 'view' | 'leadName' | 'lang'> }) {
  const { t } = useTranslation();
  const store = useTeamStore();
  const { teamCaseId, lang } = data;
  const id = useId();
  const role = data.view.viewerRole;
  const [open, setOpen] = useState(false);
  const [way, setWay] = useState<Way>('name');
  const [picked, setPicked] = useState<Picked | null>(null);
  const [email, setEmail] = useState('');
  const [checked, setChecked] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<{ words: string; retry: boolean } | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const mine = data.c.mySuggestions ?? [];
  const lead = drName(data.leadName, lang);

  const loadLabels = useCallback(() => void suggestedLabels(teamCaseId).then(setLabels), [teamCaseId]);
  useEffect(loadLabels, [loadLabels, mine.length]);

  if (role !== 'contributor' && role !== 'viewer') return null;

  const clean = email.trim().toLowerCase();
  const validEmail = isEmail(clean);
  const showInvalid = way === 'email' && checked && !validEmail;
  const ready = way === 'name' ? !!picked : validEmail;

  const reset = () => {
    setWay('name');
    setPicked(null);
    setEmail('');
    setChecked(false);
    setProblem(null);
  };

  const pick = (m: DentistMatch) => {
    setProblem(null);
    setPicked({ id: m.id, name: m.name, line: [colleagueSpecialtyName(m.specialty, lang), colleagueGovernorateName(m.governorate)].filter(Boolean).join(' · ') });
  };

  const send = async () => {
    if (sending) return;
    setChecked(true);
    if (!ready) return;
    setSending(true);
    setProblem(null);
    try {
      const sid = await store.suggest(teamCaseId, way === 'name' ? { userId: picked!.id } : { email: clean });
      await rememberSuggested(teamCaseId, sid, way === 'name' ? drName(picked!.name, lang) : clean);
      loadLabels();
      toast(t('team.net.suggest.sent', { lead, interpolation: { escapeValue: false } }), { tone: 'ok' });
      setOpen(false);
      reset();
    } catch (e) {
      const why = e instanceof TeamSuggestError ? e.why : 'error';
      setProblem({
        words: t(`team.net.suggest.${why}`, { lead, interpolation: { escapeValue: false } }),
        retry: why === 'offline' || why === 'error',
      });
    } finally {
      setSending(false);
    }
  };

  const recent = mine.slice(0, RECENT);

  return (
    <div className="flex flex-col gap-3" data-testid="team-suggest">
      <div>
        <Button variant="secondary" icon={<UserPlus className="size-4" aria-hidden />} onClick={() => setOpen(true)} data-testid="team-suggest-open">
          {t('team.net.suggest.button')}
        </Button>
      </div>
      {recent.length > 0 && (
        <section aria-labelledby={`${id}-yours`} data-testid="team-suggest-yours">
          <h3 id={`${id}-yours`} className="mb-1 text-[13px] font-semibold text-ink-2">
            {t('team.net.suggest.yours')}
          </h3>
          <ul className="flex flex-col divide-y divide-line">
            {recent.map((s) => (
              <li key={s.id} className="flex min-h-11 items-center gap-3 py-1.5" data-suggestion-state={s.status}>
                <span dir="auto" className="min-w-0 flex-1 truncate text-[14px] text-ink">
                  {labels[s.id] ?? t('team.net.suggest.someone')}
                </span>
                <Badge tone={STATE_TONE[s.status]}>{t(`team.net.suggest.state.${s.status}`)}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) reset();
        }}
        title={t('team.net.suggest.title')}
        description={t('team.net.suggest.explain', { lead, interpolation: { escapeValue: false } })}
        size="md"
        footer={
          <Button variant="primary" loading={sending} disabled={way === 'name' ? !picked : clean.length === 0} icon={<Send className="size-4 rtl:-scale-x-100" aria-hidden />} onClick={() => void send()} data-testid="team-suggest-send">
            {t('team.net.suggest.send')}
          </Button>
        }
      >
        <div className="flex flex-col gap-4 pt-1" data-testid="team-suggest-dialog">
          <Segmented<Way>
            value={way}
            onChange={(w) => {
              setWay(w);
              setProblem(null);
            }}
            options={[
              { value: 'name', label: t('team.net.suggest.byName') },
              { value: 'email', label: t('team.net.suggest.byEmail') },
            ]}
          />
          {way === 'name' ? (
            picked ? (
              <div className="flex items-center gap-2.5 rounded-xl border border-accent/40 bg-accent-soft/40 p-1.5 ps-2" data-testid="team-suggest-picked">
                <span aria-hidden className={dentistPill}>
                  {initialsOf(picked.name)}
                </span>
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="text-[12px] font-semibold text-ink-3">{t('team.net.suggest.picked')}</span>
                  <span className="truncate text-[14px] font-semibold text-ink">{picked.name}</span>
                  {picked.line && <span className="truncate text-[12px] text-ink-3">{picked.line}</span>}
                </span>
                <button
                  type="button"
                  aria-label={t('team.net.suggest.pickedClear')}
                  onClick={() => {
                    setPicked(null);
                    setProblem(null);
                  }}
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/30"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
            ) : (
              <DentistPicker onPick={pick} />
            )
          ) : (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-email`} className="text-[13px] font-semibold text-ink-2">
                {t('team.net.suggest.emailLabel')}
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
                data-testid="team-suggest-email"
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
                <p id={`${id}-bad`} role="alert" className="text-[12.5px] leading-snug text-danger" data-testid="team-suggest-invalid">
                  {t('team.net.suggest.emailInvalid')}
                </p>
              )}
            </div>
          )}
          {problem && (
            <ProblemBox onRetry={problem.retry ? () => void send() : undefined} retryLabel={t('team.dialog.retry')} testId="team-suggest-problem">
              {problem.words}
            </ProblemBox>
          )}
        </div>
      </Dialog>
    </div>
  );
}

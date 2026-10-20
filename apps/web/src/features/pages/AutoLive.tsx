import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { useAutoPhase, type AutoPhase } from './autoStatus';
import { lastUpdatedText } from './lastUpdated';

/**
 * What the dialogs say about a page that keeps itself up to date, always the truth of the moment (from `autoStatus.ts`): "Sending in 12 s…", "Sending…", "Sent 8:06 PM", or why it cannot.
 * `base` is the kind's own words (`patientPage.auto` / `share.auto`).
 */

/** The short piece after "Updates by itself ·": the countdown, "sending…" or "sent 8:06 PM"; null when the phase has none. */
export function livePiece(t: TFunction, base: string, p: AutoPhase, lang: string): string | null {
  switch (p.phase) {
    case 'waiting':
      return p.secs > 90 ? t(`${base}.live.waitingMin`, { min: Math.ceil(p.secs / 60) }) : t(`${base}.live.waiting`, { secs: p.secs });
    case 'sending':
      return t(`${base}.live.sending`);
    case 'sent':
      return t(`${base}.live.sent`, { when: lastUpdatedText(lang, p.at) });
    default:
      return null;
  }
}

/** The whole sentence for a page that cannot be sent right now (offline, or it needs the dentist); null otherwise. */
export function liveProblem(t: TFunction, base: string, p: AutoPhase): string | null {
  if (p.phase === 'offline') return t(`${base}.live.offline`);
  if (p.phase === 'blocked') return t(`${base}.live.blocked.${p.why}`);
  return null;
}

/**
 * The note under "The case changed" (the patient page's changes box, the shared case's stale line): the live words while the updater is counting down or sending, why it cannot when it cannot,
 * and the plain `fallback` words otherwise. It never says how long "about" it will take.
 */
export function AutoNote({ kind, caseId, fallback, testId }: { kind: 'patient' | 'share'; caseId: string; fallback: string; testId?: string }) {
  const { t, i18n } = useTranslation();
  const p = useAutoPhase(kind, caseId);
  const base = kind === 'patient' ? 'patientPage.auto' : 'share.auto';
  const piece = livePiece(t, base, p, i18n.language);
  const problem = liveProblem(t, base, p);
  const lead = piece ? `${piece.charAt(0).toLocaleUpperCase(i18n.language)}${piece.slice(1)}` : '';
  const text = problem ?? (p.phase === 'waiting' ? `${lead} ${t(`${base}.live.orTap`)}` : p.phase === 'sending' ? lead : fallback);
  return (
    <span data-testid={testId} data-phase={p.phase}>
      {text}
    </span>
  );
}

/** The "sent" tick next to "sent 8:06 PM" (an icon, never an emoji). */
export function SentTick() {
  return <Check className="inline size-3.5 align-text-bottom text-ok" aria-hidden />;
}

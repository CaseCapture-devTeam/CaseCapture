import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Check, Hourglass, X } from 'lucide-react';
import { Badge, Button, Card, Input, cx } from '@/ui/primitives';
import { DECISION_NOTE_MAX, type ProposalView } from './journal';

const quote = (items: readonly string[]) => items.map((x) => `“${x}”`).join(', ');

/** "add “Crown 16” to Prosthodontics; remove “X” from Y": what the suggestion would do, in words. `where` is the stage's (or plan row's) name. */
export function describeChange(t: TFunction, p: Pick<ProposalView, 'target' | 'change'>, where: string, say: (text: string) => string = (x) => x): string {
  const { add = [], note } = p.change;
  // the steps it would take out are steps of the case: printed in the language in use (the suggestion itself keeps the stored text)
  const remove = (p.change.remove ?? []).map(say);
  const parts: string[] = [];
  if (p.target.kind === 'new_stage') parts.push(add.length ? t('team.proposal.newStageWith', { where, items: quote(add) }) : t('team.proposal.newStage', { where }));
  else {
    if (add.length) parts.push(t('team.proposal.addTo', { items: quote(add), where }));
    if (remove.length) parts.push(t('team.proposal.removeFrom', { items: quote(remove), where }));
    if (!parts.length && note) parts.push(t('team.proposal.noteOn', { where }));
  }
  if (p.target.kind === 'new_stage' && remove.length) parts.push(t('team.proposal.removeFrom', { items: quote(remove), where }));
  return parts.join('; ');
}

/**
 * One suggestion from a colleague. The lead sees Accept and Decline (and may add a note); everyone else sees where it stands. Always shows the
 * reason: a suggestion without one cannot exist.
 */
export function ProposalCard({
  p,
  where,
  say,
  canDecide,
  onDecide,
}: {
  p: ProposalView;
  where: string;
  say?: (text: string) => string;
  canDecide: boolean;
  onDecide: (p: ProposalView, decision: 'accepted' | 'declined', note: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const noteId = useId();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const decide = async (d: 'accepted' | 'declined') => {
    if (busy) return;
    setBusy(true);
    const ok = await onDecide(p, d, note);
    // A failed save leaves the card as it was, so the lead can try again.
    if (!ok) setBusy(false);
  };
  const open = p.state === 'open';
  return (
    <Card as="article" data-proposal={p.proposalId} data-state={p.state} className={cx('flex flex-col gap-2.5 p-4', open && 'border-accent/40')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-[14.5px] font-semibold leading-snug text-ink">{t('team.proposal.line', { name: p.by.name, what: describeChange(t, p, where, say) })}</p>
        {p.state === 'open' && (
          <Badge tone="warn">
            <Hourglass className="size-3" aria-hidden />
            {t('team.proposal.waiting')}
          </Badge>
        )}
        {p.state === 'accepted' && (
          <Badge tone="ok">
            <Check className="size-3" aria-hidden />
            {t('team.proposal.accepted')}
          </Badge>
        )}
        {p.state === 'declined' && (
          <Badge tone="neutral">
            <X className="size-3" aria-hidden />
            {t('team.proposal.declined')}
          </Badge>
        )}
      </div>
      <p className="text-[13.5px] leading-relaxed text-ink-2">{t('team.proposal.reason', { reason: p.reason })}</p>
      {p.change.note && <p className="text-[13.5px] leading-relaxed text-ink-2">{t('team.proposal.note', { note: p.change.note })}</p>}
      {p.decision?.note && <p className="text-[13.5px] leading-relaxed text-ink-3">{t('team.proposal.decisionNote', { name: p.decision.by.name, note: p.decision.note })}</p>}
      {open && canDecide && (
        <div className="mt-1 flex flex-col gap-2 border-t border-line pt-3">
          <label htmlFor={noteId} className="text-[12.5px] font-semibold text-ink-3">
            {t('team.proposal.addNote')}
          </label>
          <Input id={noteId} value={note} maxLength={DECISION_NOTE_MAX} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={<Check className="size-4" />} disabled={busy} onClick={() => void decide('accepted')}>
              {t('team.proposal.accept')}
            </Button>
            <Button variant="secondary" icon={<X className="size-4" />} disabled={busy} onClick={() => void decide('declined')}>
              {t('team.proposal.decline')}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

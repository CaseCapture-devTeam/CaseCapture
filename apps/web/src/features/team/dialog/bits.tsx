import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Lock, TriangleAlert } from 'lucide-react';
import { Button, Switch, cx } from '@/ui/primitives';

/** One switch with its explanation under it (the label is the switch's own accessible name). */
export function SwitchRow({ id, checked, onChange, label, hint, disabled }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <Switch id={id} checked={checked} onChange={onChange} label={label} disabled={disabled} />
      {hint && (
        <p id={`${id}-hint`} className="ps-[3.25rem] text-[12.5px] leading-snug text-ink-3">
          {hint}
        </p>
      )}
    </div>
  );
}

/** A problem with what the dentist just tried: in words, with "Try again" when trying again can help. */
export function ProblemBox({ children, onRetry, retryLabel, testId }: { children: ReactNode; onRetry?: () => void; retryLabel?: string; testId?: string }) {
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger-soft p-3" data-testid={testId ?? 'team-problem'}>
      <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
        <span>{children}</span>
      </p>
      {onRetry && (
        <div>
          <Button size="sm" onClick={onRetry}>
            {retryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The plain truths about the sharing, said where the dentist decides (`items` are translated sentences). */
export function TruthList({ items, className }: { items: string[]; className?: string }) {
  const { t } = useTranslation();
  return (
    <section className={cx('flex flex-col gap-2 rounded-xl bg-surface-2 p-3.5', className)} aria-label={t('team.dialog.howTitle')} data-testid="team-truths">
      <h3 className="flex items-center gap-2 text-[13px] font-semibold text-ink-2">
        <Lock className="size-3.5" aria-hidden />
        {t('team.dialog.howTitle')}
      </h3>
      <ul className="flex list-disc flex-col gap-1.5 ps-5 text-[13.5px] leading-snug text-ink-2">
        {items.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </section>
  );
}

import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Plus, Ticket, TriangleAlert } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { BalanceDetailsDialog } from './BalanceDetailsDialog';
import type { DetailPart, HeroModel } from './heroModel';

export const shortDate = (iso: string, lang: string): string => {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
};

/** The quiet line's words: "Plan 0 of 5 · renews 30 Oct · Credits 12". Only the parts that apply, in the order the cases are used. */
export function useDetailText(): (parts: DetailPart[]) => string {
  const { t, i18n } = useTranslation();
  return (parts) => {
    const out: string[] = [];
    for (const p of parts) {
      if (p.kind === 'trial') out.push(t('hero.detail.trial', { left: p.left, max: p.max }));
      else if (p.kind === 'plan' || p.kind === 'unlimited') {
        out.push(p.kind === 'plan' ? t('hero.detail.plan', { left: p.left, max: p.max }) : t('hero.detail.unlimited'));
        if (p.endsAt) out.push(t(p.renews ? 'hero.detail.renews' : 'hero.detail.ends', { date: shortDate(p.endsAt, i18n.language) }));
      } else if (p.kind === 'pack') out.push(t('hero.detail.pack', { count: p.left }));
      else out.push(t('hero.detail.credits', { count: p.left }));
    }
    return out.join(' · ');
  };
}

/** The number's words: "12 cases", "Unlimited", "No cases left". */
export function useBalanceValue(model: HeroModel): string {
  const { t } = useTranslation();
  const total = model.total;
  return total === 'unlimited' ? t('hero.balance.unlimited') : total <= 0 ? t('hero.balance.none') : t('hero.balance.cases', { count: total });
}

/**
 * The ONE row of the box: the big number the dentist can spend, and the white "+ Add cases" pill at the end (hidden for an unlimited plan:
 * nothing to add). The number is a button (with a small chevron, so it reads as tappable, and a 44px touch area) that opens the "Your case
 * balance" pop-up, which says where the cases come from (see `BalanceDetailsDialog`). The name "Case balance" is drawn small above the
 * number (icon + words; hidden from screen readers because the button's name already says it). The line that says where the number comes
 * from ("Plan 0 of 5 · ends 30 Oct · Credits 12") is not drawn: it stays for screen readers (the button's description). No bar. Exactly one case, or none, turns the number amber (a filled amber chip with the dark on-reward text,
 * which keeps its contrast on both ends of the gradient). `compact` = phones. `onSeePlans` is the Plans page's own scroll (the pop-up's
 * "See plans" goes to the Plans page from anywhere else).
 */
export function BalanceRow({ model, compact, pulse, onAdd, onSeePlans }: { model: HeroModel; compact: boolean; pulse: boolean; onAdd: () => void; onSeePlans?: () => void }) {
  const { t } = useTranslation();
  const nameId = useId();
  const nextId = useId();
  const detailId = useId();
  const [open, setOpen] = useState(false);
  const detail = useDetailText()(model.detail);
  const unlimited = model.total === 'unlimited';
  const value = useBalanceValue(model);
  const amber = model.totalTone !== 'normal';
  const empty = model.totalTone === 'empty';
  const next = t(`hero.nextUses.${model.next ?? 'none'}`);

  return (
    <div data-testid="hero-balance" data-tone={model.totalTone} role="group" aria-labelledby={nameId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
      <div className="min-w-0">
        {/* The name of the row, drawn small above the number (icon + words). It names the group; the button's own name already says it, so it is not read a second time. */}
        <p id={nameId} aria-hidden="true" data-testid="hero-label" className="flex items-center gap-1.5 text-[13px] font-semibold leading-tight sm:text-[13.5px]">
          <Ticket className="size-3.5 shrink-0" aria-hidden />
          {t('hero.balance.label')}
        </p>
        {/* Not drawn, but read: where the number comes from, and which source the next case uses. */}
        <p id={detailId} className="sr-only" data-testid="hero-detail" dir="auto">
          {detail}
        </p>
        <p id={nextId} className="sr-only" data-testid="hero-next-uses">
          {next}
        </p>
        <button
          type="button"
          data-testid="balance-details"
          aria-haspopup="dialog"
          aria-label={t('hero.details.open', { value })}
          aria-describedby={`${detailId} ${nextId}`}
          onClick={() => setOpen(true)}
          className={cx(
            'relative -ms-1.5 inline-flex min-h-11 max-w-full items-center gap-1 rounded-xl ps-1.5 pe-1 text-start',
            'transition-[background-color,transform] duration-150 hover:bg-white/10 active:translate-y-px',
          )}
        >
          <span
            dir="auto"
            data-testid="hero-total"
            data-pulse={pulse ? '' : undefined}
            className={cx(
              'tnum inline-flex max-w-full items-center gap-1.5 font-bold leading-tight tracking-[-0.02em]',
              compact ? 'text-[24px]' : 'text-[28px]',
              // Amber is a filled chip with the dark on-reward text: it keeps its contrast on both ends of the gradient (amber text would not).
              amber && cx('rounded-lg bg-reward px-2 py-px text-on-reward', compact ? '!text-[20px]' : '!text-[24px]'),
              pulse && 'hero-pulse',
            )}
          >
            {empty && <TriangleAlert className="size-[18px] shrink-0" aria-hidden />}
            <span className="min-w-0 break-words">{value}</span>
          </span>
          <ChevronRight className="size-[18px] shrink-0 opacity-80 rtl:-scale-x-100" aria-hidden />
        </button>
        {/* The balance changing (an export used a case, a recharge added some) is announced politely; the button's own name does not speak up by itself. */}
        <span className="sr-only" aria-live="polite" aria-atomic="true" data-testid="hero-total-live">
          {value}
        </span>
      </div>
      {!unlimited && (
        <button
          type="button"
          data-testid="balance-add"
          onClick={onAdd}
          className={cx(
            "relative col-start-2 row-start-1 inline-flex h-9 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full bg-white ps-3 pe-4 text-[13.5px] max-[359px]:px-3 font-semibold text-rail shadow-sm after:absolute after:-inset-x-1 after:-inset-y-1 after:content-['']",
            'transition-[background-color,transform] duration-150 hover:bg-white/90 active:translate-y-px',
          )}
        >
          <Plus className="size-4 max-[359px]:hidden" aria-hidden />
          {t('addCases.cta')}
        </button>
      )}
      <BalanceDetailsDialog open={open} onOpenChange={setOpen} model={model} onAdd={onAdd} {...(onSeePlans ? { onSeePlans } : {})} />
    </div>
  );
}

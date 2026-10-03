import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Ticket, TriangleAlert } from 'lucide-react';
import { cx } from '@/ui/primitives';
import type { DetailPart, HeroModel } from './heroModel';

const shortDate = (iso: string, lang: string): string => {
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

/**
 * The ONE row of the box: the name "Case balance", the number the dentist can spend, big and bold, a quiet line under it that says where
 * it comes from, and the white "+ Add cases" pill at the end (hidden for an unlimited plan: nothing to add). No bar. Exactly one case, or
 * none, turns the number amber (a filled amber chip with the dark on-reward text, which keeps its contrast on both ends of the gradient).
 * Which source the next case uses is only said to screen readers. `compact` = phones.
 */
export function BalanceRow({ model, compact, pulse, onAdd }: { model: HeroModel; compact: boolean; pulse: boolean; onAdd: () => void }) {
  const { t } = useTranslation();
  const nameId = useId();
  const nextId = useId();
  const detail = useDetailText()(model.detail);
  const total = model.total;
  const unlimited = total === 'unlimited';
  const value = total === 'unlimited' ? t('hero.balance.unlimited') : total <= 0 ? t('hero.balance.none') : t('hero.balance.cases', { count: total });
  const amber = model.totalTone !== 'normal';
  const empty = model.totalTone === 'empty';
  const next = t(`hero.nextUses.${model.next ?? 'none'}`);

  return (
    <div
      data-testid="hero-balance"
      data-tone={model.totalTone}
      role="group"
      aria-labelledby={nameId}
      aria-describedby={nextId}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1"
    >
      <div className="min-w-0">
        <p id={nameId} className="flex items-center gap-1.5 text-[13px] font-semibold leading-tight sm:text-[13.5px]">
          <Ticket className="size-3.5 shrink-0" aria-hidden />
          {t('hero.balance.label')}
        </p>
        <p
          aria-live="polite"
          dir="auto"
          data-testid="hero-total"
          data-pulse={pulse ? '' : undefined}
          className={cx(
            'tnum inline-flex max-w-full items-center gap-1.5 font-bold leading-tight tracking-[-0.02em]',
            compact ? 'text-[24px]' : 'text-[28px]',
            // Amber is a filled chip with the dark on-reward text: it keeps its contrast on both ends of the gradient (amber text would not).
            amber ? cx('mt-1 rounded-lg bg-reward px-2 py-px text-on-reward', compact ? '!text-[20px]' : '!text-[24px]') : 'mt-0.5',
            pulse && 'hero-pulse',
          )}
        >
          {empty && <TriangleAlert className="size-[18px] shrink-0" aria-hidden />}
          <span className="min-w-0 break-words">{value}</span>
        </p>
        <p id={nextId} className="sr-only" data-testid="hero-next-uses">
          {next}
        </p>
      </div>
      {/* Under both the number and the button, so the whole width is there for the line (one line on most screens). */}
      {detail && (
        <p data-testid="hero-detail" dir="auto" className={cx('col-span-2 row-start-2 font-normal leading-snug', compact ? 'text-[12.5px]' : 'text-[13px]')}>
          {detail}
        </p>
      )}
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
    </div>
  );
}

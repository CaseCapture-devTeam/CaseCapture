import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, Gift, Info, Infinity as InfinityIcon, Package, Plus, Ticket, TriangleAlert, Wallet } from 'lucide-react';
import { Dialog } from '@/ui/overlays';
import { Button, cx } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { useBilling } from '@/features/billing/store';
import { formatDate, formatMoneyExact } from '@/features/billing/logic';
import { shortDate, useBalanceValue } from './balanceValue';
import type { HeroModel, Notice, Source, SourceId } from './heroModel';

/** The price of one case as the wallet or the licence card says it (null when neither does: then the price line is simply not drawn). */
function useKnownPrice(): number | null {
  const live = useBilling((s) => s.wallet?.pricePerCase);
  const card = useSession((s) => s.licence?.wallet?.pricePerCase);
  return live ?? card ?? null;
}

const ICONS: Record<SourceId, typeof Ticket> = { trial: Gift, plan: CalendarClock, pack: Package, credits: Wallet };

/** The sources the pop-up draws, in the order the app spends them. An extra-case pack that has been used up is not worth a card. */
const detailSources = (model: HeroModel): Source[] => model.sources.filter((s) => s.id !== 'pack' || (s.left ?? 0) > 0);

function Card({
  source,
  icon,
  title,
  subtitle,
  big,
  bar,
  lines,
}: {
  source: Source;
  icon: ReactNode;
  title: string;
  subtitle?: string;
  big: string;
  bar?: { left: number; max: number; text: string };
  lines: string[];
}) {
  const { t } = useTranslation();
  const pct = bar && bar.max > 0 ? Math.max(0, Math.min(100, Math.round((bar.left / bar.max) * 100))) : 0;
  return (
    <li
      data-testid="balance-card"
      data-source={source.id}
      data-next={source.isNext ? '' : undefined}
      className={cx('flex flex-col items-start gap-2 rounded-xl p-3.5', source.isNext ? 'border-2 border-accent bg-accent-soft/40' : 'border border-line bg-surface')}
    >
      {source.isNext && (
        <span data-testid="balance-next-tag" className="rounded-full bg-accent px-2.5 py-1 text-[12px] font-bold leading-none text-on-accent">
          {t('hero.details.nextTag')}
        </span>
      )}
      <div className="flex w-full items-center gap-2.5">
        <span className={cx('grid size-9 shrink-0 place-items-center rounded-xl', source.id === 'credits' || source.id === 'pack' ? 'bg-reward-soft text-reward-text' : 'bg-accent-soft text-accent-text')}>{icon}</span>
        <div className="min-w-0">
          <p className="text-[15px] font-bold leading-tight text-ink">{title}</p>
          {subtitle && (
            <p className="mt-0.5 text-[13px] leading-snug text-ink-3" dir="auto">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      <p className="tnum text-[18px] font-bold leading-tight text-ink" dir="auto" data-testid="balance-card-main">
        {big}
      </p>
      {bar && (
        <div
          role="progressbar"
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={bar.max}
          aria-valuenow={bar.left}
          aria-valuetext={bar.text}
          data-pct={pct}
          className="h-2 w-full overflow-hidden rounded-full bg-surface-3"
        >
          <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
        </div>
      )}
      {lines.map((l) => (
        <p key={l} className="text-[13px] leading-snug text-ink-2" dir="auto">
          {l}
        </p>
      ))}
    </li>
  );
}

/** One note under the total: what is queued, what is wrong, or that nothing covers the next case. */
function NoticeLine({ notice }: { notice: Notice }) {
  const { t, i18n } = useTranslation();
  const box = 'flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2 text-[13.5px] font-medium leading-snug text-ink';
  if (notice.kind === 'nextPlan') {
    return (
      <p data-testid="balance-notice" data-kind="nextPlan" className={box}>
        <CalendarClock className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
        {t('hero.nextPlan', { name: notice.name, date: formatDate(notice.startsAt, i18n.language) })}
      </p>
    );
  }
  if (notice.kind === 'negative') {
    return (
      <p role="alert" data-testid="balance-notice" data-kind="negative" className={box}>
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
        {t('hero.negative')}
      </p>
    );
  }
  return (
    <p role="status" data-testid="balance-notice" data-kind="nothingNext" className={box}>
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
      <span>
        <span className="block font-bold">{t('hero.nothingNext')}</span>
        <span className="block font-normal">{t('hero.nothingNextHint')}</span>
      </span>
    </p>
  );
}

/**
 * "Your case balance": the pop-up behind the big number of the Home / Plans box. It says where the cases come from, built only from the
 * hero model and the licence card kept on this device (no network call, so it is right offline too): the total, then one card per source
 * in the order the app spends them (free trial cases, the plan, extra cases, credits), each with its numbers and, where a total exists,
 * a bar of what is left. The card the next case will use carries a "Your next case uses this" tag. Notes (a queued renewal, a negative
 * balance, nothing covering the next case) sit above the cards and one line says in what order cases are used. "Add cases" closes this
 * pop-up first and then opens the Add cases chooser (hidden for an unlimited plan); "See plans" goes to the Plans page (`onSeePlans`
 * is the Plans page's own scroll, so it only closes and scrolls there).
 */
export function BalanceDetailsDialog({
  open,
  onOpenChange,
  model,
  onAdd,
  onSeePlans,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  model: HeroModel;
  /** Opens the Add cases chooser (it is called after this pop-up has closed). */
  onAdd: () => void;
  onSeePlans?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const nav = useNavigate();
  const price = useKnownPrice();
  const value = useBalanceValue(model);
  const unlimited = model.total === 'unlimited';
  const amber = model.totalTone !== 'normal';
  const sources = detailSources(model);
  const renews = model.notices.some((n) => n.kind === 'nextPlan');

  const names = sources.map((s) => t(`hero.details.name.${s.id}`));
  const order = names.length === 2 ? t('hero.details.orderTwo', { a: names[0], b: names[1] }) : names.length === 3 ? t('hero.details.orderThree', { a: names[0], b: names[1], c: names[2] }) : names.length >= 4 ? t('hero.details.orderFour', { a: names[0], b: names[1], c: names[2], d: names[3] }) : '';

  // Close first (focus goes back to the number), then open the next thing from there: the same hand-over the Add cases chooser uses.
  const addCases = () => {
    onOpenChange(false);
    window.setTimeout(onAdd, 0);
  };
  const seePlans = () => {
    onOpenChange(false);
    window.setTimeout(() => (onSeePlans ? onSeePlans() : nav('/subscription')), 0);
  };

  const card = (s: Source) => {
    const icon = (Icon: typeof Ticket) => <Icon className="size-5" aria-hidden />;
    if (s.id === 'trial') {
      const left = s.left ?? 0;
      const max = s.max ?? 0;
      const text = t('hero.details.left', { left, max });
      return <Card key={s.id} source={s} icon={icon(ICONS.trial)} title={t('hero.details.trialTitle')} big={text} bar={{ left, max, text }} lines={[t('hero.details.trialHint')]} />;
    }
    if (s.id === 'plan') {
      const title = t('hero.details.planTitle');
      const subtitle = s.planName || undefined;
      const when = s.endsAt ? (renews ? t('hero.details.renews', { date: shortDate(s.endsAt, lang) }) : s.period === 'year' ? t('hero.details.yearUntil', { date: shortDate(s.endsAt, lang) }) : t('hero.details.ends', { date: shortDate(s.endsAt, lang) })) : '';
      const lines = [...(s.period === 'year' && s.endsAt && renews ? [t('hero.details.year')] : []), ...(when ? [when] : [])];
      if (s.unlimited) return <Card key={s.id} source={s} icon={icon(InfinityIcon)} title={title} {...(subtitle ? { subtitle } : {})} big={t('hero.details.planUnlimited')} lines={lines} />;
      const left = s.left ?? 0;
      const max = s.max ?? 0;
      const text = t('hero.details.left', { left, max });
      return <Card key={s.id} source={s} icon={icon(ICONS.plan)} title={title} {...(subtitle ? { subtitle } : {})} big={text} bar={{ left, max, text }} lines={lines} />;
    }
    if (s.id === 'pack') {
      return <Card key={s.id} source={s} icon={icon(ICONS.pack)} title={t('hero.details.packTitle')} big={t('hero.details.packLeft', { count: s.left ?? 0 })} lines={[t('hero.details.packHint')]} />;
    }
    return (
      <Card
        key={s.id}
        source={s}
        icon={icon(ICONS.credits)}
        title={t('hero.details.creditsTitle')}
        big={t('wallet.credits', { count: s.left ?? 0 })}
        lines={[t('hero.details.creditsNever'), ...(price !== null ? [t('addCases.wallet.perCase', { price: formatMoneyExact(price, lang) })] : [])]}
      />
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('hero.details.title')}
      size="md"
      footer={
        <>
          <Button variant="secondary" data-testid="balance-see-plans" onClick={seePlans}>
            {t('hero.seePlans')}
          </Button>
          {!unlimited && (
            <Button variant="primary" data-testid="balance-details-add" icon={<Plus className="size-4" aria-hidden />} onClick={addCases}>
              {t('addCases.cta')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3 pt-1" data-testid="balance-details-body">
        <div className="flex flex-col items-start gap-1 rounded-xl bg-surface-2 px-4 py-3">
          {model.totalTone !== 'empty' && <p className="text-[13px] font-medium text-ink-3">{t('hero.details.caption')}</p>}
          <p
            data-testid="balance-details-total"
            data-tone={model.totalTone}
            dir="auto"
            className={cx('tnum text-[28px] font-bold leading-tight tracking-[-0.02em]', amber ? 'rounded-lg bg-reward px-2.5 py-0.5 text-on-reward' : 'text-ink')}
          >
            {value}
          </p>
        </div>
        {model.notices.map((n) => (
          <NoticeLine key={n.kind} notice={n} />
        ))}
        {sources.length > 0 && (
          <ol className="flex flex-col gap-3" aria-label={t('hero.details.cardsLabel')} data-testid="balance-cards">
            {sources.map(card)}
          </ol>
        )}
        {/* what a credit is for, said once (owner 2026-11-28): one item per line, never a comma list */}
        <div data-testid="balance-buys" className="rounded-xl border border-line px-4 py-3">
          <p className="m-0 text-[13px] font-semibold text-ink">{t('hero.details.buysTitle')}</p>
          <ul className="m-0 mt-1.5 flex list-none flex-col gap-1 p-0 text-[13.5px] leading-snug text-ink-2">
            {(['export', 'page', 'team', 'extra'] as const).map((k) => (
              <li key={k} className="flex items-start gap-2">
                <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-reward" aria-hidden />
                {t(`hero.details.buys.${k}`)}
              </li>
            ))}
          </ul>
          <p className="m-0 mt-1.5 text-[12.5px] leading-snug text-ink-3">{t('hero.details.buysNote')}</p>
        </div>
        {order && (
          <p data-testid="balance-order" className="flex items-start gap-2 text-[13px] leading-snug text-ink-3">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            {order}
          </p>
        )}
      </div>
    </Dialog>
  );
}

import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, ChevronRight, Flame, Gift, Globe, Lock, Medal as MedalIcon, Trophy, Users } from 'lucide-react';
import { SHARE_MEDAL_TIERS } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { useNewCase } from '@/features/cases/newCase';
import { pt } from '@/lib/protoText';
import { trackFeature } from '@/features/sync/caseEvents';
import { usePortfolioStatus } from '@/features/portfolio/store';
import { PortfolioPeek } from '@/features/portfolio/HomeRow';
import { GiftHistoryDialog } from './GiftHistoryDialog';
import { HeroAction } from './HeroAction';
import { MedalsDialog } from './MedalsDialog';
import { RewardRing } from './NextRewardCard';
import { ProgressRing } from './ProgressRing';
import { shareTierName, useShareCase } from './ShareMedal';
import { MedalRow } from './StreakBadges';
import { WeeklyGoal } from './WeeklyGoal';
import { useRewardTexts } from './rewardText';
import type { HeroModel } from './heroModel';

/**
 * PROTOTYPE (new design, owner 2026-11-28): the open rewards card with fewer words. The rings, medal circles and colours stay exactly as they are today; only
 * repeated and long sentences go. Two looks for the owner to choose from (`?rewards=a|b`):
 *   'trim'  = today's card, same order, one short line per part;
 *   'rings' = the four progresses as four rings side by side, then the medals.
 * Nothing is lost: level and its prize, streak (and its gift), weekly goal, sharing, medals, gifts earned, portfolio (with its preview).
 */
export function RewardsShort({ model, look, shineMedal, glow }: { model: HeroModel; look: 'trim' | 'rings'; shineMedal: number | null; glow: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const texts = useRewardTexts(model.nextReward);
  const share = useShareCase();
  const { mine } = usePortfolioStatus();
  const [medalsOpen, setMedalsOpen] = useState(false);
  const [giftsOpen, setGiftsOpen] = useState(false);
  const [peek, setPeek] = useState(false);

  const nr = model.nextReward;
  const casesToPrize = nr && (nr.kind === 'level' || nr.kind === 'weekly') && nr.prize ? nr.remaining : nr?.kind === 'streak' ? 1 : null;
  const streak = model.streak;
  const streakText = streak ? (streak.weeks > 0 ? t('rewards.streak.weeks', { count: streak.weeks }) : t('rewards.streak.none')) : null;
  const streakGift = streak?.gift && !streak.gift.earnsNow ? t('rewards.streak.giftIn', { count: streak.gift.toGift, gift: streak.gift.giftCredits }) : null;
  const sh = model.shares;
  const shareNext = sh ? (sh.next ? t('rewards.shares.toNext', { count: sh.next.remaining, name: shareTierName(t, sh.next.id) }) : t('rewards.shares.top')) : null;
  const pf = mine?.enabled ? mine : null;
  const pfDone = pf ? Math.min(pf.unlock.done, pf.unlock.need) : 0;
  const openPortfolio = () => (pf?.unlock.open ? navigate('/portfolio') : setPeek(true));
  const seeMedals = () => {
    void trackFeature('rewards_open');
    setMedalsOpen(true);
  };

  const medals = model.badges && (
    <div className="flex items-center justify-between gap-3 border-t border-white/20 pt-3">
      <MedalRow medals={model.badges} shine={glow ? shineMedal : null} />
      <HeroAction testId="medals-see-all" onClick={seeMedals} ariaLabel={`${t('rewards.medals.seeAll')}: ${t('rewards.medals.title')}`}>
        {t('rewards.medals.seeAll')}
      </HeroAction>
    </div>
  );
  const gifts = model.giftsEarned !== null && (
    <button
      type="button"
      data-testid="gifts-earned"
      aria-haspopup="dialog"
      onClick={() => {
        void trackFeature('rewards_gifts_open');
        setGiftsOpen(true);
      }}
      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-1 text-start text-[13px] font-medium leading-snug hover:bg-white/10"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <Gift className="size-3.5 shrink-0 text-reward" aria-hidden />
        {t('rewards.gifts.earned', { count: model.giftsEarned })}
      </span>
      <ChevronRight className="size-4 shrink-0 opacity-80 rtl:-scale-x-100" aria-hidden />
    </button>
  );
  const dialogs = (
    <>
      {model.badges && <MedalsDialog open={medalsOpen} onOpenChange={setMedalsOpen} medals={model.badges} />}
      <GiftHistoryDialog open={giftsOpen} onOpenChange={setGiftsOpen} casesToFirst={casesToPrize} />
      <PortfolioPeek open={peek} onOpenChange={setPeek} />
    </>
  );

  if (look === 'rings') {
    return <PrizeRings model={model} medals={medals} gifts={gifts} dialogs={dialogs} streakGift={streakGift} share={share} openPortfolio={openPortfolio} seeMedals={seeMedals} />;
  }

  // 'trim': today's card, same order and the same rings, one short line per part
  return (
    <div data-testid="rewards-short" data-look="trim" className="space-y-3">
      {texts && (
        <div className="flex items-center gap-3.5">
          <RewardRing model={model} texts={texts} />
          <div className="min-w-0 flex-1">
            <p data-testid="reward-kicker" className="flex items-center gap-1.5 text-[12.5px] font-semibold leading-tight opacity-90">
              <Trophy className="size-3.5 shrink-0" aria-hidden />
              {model.level ? t('engage.levelLabel', { name: model.level.name }) : t('rewards.next.label')}
            </p>
            <p data-testid="reward-headline" className="mt-0.5 text-[16px] font-bold leading-snug sm:text-[17px]">
              {texts.headline}
            </p>
            {texts.prize && (
              <p data-testid="reward-prize" className={cx('mt-0.5 flex items-center gap-1.5 text-[13.5px] leading-snug', texts.hasPrize && 'font-semibold')}>
                {texts.hasPrize && <Gift className="size-3.5 shrink-0 text-reward" aria-hidden />}
                {texts.prize}
              </p>
            )}
          </div>
        </div>
      )}

      {(streak || model.weekly) && (
        <div data-testid="streak-row" className={cx('flex items-center justify-between gap-x-4 gap-y-2', texts && 'border-t border-white/20 pt-3')}>
          {streak ? (
            <div className="flex min-w-0 items-start gap-2">
              <Flame className="mt-0.5 size-4 shrink-0 text-reward" aria-hidden />
              <div className="min-w-0">
                <p className="m-0 text-[13.5px] font-semibold leading-snug">{streakText}</p>
                {streakGift && <p className="m-0 text-[12.5px] leading-snug">{streakGift}</p>}
              </div>
            </div>
          ) : (
            <span />
          )}
          {model.weekly && <WeeklyGoal weekly={model.weekly} />}
        </div>
      )}

      {sh && (
        <div className="flex items-center gap-2 border-t border-white/20 pt-3" data-testid="share-row">
          <Users className="size-4 shrink-0 text-reward" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="m-0 text-[13.5px] font-semibold leading-snug">
              {sh.joined === 0 ? pt('No colleagues yet', 'لا يوجد زملاء بعد') : t('rewards.shares.count', { count: sh.joined })}
            </p>
            <p className="m-0 text-[12.5px] leading-snug opacity-90">
              {sh.joined === 0 ? t('rewards.shares.toNext', { count: 1, name: shareTierName(t, SHARE_MEDAL_TIERS[0].id) }) : shareNext}
            </p>
          </div>
          <HeroAction testId="share-row-action" tone="glass" onClick={share}>
            {t('rewards.shares.action')}
          </HeroAction>
        </div>
      )}

      {medals}
      {gifts}

      {pf && (
        <div className="flex items-center gap-2 border-t border-white/20 pt-3" data-testid="portfolio-short">
          <Lock className="size-4 shrink-0 text-reward" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="m-0 text-[13.5px] font-semibold leading-snug">{pf.unlock.open ? pt('Your portfolio is open', 'معرض أعمالك مفتوح') : pt(`Portfolio opens at ${pf.unlock.need} cases`, `معرض الأعمال يفتح عند ${pf.unlock.need} حالات`)}</p>
            {!pf.unlock.open && (
              <div className="mt-1 flex items-center gap-2" role="img" aria-label={t('portfolio.rowProgress', { done: pfDone, need: pf.unlock.need })}>
                <span className="relative h-1.5 min-w-0 flex-1 rounded-full bg-white/25" aria-hidden>
                  <span className="absolute inset-y-0 start-0 rounded-full bg-reward" style={{ width: `${Math.round((pfDone / Math.max(1, pf.unlock.need)) * 100)}%` }} />
                </span>
                <span className="shrink-0 text-[12px] font-semibold tnum">{t('portfolio.rowProgress', { done: pfDone, need: pf.unlock.need })}</span>
              </div>
            )}
          </div>
          <HeroAction testId="portfolio-peek-open" tone="glass" onClick={openPortfolio}>
            {pf.unlock.open ? pt('Open', 'افتح') : pt('Preview', 'معاينة')}
          </HeroAction>
        </div>
      )}
      {dialogs}
    </div>
  );
}

type RingKey = 'level' | 'week' | 'share' | 'portfolio';
interface PrizeCell {
  key: RingKey;
  value: number;
  max: number;
  /** The middle of the ring: what you win ("+2"), or an icon when the prize is not free credits. */
  prize: ReactNode;
  title: string;
  left: string;
  done: boolean;
  /** Sharing only: the name of the next sharer medal. */
  medal?: string | null;
}

/**
 * PROTOTYPE (owner 2026-11-28): "the rings must say what they are for". Every ring now shows the PRIZE in its middle (+2 free credits, a medal, your page),
 * a plain name under it, and how much is left. One tap opens a short card: what you win, how far you are, and one button that takes you there.
 * The top line says what all of it has brought so far ("You've won 3 free credits"), so working more visibly means earning more.
 */
function PrizeRings({
  model,
  medals,
  gifts,
  dialogs,
  streakGift,
  share,
  openPortfolio,
  seeMedals,
}: {
  model: HeroModel;
  medals: ReactNode;
  gifts: ReactNode;
  dialogs: ReactNode;
  streakGift: string | null;
  share: () => void;
  openPortfolio: () => void;
  seeMedals: () => void;
}) {
  const { t } = useTranslation();
  const { mine } = usePortfolioStatus();
  const showNew = useNewCase((x) => x.show);
  const [info, setInfo] = useState<RingKey | null>(null);
  // the rings fill from empty each time the card opens: a small, visible "you moved forward" moment
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setFilled(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const plus = (n: number) => (
    <span className="flex flex-col items-center leading-none">
      <span dir="ltr" className="text-[17px] font-bold tnum">+{n}</span>
      <span className="mt-0.5 text-[9.5px] font-semibold opacity-90">{pt('free', 'مجانا')}</span>
    </span>
  );
  const icon = (I: typeof Gift) => <I className="size-5" aria-hidden />;
  const casesLeft = (n: number) => pt(`${n} to go`, `باقي ${n}`);

  const cells: PrizeCell[] = [];
  const lv = model.level;
  if (lv) {
    cells.push({
      key: 'level',
      value: lv.next ? lv.cases : 1,
      max: lv.next ? lv.next.minCases : 1,
      prize: lv.next && lv.next.giftCredits > 0 ? plus(lv.next.giftCredits) : icon(Trophy),
      title: lv.next ? lv.next.name : lv.name,
      left: lv.next ? casesLeft(lv.next.remaining) : pt('Top level', 'أعلى مستوى'),
      done: !lv.next,
    });
  }
  const wk = model.weekly;
  if (wk) {
    const done = wk.cases >= wk.goal;
    cells.push({
      key: 'week',
      value: wk.cases,
      max: wk.goal,
      prize: done ? icon(Check) : wk.giftCredits > 0 ? plus(wk.giftCredits) : icon(Flame),
      title: pt('This week', 'هذا الأسبوع'),
      left: done ? pt('Goal reached', 'تم الهدف') : casesLeft(wk.goal - wk.cases),
      done,
    });
  }
  const sh = model.shares;
  if (sh) {
    const max = sh.next ? sh.joined + sh.next.remaining : Math.max(1, sh.joined);
    cells.push({
      key: 'share',
      value: sh.joined,
      max,
      prize: icon(MedalIcon),
      title: pt('Sharing', 'المشاركة'),
      medal: sh.next ? shareTierName(t, sh.next.id) : null,
      left: sh.next ? casesLeft(sh.next.remaining) : pt('Done', 'تم'),
      done: !sh.next,
    });
  }
  const pf = mine?.enabled ? mine : null;
  if (pf) {
    const done = Math.min(pf.unlock.done, pf.unlock.need);
    cells.push({
      key: 'portfolio',
      value: pf.unlock.open ? 1 : done,
      max: pf.unlock.open ? 1 : pf.unlock.need,
      prize: icon(pf.unlock.open ? Globe : Lock),
      title: pt('Your page', 'صفحتك'),
      left: pf.unlock.open ? pt('Open now', 'مفتوحة') : casesLeft(pf.unlock.need - done),
      done: pf.unlock.open,
    });
  }

  const won = model.giftsEarned ?? 0;
  const current = cells.find((c) => c.key === info) ?? null;

  return (
    <div data-testid="rewards-short" data-look="rings" className="space-y-3">
      <p className="m-0 flex items-center gap-2 text-[14px] font-bold leading-snug" data-rewards-headline>
        <Gift className="size-4 shrink-0 text-reward" aria-hidden />
        {won > 0 ? pt(`You've won ${won} free ${won === 1 ? 'credit' : 'credits'} so far`, `ربحت ${arFree(won)} حتى الآن`) : pt('Every case moves you toward a prize', 'كل حالة تقربك من جائزة')}
      </p>
      <ul className={cx('m-0 grid list-none gap-1 p-0', cells.length === 4 ? 'grid-cols-4' : cells.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
        {cells.map((c) => {
          const pct = c.value / Math.max(1, c.max);
          return (
            <li key={c.key} data-reward={c.key} className="min-w-0">
              <button
                type="button"
                onClick={() => {
                  void trackFeature('rewards_open');
                  setInfo(c.key);
                }}
                aria-haspopup="dialog"
                aria-label={pt(`${c.title}: ${c.left} — details`, `${c.title}: ${c.left} — تفاصيل`)}
                className="flex min-h-11 w-full min-w-0 flex-col items-center rounded-lg px-0.5 py-1.5 text-center transition-colors duration-150 hover:bg-white/10 focus-visible:bg-white/10"
              >
                <ProgressRing value={filled ? c.value : 0} max={c.max} size={58} stroke={5} tone={c.done || pct >= 0.8 ? 'amber' : 'white'} label={`${c.title}: ${c.left}`} testId={`ring-${c.key}`}>
                  <span className={cx(c.done && 'text-reward')}>{c.prize}</span>
                </ProgressRing>
                <span className="mt-1.5 block max-w-full break-words text-[12.5px] font-semibold leading-tight">{c.title}</span>
                <span className={cx('mt-0.5 block max-w-full break-words text-[12px] leading-tight', pct >= 0.8 && !c.done ? 'font-semibold text-reward' : 'opacity-85')}>{c.left}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {streakGift && <p className="m-0 text-center text-[12.5px] leading-snug opacity-90">{streakGift}</p>}
      {medals}
      {gifts}
      {dialogs}
      {current && (
        <PrizeInfo
          cell={current}
          model={model}
          onClose={() => setInfo(null)}
          onNewCase={() => {
            setInfo(null);
            showNew();
          }}
          onShare={() => {
            setInfo(null);
            share();
          }}
          onPortfolio={() => {
            setInfo(null);
            openPortfolio();
          }}
          onMedals={() => {
            setInfo(null);
            seeMedals();
          }}
        />
      )}
    </div>
  );
}

/** The short card behind a ring: what you win, how far you are (a bar with the numbers), and ONE button that takes you there. */
function PrizeInfo({
  cell,
  model,
  onClose,
  onNewCase,
  onShare,
  onPortfolio,
  onMedals,
}: {
  cell: PrizeCell;
  model: HeroModel;
  onClose: () => void;
  onNewCase: () => void;
  onShare: () => void;
  onPortfolio: () => void;
  onMedals: () => void;
}) {
  const lv = model.level;
  const wk = model.weekly;
  const sh = model.shares;
  let win = '';
  let how = '';
  let count = '';
  let cta: { label: string; run: () => void } = { label: pt('Start a new case', 'ابدأ حالة جديدة'), run: onNewCase };
  let extra: { label: string; run: () => void } | null = null;
  if (cell.key === 'level' && lv) {
    win = lv.next
      ? lv.next.giftCredits > 0
        ? pt(`${lv.next.giftCredits} free ${lv.next.giftCredits === 1 ? 'credit' : 'credits'} added to your balance, and the ${lv.next.name} level.`, `${arFree(lv.next.giftCredits)} يضاف لحسابك، ومستوى ${lv.next.name}.`)
        : pt(`The ${lv.next.name} level.`, `مستوى ${lv.next.name}.`)
      : pt('You reached the top level.', 'وصلت إلى أعلى مستوى.');
    how = pt('Every case you export counts.', 'كل حالة تصدرها تحتسب.');
    count = lv.next ? pt(`${lv.cases} of ${lv.next.minCases} cases`, `${lv.cases} من ${lv.next.minCases} حالة`) : '';
    if (model.badges) extra = { label: pt('See your medals', 'شاهد أوسمتك'), run: onMedals };
  } else if (cell.key === 'week' && wk) {
    win = wk.giftCredits > 0 ? pt(`${wk.giftCredits} free ${wk.giftCredits === 1 ? 'credit' : 'credits'} when you reach this week's goal.`, `${arFree(wk.giftCredits)} عند بلوغ هدف هذا الأسبوع.`) : pt('A week in your streak.', 'أسبوع جديد في سلسلتك.');
    how = pt(`Make ${wk.goal} new cases this week.`, `اعمل ${arCases(wk.goal)} جديدة هذا الأسبوع.`);
    count = pt(`${Math.min(wk.cases, wk.goal)} of ${wk.goal} this week`, `${Math.min(wk.cases, wk.goal)} من ${wk.goal} هذا الأسبوع`);
  } else if (cell.key === 'share' && sh) {
    win = sh.next ? pt(`The ${cell.medal} medal on your account.`, `وسام ${cell.medal} على حسابك.`) : pt('You have every sharer medal.', 'حصلت على كل أوسمة المشاركة.');
    how = pt('Share a case with a colleague. Each colleague who joins counts.', 'شارك حالة مع زميل. كل زميل ينضم يحتسب.');
    count = pt(`${sh.joined} ${sh.joined === 1 ? 'colleague' : 'colleagues'} joined`, `انضم ${sh.joined} زملاء`);
    cta = { label: pt('Share a case', 'شارك حالة'), run: onShare };
  } else if (cell.key === 'portfolio') {
    win = pt('A public page of your best cases with your name, to send to patients and colleagues.', 'صفحة عامة بأفضل حالاتك واسمك، ترسلها للمرضى والزملاء.');
    how = pt('Every finished case counts.', 'كل حالة منتهية تحتسب.');
    count = cell.done ? '' : pt(`${cell.value} of ${cell.max} cases`, `${cell.value} من ${cell.max} حالات`);
    extra = { label: cell.done ? pt('Open your page', 'افتح صفحتك') : pt('See what it looks like', 'شاهد شكلها'), run: onPortfolio };
  }
  const pct = Math.round((cell.value / Math.max(1, cell.max)) * 100);
  const heading =
    cell.key === 'level' ? pt(`${cell.title} level`, `مستوى ${cell.title}`) : cell.key === 'week' ? pt("This week's goal", 'هدف هذا الأسبوع') : cell.key === 'share' ? pt('Sharer medals', 'أوسمة المشاركة') : pt('Your public page', 'صفحتك العامة');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={heading} size="sm">
      <div data-testid="prize-info" data-ring={cell.key} className="flex flex-col gap-3 pt-1">
        <div className="flex items-start gap-3 rounded-xl bg-surface-2 px-3.5 py-3">
          <Gift className="mt-0.5 size-5 shrink-0 text-reward-text" aria-hidden />
          <div className="min-w-0">
            <p className="m-0 text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-3">{pt('You win', 'تربح')}</p>
            <p className="m-0 text-[15px] font-bold leading-snug text-ink">{win}</p>
          </div>
        </div>
        {!cell.done && (
          <div>
            <div className="flex items-baseline justify-between gap-2 text-[13.5px]">
              <span className="font-semibold text-ink">{cell.left}</span>
              <span className="tnum text-ink-2">{count}</span>
            </div>
            <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-surface-3" aria-hidden>
              <span className="block h-full rounded-full bg-reward" style={{ width: `${pct}%` }} />
            </span>
          </div>
        )}
        <p className="m-0 text-[13.5px] leading-snug text-ink-2">{how}</p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="primary" className="min-h-11 flex-1" onClick={cta.run}>
            {cta.label}
          </Button>
          {extra && (
            <Button variant="secondary" className="min-h-11 flex-1" onClick={extra.run}>
              {extra.label}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/** Arabic for free credits (the owner's unit «رصيد», never «أرصدة»): 1 رصيد مجاني واحد, otherwise «N رصيد مجاني». */
function arFree(n: number): string {
  return n === 1 ? 'رصيد مجاني واحد' : `${n} رصيد مجاني`;
}

/** Arabic counting for "cases": 1 حالة, 2 حالتين, 3-10 حالات, 11+ حالة. */
function arCases(n: number): string {
  if (n === 1) return 'حالة';
  if (n === 2) return 'حالتين';
  return n <= 10 ? `${n} حالات` : `${n} حالة`;
}

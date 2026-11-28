import { useEffect, useRef, useState } from 'react';
import { Link, useInRouterContext, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronRight, Lock, Trophy } from 'lucide-react';
import { kvGet, kvSet } from '@/storage/db';
import { HeroAction } from '@/features/hero/HeroAction';
import { Dialog } from '@/ui/overlays';
import { trackFeature } from '@/features/sync/caseEvents';
import { PublicPortfolioView, type Lang } from './PublicPortfolioView';
import { SAMPLE_PORTFOLIO, samplePic } from './sample';
import { usePortfolioStatus } from './store';

/** Follows the account (a synced preference, see `features/prefs/flags.ts`): the "your portfolio is open" moment was shown once. */
export const PORTFOLIO_MOMENT_KEY = 'portfolio.momentSeen';

/** The sample page, in a sheet. */
export function PortfolioPeek({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const lang: Lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('portfolio.peekTitle')} description={t('portfolio.peekNote')} sheet size="sm">
      <div className="-mx-1 overflow-hidden rounded-xl border border-line" data-testid="portfolio-peek">
        <PublicPortfolioView data={SAMPLE_PORTFOLIO} lang={lang} pic={samplePic} />
      </div>
    </Dialog>
  );
}

/**
 * The portfolio row of the rewards box (a navy box, white text). Before the portfolio opens it is a locked row: what it is, how far the dentist is ("6 of 10") and a peek at a sample
 * page. The day it opens it is ONE celebratory moment in the look of the level-up panel (once per account, a synced memory), then a plain row that leads to the portfolio screen.
 * Nothing is shown while the server has not said (or the owner switched the feature off).
 */
/** Only inside the app's router (it links to the portfolio screen); anywhere else it draws nothing. */
export function PortfolioRewardRow() {
  return useInRouterContext() ? <RewardRow /> : null;
}

function RewardRow() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { mine } = usePortfolioStatus();
  const [peek, setPeek] = useState(false);
  const seen = useLiveQuery(() => kvGet<boolean>(PORTFOLIO_MOMENT_KEY, false), [], undefined);
  const open = !!mine?.enabled && mine.unlock.open;
  const moment = open && seen === false && !mine?.page;
  const counted = useRef(false);
  useEffect(() => {
    if (!moment || counted.current) return;
    counted.current = true;
    void trackFeature('portfolio_open_moment');
  }, [moment]);

  if (!mine || !mine.enabled) return null;
  const done = Math.min(mine.unlock.done, mine.unlock.need);
  const dismiss = () => void kvSet(PORTFOLIO_MOMENT_KEY, true).catch(() => undefined);

  if (!open) {
    return (
      <div data-testid="portfolio-locked" className="mt-3 border-t border-white/20 pt-3">
        <p className="m-0 flex items-center gap-2 text-[13.5px] font-bold text-reward">
          <Lock className="size-4 shrink-0" aria-hidden />
          {t('portfolio.rowLockedTitle', { need: mine.unlock.need })}
        </p>
        <div className="mt-2 flex items-center gap-2" role="img" aria-label={t('portfolio.rowProgress', { done, need: mine.unlock.need })}>
          <span className="relative h-1.5 min-w-0 flex-1 rounded-full bg-white/25" aria-hidden>
            <span className="absolute inset-y-0 start-0 rounded-full bg-reward" style={{ width: `${Math.round((done / Math.max(1, mine.unlock.need)) * 100)}%` }} />
          </span>
          <span className="shrink-0 text-[12px] font-semibold tnum">{t('portfolio.rowProgress', { done, need: mine.unlock.need })}</span>
        </div>
        <p className="m-0 mt-2 text-[12.5px] leading-snug opacity-90">{t('portfolio.rowLockedBody')}</p>
        <button
          type="button"
          onClick={() => setPeek(true)}
          className="relative mt-1 inline-flex items-center gap-1 text-[12.5px] font-semibold underline underline-offset-2 after:absolute after:-inset-x-2 after:-inset-y-3 after:content-['']"
          data-testid="portfolio-peek-open"
        >
          {t('portfolio.peek')}
          <ChevronRight className="size-3.5 rtl:rotate-180" aria-hidden />
        </button>
        <PortfolioPeek open={peek} onOpenChange={setPeek} />
      </div>
    );
  }

  if (moment) {
    return (
      <div role="status" data-testid="portfolio-moment" className="relative mt-3 rounded-lg bg-grad-reward p-2.5 text-on-reward">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
          <p className="flex min-w-0 flex-1 basis-32 items-center gap-2 text-[14px] font-bold">
            <Trophy className="size-4 shrink-0" aria-hidden />
            <span>{t('portfolio.momentTitle')}</span>
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <HeroAction tone="onGold" testId="portfolio-later" onClick={dismiss}>
              {t('portfolio.later')}
            </HeroAction>
            <HeroAction
              tone="solid"
              testId="portfolio-choose"
              onClick={() => {
                dismiss();
                navigate('/portfolio?add=1');
              }}
            >
              {t('portfolio.chooseFirst')}
            </HeroAction>
          </div>
        </div>
        <p className="m-0 mt-1 text-[12.5px] font-medium leading-snug">{t('portfolio.momentBody', { need: mine.unlock.need })}</p>
      </div>
    );
  }

  const count = mine.page?.cases.length ?? 0;
  return (
    <Link to="/portfolio" data-testid="portfolio-open-row" className="relative mt-3 flex min-h-11 items-center gap-2 border-t border-white/20 pt-3 text-[13.5px] font-semibold">
      <Trophy className="size-4 shrink-0 text-reward" aria-hidden />
      <span className="min-w-0 flex-1">
        {t('portfolio.rowOpenTitle')}
        <span className="block text-[12px] font-normal opacity-85">{count > 0 ? t('portfolio.rowOpenCases', { count }) : t('portfolio.rowOpenNone')}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
    </Link>
  );
}

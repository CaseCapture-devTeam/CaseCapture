import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ChevronRight, Medal, Users } from 'lucide-react';
import { SHARE_MEDAL_TIERS, type ShareMedalId, type ShareStanding } from '@casecapture/shared';
import { Dialog } from '@/ui/overlays';
import { Button, cx } from '@/ui/primitives';
import { kvGet, kvSet } from '@/storage/db';
import { haptic } from '@/features/engagement/haptics';
import { trackFeature } from '@/features/sync/caseEvents';
import { HeroAction } from './HeroAction';

/**
 * THE SHARER MEDAL on the Home rewards card: "3 colleagues joined from your shares", the medal of the tier reached and how far the next one is; a small sheet
 * with the tiers; and the one-time moment when a new medal is earned. Recognition only: no free cases, no code, no money. The dentist sees how many joined, never who.
 * The thresholds are in `SHARE_MEDAL_TIERS` (packages/shared), the words in `rewards.shares.*` (./i18n.ts).
 */

/** Follows the account (a synced preference, see `features/prefs/flags.ts`): how many sharer medals were already shown as a moment. A higher number is a new medal. */
export const SHARE_MEDAL_SEEN_KEY = 'hero.shareMedalSeen';

/** Where "Share a case" leads: the case library, with a small line saying what to do there. */
export const SHARE_CASE_PATH = '/cases?hint=share';

export const shareTierName = (t: TFunction, id: ShareMedalId): string => t(`rewards.shares.tier.${id}`);

/** The "Share a case" action: the case library with the hint line. */
function useShareCase(): () => void {
  const nav = useNavigate();
  return () => nav(SHARE_CASE_PATH);
}

/** A round medal for a tier: solid amber with a medal icon when reached, dashed with the number of colleagues when not (it reads without colour). */
function TierBadge({ min, reached, size = 'md' }: { min: number; reached: boolean; size?: 'sm' | 'md' }) {
  return (
    <span
      aria-hidden
      className={cx(
        'grid shrink-0 place-items-center rounded-full font-bold tnum',
        size === 'sm' ? 'size-8 text-[12px]' : 'size-10 text-[13px]',
        reached ? 'bg-reward text-on-reward' : 'border border-dashed border-ink-3 text-ink-2',
      )}
    >
      {reached ? <Medal className={size === 'sm' ? 'size-4' : 'size-5'} aria-hidden /> : min}
    </span>
  );
}

/**
 * The row inside the rewards card. With no colleague yet it is an invitation with a "Share a case" button (not a dead number); with some it is the count, the
 * medal of the tier reached and "2 more to Silver sharer". The whole left part is one 44 px target that opens the sheet.
 */
export function ShareRow({ shares, bordered = true }: { shares: ShareStanding; bordered?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const share = useShareCase();
  const zero = shares.joined === 0;
  const toNext = shares.next ? t('rewards.shares.toNext', { count: shares.next.remaining, name: shareTierName(t, shares.next.id) }) : t('rewards.shares.top');
  return (
    <div data-testid="share-row" data-joined={shares.joined} data-tier={shares.tier?.id ?? 'none'} className={cx('flex items-start gap-2', bordered && 'border-t border-white/20 pt-3')}>
      <button
        type="button"
        data-testid="share-row-open"
        aria-haspopup="dialog"
        onClick={() => {
          void trackFeature('rewards_open');
          setOpen(true);
        }}
        className="flex min-h-11 min-w-0 flex-1 items-start gap-2 rounded-lg text-start hover:bg-white/10"
      >
        <Users className="mt-0.5 size-4 shrink-0 text-reward" aria-hidden />
        <span className="min-w-0 flex-1">
          <span data-testid="share-title" className="block text-[13.5px] font-semibold leading-snug">
            {zero ? t('rewards.shares.zeroTitle') : t('rewards.shares.count', { count: shares.joined })}
          </span>
          {zero ? (
            <span data-testid="share-sub" className="block text-[12.5px] leading-snug opacity-90">
              {t('rewards.shares.zeroLine', { name: shareTierName(t, SHARE_MEDAL_TIERS[0].id) })}
            </span>
          ) : (
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              {shares.tier && (
                <span data-testid="share-medal" className="inline-flex h-7 items-center gap-1 rounded-full bg-grad-reward px-2.5 text-[12.5px] font-bold text-on-reward">
                  <Medal className="size-3.5" aria-hidden />
                  {shareTierName(t, shares.tier.id)}
                </span>
              )}
              <span data-testid="share-next" className="text-[12.5px] leading-snug opacity-90">
                {toNext}
              </span>
            </span>
          )}
        </span>
        {!zero && <ChevronRight className="mt-0.5 size-4 shrink-0 opacity-80 rtl:-scale-x-100" aria-hidden />}
      </button>
      {zero && (
        <HeroAction testId="share-row-action" tone="glass" onClick={share}>
          {t('rewards.shares.action')}
        </HeroAction>
      )}
      <ShareMedalDialog open={open} onOpenChange={setOpen} shares={shares} />
    </div>
  );
}

/** The small sheet: the count, the tiers (the reached ones filled), one line of what counts, and "Share a case". */
export function ShareMedalDialog({ open, onOpenChange, shares }: { open: boolean; onOpenChange: (open: boolean) => void; shares: ShareStanding }) {
  const { t } = useTranslation();
  const share = useShareCase();
  const go = () => {
    onOpenChange(false);
    share();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('rewards.shares.sheetTitle')}
      description={t('rewards.shares.counts')}
      size="sm"
      footer={
        <Button variant="primary" size="lg" icon={<Users className="size-4" aria-hidden />} onClick={go} data-testid="share-sheet-action">
          {t('rewards.shares.action')}
        </Button>
      }
    >
      <div data-testid="share-sheet" className="flex flex-col gap-3 pt-1">
        <p data-testid="share-sheet-count" className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-[14px] font-medium text-ink">
          {shares.joined === 0 ? t('rewards.shares.zeroTitle') : t('rewards.shares.count', { count: shares.joined })}
          <span className="mt-0.5 block text-[13px] font-normal text-ink-3">{t('rewards.shares.privacy')}</span>
        </p>
        <ul className="flex flex-col gap-2" aria-label={t('rewards.shares.tiers')}>
          {SHARE_MEDAL_TIERS.map((tier, i) => {
            const reached = i < shares.reached;
            const remaining = Math.max(0, tier.min - shares.joined);
            return (
              <li key={tier.id} data-tier={tier.id} data-reached={reached ? '' : undefined} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
                <TierBadge min={tier.min} reached={reached} />
                <div className="min-w-0 flex-1">
                  <p className="text-[14.5px] font-bold leading-tight text-ink">{shareTierName(t, tier.id)}</p>
                  <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{t('rewards.shares.needs', { count: tier.min })}</p>
                </div>
                <p className={cx('flex shrink-0 items-center gap-1 text-[13px] font-semibold', reached ? 'text-ok' : 'text-ink-3')}>
                  {reached ? (
                    <>
                      <Check className="size-4" aria-hidden />
                      {t('rewards.medals.reached')}
                    </>
                  ) : (
                    t('rewards.shares.moreToGo', { count: remaining })
                  )}
                </p>
              </li>
            );
          })}
        </ul>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- the moment

export interface ShareMedalUp {
  /** How many tiers are reached now (1..4). */
  reached: number;
  id: ShareMedalId;
  joined: number;
}

/** The moment waits this long after the last touch, key or scroll. */
const QUIET_AFTER_TOUCH_MS = 1500;

/** True while something else owns the screen: an open dialog or sheet, or a text field being typed in. The moment waits for a calm screen. */
export function screenIsBusy(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return true;
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

/**
 * The medal moment: a higher sharer tier than the one last shown to this ACCOUNT (kv `hero.shareMedalSeen`, a synced preference, so it shows once per tier on
 * the account and not once per device). The first look on a device only notes where the dentist stands. Returns null when there is nothing new, while the
 * screen is busy (a dialog is open or a field is being typed in), and with celebrations off (`shares` is null then).
 */
export function useShareMedalMoment(shares: ShareStanding | null | undefined): (ShareMedalUp & { dismiss: () => void }) | null {
  const seen = useLiveQuery(() => kvGet<number | null>(SHARE_MEDAL_SEEN_KEY, null), [], undefined);
  const reached = shares?.reached ?? null;
  const up = reached !== null && seen !== undefined && seen !== null && reached > seen;
  const [busy, setBusy] = useState(false);

  // The first look (or a lower number: the owner changed the tiers, or a colleague left) is only noted.
  useEffect(() => {
    if (reached === null || seen === undefined) return;
    if (seen === null || reached < seen) void kvSet(SHARE_MEDAL_SEEN_KEY, reached).catch(() => undefined);
  }, [reached, seen]);

  // Wait for a calm screen: look again every second while a moment is pending. Nothing moves under the finger: a touch or a key in the last moments is also "busy",
  // so the panel (which pushes the card down) never appears while the dentist is in the middle of a tap.
  useEffect(() => {
    if (!up) {
      setBusy(false);
      return;
    }
    let lastTouch = 0;
    const touched = () => {
      lastTouch = Date.now();
    };
    const events = ['pointerdown', 'touchstart', 'keydown', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, touched, { capture: true, passive: true });
    const look = () => setBusy(screenIsBusy() || Date.now() - lastTouch < QUIET_AFTER_TOUCH_MS);
    look();
    const id = window.setInterval(look, 1000);
    return () => {
      window.clearInterval(id);
      for (const e of events) window.removeEventListener(e, touched, { capture: true });
    };
  }, [up]);

  const ticked = useRef(-1);
  const show = up && !busy;
  useEffect(() => {
    if (!show || reached === null || ticked.current === reached) return;
    ticked.current = reached;
    haptic('tick');
  }, [show, reached]);

  if (!show || !shares || !shares.tier || reached === null) return null;
  return { reached, id: shares.tier.id, joined: shares.joined, dismiss: () => void kvSet(SHARE_MEDAL_SEEN_KEY, reached).catch(() => undefined) };
}

/**
 * The medal moment panel, in the look of the level-up panel (amber, dark text, "Got it"): "You earned the Bronze sharer medal", the count, and "Share again".
 * A small glint on the medal (`share-medal-glint`, wearing `cue-gentle`) keeps moving, softly, even on phones that ask for less motion. No confetti, no sound.
 * It sits on Home above the rewards card, so it is seen even while the card is folded.
 */
export function ShareMedalMoment({ shares, className }: { shares: ShareStanding | null | undefined; className?: string }) {
  const { t } = useTranslation();
  const moment = useShareMedalMoment(shares);
  const share = useShareCase();
  if (!moment) return null;
  return (
    <div role="status" data-testid="share-medal-moment" data-tier={moment.id} className={cx('relative rounded-lg bg-grad-reward p-2.5 text-on-reward', className)}>
      <p className="flex items-center gap-2.5 text-[14px] font-bold">
        <span className="share-medal-glint cue-gentle relative grid size-8 shrink-0 place-items-center rounded-full bg-white/35" aria-hidden>
          <Medal className="relative size-4" />
        </span>
        <span data-testid="share-medal-title">{t('rewards.shares.moment', { name: shareTierName(t, moment.id) })}</span>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <HeroAction
          tone="onGold"
          testId="share-medal-again"
          onClick={() => {
            moment.dismiss();
            share();
          }}
        >
          {t('rewards.shares.again')}
        </HeroAction>
        <HeroAction tone="solid" testId="share-medal-got-it" onClick={moment.dismiss}>
          {t('hero.gotIt')}
        </HeroAction>
      </div>
      <p className="mt-2 flex items-center gap-2 text-[13.5px] font-bold">
        <Users className="size-4 shrink-0" aria-hidden />
        <span data-testid="share-medal-count">{t('rewards.shares.count', { count: moment.joined })}</span>
      </p>
    </div>
  );
}

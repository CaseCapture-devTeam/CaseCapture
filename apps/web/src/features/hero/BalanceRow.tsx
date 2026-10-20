import { isRealTime, localDay } from '@casecapture/shared';
import { dateText, userTimeZone } from '@/lib/dates';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Gift, Ticket, TriangleAlert, Zap } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { InviteDialogHost } from '@/features/referral/InviteDialogHost';
import { openInviteDialog } from '@/features/referral/inviteDialogStore';
import type { InviteOffer } from '@/features/referral/useInviteOffer';
import { BalanceDetailsDialog } from './BalanceDetailsDialog';
import { isLowBalance, type DetailPart, type HeroModel } from './heroModel';

export const shortDate = (iso: string, lang: string): string => {
  const ms = Date.parse(iso);
  // The year of the date and the year of today are read on the dentist's own calendar (not UTC, not the year of the machine's other zone).
  const sameYear = isRealTime(ms) && localDay(ms, userTimeZone()).slice(0, 4) === localDay(Date.now(), userTimeZone()).slice(0, 4);
  return dateText(ms, lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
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
 * The gold lightning bolt of the Recharge buttons (the reward gold, `text-reward`, filled so it reads as a bolt at 16px). Decorative: the
 * words next to it name the button. `className` adds sizing/visibility classes (a phone under 360px hides it to leave room for the words).
 */
export function RechargeIcon({ className }: { className?: string }) {
  return <Zap data-testid="recharge-icon" className={cx('size-4 shrink-0 fill-current text-reward', className)} aria-hidden />;
}

/**
 * The Recharge button's outline look (shared by the phone cell and the wide column): transparent, white text, a 1.5px white ring at 75%.
 * When the balance is low (`low`) it gets a faint gold frame (1.5px gold at 85%), a light fill (white at 14%) and the soft gold glow
 * (`recharge-glow` in index.css: a halo that breathes a few times, then rests; static when Motion is Off).
 */
export const rechargeClass = (low: boolean): string =>
  cx(
    'inline-flex w-full items-center justify-center rounded-xl text-center font-semibold leading-snug text-white ring-[1.5px] ring-inset',
    'transition-[background-color,transform] duration-150 active:translate-y-px',
    low ? 'recharge-glow bg-white/[0.14] ring-reward/85 hover:bg-white/20' : 'bg-transparent ring-white/75 hover:bg-white/10',
  );

/** The number's words: "12 cases", "Unlimited", "No cases left". */
export function useBalanceValue(model: HeroModel): string {
  const { t } = useTranslation();
  const total = model.total;
  return total === 'unlimited' ? t('hero.balance.unlimited') : total <= 0 ? t('hero.balance.none') : t('hero.balance.cases', { count: total });
}

/**
 * On a phone (`compact`) it hands the parent's 2 x 2 grid TWO cells (a fragment, see `CasesHero`): the balance as plain text with no box, label and
 * number centred in the cell, and the "Recharge" OUTLINE button (a gold bolt; gold frame and glow when low) (hidden for an unlimited plan: nothing to add; the balance then spans both
 * columns). Otherwise (outside the wide form) it is the big number the dentist can spend. The number is a button (with a small chevron, so it reads as tappable, and a 44px touch area) that opens the "Your case
 * balance" pop-up, which says where the cases come from (see `BalanceDetailsDialog`). The name "Case balance" is drawn small above the
 * number (icon + words; hidden from screen readers because the button's name already says it). The line that says where the number comes
 * from ("Plan 0 of 5 · ends 30 Oct · Credits 12") is not drawn: it stays for screen readers (the button's description). No bar. Exactly one case, or none, turns the number amber (a filled amber chip with the dark on-reward text,
 * which keeps its contrast on both ends of the gradient). `compact` = phones. `onSeePlans` is the Plans page's own scroll (the pop-up's
 * "See plans" goes to the Plans page from anywhere else).
 *
 * With `wide` (768px and wider) it is NOT a row and has NO box of its own: it hands the action column TWO groups (a fragment; the column is a
 * plain flex column that spreads its groups from top to bottom, see `CasesHero`): first the balance (the small name and the bigger number, centred in the column, still
 * the button that opens the pop-up; this one is the `hero-balance` group), then the way to get more cases. Normally a caption ("Get more
 * cases") over two equal buttons side by side: Recharge (outline, gold bolt) and Invite with its prize under it (reward gold). When the balance is low
 * (`isLowBalance`) Invite moves ABOVE Recharge, takes the full width, stays gold but does NOT glow (Recharge, with a gold frame, is the one glowing button) and says "Invite a colleague, +2 free"; Recharge sits under it,
 * also full width. Without an `offer` (invites off, or the data is not there) Recharge takes the whole width and nothing talks about inviting. The prize
 * is always the owner's own number (`offer.credits`). It draws the invite pop-up (an `InviteDialogHost`) so its button always has one to open.
 */
export function BalanceRow({
  model,
  compact,
  pulse,
  onAdd,
  onSeePlans,
  wide = false,
  offer = null,
}: {
  model: HeroModel;
  compact: boolean;
  pulse: boolean;
  onAdd: () => void;
  onSeePlans?: () => void;
  wide?: boolean;
  offer?: InviteOffer | null;
}) {
  const { t } = useTranslation();
  const nameId = useId();
  const nextId = useId();
  const detailId = useId();
  const [open, setOpen] = useState(false);
  const detail = useDetailText()(model.detail);
  const unlimited = model.total === 'unlimited';
  const value = useBalanceValue(model);
  // The phone's half-width cell draws the short "None left" (the full sentence stays in the button's name, the live region, the pop-up and the notice).
  const shown = compact && model.total !== 'unlimited' && model.total <= 0 ? t('hero.balance.noneShort') : value;
  const amber = model.totalTone !== 'normal';
  const empty = model.totalTone === 'empty';
  const next = t(`hero.nextUses.${model.next ?? 'none'}`);

  const numberBlock = (
    <div className={cx('min-w-0', (compact || wide) && 'flex max-w-full flex-col items-center text-center')}>
      {/* The name of the row, drawn small above the number (icon + words). It names the group; the button's own name already says it, so it is not read a second time. */}
      <p id={nameId} aria-hidden="true" data-testid="hero-label" className={cx('flex items-center gap-1.5 text-[13px] font-semibold leading-tight sm:text-[13.5px]', (compact || wide) && 'justify-center')}>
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
          'relative inline-flex max-w-full items-center',
          compact
            ? // Plain text on a phone: no box, no background. The 44px touch area is the invisible ::after (it also reaches up over the small label).
              "justify-center gap-1 px-1 text-center after:absolute after:-inset-x-1 after:-inset-y-[9px] after:content-[''] transition-transform duration-150 active:translate-y-px"
            : wide
              ? // Centred in the action column, level with New case above and the buttons below: no negative start margin.
                'min-h-11 justify-center gap-1 rounded-xl px-1.5 text-center transition-[background-color,transform] duration-150 hover:bg-white/10 active:translate-y-px'
              : '-ms-1.5 min-h-11 gap-1 rounded-xl ps-1.5 pe-1 text-start transition-[background-color,transform] duration-150 hover:bg-white/10 active:translate-y-px',
        )}
      >
        <span
          dir="auto"
          data-testid="hero-total"
          data-pulse={pulse ? '' : undefined}
          className={cx(
            'tnum inline-flex max-w-full items-center gap-1.5 font-bold leading-tight tracking-[-0.02em]',
            compact ? 'text-[20px]' : wide ? 'text-[32px]' : 'text-[28px]',
            // Amber is a filled chip with the dark on-reward text: it keeps its contrast on both ends of the gradient (amber text would not).
            amber && cx('rounded-lg bg-reward px-2 py-px text-on-reward', compact ? '!text-[20px]' : wide ? '!text-[28px]' : '!text-[24px]'),
            pulse && 'hero-pulse',
          )}
        >
          {empty && <TriangleAlert className="size-[18px] shrink-0" aria-hidden />}
          <span className={cx('min-w-0 break-words', (compact || wide) && 'text-center')}>{shown}</span>
        </span>
        <ChevronRight className="size-[18px] shrink-0 opacity-80 rtl:-scale-x-100" aria-hidden />
      </button>
      {/* The balance changing (an export used a case, a recharge added some) is announced politely; the button's own name does not speak up by itself. */}
      <span className="sr-only" aria-live="polite" aria-atomic="true" data-testid="hero-total-live">
        {value}
      </span>
    </div>
  );
  const dialog = <BalanceDetailsDialog open={open} onOpenChange={setOpen} model={model} onAdd={onAdd} {...(onSeePlans ? { onSeePlans } : {})} />;

  if (wide) {
    const low = isLowBalance(model);
    return (
      <>
        <div
          data-testid="hero-balance"
          data-layout="wide"
          data-tone={model.totalTone}
          data-low={low ? '' : undefined}
          role="group"
          aria-labelledby={nameId}
          className="min-w-0 text-center"
        >
          {numberBlock}
        </div>
        <CardActions unlimited={unlimited} low={low} offer={offer} onAdd={onAdd} />
        {dialog}
        {offer && <InviteDialogHost data={offer.data} />}
      </>
    );
  }

  // A phone: two cells of the box's 2 x 2 grid (the grid is the parent's, see `CasesHero`): the balance as plain centred text, and the Recharge
  // outline button. An unlimited plan has nothing to add: the balance then spans both columns, still centred.
  return (
    <>
      <div
        data-testid="hero-balance"
        data-tone={model.totalTone}
        role="group"
        aria-labelledby={nameId}
        className={cx('flex min-h-[46px] min-w-0 items-center justify-center', unlimited && 'col-span-2')}
      >
        {numberBlock}
      </div>
      {!unlimited && (
        <button
          type="button"
          data-testid="balance-add"
          data-style="outline"
          data-low={isLowBalance(model) ? '' : undefined}
          onClick={onAdd}
          className={cx(rechargeClass(isLowBalance(model)), 'min-h-[46px] min-w-0 gap-1 px-2 text-[14px]')}
        >
          <RechargeIcon className="max-[359px]:hidden" />
          <span className="min-w-0">{t('addCases.cta')}</span>
        </button>
      )}
      {dialog}
    </>
  );
}

const CARD_BUTTON = 'transition-[background-color,transform,filter] duration-150 active:translate-y-px';

/** The two ways to get more cases in the wide action column (ONE element, so the column can place it as one group); see `BalanceRow`. */
function CardActions({ unlimited, low, offer, onAdd }: { unlimited: boolean; low: boolean; offer: InviteOffer | null; onAdd: () => void }) {
  const { t } = useTranslation();
  const add = (
    <button
      type="button"
      data-testid="balance-add"
      data-style="outline"
      data-low={low ? '' : undefined}
      onClick={onAdd}
      className={cx(rechargeClass(low), 'min-h-11 gap-1.5 px-3 text-[14px]')}
    >
      <RechargeIcon />
      <span className="min-w-0">{t('addCases.cta')}</span>
    </button>
  );
  if (!offer) return unlimited ? null : add;

  const prize = offer.credits > 0 ? t('rewards.row.free', { count: offer.credits }) : null;
  // The same names the chip uses: the owner's number, never "get 0 free cases".
  const name = offer.credits > 0 ? t('invite.headline', { count: offer.credits }) : t('invite.title');
  const invite = (variant: 'low' | 'side') =>
    variant === 'low' ? (
      <button
        type="button"
        data-testid="balance-invite"
        data-low=""
        aria-haspopup="dialog"
        onClick={openInviteDialog}
        className={cx('invite-chip invite-chip-calm inline-flex min-h-11 w-full select-none items-center justify-center gap-2 rounded-xl bg-grad-reward px-3 py-2 text-center text-[14px] font-bold leading-snug text-on-reward shadow-sm hover:brightness-105 active:brightness-95', CARD_BUTTON)}
      >
        <span className="invite-chip-shine" aria-hidden />
        <Gift className="relative size-4 shrink-0" aria-hidden />
        <span className="relative min-w-0">{offer.credits > 0 ? t('rewards.card.inviteLow', { count: offer.credits }) : t('rewards.card.inviteLowPlain')}</span>
      </button>
    ) : (
      <button
        type="button"
        data-testid="balance-invite"
        aria-haspopup="dialog"
        aria-label={name}
        onClick={openInviteDialog}
        className={cx('inline-flex min-h-11 w-full select-none flex-col items-center justify-center rounded-xl bg-grad-reward px-3 py-1.5 text-center leading-tight text-on-reward shadow-sm hover:brightness-105 active:brightness-95', CARD_BUTTON)}
      >
        <span className="text-[14px] font-bold">{t('rewards.card.invite')}</span>
        {prize && (
          <span data-testid="balance-invite-prize" className="text-[12px] font-semibold">
            {prize}
          </span>
        )}
      </button>
    );

  // An unlimited plan has nothing to add; inviting is still the one thing to offer.
  if (unlimited) return invite('side');
  if (low) return (
    <div data-testid="balance-actions" data-order="invite-first" className="flex flex-col gap-2">
      {invite('low')}
      {add}
    </div>
  );
  return (
    <div data-testid="balance-actions" className="flex flex-col gap-2">
      <p data-testid="balance-caption" className="text-center text-[12.5px] font-medium leading-tight opacity-90">
        {t('rewards.card.caption')}
      </p>
      <div className="grid grid-cols-2 items-stretch gap-2 [&>button]:h-full">
        {add}
        {invite('side')}
      </div>
    </div>
  );
}

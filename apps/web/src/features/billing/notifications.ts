import { DEFAULT_CREDITS_SETTINGS, creditsOf, type NotificationDto } from '@casecapture/shared';
import type { TFunction } from 'i18next';
import { levelNameOf } from '@/features/engagement/levels';
import { plainName } from '@/lib/text';
import { changesEntitlement, describeNotification, formatDate } from './logic';

/** The words for one notification, in the reader's language. Used by the bell list and the pop-up message. */
export function notificationText(
  n: Pick<NotificationDto, 'type' | 'data'>,
  t: TFunction,
  lang: string,
  /** Piasters per case = the value of one credit; the default is the owner's default price. */
  pricePerCase: number = DEFAULT_CREDITS_SETTINGS.pricePerCase,
): { title: string; body: string } {
  const v = describeNotification(n, lang);
  switch (v.kind) {
    case 'plan_active':
      if (v.scheduled && v.startsAt) {
        // A renewal that waits behind a plan whose cases can run out also starts the moment they do: never promise only the date.
        return { title: t(v.startsWhenUsedUp ? 'notice.planScheduledEarly' : 'notice.planScheduled', { name: v.name, date: formatDate(v.startsAt, lang) }), body: v.endsAt ? t('notice.planUntil', { date: formatDate(v.endsAt, lang) }) : '' };
      }
      if (v.renewedEarly && v.startedBecause === 'cases_used_up' && v.paidAt && v.startsAt && v.endsAt) {
        // A renewal that was already paid and approved started by itself because the cases ran out: say so plainly, with the date it was paid, so it never
        // reads as a renewal nobody paid for. (Without those facts it reads as the ordinary early renewal below.)
        const p = { plan: v.name, paidDate: formatDate(v.paidAt, lang), startDate: formatDate(v.startsAt, lang), endDate: formatDate(v.endsAt, lang) };
        return {
          title: t('notice.planStartedTitle'),
          body:
            v.poolCases !== null
              ? t('notice.planStartedBodyYear', { ...p, count: v.poolCases })
              : v.monthlyCases === null
                ? t('notice.planStartedBodyUnlimited', p)
                : t('notice.planStartedBody', { ...p, count: v.monthlyCases }),
        };
      }
      if (v.renewedEarly) {
        // The cases of the old month were used up, so the new month started right away.
        // A yearly pool says "Your new year started with 180 cases"; a monthly plan "Your new month started with 15 new cases".
        const body = v.endsAt
          ? v.poolCases !== null
            ? t('notice.planRenewedBodyYear', { count: v.poolCases, date: formatDate(v.endsAt, lang) })
            : v.monthlyCases === null
              ? t('notice.planRenewedBodyUnlimited', { date: formatDate(v.endsAt, lang) })
              : t('notice.planRenewedBody', { count: v.monthlyCases, date: formatDate(v.endsAt, lang) })
          : '';
        return { title: t('notice.planRenewedNow', { name: v.name }), body };
      }
      return {
        title: v.endsAt ? t('notice.planActive', { name: v.name, date: formatDate(v.endsAt, lang) }) : t('notice.planActiveNoDate', { name: v.name }),
        body: v.poolCases !== null ? t('notice.planActiveYear', { count: v.poolCases }) : '',
      };
    case 'topup_added':
      return {
        title: t('notice.topupAdded', { credits: t('wallet.credits', { count: creditsOf(v.credited, pricePerCase) }) }),
        body: v.bonus > 0 && creditsOf(v.bonus, pricePerCase) > 0 ? t('notice.topupBonus', { bonus: t('wallet.credits', { count: creditsOf(v.bonus, pricePerCase) }) }) : '',
      };
    case 'pack_added':
      return { title: t('notice.packAdded', { count: v.cases }), body: '' };
    case 'rejected':
      return { title: t('notice.rejected', { name: v.name }), body: v.note };
    case 'submitted':
      return { title: t('notice.submitted', { name: v.name }), body: v.user };
    case 'level_reached': {
      const name = levelNameOf(v.level, lang) ?? t('engage.level.' + v.level, { defaultValue: v.level });
      return { title: t('engage.reached', { name }), body: v.giftCredits > 0 ? t('engage.gift', { credits: t('wallet.credits', { count: v.giftCredits }) }) : '' };
    }
    case 'referral_reward': {
      const cases = t('invite.cases', { count: v.credits });
      return { title: v.role === 'inviter' ? t(`invite.rewardInviter_${v.trigger}`, { cases }) : t('invite.rewardInvitee', { cases }), body: '' };
    }
    case 'team_promoted':
      return { title: v.role ? t('notice.teamPromoted', { role: t(`console.roles.${v.role}`) }) : t('notice.teamPromotedPlain'), body: t('notice.teamPromotedBody') };
    case 'stage_specialist': {
      // "Dr {{name}}": the name loses a title it already has, so it never reads "Dr Dr Sara". A notice with no name or no stage title still reads well.
      const stage = v.stageTitle || t('journey.specialist.stageFallback');
      return { title: v.fromName ? t('notice.stageSpecialist', { name: plainName(v.fromName), stage }) : t('notice.stageSpecialistAnon', { stage }), body: '' };
    }
    case 'shared':
      // STUB (team contract): one neutral line for all four team-case notices; the team screens word each one properly.
      return { title: v.fromName ? t('notice.sharedGeneric', { name: plainName(v.fromName) }) : t('notice.sharedGenericAnon'), body: '' };
    case 'expiring':
      return { title: v.endsAt ? t('notice.expiring', { date: formatDate(v.endsAt, lang) }) : t('notice.expiringSoon'), body: '' };
    default:
      return { title: t('notice.generic'), body: '' };
  }
}

/** How long the pop-up message stays, when it needs longer than the default: the "your renewal has started" notice is a full sentence about money and dates. */
export const LONG_NOTICE_MS = 12_000;
export function announcementDuration(n: Pick<NotificationDto, 'type' | 'data'>): number | undefined {
  const v = describeNotification(n, 'en');
  return v.kind === 'plan_active' && v.renewedEarly && v.startedBecause === 'cases_used_up' ? LONG_NOTICE_MS : undefined;
}

export interface NotificationHandlerDeps {
  /** Ids we have already told the dentist about (kept on this device so a reload does not repeat the message). */
  seen: { has(id: string): boolean; add(ids: string[]): Promise<void> | void };
  /** Bring the licence card and the user up to date (so the new plan / cases work at once). */
  refreshSession(): Promise<void>;
  /** Reload plan, usage and request history. */
  refreshBilling(): Promise<void>;
  /** Show the pop-up message for one notification. */
  announce(n: NotificationDto): void;
}

/**
 * What to do when notifications arrive (from the sync answer or from asking the server):
 * for every unread one we have not shown yet → show a message; and if any of them changes what the dentist may do
 * (an approved payment) → refresh the session and the billing data straight away.
 * Returns how many new notifications were handled.
 */
export function createNotificationHandler(deps: NotificationHandlerDeps) {
  return async function handle(list: NotificationDto[]): Promise<number> {
    const fresh = list.filter((n) => !n.readAt && !deps.seen.has(n.id));
    if (fresh.length === 0) return 0;
    // Remember them first, so an overlapping call (sync + the bell) cannot announce the same one twice.
    await deps.seen.add(fresh.map((n) => n.id));
    // Oldest first, and never bury the screen in pop-ups.
    const ordered = [...fresh].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const n of ordered.slice(-2)) deps.announce(n);
    if (fresh.some(changesEntitlement)) {
      await Promise.allSettled([deps.refreshSession(), deps.refreshBilling()]);
    }
    return fresh.length;
  };
}

import { DEFAULT_CREDITS_SETTINGS, creditsOf, type NotificationDto } from '@casecapture/shared';
import type { TFunction } from 'i18next';
import { levelNameOf } from '@/features/engagement/levels';
import { plainName } from '@/lib/text';
import { changesEntitlement, describeNotification, formatDate, type NoticeView } from './logic';

/**
 * The words of the team case notices, one line each (kept here, next to the only code that uses them). Only a colleague's name and the kind of entry are
 * ever used: never a patient or a case title. `{who}` is "Dr Mona" / "د. منى", or "A colleague" / "أحد الزملاء" when the name is missing. The removal notice
 * never says who did what: the server sends it both when the lead removes a member and when the lead stops sharing.
 */
const SHARED_WORDS = {
  en: {
    who: (name: string) => (name ? `Dr ${name}` : 'A colleague'),
    shared_invited: '{who} invited you to a shared case.',
    shared_joined: '{who} joined your shared case.',
    comment: '{who} commented on a shared case.',
    step: '{who} updated a step on a shared case.',
    proposal: '{who} suggested a change on a shared case.',
    decision: '{who} answered a suggestion on a shared case.',
    photo: '{who} added a photo to a shared case.',
    chart: '{who} updated the tooth chart on a shared case.',
    other: '{who} was active on a shared case.',
    shared_removed: 'A shared case is no longer available to you.',
    shared_turn: "It's your turn. {who} finished a stage on a shared case.",
    shared_mention: '{who} mentioned you in a comment.',
    shared_suggested: '{who} suggests adding a colleague to your case.',
  },
  ar: {
    who: (name: string) => (name ? `د. ${name}` : 'أحد الزملاء'),
    shared_invited: '{who} دعاك إلى حالة مشتركة.',
    shared_joined: '{who} انضم إلى حالتك المشتركة.',
    comment: '{who} علّق على حالة مشتركة.',
    step: '{who} حدّث خطوة في حالة مشتركة.',
    proposal: '{who} اقترح تعديلًا في حالة مشتركة.',
    decision: '{who} ردّ على اقتراح في حالة مشتركة.',
    photo: '{who} أضاف صورة إلى حالة مشتركة.',
    chart: '{who} حدّث مخطط الأسنان في حالة مشتركة.',
    other: '{who} لديه نشاط في حالة مشتركة.',
    shared_removed: 'لم تعد إحدى الحالات المشتركة متاحة لك.',
    shared_turn: 'حان دورك. {who} أنهى مرحلة في حالة مشتركة.',
    shared_mention: 'أشار إليك {who} في تعليق.',
    shared_suggested: 'يقترح {who} إضافة زميل إلى حالتك.',
  },
} as const;

/** The line of one team case notice, in the reader's language ("Dr" is not doubled when the name already has a title). */
export function sharedNoticeText(v: Pick<Extract<NoticeView, { kind: 'shared' }>, 'type' | 'fromName' | 'entry'>, lang: string): string {
  const w = SHARED_WORDS[lang === 'ar' ? 'ar' : 'en'];
  const line = v.type === 'shared_activity' ? w[v.entry ?? 'other'] : w[v.type];
  return line.replace('{who}', () => w.who(v.fromName ? plainName(v.fromName) : ''));
}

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
      // 'sharer': a colleague joined from a case this dentist shared. No name, ever.
      const title = v.role === 'inviter' ? t(`invite.rewardInviter_${v.trigger}`, { cases }) : v.role === 'sharer' ? t(`invite.rewardSharer_${v.trigger}`, { cases }) : t('invite.rewardInvitee', { cases });
      return { title, body: '' };
    }
    case 'portfolio_taken_down':
      return { title: t('portfolio.noticeTakenDown'), body: t('portfolio.takenDownBody') };
    case 'team_promoted':
      return { title: v.role ? t('notice.teamPromoted', { role: t(`console.roles.${v.role}`) }) : t('notice.teamPromotedPlain'), body: t('notice.teamPromotedBody') };
    case 'stage_specialist': {
      // "Dr {{name}}": the name loses a title it already has, so it never reads "Dr Dr Sara". A notice with no name or no stage title still reads well.
      const stage = v.stageTitle || t('journey.specialist.stageFallback');
      return { title: v.fromName ? t('notice.stageSpecialist', { name: plainName(v.fromName), stage }) : t('notice.stageSpecialistAnon', { stage }), body: '' };
    }
    case 'share_signup':
      return { title: t('notice.shareSignup'), body: '' };
    case 'share_ask':
      return { title: t('notice.shareAsk'), body: '' };
    case 'patient_low':
      return { title: t('notice.patientLow'), body: '' };
    case 'share_updated':
      return { title: v.fromName ? t('notice.shareUpdated', { name: plainName(v.fromName) }) : t('notice.shareUpdatedAnon'), body: '' };
    case 'shared':
      return { title: sharedNoticeText(v, lang), body: '' };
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
    // "A colleague joined from a case you shared" says nothing the sharer's reward pop-up does not already say ("A colleague who joined from
    // your shared case ... You got 1 free case!"). Both notices for ONE confirmation are written at the same time: hide only that pair.
    // Both stay in the bell. A different colleague's notice in the same sync batch must still pop up.
    const sharerTimes = new Set(fresh.filter((n) => n.type === 'referral_reward' && (n.data as { role?: unknown } | null)?.role === 'sharer').map((n) => n.createdAt));
    const shown = fresh.filter((n) => n.type !== 'share_signup' || !sharerTimes.has(n.createdAt));
    // Oldest first, and never bury the screen in pop-ups.
    const ordered = [...shown].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const n of ordered.slice(-2)) deps.announce(n);
    if (fresh.some(changesEntitlement)) {
      await Promise.allSettled([deps.refreshSession(), deps.refreshBilling()]);
    }
    return fresh.length;
  };
}

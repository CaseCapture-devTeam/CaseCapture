import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { useBilling } from '@/features/billing/store';
import { InviteChip } from '@/features/referral/InviteChip';
import { useInviteData } from '@/features/referral/useInviteData';
import { CasesHero } from '@/features/hero/CasesHero';
import { TrackCards } from './TrackCards';
import { PlansSection } from './PlansSection';
import { RequestsSection } from './RequestsSection';
import { HistorySection } from './WalletSection';
import { scrollBehavior } from '@/features/motion/motion';
import { readPlansLook } from '@/app/diagnoseProto';

const PLANS_ID = 'plans';
const POLL_MS = 20_000;

function scrollToPlans() {
  const el = document.getElementById(PLANS_ID);
  if (!el) return;
  el.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
}

/** /subscription — what the dentist has now, the two ways to pay side by side, and the history of payments and credits. */
export default function SubscriptionPage() {
  const { t } = useTranslation();
  const loc = useLocation();
  const online = useSession((s) => s.online);
  // Make room for the chip in the page header only when it will show (invites on for this dentist).
  const canInvite = useInviteData().visible;
  const waitingApproval = useBilling((s) => (s.requests ?? []).some((r) => r.status === 'pending'));

  useEffect(() => {
    void useBilling.getState().load();
    if (useSession.getState().online) void useBilling.getState().loadNotifications();
  }, []);

  // Back online with this page open: fetch the fresh numbers.
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) void useBilling.getState().load();
    wasOnline.current = online;
  }, [online]);

  // While a payment is being reviewed, look for the answer every 20 seconds (only while the page is visible).
  useEffect(() => {
    if (!waitingApproval || !online) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void useBilling.getState().loadNotifications();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [waitingApproval, online]);

  // "/subscription#plans" (from the out-of-cases pop-up) lands on the plans.
  useEffect(() => {
    if (loc.hash === `#${PLANS_ID}`) {
      const id = window.setTimeout(scrollToPlans, 120);
      return () => window.clearTimeout(id);
    }
    if (loc.hash === '#wallet') {
      const id = window.setTimeout(() => document.getElementById('wallet')?.scrollIntoView({ block: 'start' }), 160);
      return () => window.clearTimeout(id);
    }
  }, [loc.hash]);

  const slim = readPlansLook() === 'b';
  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <Link to="/" className="mb-4 inline-flex min-h-11 items-center gap-2 text-[14px] font-semibold text-ink-3 hover:text-ink">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
        {t('nav.home')}
      </Link>
      <PageHeader title={t('subscription.title')} subtitle={slim ? undefined : t('subscription.subtitle')} actions={canInvite ? (slim ? <span className="hidden md:inline-flex"><InviteChip /></span> : <InviteChip />) : undefined} />

      <div className={slim ? 'mt-5 flex flex-col gap-8' : 'mt-6 flex flex-col gap-12'}>
        {slim ? (
          // PROTOTYPE (Plans look b, owner 2026-11-28): the invite sits right under the balance it adds to, full width, the same block as on Home (not floating above the box)
          <div className="flex flex-col gap-2.5">
            <CasesHero variant="plans" onSeePlans={scrollToPlans} showRewards={false} />
            {/* a phone only: from 768px the header chip carries Invite instead */}
            {canInvite && (
              <div className="md:hidden" data-testid="plans-invite-under-box">
                <InviteChip block />
              </div>
            )}
          </div>
        ) : (
          <CasesHero variant="plans" onSeePlans={scrollToPlans} />
        )}
        <TrackCards id={PLANS_ID} />
        <PlansSection id="more-plans" />
        <RequestsSection />
        <HistorySection />
      </div>
    </div>
  );
}

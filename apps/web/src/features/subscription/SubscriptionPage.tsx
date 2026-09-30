import { useCallback, useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { useBilling } from '@/features/billing/store';
import { CurrentPlanCard } from './CurrentPlanCard';
import { PlansSection } from './PlansSection';
import { RequestsSection } from './RequestsSection';
import { PathCards, WalletCard } from './WalletSection';

const PLANS_ID = 'plans';
const POLL_MS = 20_000;

function scrollToPlans() {
  const el = document.getElementById(PLANS_ID);
  if (!el) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
}

/** /subscription — where the dentist stands, the plans to choose from, and the history of payment requests. */
export default function SubscriptionPage() {
  const { t } = useTranslation();
  const loc = useLocation();
  const online = useSession((s) => s.online);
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

  const seePlans = useCallback(() => scrollToPlans(), []);

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <Link to="/" className="mb-4 inline-flex min-h-11 items-center gap-2 text-[14px] font-semibold text-ink-3 hover:text-ink">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
        {t('nav.home')}
      </Link>
      <PageHeader title={t('subscription.title')} subtitle={t('subscription.subtitle')} />

      <div className="mt-6 flex flex-col gap-12">
        <CurrentPlanCard onSeePlans={seePlans} />
        <PathCards onSeePlans={seePlans} />
        <WalletCard />
        <PlansSection id={PLANS_ID} />
        <RequestsSection />
      </div>
    </div>
  );
}

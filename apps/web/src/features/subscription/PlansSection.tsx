import { useTranslation } from 'react-i18next';
import type { PackDto } from '@casecapture/shared';
import { Button, Card, SectionTitle } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { useQuota } from '@/features/sync/useQuota';
import { useBilling } from '@/features/billing/store';
import { useCheckout } from '@/features/billing/checkoutStore';
import { formatMoney, packLabel, standingFromLicence, standingFromSubscription } from '@/features/billing/logic';

function PackCard({ pack, online }: { pack: PackDto; online: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  return (
    <Card className="flex items-center justify-between gap-3 p-4 sm:p-5">
      <div className="min-w-0">
        <div className="text-[18px] font-bold text-ink">{packLabel(pack, lang)}</div>
        <div className="text-[14px] font-semibold text-ink-2 tnum">{formatMoney(pack.price, lang)}</div>
      </div>
      <Button
        variant="secondary"
        disabled={!online}
        title={!online ? t('subscription.needInternet') : undefined}
        aria-label={`${t('plans.buy')}: ${packLabel(pack, lang)}`}
        onClick={() => useCheckout.getState().open({ kind: 'pack', packCode: pack.code })}
      >
        {t('plans.buy')}
      </Button>
    </Card>
  );
}

/**
 * "Need more cases?": the extra-case packs, for a dentist on a plan with a monthly limit. The plans themselves (Basic, Pro, ...) are
 * the equal cards of the "Choose what suits you" section above, so nothing repeats here. Hidden when there is nothing to show.
 */
export function PlansSection({ id }: { id: string }) {
  const { t } = useTranslation();
  const online = useSession((s) => s.online);
  const plans = useBilling((s) => s.plans);
  const sub = useBilling((s) => s.subscription);
  const { claims, pending } = useQuota();

  const now = Date.now();
  const standing = sub ? standingFromSubscription(sub, pending, now) : claims ? standingFromLicence(claims, pending, now) : null;
  const showPacks = !!standing && standing.kind === 'plan' && standing.limit !== null && (plans?.packs.length ?? 0) > 0;

  if (!plans || !showPacks) return null;

  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6">
      <SectionTitle title={<span id={`${id}-title`}>{t('plans.packsTitle')}</span>} subtitle={t('plans.packsSubtitle')} />
      <div className="grid gap-3 sm:grid-cols-2">
        {plans.packs.map((p) => (
          <PackCard key={p.code} pack={p} online={online} />
        ))}
      </div>
    </section>
  );
}

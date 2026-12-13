import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CircleCheck, Lock, Ticket, TriangleAlert, Wallet, WifiOff } from 'lucide-react';
import { Button, Card, cx } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { useEditor } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { openAddCases } from '@/features/billing/checkoutStore';
import { formatDate } from '@/features/billing/logic';
import { OutOfCasesInvite } from '@/features/referral/OutOfCasesInvite';
import { duplicateGated } from '@/features/sync/gate';
import type { ExportPlan } from '@/features/sync/charge';

type ChargePlan = Extract<ExportPlan, { kind: 'charge' }>;

/** "Uses 1 case from your plan" / "Uses 1 credit" ... in the reader's language. */
export function useCostText() {
  const { t } = useTranslation();
  return (p: ChargePlan): string => {
    switch (p.source) {
      case 'wallet':
        return t('exportCharge.wallet');
      case 'trial':
        return t('exportCharge.trial');
      case 'bonus':
        return t('exportCharge.bonus');
      default:
        return p.unlimited ? t('exportCharge.planUnlimited') : t('exportCharge.plan');
    }
  };
}

/** The line above the Generate button: what this export will cost, before the dentist clicks. */
export function ExportChargeLine({ plan, checking = false }: { plan: ExportPlan; checking?: boolean }) {
  const { t, i18n } = useTranslation();
  const cost = useCostText();
  const online = useSession((s) => s.online);
  if (plan.kind === 'open') return null;

  if (plan.kind === 'free') {
    return (
      <Card className="flex items-start gap-3 border-ok/30 bg-ok-soft p-3.5" role="status">
        <CircleCheck className="mt-0.5 size-5 shrink-0 text-ok" aria-hidden />
        <p className="text-[14px] font-semibold leading-snug text-ink">{t('exportCharge.free', { date: formatDate(plan.until, i18n.language) })}</p>
      </Card>
    );
  }

  if (plan.kind === 'charge') {
    const Icon = plan.source === 'wallet' ? Wallet : Ticket;
    const why = plan.reason === 'photos_replaced' ? t('exportCharge.whyPhotos') : plan.reason === 'window_expired' ? t('exportCharge.whyWindow') : null;
    return (
      <Card className="flex items-start gap-3 border-accent/30 bg-accent-soft p-3.5" role="status">
        <Icon className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
        <div className="min-w-0">
          <p className="text-[14px] font-semibold leading-snug text-ink">{cost(plan)}</p>
          {why && <p className="mt-0.5 text-[13px] leading-snug text-ink-2">{why}</p>}
          {!online && <p className="mt-0.5 text-[13px] leading-snug text-ink-2">{t('exportCharge.needsConnection')}</p>}
        </div>
      </Card>
    );
  }

  // The card says nothing covers it, but the server has the last word (a paid renewal can start in the request itself): while it is
  // being asked, show "checking" and not the "out of cases" card, which would flash away if the answer is yes.
  if (checking) {
    return (
      <Card className="flex items-start gap-3 border-accent/30 bg-accent-soft p-3.5" role="status">
        <Ticket className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
        <p className="text-[14px] font-semibold leading-snug text-ink">{t('exportPage.checkingCredit')}</p>
      </Card>
    );
  }

  return <OutOfCasesCard message={t(plan.reason === 'trial_exhausted' ? 'exportCharge.blockedTrial' : 'exportCharge.blockedLimit')} />;
}

/**
 * "Nothing covers it": the message, the one Recharge button (the chooser for a plan or the wallet opens right here) and the free way (an invite). Used
 * by the export page and by the patient page dialog, so both say and offer exactly the same thing.
 */
export function OutOfCasesCard({ message }: { message: string }) {
  const { t } = useTranslation();
  return (
    <Card className="flex flex-col gap-3 border-warn/30 bg-warn-soft p-3.5" role="alert" data-testid="out-of-cases">
      <div className="flex items-start gap-3">
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
        <p className="text-[14px] font-semibold leading-snug text-ink">{message}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {/* One button for every way to get more cases: the chooser (Plan or Wallet) opens right here. */}
        <Button variant="primary" onClick={() => openAddCases()}>
          {t('addCases.cta')}
        </Button>
      </div>
      {/* The free way, next to paying (paying works exactly as before). */}
      <OutOfCasesInvite className="border-t border-warn/25 pt-3" />
    </Card>
  );
}

/** Shown after a new paid export could not be authorised: offline or a server problem. Nothing was exported or charged. */
export function ChargeIssueCard({ issue, busy, onRetry }: { issue: 'offline' | 'error'; busy: boolean; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <Card className="flex flex-col gap-3 border-warn/30 bg-warn-soft p-3.5" role="alert">
      <div className="flex items-start gap-3">
        <WifiOff className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
        <p className="text-[14px] font-semibold leading-snug text-ink">{t(issue === 'offline' ? 'exportCharge.offlineBlock' : 'exportCharge.errorBlock')}</p>
      </div>
      <div>
        <Button variant="primary" loading={busy} onClick={onRetry}>
          {t('exportCharge.retry')}
        </Button>
      </div>
    </Card>
  );
}

export type ReuseChoice = 'continue' | 'cancel' | 'duplicate';

/** "This looks like a new case - it will use 1 case." shown when most photos were replaced since the last paid export. */
export function ReuseDialog({ plan, onChoose }: { plan: ChargePlan | null; onChoose: (c: ReuseChoice) => void }) {
  const { t } = useTranslation();
  const cost = useCostText();
  return (
    <Dialog
      open={plan !== null}
      onOpenChange={(o) => !o && onChoose('cancel')}
      title={t('reuse.title')}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onChoose('cancel')}>
            {t('common.cancel')}
          </Button>
          <Button variant="secondary" onClick={() => onChoose('duplicate')}>
            {t('reuse.duplicate')}
          </Button>
          <Button variant="primary" autoFocus onClick={() => onChoose('continue')}>
            {t('reuse.continue')}
          </Button>
        </>
      }
    >
      {plan && (
        <div className="flex flex-col gap-3 pt-1">
          <p className="text-[14.5px] leading-relaxed text-ink-2">{t('reuse.body', { cost: cost(plan) })}</p>
          <p className="text-[13.5px] leading-relaxed text-ink-3">{t('reuse.hint')}</p>
        </div>
      )}
    </Dialog>
  );
}

/** Copy this case into a NEW case (for another patient): saves first, then opens the copy on its patient page. */
export function useDuplicateAsNew() {
  const { t } = useTranslation();
  const nav = useNavigate();
  return async (caseId: string) => {
    await useEditor.getState().flush();
    const id = await duplicateGated(caseId, false);
    if (id) {
      toast(t('reuse.duplicated'), { tone: 'ok' });
      nav(`/cases/${id}/patient`);
    }
  };
}

/** The lock note under the patient fields once the case has had a paid export. */
export function PatientLockNote({ onDuplicate, className }: { onDuplicate: () => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <div className={cx('flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3.5 py-3', className)}>
      <p className="flex min-w-0 flex-1 basis-64 items-start gap-2 text-[13.5px] leading-snug text-ink-2">
        <Lock className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
        {t('reuse.locked')}
      </p>
      <Button variant="secondary" onClick={onDuplicate}>
        {t('reuse.duplicate')}
      </Button>
    </div>
  );
}

import { dateText } from '@/lib/dates';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Crown, Plus, RefreshCw, TriangleAlert, Trash2 } from 'lucide-react';
import { Link, useInRouterContext } from 'react-router-dom';
import { SHARE_LINKS_DEFAULTS, SHARE_EXTRA_DAYS, type ShareDto, type SharePlanKind } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { useBilling } from '@/features/billing/store';
import { useSession } from '@/features/auth/session';
import type { ShareLocal } from './store';

/**
 * WHAT A DENTIST CAN HOLD. A small card ("3 of 5 live links") while there is room, and a fuller box when the places are used up, with the two ways out: Pro (more places) and "One more link" (1 credit keeps one extra
 * link alive for 30 days). Numbers come from the server (`GET /v1/share`): what the plan holds, what the paid extras add, how many links are alive now.
 */

/** The limits as the server's list tells them (a field an older server does not send is filled in from the plain defaults). */
export interface ShareLimits {
  active: number;
  max: number;
  baseMax: number;
  plan: SharePlanKind;
  extras: number;
  pro: boolean;
}

export function limitsFrom(list: { active: number; max: number; baseMax?: number; plan?: SharePlanKind; extras?: number; pro?: boolean }): ShareLimits {
  const plan = list.plan ?? 'basic';
  const extras = list.extras ?? 0;
  return { active: list.active, max: list.max, baseMax: list.baseMax ?? list.max - extras, plan, extras, pro: list.pro ?? plan === 'pro' };
}

/** What Pro holds: the owner's number from the plan list when it is known, else the plain default. */
export function useProHolds(): number {
  const plans = useBilling((s) => s.plans);
  const own = plans?.plans?.find((p) => /^pro/i.test(p.code))?.features?.shareLinks;
  return typeof own === 'number' ? own : SHARE_LINKS_DEFAULTS.pro;
}

/** The price of one credit in whole pounds (the wallet's price per case), 20 when the card does not say. */
export function useCreditPrice(): number {
  const price = useSession((s) => s.licence?.wallet?.pricePerCase);
  return price && price > 0 ? Math.round(price / 100) : 20;
}

/**
 * A link to the plans page. Inside the app it is a router link; the Share dialog is also rendered on its own (a screen of the editor, a test) where there is no router, and then it is a plain address
 * (it opens the same page).
 */
export function UpgradeLink({ className, children, testId }: { className?: string; children: ReactNode; testId?: string }) {
  const inRouter = useInRouterContext();
  return inRouter ? (
    <Link to="/subscription" className={className} data-testid={testId}>
      {children}
    </Link>
  ) : (
    <a href="/subscription" className={className} data-testid={testId}>
      {children}
    </a>
  );
}

const bar = (active: number, max: number) => Math.max(0, Math.min(100, Math.round((active / Math.max(1, max)) * 100)));

/** The name of what the dentist pays for, as in "Your Basic plan". */
export function usePlanName(): (plan: SharePlanKind) => string {
  const { t } = useTranslation();
  return (plan) => t(`share.income.plan.${plan}`);
}

/** "3 of 5 live links", a bar and "2 spots left · Pro holds 15" (a Pro dentist sees no upsell). */
export function LimitMeter({ limits }: { limits: ShareLimits }) {
  const { t } = useTranslation();
  const planName = usePlanName();
  const proHolds = useProHolds();
  const left = Math.max(0, limits.max - limits.active);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line p-3" data-testid="share-meter" data-plan={limits.plan}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[14px] font-bold text-ink tnum">{t('share.income.meter', { active: limits.active, max: limits.max })}</span>
        <span className="shrink-0 rounded-full bg-surface-2 px-2.5 py-0.5 text-[12px] font-semibold text-ink-2">{planName(limits.plan)}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuemin={0} aria-valuemax={limits.max} aria-valuenow={Math.min(limits.active, limits.max)} aria-label={t('share.income.meter', { active: limits.active, max: limits.max })}>
        <div className="h-full rounded-full bg-accent" style={{ width: `${bar(limits.active, limits.max)}%` }} />
      </div>
      <p className="text-[12.5px] leading-snug text-ink-3">
        {t('share.income.spotsLeft', { count: left })}
        {!limits.pro && ` · ${t('share.income.proHolds', { n: proHolds })}`}
      </p>
    </div>
  );
}

const dayMonth = (lang: string, ms: number): string => dateText(ms, lang, { day: 'numeric', month: 'short' }) || '–';

/** "Extra · ends 18 Nov · Renew": the mark of a link that rides on a paid extra. */
export function ExtraTag({ endsAt, onRenew, renewing, lang }: { endsAt: number; onRenew?: () => void; renewing?: boolean; lang: string }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12.5px] text-ink-2" data-testid="share-extra-tag">
      <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[12px] font-semibold text-accent-text">{t('share.income.extraTag')}</span>
      <span>{t('share.income.extraEnds', { date: dayMonth(lang, endsAt) })}</span>
      {onRenew && (
        <button
          type="button"
          onClick={onRenew}
          disabled={renewing}
          data-testid="share-extra-renew"
          className="inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 font-semibold text-accent-text outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-accent/40 disabled:opacity-60 pointer-coarse:min-h-11"
        >
          <RefreshCw className={cx('size-3.5', renewing && 'animate-spin motion-reduce:animate-none')} aria-hidden />
          {t('share.income.renew')}
        </button>
      )}
    </span>
  );
}

export interface LimitRowData {
  dto: ShareDto;
  local: ShareLocal | null;
  /** The case's name on this device ('' = unknown). */
  label: string;
}

/**
 * The full box: "Your Basic plan holds 5 live links. Pro holds 15.", a full bar, Upgrade to Pro and One more link, and the dentist's links with Remove (and "Extra · ends ... · Renew" on the ones that ride on an extra).
 * `status` words a link's numbers (opened, ends). A Pro dentist sees no Upgrade button.
 */
export function FullBox({
  limits,
  rows,
  status,
  lang,
  removing,
  renewing,
  onRemove,
  onExtra,
  onRenew,
  rowName,
  busy,
}: {
  limits: ShareLimits;
  rows: LimitRowData[] | null;
  status: (row: LimitRowData) => string;
  lang: string;
  removing: string | null;
  renewing: string | null;
  onRemove: (row: LimitRowData) => void;
  onExtra: () => void;
  onRenew: (row: LimitRowData) => void;
  rowName: (row: LimitRowData) => string;
  busy?: boolean;
}) {
  const { t } = useTranslation();
  const planName = usePlanName();
  const proHolds = useProHolds();
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-warn/30 bg-warn-soft p-3" data-testid="share-full" role="alert">
      <p className="flex items-start gap-2 text-[14px] font-bold leading-snug text-ink">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
        <span>{limits.pro ? t('share.income.fullPro', { max: limits.baseMax }) : t('share.income.full', { plan: planName(limits.plan), max: limits.baseMax, pro: proHolds })}</span>
      </p>
      <div>
        <div className="mb-1 flex items-center justify-between text-[12.5px] text-ink-2">
          <span className="tnum">{t('share.income.meter', { active: limits.active, max: limits.max })}</span>
          <span>{planName(limits.plan)}</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-3">
          <div className="h-full rounded-full bg-warn" style={{ width: `${bar(limits.active, limits.max)}%` }} />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        {!limits.pro && (
          <UpgradeLink
            testId="share-upgrade"
            className="inline-flex h-11 select-none items-center justify-center gap-2 rounded-[10px] bg-accent px-4 text-sm font-semibold text-on-accent outline-none transition-colors duration-150 hover:bg-accent-hover focus-visible:ring-[3px] focus-visible:ring-accent/40"
          >
            <Crown className="size-4" aria-hidden />
            {t('share.income.upgrade')}
          </UpgradeLink>
        )}
        <Button icon={<Plus className="size-4" aria-hidden />} onClick={onExtra} loading={busy} data-testid="share-extra-open" className="w-full">
          {t('share.income.oneMore', { days: SHARE_EXTRA_DAYS })}
        </Button>
      </div>
      <p className="text-[12.5px] font-semibold text-ink-2">{t('share.income.removeOne')}</p>
      <ul className="flex flex-col divide-y divide-line rounded-lg bg-surface" data-testid="share-limit-list">
        {(rows ?? []).map((row) => (
          <li key={row.dto.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-share-id={row.dto.id}>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13.5px] font-semibold text-ink" dir="auto">
                {rowName(row)}
              </div>
              {row.dto.extraEndsAt ? <ExtraTag endsAt={row.dto.extraEndsAt} lang={lang} renewing={renewing === row.dto.id} onRenew={() => onRenew(row)} /> : <div className="text-[12px] text-ink-3">{status(row)}</div>}
            </div>
            <Button size="sm" variant="ghost" className="text-danger hover:text-danger" icon={<Trash2 className="size-4" aria-hidden />} loading={removing === row.dto.id} onClick={() => onRemove(row)}>
              {t('share.link.remove')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The confirm sheet of "One more link" (and of its renewal): what it costs and what happens after 30 days. */
export function ExtraSheet({ open, onOpenChange, renew, busy, error, onConfirm }: { open: boolean; onOpenChange: (o: boolean) => void; renew: boolean; busy: boolean; error: string | null; onConfirm: () => void }) {
  const { t } = useTranslation();
  const price = useCreditPrice();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(renew ? 'share.income.renewTitle' : 'share.income.extraTitle')}
      description={t(renew ? 'share.income.renewBody' : 'share.income.extraBody', { days: SHARE_EXTRA_DAYS })}
      size="sm"
      sheet
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={onConfirm} data-testid="share-extra-confirm">
            {t('share.income.useCredit')}
          </Button>
        </>
      }
    >
      <dl className="divide-y divide-line rounded-xl border border-line text-[14px]" data-testid="share-extra-sheet">
        <div className="flex items-center justify-between gap-3 px-3 py-2.5">
          <dt className="text-ink-2">{t('share.income.cost')}</dt>
          <dd className="font-bold text-ink">{t('share.income.costValue', { price })}</dd>
        </div>
        <div className="flex items-center justify-between gap-3 px-3 py-2.5">
          <dt className="text-ink-2">{t('share.income.after', { days: SHARE_EXTRA_DAYS })}</dt>
          <dd className="text-end font-semibold text-ink">{t('share.income.afterValue')}</dd>
        </div>
      </dl>
      {error && (
        <p role="alert" className="mt-3 text-[13.5px] leading-snug text-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}

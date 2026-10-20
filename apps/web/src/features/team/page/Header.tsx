import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleHelp, Info, LogOut, Settings2 } from 'lucide-react';
import { formatDate } from '@/features/billing/logic';
import { useRelativeTime } from '@/lib/hooks';
import { Button, Card, PageHeader } from '@/ui/primitives';
import { MemberStack, RoleChip, SampleBadge } from '../parts';
import { tourBus } from '../tour/hook';
import type { PageData } from './ctx';

const DAY = 86_400_000;

/** Steps done out of steps there are, as a ring with the numbers in the middle. The numbers are also said in words (`aria-label`). */
export function ProgressRing({ done, total, size = 64 }: { done: number; total: number; size?: number }) {
  const { t } = useTranslation();
  const stroke = 6;
  const r = (size - stroke) / 2;
  const len = 2 * Math.PI * r;
  const share = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={total > 0 ? t('team.page.head.ring', { done, total }) : t('team.page.head.ringNone')} data-testid="team-ring" data-done={done} data-total={total}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden className="-rotate-90 rtl:rotate-90 rtl:-scale-x-100">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-surface-3" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          className="stroke-ok-fill transition-[stroke-dashoffset] duration-500 motion-reduce:transition-none"
          strokeDasharray={len}
          strokeDashoffset={len * (1 - share)}
        />
      </svg>
      <span aria-hidden className="absolute inset-0 grid place-items-center text-[13px] font-bold text-ink tnum">
        {total > 0 ? t('team.stepsShort', { done, total }) : '–'}
      </span>
    </div>
  );
}

/**
 * The card above the tabs, on every tab, about 200px tall on a phone: how far the whole journey is (a ring), the title, two quiet lines (who leads, when it last changed), one row with
 * this person's role, the team's initials side by side and how many dentists, and two quiet text buttons (how this page works; manage sharing or leave). What this person does and
 * what comes next is NOT here: it is the one "Your part" card under the tabs (see `NextStep.tsx`). A time that is not known (0) is not printed. The page header sits inside the card so
 * the sync and bell icons of the app shell still show on a phone.
 */
export function CaseHeader({ data, manageReady, onManage, onLeave }: { data: PageData; manageReady: boolean; onManage: () => void; onLeave: () => void }) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  const { c, view, isLead } = data;
  const ar = i18n.language.startsWith('ar');
  const title = ar && c.titleAr ? c.titleAr : c.title;
  const j = view.journey;
  const nearEnd = useMemo(() => c.endsAt !== null && c.endsAt - Date.now() <= 30 * DAY, [c.endsAt]);
  // an unknown time (0, or nothing) is never printed as a date in 1970
  const updated = view.lastActivity !== null && view.lastActivity > 0 ? view.lastActivity : null;
  return (
    <Card className="p-4 sm:p-5" data-testid="team-header">
      <div className="flex items-start gap-3.5">
        <ProgressRing done={j.stepsDone} total={j.stepsTotal} />
        <div className="min-w-0 flex-1">
          {/* The page header also carries the sync and bell icons on a phone (every page of the app shell has them). */}
          <PageHeader title={title} titleClassName="text-[22px] sm:text-[26px]" />
          <p className="mt-1 text-[13.5px] leading-snug text-ink-3">{isLead ? t('team.card.ledByYou') : t('team.card.ledBy', { name: c.lead.name })}</p>
          {updated !== null && (
            <p className="text-[13.5px] leading-snug text-ink-3" data-testid="updated">
              {t('team.view.updated', { when: rel(updated) })}
            </p>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-[13.5px] text-ink-3" data-testid="team-people">
          {c.sample && <SampleBadge />}
          {view.viewerRole && <RoleChip role={view.viewerRole} you />}
          <MemberStack members={view.members} spread />
          <span>{t('team.page.head.dentists', { count: view.members.length })}</span>
        </div>
        <div className="-mx-2 flex flex-wrap items-center gap-x-1 sm:-me-2 sm:ms-0">
          {!data.link && (
            <Button variant="ghost" size="sm" icon={<CircleHelp className="size-4" />} onClick={() => tourBus.open?.()} data-tour="help" data-testid="team-help" className="!px-2">
              {t('team.page.head.help')}
            </Button>
          )}
          {data.link ? null : isLead ? (
            manageReady && (
              <Button variant="ghost" size="sm" icon={<Settings2 className="size-4" aria-hidden />} onClick={onManage} data-tour="manage" data-testid="manage-sharing" className="!px-2">
                {t('team.view.manage')}
              </Button>
            )
          ) : (
            <Button variant="ghost" size="sm" icon={<LogOut className="size-4 rtl:rotate-180" aria-hidden />} onClick={onLeave} data-testid="leave-case" className="!px-2">
              {t('team.view.leave')}
            </Button>
          )}
        </div>
      </div>
      {nearEnd && c.endsAt !== null && (
        <p className="mt-3 text-[13px] font-medium text-warn" data-testid="ends">
          {t('team.view.ends', { date: formatDate(c.endsAt, i18n.language, false) })}
        </p>
      )}
      {c.sample && (
        <p className="mt-3 flex items-start gap-2 text-[13px] leading-snug text-ink-3">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('team.previewNote')}
        </p>
      )}
    </Card>
  );
}

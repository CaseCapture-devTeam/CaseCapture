import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleHelp, Info, LogOut, Settings2, ArrowRight } from 'lucide-react';
import { formatDate } from '@/features/billing/logic';
import { batchesToAnswer } from '../charts/overlay';
import { useRelativeTime } from '@/lib/hooks';
import { Button, Card, PageHeader } from '@/ui/primitives';
import { MemberStack, RoleChip, SampleBadge } from '../parts';
import { tourBus } from '../tour/hook';
import type { PageData } from './ctx';
import { Rich, bold } from './rich';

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

/** The names of the stages, said as one list ("A, B and C" / "أ و ب و ج"). */
function nameList(names: string[], lang: string): string {
  try {
    return new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).format(names);
  } catch {
    return names.join(', ');
  }
}

/** The strip under the header: what this person does on the case, and the one button that takes them there. */
function YourPart({ data, onReview }: { data: PageData; onReview: () => void }) {
  const { t } = useTranslation();
  const { view, myStages, isLead } = data;
  const charts = isLead ? batchesToAnswer(view).length : 0;
  const open = view.openProposals + charts;
  let sentence: string;
  let action: { label: string; go: () => void } | null = null;
  if (isLead) {
    sentence = t('team.page.part.lead');
    if (open > 0) {
      sentence += ` ${t('team.page.part.leadWaiting', { count: open, what: bold(t(charts === 0 ? 'team.page.part.suggestionsN' : view.openProposals === 0 ? 'team.charts.part.additionsN' : 'team.charts.part.itemsN', { count: open })) })}`;
      action = { label: t('team.page.part.review'), go: onReview };
    }
  } else if (view.viewerRole === 'viewer') sentence = t('team.page.part.viewer');
  else if (myStages.length > 0) {
    sentence = t('team.page.part.contributor', { count: myStages.length, stages: bold(nameList(myStages.map((s) => s.title), data.lang)) });
    action = { label: t('team.page.part.goStage', { count: myStages.length }), go: () => data.goStage(myStages[0]!.id) };
  } else sentence = t('team.page.part.none');
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-xl bg-accent-soft px-4 py-3" data-testid="team-part">
      <p className="min-w-0 flex-1 basis-60 text-[14px] leading-relaxed text-ink">
        <Rich text={sentence} />
      </p>
      {action && (
        <Button variant="primary" icon={<ArrowRight className="size-4 rtl:rotate-180" />} onClick={action.go} data-testid="team-part-go">
          {action.label}
        </Button>
      )}
    </div>
  );
}

/**
 * The card above the tabs, on every tab: how far the whole journey is (a ring), the title, who leads and who is on the team, what comes next, the buttons
 * (how this page works, manage sharing or leave), and the strip with this person's own part. The page header sits inside it so the sync and bell icons
 * of the app shell still show on a phone.
 */
export function CaseHeader({ data, manageReady, onManage, onLeave, onReview }: { data: PageData; manageReady: boolean; onManage: () => void; onLeave: () => void; onReview: () => void }) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  const { c, view, isLead } = data;
  const ar = i18n.language.startsWith('ar');
  const title = ar && c.titleAr ? c.titleAr : c.title;
  const j = view.journey;
  const nearEnd = useMemo(() => c.endsAt !== null && c.endsAt - Date.now() <= 30 * DAY, [c.endsAt]);
  return (
    <Card className="p-4 sm:p-5" data-testid="team-header">
      <div className="flex items-start gap-4">
        <ProgressRing done={j.stepsDone} total={j.stepsTotal} />
        <div className="flex min-w-0 flex-1 flex-col gap-2.5">
          {/* The page header also carries the sync and bell icons on a phone (every page of the app shell has them). */}
          <PageHeader title={title} />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13.5px] text-ink-3">
            {c.sample && <SampleBadge />}
            {view.viewerRole && <RoleChip role={view.viewerRole} you />}
            <span>{isLead ? t('team.card.ledByYou') : t('team.card.ledBy', { name: c.lead.name })}</span>
            {view.lastActivity !== null && view.lastActivity > 0 && <span data-testid="updated">{t('team.view.updated', { when: rel(view.lastActivity) })}</span>}
            <MemberStack members={view.members} />
          </div>
          <p className="text-[14px] font-semibold text-ink" aria-live="polite" data-testid="team-next">
            {j.next ? t('journey.next', { step: data.say(j.next.text) }) : j.complete ? t('journey.allDone') : t('journey.firstStep')}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {!data.link && (
              <Button variant="ghost" icon={<CircleHelp className="size-4" />} onClick={() => tourBus.open?.()} data-tour="help" data-testid="team-help">
                {t('team.page.head.help')}
              </Button>
            )}
            {data.link ? null : isLead ? (
              manageReady && (
                <Button variant="secondary" icon={<Settings2 className="size-4" aria-hidden />} onClick={onManage} data-tour="manage" data-testid="manage-sharing">
                  {t('team.view.manage')}
                </Button>
              )
            ) : (
              <Button variant="secondary" icon={<LogOut className="size-4 rtl:rotate-180" aria-hidden />} onClick={onLeave} data-testid="leave-case">
                {t('team.view.leave')}
              </Button>
            )}
          </div>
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
      <YourPart data={data} onReview={onReview} />
    </Card>
  );
}

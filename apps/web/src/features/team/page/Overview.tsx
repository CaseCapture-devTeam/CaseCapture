import { Suspense, forwardRef, lazy, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Hourglass } from 'lucide-react';
import { batchesToAnswer } from '../charts/overlay';
import { getSpecialty } from '@/app/stores';
import { Avatar } from '@/features/support/parts';
import { JourneyTimeline } from '@/features/cases/editor/JourneyTimeline';
import { Badge, Button, Card } from '@/ui/primitives';
import type { TeamMember } from '../journal';
import { ProposalCard } from '../ProposalCard';
import { RoleChip } from '../parts';
import { ExportSection } from '../view/ExportSection';
import { PatientBlock } from '../view/clinical';
import { Calm } from '../view/Calm';
import { hasPlanChart } from '../view/toothData';
import { ActivityItem } from './ActivityTab';
import type { PageData } from './ctx';
import { PushCard } from '@/features/push/PushCard';
import { GuestCard, useGuestCardWanted } from './GuestCard';
import { NextStepStrip } from './NextStep';
import { SuggestColleague } from './SuggestColleague';
import { ChartsWaiting } from './ChartsWaiting';
import { SuggestionsWaiting } from './SuggestionsWaiting';

// The mouth chart drawing is part of the tooth chart's own download: it loads when the Overview is opened on a case that has teeth to show.
const ProgressMouth = lazy(() => import('../view/ProgressMouth'));

export const WAITING_ID = 'team-waiting';

/** The suggestions that need an answer (the lead decides here) or are waiting for the lead (everyone else), with the last few decided ones folded away under them. */
export const WaitingBox = forwardRef<HTMLElement, { data: PageData }>(function WaitingBox({ data }, ref) {
  const { t } = useTranslation();
  const { view, isLead } = data;
  const open = view.proposals.filter((p) => p.state === 'open');
  const decided = view.proposals.filter((p) => p.state !== 'open').slice(-5);
  if (open.length === 0) return null;
  return (
    <section ref={ref} id={WAITING_ID} tabIndex={-1} aria-labelledby="team-proposals" data-tour="waiting" data-testid="team-waiting" className="flex flex-col gap-3 rounded-[var(--radius)] border border-warn/40 bg-warn-soft/40 p-4 outline-none sm:p-5">
      <div className="flex flex-wrap items-center gap-2.5">
        <Hourglass className="size-5 shrink-0 text-warn" aria-hidden />
        <h2 id="team-proposals" className="min-w-0 flex-1 text-[16px] font-bold leading-tight text-ink">
          {isLead ? t('team.page.overview.waitingLead') : t('team.page.overview.waitingOthers')}
        </h2>
        <Badge tone="warn">{open.length}</Badge>
      </div>
      <div className="flex flex-col gap-3">
        {open.map((p) => (
          <ProposalCard key={p.proposalId} p={p} where={data.whereOf(p)} say={data.say} canDecide={view.canDecide} onDecide={(pr, d, note) => data.decide(pr, d, note)} />
        ))}
      </div>
      {decided.length > 0 && (
        <details className="group rounded-xl border border-line bg-surface">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 text-[13.5px] font-semibold text-ink-2 marker:content-none [&::-webkit-details-marker]:hidden">
            {t('team.page.overview.decided', { count: decided.length })}
            <ChevronDown className="size-4 transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
          </summary>
          <div className="flex flex-col gap-3 px-3 pb-3">
            {decided.map((p) => (
              <ProposalCard key={p.proposalId} p={p} where={data.whereOf(p)} say={data.say} canDecide={false} onDecide={async () => false} />
            ))}
          </div>
        </details>
      )}
    </section>
  );
});

function Team({ members, viewerId, data }: { members: readonly TeamMember[]; viewerId: string; data: PageData }) {
  const { t, i18n } = useTranslation();
  const stageTitle = useMemo(() => new Map(data.view.journey.stages.map((s) => [s.id, s.title])), [data.view.journey.stages]);
  return (
    <Card as="section" aria-labelledby="team-members" className="p-4 sm:p-5" data-testid="team-members">
      <h2 id="team-members" className="mb-3 text-[15px] font-bold text-ink">
        {t('team.members.title')}
      </h2>
      <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {members.map((m) => {
          const sp = m.specialty ? getSpecialty(m.specialty) : null;
          const names = (m.stageIds ?? []).map((id) => stageTitle.get(id)).filter((x): x is string => !!x);
          const can =
            m.role === 'lead'
              ? t('team.page.overview.canEditAll')
              : m.role === 'viewer'
                ? t('team.page.overview.viewOnly')
                : names.length > 0
                  ? t('team.page.overview.canEdit', { stages: names.join(i18n.language.startsWith('ar') ? '، ' : ', ') })
                  : t('team.page.overview.commentOnly');
          // A colleague the lead allowed to edit the tooth charts says so, after the stages.
          const charts = m.role === 'contributor' && m.charts === true ? ` · ${t('team.charts.perm.badge')}` : '';
          return (
            <li key={m.userId} className="flex min-h-11 items-start gap-3 py-1.5" data-member={m.userId}>
              <span className="pt-0.5">
                <Avatar kind="person" name={m.name} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="break-words text-[14px] font-semibold text-ink">
                  {m.name}
                  {m.userId === viewerId && <span className="ms-1.5 font-normal text-ink-3">{t('team.members.you')}</span>}
                </div>
                {sp && <div className="truncate text-[12.5px] text-ink-3">{i18n.language === 'ar' && sp.nameAr ? sp.nameAr : sp.name}</div>}
                <div className="break-words text-[12.5px] text-ink-3">
                  {can}
                  {charts && <span data-member-charts>{charts}</span>}
                </div>
              </div>
              <RoleChip role={m.role} />
            </li>
          );
        })}
      </ul>
      {/* a colleague may suggest another dentist; the lead decides (it draws nothing for the lead or on the sample case) */}
      {!data.c.sample && (
        <div className="mt-3">
          <SuggestColleague data={data} />
        </div>
      )}
    </Card>
  );
}

/** The journey as one strip of dots with the next step in words: what the Overview shows when the case has no teeth to draw. */
function JourneyCard({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const j = data.view.journey;
  return (
    <Card as="section" aria-labelledby="team-journey-now" className="p-4 sm:p-5" data-testid="overview-journey">
      <h2 id="team-journey-now" className="mb-3 text-[15px] font-bold text-ink">
        {t('team.page.overview.journeyTitle')}
      </h2>
      <JourneyTimeline stages={j.stages} />
      <p className="mt-3 text-[14px] font-semibold text-ink" data-testid="overview-next">
        {j.next ? t('journey.next', { step: data.say(j.next.text) }) : j.complete ? t('journey.allDone') : t('journey.firstStep')}
      </p>
    </Card>
  );
}

/**
 * The first tab: what needs an answer (suggestions), a colleague's next step, how far the treatment is in the mouth (or the journey strip when the case has
 * no teeth to draw), the newest five things that happened, the team, and the patient and export details. The three chapters (Diagnose, Plan, Track) are tabs of their own.
 */
export const OverviewPanel = forwardRef<HTMLElement, { data: PageData }>(function OverviewPanel({ data }, waitingRef) {
  const { t } = useTranslation();
  const { view, c, isLead } = data;
  const latest = data.feed.slice(0, 5);
  const hasTeeth = useMemo(() => hasPlanChart(c.body.widgets) || view.journey.stages.some((s) => s.teethSteps > 0), [c.body.widgets, view.journey.stages]);
  const guest = useGuestCardWanted(!isLead && !c.sample);
  // "Review" scrolls to the first box that has something to answer: the suggestions, or (when there are none) the colleagues' tooth-chart additions.
  const suggestionsFirst = view.proposals.some((p) => p.state === 'open');
  const chartsWaiting = isLead && batchesToAnswer(view).length > 0;
  return (
    <div className="flex flex-col gap-6">
      <WaitingBox ref={suggestionsFirst || !chartsWaiting ? waitingRef : undefined} data={data} />
      {/* the tooth-chart additions colleagues made: the lead approves or refuses each (only the lead sees this box) */}
      <ChartsWaiting ref={suggestionsFirst || !chartsWaiting ? undefined : waitingRef} data={data} />
      {/* colleagues' suggestions of who should join: only the lead sees them */}
      <SuggestionsWaiting data={data} />
      {/* "Get notified on this phone": draws nothing once alerts are on, blocked, unsupported or put off */}
      {!c.sample && <PushCard />}

      {view.viewerRole === 'contributor' && <NextStepStrip data={data} />}

      {hasTeeth ? (
        <Calm note={t('team.page.records.chartsFailed')} fallback={<JourneyCard data={data} />}>
          <Suspense fallback={<div role="status" aria-busy aria-label={t('common.loading')} className="h-72 animate-pulse rounded-[var(--radius)] bg-surface-2 motion-reduce:animate-none" />}>
            <ProgressMouth body={c.body} journey={view.journey} />
          </Suspense>
        </Calm>
      ) : (
        <JourneyCard data={data} />
      )}

      {latest.length > 0 && (
        <Card as="section" aria-labelledby="team-latest" className="p-3 sm:p-4" data-testid="latest-activity">
          <h2 id="team-latest" className="mb-2 px-2 text-[15px] font-bold text-ink">
            {t('team.page.overview.latest')}
          </h2>
          <ul className="flex flex-col">
            {latest.map((r) => (
              <ActivityItem key={r.id} row={r} onOpenStage={data.goStage} />
            ))}
          </ul>
          <div className="mt-1 px-1">
            <Button variant="ghost" onClick={() => data.goTab('activity')} data-testid="see-all-activity">
              {t('team.page.overview.seeAll')}
            </Button>
          </div>
        </Card>
      )}

      <Team members={view.members} viewerId={data.viewerId} data={data} />

      {c.showPatient && <PatientBlock body={c.body} show />}

      {!isLead && !c.sample && (
        <details className="group" data-testid="export-disclosure">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-[var(--radius)] border border-line bg-surface px-4 text-[14.5px] font-semibold text-ink marker:content-none hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50 [&::-webkit-details-marker]:hidden">
            {t('team.page.overview.exportOpen')}
            <ChevronDown className="size-4 text-ink-3 transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
          </summary>
          <div className="mt-2">
            <ExportSection teamCaseId={data.teamCaseId} allowExport={c.allowExport} />
          </div>
        </details>
      )}

      {guest.wanted && <GuestCard onDismiss={guest.dismiss} />}
    </div>
  );
});

import { forwardRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Hourglass } from 'lucide-react';
import { getSpecialty } from '@/app/stores';
import { Avatar } from '@/features/support/parts';
import { Badge, Button, Card } from '@/ui/primitives';
import type { TeamMember } from '../journal';
import { ProposalCard } from '../ProposalCard';
import { RoleChip } from '../parts';
import { ExportSection } from '../view/ExportSection';
import { PatientBlock } from '../view/clinical';
import { ActivityItem } from './ActivityTab';
import type { PageData } from './ctx';
import { StageList } from './StageCard';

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
          <ProposalCard key={p.proposalId} p={p} where={data.whereOf(p)} canDecide={view.canDecide} onDecide={(pr, d, note) => data.decide(pr, d, note)} />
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
              <ProposalCard key={p.proposalId} p={p} where={data.whereOf(p)} canDecide={false} onDecide={async () => false} />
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
                <div className="break-words text-[12.5px] text-ink-3">{can}</div>
              </div>
              <RoleChip role={m.role} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/**
 * The first tab: what needs an answer (suggestions), the stage the viewer works on (or the one in progress), the newest five things that happened, the team,
 * and the patient and export details. Nothing here is new: every block is a short way into another tab.
 */
export const OverviewPanel = forwardRef<HTMLElement, { data: PageData }>(function OverviewPanel({ data }, waitingRef) {
  const { t } = useTranslation();
  const { view, c, isLead, myStages } = data;
  const mineIds = useMemo(() => new Set(myStages.map((s) => s.id)), [myStages]);
  const current = view.journey.stages.find((s) => s.state === 'current');
  const shown = myStages.length > 0 ? myStages : current ? [current] : [];
  const latest = data.feed.slice(0, 5);
  return (
    <div className="flex flex-col gap-6">
      <WaitingBox ref={waitingRef} data={data} />

      {shown.length > 0 && (
        <section aria-labelledby="team-now" className="flex flex-col gap-3">
          <h2 id="team-now" className="text-[16px] font-bold leading-tight text-ink">
            {myStages.length > 0 ? t('team.page.overview.yourStage', { count: myStages.length }) : t('team.page.overview.inProgress')}
          </h2>
          <StageList data={data} stages={shown} mineIds={mineIds} />
        </section>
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
    </div>
  );
});

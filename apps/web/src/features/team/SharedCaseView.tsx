import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, ChevronLeft, CircleCheck, CircleMinus, Circle, Info, Lightbulb, MessageCircle, RotateCw, TriangleAlert, Users } from 'lucide-react';
import { getSpecialty } from '@/app/stores';
import { uid } from '@/lib/text';
import { Avatar } from '@/features/support/parts';
import { JourneyTimeline } from '@/features/cases/editor/JourneyTimeline';
import type { StageView, StepStatus } from '@/features/cases/journey';
import { slotKey } from '@/features/templates/identity';
import type { Specialty } from '@/features/specialties/catalog';
import { Button, Card, EmptyState, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { CommentsSheet } from './CommentsSheet';
import { ProposalCard } from './ProposalCard';
import { SuggestSheet } from './SuggestSheet';
import { MemberStack, RoleChip, SampleBadge } from './parts';
import type { ProposalChange, StageTeamInfo, TeamMember, TeamView } from './journal';
import { useSharedCase } from './useTeam';

/** The steps a colleague may be offered for a stage: the stage's own presets (a phase's column, or all of an added stage's specialty). */
export function presetsFor(stage: StageView, sp: Pick<Specialty, 'steps'>, specialtyOf: (id: string) => Pick<Specialty, 'steps'> = getSpecialty): string[] {
  if (stage.kind === 'added') return [...new Set(specialtyOf(stage.specialty).steps.flatMap((col) => col.presets))];
  const slot = stage.id.slice(2);
  return sp.steps.find((col, i) => slotKey(col, i) === slot)?.presets ?? [];
}

const NEXT: Record<StepStatus, StepStatus> = { planned: 'done', done: 'skipped', skipped: 'planned' };

function StatusIcon({ status }: { status: StepStatus }) {
  if (status === 'done') return <CircleCheck className="size-[22px] text-ok" aria-hidden />;
  if (status === 'skipped') return <CircleMinus className="size-[22px] text-ink-3" aria-hidden />;
  return <Circle className="size-[22px] text-ink-3" aria-hidden />;
}

function Step({ stage, step, canEdit, onTap }: { stage: StageView; step: StageView['steps'][number]; canEdit: boolean; onTap: (status: StepStatus) => void }) {
  const { t, i18n } = useTranslation();
  const word = t(`team.step.${step.status}`);
  const date = step.doneAt ? new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' }).format(new Date(step.doneAt)) : null;
  const label = (
    <>
      <span className={cx('min-w-0 flex-1 break-words text-start text-[14.5px]', step.status === 'planned' ? 'text-ink' : 'text-ink-2', step.status === 'skipped' && 'line-through')}>{step.text}</span>
      {date && <span className="shrink-0 text-[12.5px] text-ink-3 tnum">{date}</span>}
    </>
  );
  return (
    <li data-step={step.key} data-status={step.status}>
      {canEdit ? (
        <button
          type="button"
          onClick={() => onTap(NEXT[step.status])}
          aria-label={t('team.step.change', { step: step.text, status: word })}
          className="flex min-h-11 w-full items-center gap-3 rounded-lg px-1 transition-[background-color] duration-150 hover:bg-surface-2"
        >
          <StatusIcon status={step.status} />
          {label}
        </button>
      ) : (
        <div className="flex min-h-11 items-center gap-3 px-1" title={stage.title}>
          <StatusIcon status={step.status} />
          {label}
          <span className="sr-only">{word}</span>
        </div>
      )}
    </li>
  );
}

function StageCard({
  stage,
  index,
  info,
  view,
  onTick,
  onComments,
  onSuggest,
}: {
  stage: StageView;
  index: number;
  info: StageTeamInfo;
  view: TeamView;
  onTick: (stage: StageView, step: StageView['steps'][number], status: StepStatus) => void;
  onComments: (stage: StageView) => void;
  onSuggest: (stage: StageView) => void;
}) {
  const { t } = useTranslation();
  const owners = info.owners.map((m) => m.name).join(', ');
  return (
    <Card as="section" aria-label={stage.title} data-stage={stage.id} data-state={stage.state} className="p-4 sm:p-5">
      <div className="mb-2 flex items-center gap-2.5">
        <span className={cx('grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-bold', stage.state === 'done' ? 'bg-ok-soft text-ok' : 'bg-accent-soft text-accent-text')}>
          {stage.state === 'done' ? <Check className="size-3.5" aria-hidden /> : index + 1}
        </span>
        <h3 className="min-w-0 flex-1 break-words text-[14.5px] font-bold text-ink">{stage.title}</h3>
        {stage.total > 0 && (
          <span className="shrink-0 text-[13px] font-semibold text-ink-2 tnum" aria-hidden>
            {t('team.stepsShort', { done: stage.done, total: stage.total })}
          </span>
        )}
      </div>
      {owners && <p className="mb-2 text-[12.5px] text-ink-3">{t('team.stage.owner', { names: owners })}</p>}
      {stage.steps.length === 0 ? (
        <p className="py-2 text-[13.5px] text-ink-3">{t('team.stage.noSteps')}</p>
      ) : (
        <ul className="flex flex-col">
          {stage.steps.map((s) => (
            <Step key={s.key} stage={stage} step={s} canEdit={info.canEdit} onTap={(status) => onTick(stage, s, status)} />
          ))}
        </ul>
      )}
      {!info.canEdit && view.viewerRole && stage.steps.length > 0 && <p className="mt-1 text-[12.5px] text-ink-3">{view.viewerRole === 'viewer' ? t('team.stage.viewOnly') : t('team.stage.notYours')}</p>}
      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        <Button variant="secondary" icon={<MessageCircle className="size-4" />} onClick={() => onComments(stage)}>
          {t('team.comments.button', { count: info.commentCount })}
        </Button>
        {view.canPropose && (
          <Button variant="secondary" icon={<Lightbulb className="size-4" />} onClick={() => onSuggest(stage)}>
            {t('team.suggest.button')}
          </Button>
        )}
      </div>
    </Card>
  );
}

function Team({ members, viewerId }: { members: readonly TeamMember[]; viewerId: string }) {
  const { t, i18n } = useTranslation();
  return (
    <Card className="p-4 sm:p-5">
      <h2 className="mb-3 text-[15px] font-bold text-ink">{t('team.members.title')}</h2>
      <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {members.map((m) => {
          const sp = m.specialty ? getSpecialty(m.specialty) : null;
          return (
            <li key={m.userId} className="flex min-h-11 items-center gap-3">
              <Avatar kind="person" name={m.name} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-ink">
                  {m.name}
                  {m.userId === viewerId && <span className="ms-1.5 font-normal text-ink-3">{t('team.members.you')}</span>}
                </div>
                {sp && <div className="truncate text-[12.5px] text-ink-3">{i18n.language === 'ar' && sp.nameAr ? sp.nameAr : sp.name}</div>}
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
 * One shared case: the journey with the team's ticks folded in, a card per stage, and the team's suggestions. What each person may do comes
 * from `teamView` (never from the screen): the lead decides on suggestions, a contributor ticks the stages they own and suggests everywhere
 * else, a viewer only reads. Every action is shown at once and never blocks the screen.
 */
export default function SharedCaseView() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const { state, view, viewer, reload, write, decide } = useSharedCase(id);
  const [commentsFor, setCommentsFor] = useState<string | null>(null);
  const [suggestFor, setSuggestFor] = useState<string | null>(null);
  const ar = i18n.language === 'ar';

  const stagesById = useMemo(() => new Map((view?.journey.stages ?? []).map((s) => [s.id, s])), [view]);
  const planLabel = (rowId: string) => (state.kind === 'ready' ? (state.data.body.plan.find((r) => r.id === rowId)?.label ?? '') : '');

  const back = (
    <Link to="/cases/shared" className="-ms-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-[14px] font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink">
      <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
      {t('team.back')}
    </Link>
  );
  const frame = (children: ReactNode) => (
    <div className="mx-auto w-full max-w-[1000px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      {back}
      {children}
    </div>
  );

  if (state.kind === 'loading')
    return frame(<div role="status" aria-busy aria-label={t('common.loading')} className="mt-4 h-64 animate-pulse rounded-[var(--radius)] bg-surface-2 motion-reduce:animate-none" />);
  if (state.kind === 'missing') return frame(<EmptyState icon={<Users className="size-7" aria-hidden />} title={t('team.missing.title')} body={t('team.missing.body')} />);
  if (state.kind === 'error' || !view)
    return frame(
      <EmptyState
        icon={<TriangleAlert className="size-7" aria-hidden />}
        title={t('team.error.open')}
        action={
          <Button variant="primary" icon={<RotateCw className="size-4" />} onClick={reload}>
            {t('common.retry')}
          </Button>
        }
      />,
    );

  const c = state.data;
  const title = ar && c.titleAr ? c.titleAr : c.title;
  const stages = view.journey.stages;
  const open = view.proposals.filter((p) => p.state === 'open');
  const decided = view.proposals.filter((p) => p.state !== 'open').slice(-5);
  const whereOf = (p: (typeof view.proposals)[number]): string =>
    p.target.kind === 'stage_steps' ? (stagesById.get(p.target.stageId)?.title ?? t('team.proposal.thisStage')) : p.target.kind === 'plan_row' ? planLabel(p.target.rowId) || t('team.proposal.thisRow') : p.target.title;

  const commentStage = commentsFor ? stagesById.get(commentsFor) : undefined;
  const suggestStage = suggestFor ? stagesById.get(suggestFor) : undefined;

  const tick = (stage: StageView, step: StageView['steps'][number], status: StepStatus) =>
    void write({ type: 'step_status', stageId: stage.id, stepKey: step.key, status, ...(status === 'done' ? { doneAt: Date.now() } : {}) });

  return frame(
    <div className="mt-2 flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="min-w-0 break-words text-[24px] font-bold leading-tight tracking-[-0.02em] text-ink sm:text-[28px]">{title}</h1>
          {c.sample && <SampleBadge />}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13.5px] text-ink-3">
          <span>{view.viewerRole === 'lead' ? t('team.card.ledByYou') : t('team.card.ledBy', { name: c.lead.name })}</span>
          {view.viewerRole && <RoleChip role={view.viewerRole} you />}
          <MemberStack members={view.members} />
        </div>
        {c.sample && (
          <p className="flex items-start gap-2 text-[13px] leading-snug text-ink-3">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('team.previewNote')}
          </p>
        )}
      </header>

      {(open.length > 0 || decided.length > 0) && (
        <section aria-labelledby="team-proposals" className="flex flex-col gap-3">
          <h2 id="team-proposals" className="text-[18px] font-bold leading-tight text-ink">
            {t('team.proposals.title')}
          </h2>
          {open.length === 0 && <p className="text-[13.5px] text-ink-3">{t('team.proposals.none')}</p>}
          <div className="flex flex-col gap-3">
            {open.map((p) => (
              <ProposalCard key={p.proposalId} p={p} where={whereOf(p)} canDecide={view.canDecide} onDecide={(pr, d, note) => decide(pr, d, note)} />
            ))}
            {decided.map((p) => (
              <ProposalCard key={p.proposalId} p={p} where={whereOf(p)} canDecide={false} onDecide={async () => false} />
            ))}
          </div>
        </section>
      )}

      <Card className="p-4 sm:p-5">
        <JourneyTimeline stages={stages} />
        <p className="mt-3 text-[14px] font-semibold text-ink" aria-live="polite">
          {view.journey.next ? t('journey.next', { step: view.journey.next.text }) : view.journey.complete ? t('journey.allDone') : t('journey.firstStep')}
        </p>
      </Card>

      <div className="flex flex-col gap-4">
        {stages.map((s, i) => (
          <StageCard key={s.id} stage={s} index={i} info={view.stages[s.id]!} view={view} onTick={tick} onComments={(st) => setCommentsFor(st.id)} onSuggest={(st) => setSuggestFor(st.id)} />
        ))}
      </div>

      <Team members={view.members} viewerId={viewer.userId} />

      <CommentsSheet
        open={!!commentStage}
        onOpenChange={(o) => !o && setCommentsFor(null)}
        stageTitle={commentStage?.title ?? ''}
        comments={commentStage ? (view.stages[commentStage.id]?.comments ?? []) : []}
        viewerId={viewer.userId}
        canWrite={view.viewerRole === 'lead' || view.viewerRole === 'contributor'}
        onSend={(text) => write({ type: 'comment', stageId: commentStage!.id, text })}
      />
      <SuggestSheet
        open={!!suggestStage}
        onOpenChange={(o) => !o && setSuggestFor(null)}
        stageTitle={suggestStage?.title ?? ''}
        steps={suggestStage?.steps ?? []}
        presets={suggestStage ? presetsFor(suggestStage, getSpecialty(c.body.specialty)) : []}
        onSend={async (change: ProposalChange, reason: string) => {
          const ok = await write({ type: 'proposal', proposalId: uid(12), target: { kind: 'stage_steps', stageId: suggestStage!.id }, change, reason });
          if (ok) toast(t('team.suggest.sent'), { tone: 'ok' });
          return ok;
        }}
      />
    </div>,
  );
}

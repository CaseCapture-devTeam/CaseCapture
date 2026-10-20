import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Check, CircleCheck, CircleMinus, Circle, Lightbulb, MessageCircle } from 'lucide-react';
import { markKey, type StageView, type StepStatus } from '@/features/cases/journey';
import { ForLine, namesOf } from '@/features/cases/cycle/StepFor';
import { problemOrder, stepProblems, type StepLinks } from '@/features/cases/cycle/stepLinks';
import { Badge, Button, Card, cx } from '@/ui/primitives';
import type { StageTeamInfo, TeamView } from '../journal';
import type { SharedPhoto } from '../store';
import { PhotoTile } from '../view/photos';
import type { PageData } from './ctx';

// One tap ticks a step done, the next takes the tick off (no "skipped" in between; a step left skipped by an older version goes back to not done).
const NEXT: Record<StepStatus, StepStatus> = { planned: 'done', done: 'planned', skipped: 'planned' };
const ROLE_ORDER = { before: 0, during: 1, after: 2 } as const;

function StatusIcon({ status }: { status: StepStatus }) {
  if (status === 'done') return <CircleCheck className="size-[22px] text-ok" aria-hidden />;
  if (status === 'skipped') return <CircleMinus className="size-[22px] text-ink-3" aria-hidden />;
  return <Circle className="size-[22px] text-ink-3" aria-hidden />;
}

function Step({ stage, step, canEdit, say, onTap, forLine }: { stage: StageView; step: StageView['steps'][number]; canEdit: boolean; say: (text: string) => string; onTap: (status: StepStatus) => void; forLine?: ReactNode }) {
  const { t, i18n } = useTranslation();
  // printed in the language in use; the tap still acts on the step by its stored text (`step.key`)
  const name = say(step.text);
  const word = t(`team.step.${step.status}`);
  const date = step.doneAt ? new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' }).format(new Date(step.doneAt)) : null;
  const label = (
    <>
      <span className={cx('min-w-0 flex-1 break-words text-start text-[14.5px]', step.status === 'planned' ? 'text-ink' : 'text-ink-2', step.status === 'skipped' && 'line-through')}>{name}</span>
      {date && <span className="shrink-0 text-[12.5px] text-ink-3 tnum">{date}</span>}
    </>
  );
  return (
    <li data-step={step.key} data-status={step.status}>
      {canEdit ? (
        <button
          type="button"
          onClick={() => onTap(NEXT[step.status])}
          aria-label={t('team.step.change', { step: name, status: word })}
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
      {forLine}
    </li>
  );
}

/** Which of the page's guided-tour anchors this card carries (the tour needs each one exactly once on the screen). */
export interface StageTour {
  comments?: boolean;
  suggest?: boolean;
  addPhoto?: boolean;
  myStage?: boolean;
}

/**
 * One stage of the journey: its steps (a tap ticks it done, the next takes the tick off, when the viewer may tick them), its pictures, and the three things a colleague can
 * do on it (comment, suggest a change, add a photo). A stage the contributor owns is lit and says so; the others say whose they are.
 */
export function StageCard({ data, stage, index, mine, tour = {}, forCtx }: { data: PageData; stage: StageView; index: number; mine: boolean; tour?: StageTour; forCtx?: StepForView }) {
  const { t } = useTranslation();
  const { view, c, actions, say } = data;
  const info: StageTeamInfo = view.stages[stage.id]!;
  const photos = useMemo(() => c.photos.filter((p) => p.stageId === stage.id), [c.photos, stage.id]);
  const owners = info.owners.map((m) => m.name).join(', ') || c.lead.name;
  const stepText = useMemo(() => new Map(stage.steps.map((s) => [s.key, say(s.text)])), [stage.steps, say]);
  const sorted = useMemo(() => [...photos].sort((a, b) => ROLE_ORDER[a.role ?? 'during'] - ROLE_ORDER[b.role ?? 'during']), [photos]);
  const labelOf = (p: SharedPhoto, n: number) => t('team.view.photoLabel', { what: [p.stepKey ? stepText.get(p.stepKey) : '', p.role ? t(`team.view.${p.role}`) : ''].filter(Boolean).join(', ') || stage.title, n: n + 1, total: sorted.length });
  const canAddPhoto = view.viewerRole === 'contributor' && info.canEdit;
  return (
    <Card
      as="section"
      aria-label={stage.title}
      data-stage={stage.id}
      data-state={stage.state}
      data-mine={mine ? '' : undefined}
      tabIndex={-1}
      {...(tour.myStage ? { 'data-tour': 'my-stage' } : {})}
      className={cx('scroll-mt-4 p-4 outline-none sm:p-5', mine && 'border-accent/60 bg-accent-soft/30 ring-1 ring-accent/20')}
    >
      <div className="mb-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span className={cx('grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-bold', stage.state === 'done' ? 'bg-ok-soft text-ok' : 'bg-accent-soft text-accent-text')}>
          {stage.state === 'done' ? <Check className="size-3.5" aria-hidden /> : index + 1}
        </span>
        <h3 className="min-w-0 flex-1 basis-40 break-words text-[14.5px] font-bold text-ink">{stage.title}</h3>
        {mine && <Badge tone="accent">{t('team.page.journey.yourStage')}</Badge>}
        {stage.total > 0 && (
          <span className="shrink-0 text-[13px] font-semibold text-ink-2 tnum" aria-hidden>
            {t('team.stepsShort', { done: stage.done, total: stage.total })}
          </span>
        )}
      </div>
      {!mine && <p className="mb-2 text-[12.5px] text-ink-3">{t('team.stage.owner', { names: owners })}</p>}
      {stage.steps.length === 0 ? (
        <p className="py-2 text-[13.5px] text-ink-3">{t('team.stage.noSteps')}</p>
      ) : (
        <ul className="flex flex-col">
          {stage.steps.map((s) => (
            <Step
              key={s.key}
              stage={stage}
              step={s}
              canEdit={info.canEdit}
              say={say}
              onTap={(status) => void actions.tick(stage, s, status)}
              forLine={forCtx ? <ForLine link={forCtx.links.get(markKey(stage.id, s.text))} ctx={forCtx} className="-mt-1 pb-1.5 ps-10 pe-2" /> : undefined}
            />
          ))}
        </ul>
      )}
      {!info.canEdit && view.viewerRole && stage.steps.length > 0 && <p className="mt-1 text-[12.5px] text-ink-3">{view.viewerRole === 'viewer' ? t('team.stage.viewOnly') : t('team.stage.notYours')}</p>}
      {sorted.length > 0 && (
        <div className="mt-3" data-testid="stage-photos">
          <h4 className="mb-1.5 text-[12.5px] font-semibold text-ink-3">{t('team.view.stagePhotos')}</h4>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {sorted.map((p, i) => (
              <PhotoTile key={p.id} photo={p} label={labelOf(p, i)} note={actions.waitingNote(p)} onOpen={() => actions.openPhoto(sorted, i)} />
            ))}
          </ul>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        <Button variant="secondary" icon={<MessageCircle className="size-4" />} onClick={() => actions.comments(stage)} {...(tour.comments ? { 'data-tour': 'comments' } : {})}>
          {t('team.comments.button', { count: info.commentCount })}
        </Button>
        {view.canPropose && (
          <Button variant="secondary" icon={<Lightbulb className="size-4" />} onClick={() => actions.suggest(stage)} {...(tour.suggest ? { 'data-tour': 'suggest' } : {})}>
            {t(data.link ? 'team.link.sheet.open' : 'team.suggest.button')}
          </Button>
        )}
        {canAddPhoto && (
          <Button
            variant="secondary"
            icon={<Camera className="size-4" />}
            aria-label={t('team.view.addPhotoLabel', { stage: stage.title })}
            onClick={() => actions.addPhoto(stage)}
            {...(tour.addPhoto ? { 'data-tour': 'add-photo' } : {})}
          >
            {t('team.view.addPhoto')}
          </Button>
        )}
      </div>
    </Card>
  );
}

/** The tour anchors for a list of cards shown together: each goes on the FIRST card that has the control, a card of the viewer's own first. */
export function tourFor(stages: readonly StageView[], mineIds: ReadonlySet<string>, view: TeamView): Map<string, StageTour> {
  const ordered = [...stages.filter((s) => mineIds.has(s.id)), ...stages.filter((s) => !mineIds.has(s.id))];
  const out = new Map<string, StageTour>();
  const give = (stage: StageView | undefined, key: keyof StageTour) => {
    if (stage) out.set(stage.id, { ...out.get(stage.id), [key]: true });
  };
  give(ordered[0], 'comments');
  give(view.canPropose ? ordered[0] : undefined, 'suggest');
  give(
    ordered.find((s) => view.viewerRole === 'contributor' && view.stages[s.id]?.canEdit),
    'addPhoto',
  );
  give(
    stages.find((s) => mineIds.has(s.id)),
    'myStage',
  );
  return out;
}

/** What the steps of the page need to say which problem they are for: the links and the problems' dots and words (read only here). */
export interface StepForView {
  links: StepLinks;
  order: ReturnType<typeof problemOrder>;
  nameOf: (key: string) => string;
}

/** Which problem each step of the shared case is for, from the lead's copy and the plan (see cycle/stepLinks.ts). */
export function useStepForView(data: PageData): StepForView {
  const { chainBody, view, cycle, sayDerived } = data;
  const rows = cycle.coverage.rows;
  return useMemo(() => {
    const links = stepProblems(chainBody, view.journey, rows);
    return { links, order: problemOrder(rows), nameOf: namesOf(rows, sayDerived).nameOf };
  }, [chainBody, view.journey, rows, sayDerived]);
}

/** A list of stage cards, each with its number in the whole journey. */
export function StageList({ data, stages, mineIds, className }: { data: PageData; stages: readonly StageView[]; mineIds: ReadonlySet<string>; className?: string }) {
  const all = data.view.journey.stages;
  const forCtx = useStepForView(data);
  const tours = useMemo(() => tourFor(stages, mineIds, data.view), [stages, mineIds, data.view]);
  return (
    <div className={cx('flex flex-col gap-4', className)}>
      {stages.map((s) => (
        <StageCard key={s.id} data={data} stage={s} index={all.findIndex((x) => x.id === s.id)} mine={mineIds.has(s.id)} tour={tours.get(s.id)} forCtx={forCtx} />
      ))}
    </div>
  );
}

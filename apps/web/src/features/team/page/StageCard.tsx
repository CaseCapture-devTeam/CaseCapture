import { dateText } from '@/lib/dates';
import { isRealTime } from '@casecapture/shared';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Check, CircleCheck, CircleMinus, Circle, Lightbulb, MessageCircle } from 'lucide-react';
import { markKey, type StageView, type StepStatus } from '@/features/cases/journey';
import { ForLine, namesOf } from '@/features/cases/cycle/StepFor';
import { dotOrder, stepProblems, type StepLinks } from '@/features/cases/cycle/stepLinks';
import { DotsNote } from '@/features/cases/cycle/DotsNote';
import { SectionFold } from '@/ui/fold';
import { Badge, Button, cx } from '@/ui/primitives';
import type { StageTeamInfo, TeamView } from '../journal';
import type { SharedPhoto } from '../store';
import { PhotoTile } from '../view/photos';
import type { PageData } from './ctx';
import { TeethBadge, stepNameOnly, useCaseTeeth, type CaseTeeth } from './PlanSteps';

// One tap ticks a step done, the next takes the tick off (no "skipped" in between; a step left skipped by an older version goes back to not done).
const NEXT: Record<StepStatus, StepStatus> = { planned: 'done', done: 'planned', skipped: 'planned' };
const ROLE_ORDER = { before: 0, during: 1, after: 2 } as const;

function StatusIcon({ status }: { status: StepStatus }) {
  if (status === 'done') return <CircleCheck className="size-[22px] shrink-0 text-ok" aria-hidden />;
  if (status === 'skipped') return <CircleMinus className="size-[22px] shrink-0 text-ink-3" aria-hidden />;
  return <Circle className="size-[22px] shrink-0 text-ink-3" aria-hidden />;
}

/**
 * One step as a row of the editor's Track: a tick circle, the teeth badge and the plain name (the badge already says the teeth), and at the end edge the date it was done or "Next". The step to do next has
 * the accent edge; a done one rests on a quiet ground. A person who may tick gets the whole row as the button.
 */
function Step({ stage, step, canEdit, isNext, say, tt, lang, onTap, forLine }: { stage: StageView; step: StageView['steps'][number]; canEdit: boolean; isNext: boolean; say: (text: string) => string; tt: CaseTeeth; lang: 'en' | 'ar'; onTap: (status: StepStatus) => void; forLine?: ReactNode }) {
  const { t, i18n } = useTranslation();
  // printed in the language in use; the tap still acts on the step by its stored text (`step.key`)
  const name = stepNameOnly(say(step.text), step.teeth, tt.system);
  const word = t(`team.step.${step.status}`);
  const date = isRealTime(step.doneAt) ? dateText(step.doneAt, i18n.language === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' }) : null;
  const cls = cx(
    'flex min-h-11 w-full items-center gap-3 rounded-xl border px-3 py-1.5 text-start',
    step.status === 'done' ? 'border-transparent bg-surface-2' : isNext ? 'border-accent/60 bg-accent-soft/50' : 'border-line bg-surface',
    canEdit && 'transition-colors duration-150 hover:border-line-strong motion-reduce:transition-none',
  );
  const label = (
    <>
      <StatusIcon status={step.status} />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
        {step.teeth.length > 0 && <TeethBadge teeth={step.teeth} tt={tt} lang={lang} />}
        <span className={cx('min-w-0 break-words text-[14px]', step.status === 'planned' ? 'font-semibold text-ink' : 'text-ink-2', step.status === 'skipped' && 'line-through')}>{name}</span>
      </span>
      {date ? <span className="shrink-0 text-[12.5px] text-ink-3 tnum">{date}</span> : isNext ? <span className="shrink-0 text-[12.5px] font-bold text-accent-text">{t('cycle.rowNext')}</span> : null}
    </>
  );
  return (
    <li data-step={step.key} data-status={step.status} {...(isNext ? { 'data-next': '' } : {})}>
      {canEdit ? (
        <button type="button" onClick={() => onTap(NEXT[step.status])} aria-label={t('team.step.change', { step: name, status: word })} className={cls}>
          {label}
        </button>
      ) : (
        <div className={cls} title={stage.title}>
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

/** The initials of a name in a small round mark. */
function MiniAvatar({ name }: { name: string }) {
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('');
  return (
    <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-surface-3 text-[9.5px] font-bold text-ink-2">
      {letters || '·'}
    </span>
  );
}

/**
 * One stage of the journey, folded like every block of the page (the app's `SectionFold`): the number (a tick once done), the name, "Your stage" when it is the viewer's, the steps done out of the steps
 * there are, under it who owns it (a small avatar) and a bar; the stage the work is in (and a viewer's own stage) is open, a finished one is one folded line. Open: its steps to tick (for those who may), the
 * stage's pictures, and ONE row of equal buttons (comments, suggest a change, add a photo). Asking the page to go to a stage (its "Open my stage", an activity row) opens it.
 */
export function StageCard({ data, stage, index, mine, tour = {}, forCtx }: { data: PageData; stage: StageView; index: number; mine: boolean; tour?: StageTour; forCtx?: StepForView }) {
  const { t } = useTranslation();
  const { view, c, actions, say, lang } = data;
  const tt = useCaseTeeth(data);
  const info: StageTeamInfo = view.stages[stage.id]!;
  const photos = useMemo(() => c.photos.filter((p) => p.stageId === stage.id), [c.photos, stage.id]);
  const owners = info.owners.map((m) => m.name).join(', ') || c.lead.name;
  const stepText = useMemo(() => new Map(stage.steps.map((s) => [s.key, say(s.text)])), [stage.steps, say]);
  const sorted = useMemo(() => [...photos].sort((a, b) => ROLE_ORDER[a.role ?? 'during'] - ROLE_ORDER[b.role ?? 'during']), [photos]);
  const labelOf = (p: SharedPhoto, n: number) => t('team.view.photoLabel', { what: [p.stepKey ? stepText.get(p.stepKey) : '', p.role ? t(`team.view.${p.role}`) : ''].filter(Boolean).join(', ') || stage.title, n: n + 1, total: sorted.length });
  const canAddPhoto = view.viewerRole === 'contributor' && info.canEdit;
  const next = view.journey.next;
  const pct = stage.total > 0 ? stage.done / stage.total : 0;
  // the stage the work is in, and a stage that is the viewer's own and not finished, start open; a finished one is a single line
  const [open, setOpen] = useState(stage.state === 'current' || (mine && stage.state !== 'done') || !!tour.comments);
  const done = stage.state === 'done';
  const buttons = 1 + (view.canPropose ? 1 : 0) + (canAddPhoto ? 1 : 0);
  const btn = 'h-auto min-h-11 w-full flex-col gap-0.5 whitespace-normal px-1.5 py-1.5 text-center text-[12px] leading-tight sm:flex-row sm:gap-2 sm:px-3 sm:text-[13px]';
  return (
    <div
      data-stage={stage.id}
      data-state={stage.state}
      data-mine={mine ? '' : undefined}
      tabIndex={-1}
      aria-label={stage.title}
      {...(tour.myStage ? { 'data-tour': 'my-stage' } : {})}
      // the page was asked to go to this stage (focus lands on it): it opens, so what was asked for is in view
      onFocus={(e) => e.target === e.currentTarget && setOpen(true)}
      className="scroll-mt-4 rounded-[var(--radius)] outline-none"
    >
      <SectionFold
        level={3}
        open={open}
        onOpenChange={setOpen}
        keepMounted="always"
        icon={
          <span className={cx('grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-bold', done ? 'bg-ok-soft text-ok' : 'bg-accent-soft text-accent-text')}>
            {done ? <Check className="size-3.5" aria-hidden /> : index + 1}
          </span>
        }
        title={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span data-stage-title>{stage.title}</span>
            {mine && <Badge tone="accent">{t('team.page.journey.yourStage')}</Badge>}
          </span>
        }
        count={stage.total > 0 ? t('team.stepsShort', { done: stage.done, total: stage.total }) : undefined}
        summary={
          <>
            <span className="flex min-w-0 items-center gap-1.5" data-stage-owner>
              <MiniAvatar name={info.owners[0]?.name ?? c.lead.name} />
              <span className="min-w-0 truncate">
                <span className="sr-only">{t('team.stage.ownerWord')}: </span>
                {owners}
              </span>
            </span>
            {stage.total > 0 && (
              <span aria-hidden className="mt-2 block h-1 overflow-hidden rounded-full bg-surface-3">
                <span className="block h-full origin-left rounded-full bg-ok-fill transition-transform duration-200 ease-out motion-reduce:transition-none rtl:origin-right" style={{ transform: `scaleX(${pct})` }} />
              </span>
            )}
          </>
        }
        className={cx(mine && 'border-accent/60 bg-accent-soft/20')}
      >
        {stage.steps.length === 0 ? (
          <p className="py-2 text-[13.5px] text-ink-3">{t('team.stage.noSteps')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {stage.steps.map((s) => (
              <Step key={s.key} stage={stage} step={s} canEdit={info.canEdit} isNext={!!next && next.stageId === stage.id && next.text === s.text && s.status === 'planned'} say={say} tt={tt} lang={lang} onTap={(status) => void actions.tick(stage, s, status)} {...(forCtx ? { forLine: <ForLine link={forCtx.links.get(markKey(stage.id, s.text))} ctx={forCtx} className="mt-1 ps-11 pe-2" /> } : {})} />
            ))}
          </ul>
        )}
        {!info.canEdit && view.viewerRole && stage.steps.length > 0 && <p className="mt-2 text-[12.5px] text-ink-3">{view.viewerRole === 'viewer' ? t('team.stage.viewOnly') : t('team.stage.notYours')}</p>}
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
        <div className="mt-3 grid gap-2 border-t border-line pt-3" style={{ gridTemplateColumns: `repeat(${buttons}, minmax(0, 1fr))` }} data-stage-actions>
          <Button variant="secondary" className={btn} icon={<MessageCircle className="size-4 shrink-0" />} onClick={() => actions.comments(stage)} {...(tour.comments ? { 'data-tour': 'comments' } : {})}>
            {t('team.comments.button', { count: info.commentCount })}
          </Button>
          {view.canPropose && (
            <Button variant="secondary" className={btn} icon={<Lightbulb className="size-4 shrink-0" />} onClick={() => actions.suggest(stage)} {...(tour.suggest ? { 'data-tour': 'suggest' } : {})}>
              {t(data.link ? 'team.link.sheet.open' : 'team.suggest.button')}
            </Button>
          )}
          {canAddPhoto && (
            <Button
              variant="secondary"
              className={btn}
              icon={<Camera className="size-4 shrink-0" />}
              aria-label={t('team.view.addPhotoLabel', { stage: stage.title })}
              onClick={() => actions.addPhoto(stage)}
              {...(tour.addPhoto ? { 'data-tour': 'add-photo' } : {})}
            >
              {t('team.view.addPhoto')}
            </Button>
          )}
        </div>
      </SectionFold>
    </div>
  );
}

/** The tour anchors for a list of cards shown together: each goes on the FIRST card that has the control, a card of the viewer's own first. */
export function tourFor(stages: readonly StageView[], mineIds: ReadonlySet<string>, view: TeamView): Map<string, StageTour> {
  // the viewer's own stages first, then the one the work is in (both start open, so the controls the tour points at are in view), then the rest
  const rank = (s: StageView) => (mineIds.has(s.id) ? 0 : s.state === 'current' ? 1 : 2);
  const ordered = [...stages].sort((a, b) => rank(a) - rank(b));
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
  order: ReturnType<typeof dotOrder>;
  nameOf: (key: string) => string;
}

/** Which problem each step of the shared case is for, from the lead's copy and the plan (see cycle/stepLinks.ts). */
export function useStepForView(data: PageData): StepForView {
  const { chainBody, view, cycle, sayDerived } = data;
  const rows = cycle.coverage.rows;
  return useMemo(() => {
    const links = stepProblems(chainBody, view.journey, rows);
    return { links, order: dotOrder(rows, links), nameOf: namesOf(rows, sayDerived).nameOf };
  }, [chainBody, view.journey, rows, sayDerived]);
}

/** A list of stage cards, each with its number in the whole journey. */
export function StageList({ data, stages, mineIds, className }: { data: PageData; stages: readonly StageView[]; mineIds: ReadonlySet<string>; className?: string }) {
  const all = data.view.journey.stages;
  const forCtx = useStepForView(data);
  const tours = useMemo(() => tourFor(stages, mineIds, data.view), [stages, mineIds, data.view]);
  return (
    <div className={cx('flex flex-col gap-4', className)}>
      <DotsNote show={forCtx.order.size > 0} />
      {stages.map((s) => (
        <StageCard key={s.id} data={data} stage={s} index={all.findIndex((x) => x.id === s.id)} mine={mineIds.has(s.id)} tour={tours.get(s.id)} forCtx={forCtx} />
      ))}
    </div>
  );
}

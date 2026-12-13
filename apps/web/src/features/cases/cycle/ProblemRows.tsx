import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, Clock, Link2, Plus, TriangleAlert } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import { readTry } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import type { TreatmentStep } from '../planDecide';
import type { Treatment } from '../planTreatments';
import type { StageView } from '../journey';
import type { CoverageRow } from './coverage';
import type { ProblemWords } from './problemWords';
import { TreatmentLines } from './TreatmentLines';
import { ProblemDot } from './ProblemDot';
import { NotTreated } from './UnplannedMenu';
import type { ProblemOrder } from './stepLinks';

/**
 * The tooth-linked rows of "Problems and their treatment": each problem with its tooth badge, an arrow and the treatments planned for it with how many steps they bring.
 * A problem whose teeth are not all planned is a warning row (words and an icon, not only a colour). Purely presentational: the case's coverage and the words come in,
 * and WITHOUT the callbacks the rows are read-only (the team page reads them that way). With them, "Choose a treatment" and the tooth badge of every row are buttons
 * that ask for the planning chart's pop-up on the row's teeth; `keyboard` says the button was pressed with the keyboard.
 *
 * `decided` is the case editor's way of telling the whole line: under a row with treatments, each one's step with the stage it is in (a menu), the reason, and for a treatment with
 * no step "No step yet" with a button that adds it (see TreatmentLines.tsx). Without it a planned row only says how many steps there are, as the team page does.
 *
 * `waitingOf` is for the team page: a colleague's choice for some of the row's teeth that still waits for the lead's answer. The row then says so in words with a clock
 * (the numbers still say "not planned": that is the truth until he answers), and says "not planned yet" only about the teeth nobody has chosen for. While every open
 * tooth has a choice waiting there is no "Choose a treatment" button to press a second time.
 */
/** What waits on a row: the words ("Dr Sara chose Implant · waiting for the lead") and the open teeth nobody has chosen for yet. */
export interface RowWaiting {
  text: string;
  /** The row's unplanned teeth with no choice waiting (empty: every one has a choice waiting). */
  remaining: readonly string[];
}

export interface ProblemRowsProps {
  rows: readonly CoverageRow[];
  words: ProblemWords;
  /** "Choose a treatment" of an open row. Missing: no button. */
  onPlan?: (row: CoverageRow, keyboard: boolean) => void;
  /** PROTOTYPE (?try=4): accepts the treatment the app suggests for an open row, in one tap. Missing: no such button. */
  onAccept?: (row: CoverageRow) => void;
  /** "Scaling also treats this" under an open row: the dentist says a treatment planned on the row's teeth for another problem answers this one too. Missing: no such buttons. */
  onAlso?: (row: CoverageRow, optionId: string) => void;
  /** The tooth badge of any row. Missing: the badge is plain text. */
  onOpenTeeth?: (row: CoverageRow, keyboard: boolean) => void;
  /** A choice waiting for the lead on this row's teeth. Missing, or nothing returned: the row reads as it does in the editor. */
  waitingOf?: (row: CoverageRow) => RowWaiting | undefined;
  /** The editor's ⋯ menu of a problem that still waits for a treatment ("Not treating this", ...). Missing: none (the team page). */
  menuOf?: (row: CoverageRow, said: string) => ReactNode;
  /** Takes "Not treated" back for a row (the editor). Missing: the row only says it is not treated. */
  onUnskip?: (row: CoverageRow) => void;
  /** The problem list's order: with it every row wears the dot (colour) its steps wear in Track. Missing: no dots. */
  order?: ProblemOrder;
  /** Prints the problem's words in the language in use (`useCaseWords().sayDerived`): the rows are worded in the case's language, not stored as such. Missing: as they are. */
  say?: (text: string) => string;
  decided?: {
    treatmentsOf: (row: CoverageRow) => readonly Treatment[];
    stages: readonly StageView[];
    onStage: (step: TreatmentStep, stageId: string) => void;
    onAddStep: (treatment: Treatment) => void;
    /** The "…" menu of a step (split, join); missing: none. */
    stepMenu?: (step: TreatmentStep) => ReactNode;
  };
}

const badgeClass = 'inline-flex shrink-0 items-center rounded-md bg-surface-2 px-2 py-0.5 text-[13px] font-semibold tabular-nums text-ink-2';

export function ProblemRows({ rows, words, onPlan, onAccept, onAlso, onOpenTeeth, waitingOf, say, decided, order, menuOf, onUnskip }: ProblemRowsProps) {
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((row) => (
        <ProblemRow key={row.id} row={row} words={words} onPlan={onPlan} onAccept={onAccept} onAlso={onAlso} onOpenTeeth={onOpenTeeth} waiting={waitingOf?.(row)} say={say} decided={decided} order={order} menuOf={menuOf} onUnskip={onUnskip} />
      ))}
    </ul>
  );
}

function ProblemRow({ row, words, onPlan, onAccept, onAlso, onOpenTeeth, waiting, say, decided, order, menuOf, onUnskip }: { row: CoverageRow; words: ProblemWords; waiting?: RowWaiting } & Pick<ProblemRowsProps, 'onPlan' | 'onAccept' | 'onAlso' | 'onOpenTeeth' | 'say' | 'decided' | 'order' | 'menuOf' | 'onUnskip'>) {
  const { t } = useTranslation();
  // "Not treating this": the problem stops waiting, so it is calm (no warning, no button)
  const skipped = !!row.skipped && (row.status === 'none' || row.status === 'partly');
  const open = !skipped && (row.status === 'none' || row.status === 'partly');
  // the badge already says which teeth: the words keep only the problem ("Caries · deep: 16, 26" reads "Caries · deep", "Bruxism: full mouth" reads "Bruxism")
  const written = say ? say(row.text) : row.text;
  const label = row.status ? written.replace(/:\s[^:]*$/, '') : written;
  const badge = words.badge(row.teeth);
  // with a choice waiting for some teeth the warning is about the others only, and about none when every one has a choice waiting
  const warning = !open ? null : !waiting ? words.unplanned(row) : waiting.remaining.length ? words.unplanned({ ...row, status: 'partly', unplannedTeeth: [...waiting.remaining] }) : null;
  const askAgain = !waiting || waiting.remaining.length > 0;
  return (
    <li data-problem-row={row.id} data-status={row.status ?? 'no-teeth'} className={cx('flex flex-col rounded-xl border', readTry(7) ? 'gap-1.5 p-2.5' : 'gap-2 p-3', open ? 'border-warn/40 bg-warn-soft' : 'border-line bg-surface')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {onOpenTeeth ? (
          <button
            type="button"
            data-problem-teeth
            dir={badge.group ? undefined : 'ltr'}
            aria-label={words.planName(row.teeth)}
            title={badge.full}
            onClick={(e) => onOpenTeeth(row, e.detail === 0)}
            className={cx(
              badgeClass,
              'outline-none transition-colors duration-150 hover:bg-surface-3 focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center',
            )}
          >
            {badge.text}
          </button>
        ) : (
          <span data-problem-teeth dir={badge.group ? undefined : 'ltr'} title={badge.full} className={badgeClass}>
            {badge.full === badge.text ? (
              badge.text
            ) : (
              <>
                <span aria-hidden>{badge.text}</span>
                <span className="sr-only">{badge.full}</span>
              </>
            )}
          </span>
        )}
        <span className="min-w-0 flex-1 basis-32 break-words text-[14px] font-semibold text-ink">
          <ProblemDot k={row.key} order={order} name={label} className="me-2" />
          {label}
        </span>
        <ArrowRight aria-hidden className="size-4 shrink-0 text-ink-3 rtl:rotate-180 max-sm:hidden" />
        {row.status === 'planned' && (
          <>
            <ul data-treatments className="flex min-w-0 flex-wrap gap-1.5 max-sm:basis-full">
              {row.treatments.map((x) => (
                <li key={x} className="rounded-full bg-accent px-3 py-1 text-[13px] font-semibold text-on-accent">
                  {x}
                </li>
              ))}
            </ul>
            {!decided && (
              <span data-problem-steps className="shrink-0 text-[12.5px] text-ink-3 tnum max-sm:basis-full">
                {t('cycle.stepsCount', { count: row.steps })}
              </span>
            )}
          </>
        )}
        {skipped && <NotTreated {...(onUnskip ? { onUndo: () => onUnskip(row) } : {})} />}
        {warning && (
          <p data-not-planned className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-semibold text-warn" title={warning.full}>
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            <span>{warning.text}</span>
            {warning.full && <span className="sr-only" dir="ltr">{warning.full}</span>}
          </p>
        )}
      </div>
      {open && (
        <div className="flex flex-col items-start gap-1.5">
          {waiting && (
            <p data-plan-waiting className="flex min-w-0 items-start gap-1.5 text-[13.5px] font-semibold text-ink-2">
              <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{waiting.text}</span>
            </p>
          )}
          {row.treatments.length > 0 && (
            <ul data-treatments className="flex flex-wrap gap-1.5">
              {row.treatments.map((x) => (
                <li key={x} className="rounded-full bg-accent px-3 py-1 text-[13px] font-semibold text-on-accent">
                  {x}
                </li>
              ))}
            </ul>
          )}
          {onAccept && row.suggested && askAgain && (
            // PROTOTYPE idea 4 (?try=4): one tap accepts the treatment the app would suggest
            <div data-accept-usual className="flex w-full flex-col gap-2 rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft/40 p-2.5">
              {!readTry(7) && <p className="text-[13px] text-ink-2">{pt('Usual treatment for this problem', 'العلاج المعتاد لهذه المشكلة')}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" size="sm" className="min-h-11 whitespace-normal" icon={<Check className="size-4" />} onClick={() => onAccept(row)}>
                  {row.suggested.label}
                </Button>
                {onPlan && (
                  <Button variant="secondary" size="sm" className="min-h-11" data-plan-it onClick={(e) => onPlan(row, e.detail === 0)}>
                    {pt('Choose another', 'اختر علاجا آخر')}
                  </Button>
                )}
              </div>
            </div>
          )}
          {onPlan && askAgain && !(onAccept && row.suggested) && (
            <div className="flex items-center gap-1">
              <Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} className="min-h-11" data-plan-it onClick={(e) => onPlan(row, e.detail === 0)}>
                {t('cycle.planIt')}
              </Button>
              {menuOf?.(row, label)}
            </div>
          )}
          {onAlso &&
            row.offers.map((o) => (
              <button
                key={o.id}
                type="button"
                data-also-treats={o.id}
                aria-label={t('cycle.alsoTreatsAria', { treatment: o.label })}
                onClick={() => onAlso(row, o.id)}
                className="inline-flex min-h-11 max-w-full items-center gap-2 whitespace-normal rounded-lg border border-accent bg-surface px-3 py-1.5 text-start text-[13px] font-semibold text-accent outline-none transition-colors duration-150 hover:bg-accent-soft focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none"
              >
                <Link2 className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{t('cycle.alsoTreats', { treatment: o.label })}</span>
              </button>
            ))}
          {row.suggested && !onAccept && <p className="text-[12.5px] text-ink-3">{t('cycle.usualChoice', { treatment: row.suggested.label })}</p>}
        </div>
      )}
      {decided && <TreatmentLines treatments={decided.treatmentsOf(row)} stages={decided.stages} onStage={decided.onStage} onAddStep={decided.onAddStep} stepMenu={decided.stepMenu} />}
    </li>
  );
}

import type { ToothOptionLabels } from '@casecapture/shared';
import type { Author } from '../journal';

/**
 * A colleague who may "edit the tooth charts" (the lead allows it per colleague) edits the two tooth charts of a shared case in TWO STEPS:
 *   1. the edit shows at once for the whole team, marked "waiting for the lead", and is NOT part of the case yet (nothing a file, a link or the patient's page
 *      prints reads it);
 *   2. the lead approves (it becomes part of the case) or refuses (it is taken off, and the colleague is told).
 *
 * One edit is a BATCH: everything a colleague chose in one pop-up session, sealed in ONE journal entry of kind `chart` (the server sees only that word).
 * An op sets or clears ONE option on ONE tooth, so replaying a batch any number of times gives the same chart.
 *
 * Where things live (all of it plain JSON inside the encrypted case, never readable by the server):
 *   - the colleague's journal:  `{ type: 'chart_edit', chartId, side, ops, note?, labels?, stageId?, steps? }`  (kind `chart`);
 *   - the lead's REAL case:     `widgets.teeth._pending` / `widgets.teethPlan._pending` = `{ [chartId]: { by, at, ops, note?, labels?, stageId?, steps? } }`
 *                               (the waiting layer: the teeth themselves are untouched), and `_decided` = `{ [chartId]: 'a' | 'r' }` (answered: a replay or
 *                               another lead device never applies a batch twice);
 *   - the lead's answer:        a `decision` entry `{ type: 'proposal_decision', proposalId: <chartId>, decision, note? }` (the existing decision entry, its
 *                               `proposalId` is the batch's `chartId`: no new shape, so an older app simply finds no such suggestion and ignores it).
 */

export type ChartSide = 'findings' | 'plan';
export const CHART_SIDES: readonly ChartSide[] = ['findings', 'plan'];

/** The widget (key of `CaseRecord.widgets`) each chart lives in. */
export const CHART_WIDGET = { findings: 'teeth', plan: 'teethPlan' } as const satisfies Record<ChartSide, string>;

/** Hard clamps. A chart entry is untrusted on every device (any member holds the key), so each list is cut to these on reading. */
export const CHART_LIMITS = {
  /** Ops in one batch. */
  ops: 64,
  /** Notes in one batch (one per tooth), and the characters of one note (the chart's own note length). */
  notes: 64,
  noteText: 60,
  /** Treatment steps in one batch, the characters of a step's wording and the teeth written on one step. */
  steps: 16,
  stepText: 80,
  stepTeeth: 32,
  /** Batches that may wait for the lead at the same time in one case (older ones stay in the journal; the 21st is ignored until one is answered). */
  waiting: 20,
  /**
   * Answers `_decided` remembers per chart (the oldest go first; the journal's decision entries stay the long memory). A case that has reached it no longer catches up
   * from the journal by itself (`absorbCharts`): once old keys can be missing, a missing key proves nothing, and an old batch must never be applied again.
   */
  decided: 500,
} as const;

/** The same word the journal uses for an id of 12 URL-safe characters. */
export const CHART_ID_RE = /^[A-Za-z0-9_-]{12}$/;

/** Set (`on`) or clear one option on one tooth. */
export interface ChartOp {
  /** FDI number (two digits, stored whatever numbering system is shown). */
  fdi: string;
  /** The option id (a leaf such as `caries.deep`, or a dentist's own option). */
  id: string;
  on: boolean;
}

/** A note on a tooth that holds the "other" option (the chart's own limit: 60 characters). */
export interface ChartNote {
  fdi: string;
  text: string;
}

/** A treatment step to add on approval (plan side): the step's wording, the option it comes from and the teeth written on it. */
export interface ChartStep {
  optionId: string;
  text: string;
  teeth: string[];
}

/** What a batch says, whatever carries it (a journal entry or the lead's `_pending`). */
export interface ChartEditCore {
  ops: ChartOp[];
  /** One note per tooth (a list: `[{ fdi, text }]`). */
  note?: ChartNote[];
  /** The names of the options in `ops` that are outside the built-in tree (the lead's chart keeps them, so every device names them). */
  labels?: ToothOptionLabels;
  /** Plan side: the colleague's stage that receives `steps` on approval. */
  stageId?: string;
  steps?: ChartStep[];
}

/** What a screen hands over to write a batch: the store makes the `chartId`. */
export interface ChartEditDraft extends ChartEditCore {
  side: ChartSide;
}

/** One batch inside the lead's `widgets.*._pending`. */
export interface PendingBatch extends ChartEditCore {
  by: Author;
  at: number;
}

export type ChartAnswer = 'a' | 'r';
export type ChartBatchState = 'waiting' | 'approved' | 'refused';

/** One batch as the team's view reports it. */
export interface ChartBatch extends ChartEditCore {
  chartId: string;
  side: ChartSide;
  at: number;
  by: Author;
  state: ChartBatchState;
  /**
   * The answer is already part of the case the viewer reads (the lead's `_decided` says so). An approved batch with `applied: false` is an answer that has
   * not reached the shared copy yet: the screens keep drawing it, so an approved edit never flickers off the chart.
   */
  applied: boolean;
  /** Where the view found it: the colleague's journal, or only the lead's `_pending` (the journal row is not here). */
  source: 'journal' | 'body';
  /** The journal entry's id (journal batches). */
  entryId?: string;
  /** Present once answered by the lead's decision entry. */
  decision?: { at: number; by: Author; note?: string };
}

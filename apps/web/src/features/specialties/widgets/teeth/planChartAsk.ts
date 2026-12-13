/**
 * "Open the planning chart's pop-up on these teeth". The planning chart keeps its selection to itself, so a button elsewhere on the page (the "Choose a
 * treatment" button of a problem, the tooth badge of a problem) asks it through here. A request stays pending until the chart takes it: while the chart is folded
 * away or still loading, nothing is lost; the card unfolds the chart (see `PlanChartCard`) and the chart takes the request when it mounts.
 *
 * A request is ADDRESSED. `editor` (the default) is for the planning chart of the case editor; `team` is for the planning chart of the team page, the one a colleague
 * the lead allowed edits through a `ChartHost`. A chart only ever takes a request addressed to it and leaves every other one pending (see `askVerdict`).
 *
 * The lead's button on the team page makes an `editor` request and then goes to his case: that request names the case (`caseId`) and runs out after a while
 * (`expires`), so one that nobody took never opens a pop-up in another case, or minutes later.
 */
import { create } from 'zustand';

/** Which planning chart a request is for. */
export type AskTarget = 'editor' | 'team';

export interface PlanChartAsk {
  /** A new number for every request, so asking twice for the same teeth opens the pop-up twice. */
  id: number;
  /** The teeth to select (FDI). */
  teeth: readonly string[];
  /** The row (`data-problem-row`) that asked: the keyboard goes back to its button when the pop-up closes. */
  rowId?: string;
  /** The button was pressed with the keyboard: the pop-up takes the focus. */
  keyboard: boolean;
  /** The chart the request is for. */
  target: AskTarget;
  /** Only the case editor that has this case open takes the request. */
  caseId?: string;
  /** Not taken by this time (ms since 1970): the request is dropped, not acted on. */
  expires?: number;
}

export interface AskOptions {
  rowId?: string;
  keyboard?: boolean;
  target?: AskTarget;
  caseId?: string;
  /** How long the request may wait for its chart, in ms. */
  ttl?: number;
}

interface State {
  pending: PlanChartAsk | null;
  ask: (teeth: readonly string[], opts?: AskOptions) => void;
  /** The chart took the request. */
  take: (id: number) => void;
}

let counter = 0;

export const usePlanChartAsk = create<State>((set, get) => ({
  pending: null,
  ask: (teeth, opts = {}) =>
    set({
      pending: {
        id: ++counter,
        teeth: [...teeth],
        rowId: opts.rowId,
        keyboard: !!opts.keyboard,
        target: opts.target ?? 'editor',
        ...(opts.caseId ? { caseId: opts.caseId } : {}),
        ...(opts.ttl ? { expires: Date.now() + opts.ttl } : {}),
      },
    }),
  take: (id) => {
    if (get().pending?.id === id) set({ pending: null });
  },
}));

/** Ask a planning chart to open its pop-up on these teeth (the case editor's, unless `opts.target` says the team page's). */
export const askPlanChart = (teeth: readonly string[], opts?: AskOptions): void => usePlanChartAsk.getState().ask(teeth, opts);

/** Forget a request that is still pending, but only one addressed to `target` (a page that goes away takes back its own requests, never another page's). */
export function dropPlanChartAsk(target: AskTarget): void {
  if (usePlanChartAsk.getState().pending?.target === target) usePlanChartAsk.setState({ pending: null });
}

/**
 * The case editor's own clean-up when its Plan chapter goes away: forget a request made ON that page that nobody took. A request that came from another page (the lead's
 * button on the team page: it names its case and runs out by itself) is left alone, because the editor may draw the chapter, load the case and draw it again before
 * the chart is there, and the first of those must not eat it.
 */
export function dropOwnEditorAsk(): void {
  const p = usePlanChartAsk.getState().pending;
  if (p?.target === 'editor' && !p.caseId) usePlanChartAsk.setState({ pending: null });
}

/**
 * What a planning chart does with the pending request. `other`: it is for another chart, leave it. `stale`: it is for this chart but has run out, or names another
 * case: take it and do nothing. `mine`: take it and open the pop-up.
 */
export function askVerdict(ask: PlanChartAsk | null, me: { hosted: boolean; caseId?: string }, now: number = Date.now()): 'none' | 'other' | 'stale' | 'mine' {
  if (!ask) return 'none';
  if (ask.target !== (me.hosted ? 'team' : 'editor')) return 'other';
  if (ask.expires !== undefined && now > ask.expires) return 'stale';
  if (ask.caseId && ask.caseId !== me.caseId) return 'stale';
  return 'mine';
}

/** Where the keyboard goes back to when the pop-up that was asked for closes: the row's "Choose a treatment" button, else (it is planned now) the tooth badge. */
export function focusAskingRow(rowId: string): boolean {
  const row = [...document.querySelectorAll<HTMLElement>('[data-problem-row]')].find((r) => r.dataset.problemRow === rowId);
  const target = row?.querySelector<HTMLElement>('[data-plan-it]') ?? row?.querySelector<HTMLElement>('[data-problem-teeth]');
  if (!target || !target.isConnected) return false;
  target.focus({ preventScroll: true });
  return document.activeElement === target;
}

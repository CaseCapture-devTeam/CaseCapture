/**
 * "Open the planning chart's pop-up on these teeth". The planning chart in the case editor keeps its selection to itself, so a button elsewhere on the page (the "Choose a
 * treatment" button of a problem, the tooth badge of a problem) asks it through here. A request stays pending until the chart takes it: while the chart is folded away or
 * still loading, nothing is lost; the card unfolds the chart (see `PlanChartCard`) and the chart takes the request when it mounts. Charts that belong to a host (the team
 * page) never take one.
 */
import { create } from 'zustand';

export interface PlanChartAsk {
  /** A new number for every request, so asking twice for the same teeth opens the pop-up twice. */
  id: number;
  /** The teeth to select (FDI). */
  teeth: readonly string[];
  /** The row (`data-problem-row`) that asked: the keyboard goes back to its button when the pop-up closes. */
  rowId?: string;
  /** The button was pressed with the keyboard: the pop-up takes the focus. */
  keyboard: boolean;
}

interface State {
  pending: PlanChartAsk | null;
  ask: (teeth: readonly string[], opts?: { rowId?: string; keyboard?: boolean }) => void;
  /** The chart took the request. */
  take: (id: number) => void;
}

let counter = 0;

export const usePlanChartAsk = create<State>((set, get) => ({
  pending: null,
  ask: (teeth, opts = {}) => set({ pending: { id: ++counter, teeth: [...teeth], rowId: opts.rowId, keyboard: !!opts.keyboard } }),
  take: (id) => {
    if (get().pending?.id === id) set({ pending: null });
  },
}));

/** Ask the planning chart of the editor to open its pop-up on these teeth. */
export const askPlanChart = (teeth: readonly string[], opts?: { rowId?: string; keyboard?: boolean }): void => usePlanChartAsk.getState().ask(teeth, opts);

/** Where the keyboard goes back to when the pop-up that was asked for closes: the row's "Choose a treatment" button, else (it is planned now) the tooth badge. */
export function focusAskingRow(rowId: string): boolean {
  const row = [...document.querySelectorAll<HTMLElement>('[data-problem-row]')].find((r) => r.dataset.problemRow === rowId);
  const target = row?.querySelector<HTMLElement>('[data-plan-it]') ?? row?.querySelector<HTMLElement>('[data-problem-teeth]');
  if (!target || !target.isConnected) return false;
  target.focus({ preventScroll: true });
  return document.activeElement === target;
}

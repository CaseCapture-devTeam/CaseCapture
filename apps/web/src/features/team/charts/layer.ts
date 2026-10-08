import type { CaseRecord } from '@/domain/types';
import { decidedOf, readChartLayer } from './read';
import { CHART_LIMITS, CHART_SIDES, CHART_WIDGET, type ChartAnswer, type ChartEditCore, type ChartSide, type PendingBatch } from './types';

/**
 * Writing the chart layer (`_pending` / `_decided`) on a case. Every function takes a case and returns a NEW one (the same object when nothing changed) and
 * touches nothing but those two keys of the one chart. The teeth are never read or written here (that is `approve.ts`, and only on approval), so a waiting
 * batch cannot change what a file, a link or the patient's page says.
 *
 * This file is also what keeps the layer OUT of places that must not see it: `withoutChartLayer` (the "files are old" fingerprint of an export, and a copy of a
 * case) and `keepChartDecisions` (an undo, or a restored saved version, must not bring a batch back that the lead has answered).
 */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `change` edits a copy of the chart's raw data; an empty chart object left behind (nothing but the layer was in it) is removed. */
function editChart(c: CaseRecord, side: ChartSide, change: (raw: Record<string, unknown>) => void): CaseRecord {
  const key = CHART_WIDGET[side];
  const before = c.widgets?.[key];
  const raw: Record<string, unknown> = isObj(before) ? { ...before } : {};
  change(raw);
  const widgets: Record<string, unknown> = { ...(c.widgets ?? {}) };
  if (Object.keys(raw).length) widgets[key] = raw;
  else delete widgets[key];
  return { ...c, widgets };
}

/** Is this chart id waiting in the case (either chart)? */
export const isPending = (c: Pick<CaseRecord, 'widgets'>, chartId: string): boolean => readChartLayer(c.widgets).pending.some((p) => p.chartId === chartId);

/** What the case remembers about an answer to this batch ('a', 'r'), or undefined. */
export const answerOf = (c: Pick<CaseRecord, 'widgets'>, chartId: string): ChartAnswer | undefined => readChartLayer(c.widgets).decided.get(chartId);

/**
 * Put a batch into the waiting layer of its chart. Idempotent by `chartId`: a batch that waits already, or that was answered (`_decided`), changes nothing, and so
 * does the 21st waiting batch (the oldest 20 stay). The record keeps only the batch's own fields.
 */
export function addPending(c: CaseRecord, side: ChartSide, chartId: string, batch: PendingBatch): CaseRecord {
  const layer = readChartLayer(c.widgets);
  if (layer.decided.has(chartId) || layer.pending.some((p) => p.chartId === chartId) || layer.pending.length >= CHART_LIMITS.waiting) return c;
  const { by, at, ops, note, labels, stageId, steps } = batch;
  const record: Record<string, unknown> = { by: { userId: by.userId, name: by.name }, at, ops, ...(note?.length ? { note } : {}), ...(labels ? { labels } : {}), ...(stageId ? { stageId } : {}), ...(steps?.length ? { steps } : {}) };
  return editChart(c, side, (raw) => {
    raw._pending = { ...(isObj(raw._pending) ? raw._pending : {}), [chartId]: record };
  });
}

/** Take a batch out of the waiting layer (both charts; nothing else changes). */
export function removePending(c: CaseRecord, chartId: string): CaseRecord {
  let next = c;
  for (const side of CHART_SIDES) {
    const raw = next.widgets?.[CHART_WIDGET[side]];
    if (!isObj(raw) || !isObj(raw._pending) || !(chartId in raw._pending)) continue;
    next = editChart(next, side, (r) => {
      const { [chartId]: _gone, ...rest } = r._pending as Record<string, unknown>;
      void _gone;
      if (Object.keys(rest).length) r._pending = rest;
      else delete r._pending;
    });
  }
  return next;
}

/** Remember the answer to a batch in its chart (the oldest answers go once there are more than the limit). Idempotent. */
export function recordAnswer(c: CaseRecord, side: ChartSide, chartId: string, answer: ChartAnswer): CaseRecord {
  if (readChartLayer(c.widgets).decided.get(chartId) === answer) return c;
  return editChart(c, side, (raw) => {
    const have = isObj(raw._decided) ? Object.entries(raw._decided).filter(([k]) => k !== chartId) : [];
    const kept = [...have, [chartId, answer] as const].slice(-CHART_LIMITS.decided);
    raw._decided = Object.fromEntries(kept);
  });
}

/** A case's `widgets` WITHOUT the chart layer (what an export fingerprint and a copy of a case read). The same object when there is no layer. */
export function withoutChartLayer<T extends Record<string, unknown> | undefined>(widgets: T): T {
  if (!widgets) return widgets;
  let out: Record<string, unknown> | null = null;
  for (const side of CHART_SIDES) {
    const key = CHART_WIDGET[side];
    const chart = widgets[key];
    if (!isObj(chart) || !('_pending' in chart || '_decided' in chart)) continue;
    const { _pending: _p, _decided: _d, ...rest } = chart;
    void _p;
    void _d;
    out = out ?? { ...widgets };
    if (Object.keys(rest).length) out[key] = rest;
    else delete out[key];
  }
  return (out ?? widgets) as T;
}

/**
 * A case brought back from the undo history or a saved version (`to`) keeps what the case holds NOW (`from`) of the lead's answers: its `_decided` is added to
 * the restored one, and a batch it answered is taken out of the restored `_pending`. (Approving or refusing is not an undoable step of the history: see
 * `mutateCaseQuietly`'s `patchHistory`.) The same object when there is nothing to carry.
 */
export function keepChartDecisions(from: Pick<CaseRecord, 'widgets'> | null | undefined, to: CaseRecord): CaseRecord {
  if (!from?.widgets) return to;
  let next = to;
  for (const side of CHART_SIDES) {
    const key = CHART_WIDGET[side];
    const mine = decidedOf(from.widgets[key]);
    if (!mine.size) continue;
    const merged = new Map<string, ChartAnswer>([...decidedOf(next.widgets?.[key]), ...mine]);
    const restored = next.widgets?.[key];
    const stillWaiting = isObj(restored) && isObj(restored._pending) ? Object.keys(restored._pending).filter((id) => merged.has(id)) : [];
    if (merged.size === decidedOf(restored).size && !stillWaiting.length) continue;
    next = editChart(next, side, (raw) => {
      raw._decided = Object.fromEntries([...merged].slice(-CHART_LIMITS.decided));
      if (isObj(raw._pending)) {
        const rest = Object.fromEntries(Object.entries(raw._pending).filter(([id]) => !merged.has(id)));
        if (Object.keys(rest).length) raw._pending = rest;
        else delete raw._pending;
      }
    });
  }
  return next;
}

/** The core fields of a batch, for writing into `_pending` from a journal entry or a view. */
export const pendingFrom = (by: PendingBatch['by'], at: number, core: ChartEditCore): PendingBatch => ({
  by,
  at,
  ops: core.ops,
  ...(core.note?.length ? { note: core.note } : {}),
  ...(core.labels ? { labels: core.labels } : {}),
  ...(core.stageId ? { stageId: core.stageId } : {}),
  ...(core.steps?.length ? { steps: core.steps } : {}),
});

import { TEAM_STAGE_ID_RE, TOOTH_OPTION_ID_RE, ancestorsOf, parseToothLabels } from '@casecapture/shared';
import { compareFdi, isValidFdi } from '@/features/specialties/widgets/teeth/numbering';
import type { Author } from '../journal';
import { CHART_ID_RE, CHART_LIMITS, CHART_SIDES, CHART_WIDGET, type ChartAnswer, type ChartEditCore, type ChartNote, type ChartOp, type ChartSide, type ChartStep, type PendingBatch } from './types';

/**
 * Reading the chart layer from anywhere. Everything here is TOLERANT and CLAMPING: a chart entry, a `_pending` record and a `_decided` map are untrusted on
 * every device (any member holds the key, and an older or newer app may have written them). What cannot be read is dropped, never thrown. Pure and light
 * (no chart models), so the journal can use it.
 */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const cut = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max).trim() : '');

function readOps(raw: unknown): ChartOp[] {
  const out: ChartOp[] = [];
  if (!Array.isArray(raw)) return out;
  for (const o of raw) {
    if (out.length >= CHART_LIMITS.ops) break;
    if (isObj(o) && isValidFdi(o.fdi) && typeof o.id === 'string' && TOOTH_OPTION_ID_RE.test(o.id) && typeof o.on === 'boolean') out.push({ fdi: o.fdi, id: o.id, on: o.on });
  }
  return out;
}

function readNotes(raw: unknown): ChartNote[] {
  if (!Array.isArray(raw)) return [];
  const byTooth = new Map<string, string>();
  for (const n of raw) {
    if (!isObj(n) || !isValidFdi(n.fdi)) continue;
    const text = cut(n.text, CHART_LIMITS.noteText);
    if (text && (byTooth.has(n.fdi) || byTooth.size < CHART_LIMITS.notes)) byTooth.set(n.fdi, text);
  }
  return [...byTooth].map(([fdi, text]) => ({ fdi, text }));
}

function readSteps(raw: unknown): ChartStep[] {
  if (!Array.isArray(raw)) return [];
  const out: ChartStep[] = [];
  const seen = new Set<string>();
  for (const s of raw) {
    if (out.length >= CHART_LIMITS.steps) break;
    if (!isObj(s) || typeof s.optionId !== 'string' || !TOOTH_OPTION_ID_RE.test(s.optionId) || seen.has(s.optionId)) continue;
    const text = cut(s.text, CHART_LIMITS.stepText);
    const teeth = Array.isArray(s.teeth) ? [...new Set(s.teeth.filter(isValidFdi))].sort(compareFdi).slice(0, CHART_LIMITS.stepTeeth) : [];
    if (!text || !teeth.length) continue;
    seen.add(s.optionId);
    out.push({ optionId: s.optionId, text, teeth });
  }
  return out;
}

/**
 * The content of a batch, read from an object: the ops (1..64 valid ones), the notes, the label snapshot (only for options the ops mention), and on the plan
 * side the stage and the steps for it (steps without a valid stage are dropped). Null when no op is left: such a batch says nothing.
 */
export function readChartCore(raw: Record<string, unknown>, side: ChartSide): ChartEditCore | null {
  const ops = readOps(raw.ops);
  if (!ops.length) return null;
  const note = readNotes(raw.note);
  const needed = new Set(ops.filter((o) => o.on).flatMap((o) => ancestorsOf(o.id)));
  const labels = needed.size ? parseToothLabels(raw.labels, needed) : {};
  const stageId = side === 'plan' && typeof raw.stageId === 'string' && TEAM_STAGE_ID_RE.test(raw.stageId) ? raw.stageId : undefined;
  const steps = stageId ? readSteps(raw.steps) : [];
  return {
    ops,
    ...(note.length ? { note } : {}),
    ...(Object.keys(labels).length ? { labels } : {}),
    ...(stageId ? { stageId } : {}),
    ...(steps.length ? { steps } : {}),
  };
}

export const isChartSide = (v: unknown): v is ChartSide => CHART_SIDES.includes(v as ChartSide);

function readAuthor(raw: unknown): Author | null {
  if (!isObj(raw) || typeof raw.userId !== 'string' || !ID_RE.test(raw.userId)) return null;
  const name = cut(raw.name, 80);
  return name ? { userId: raw.userId, name } : null;
}

/** One record of a `_pending` map, or null. */
function readPending(raw: unknown, side: ChartSide): PendingBatch | null {
  if (!isObj(raw)) return null;
  const by = readAuthor(raw.by);
  const core = readChartCore(raw, side);
  return by && core && isTime(raw.at) ? { by, at: raw.at, ...core } : null;
}

/** A chart's `_pending` map, read: valid records only, oldest first, at most the waiting limit. */
export function pendingOf(chart: unknown, side: ChartSide): Array<{ chartId: string } & PendingBatch> {
  const map = isObj(chart) && isObj(chart._pending) ? chart._pending : {};
  const out: Array<{ chartId: string } & PendingBatch> = [];
  for (const [chartId, v] of Object.entries(map)) {
    if (!CHART_ID_RE.test(chartId)) continue;
    const b = readPending(v, side);
    if (b) out.push({ chartId, ...b });
  }
  return out.sort((a, b) => a.at - b.at || (a.chartId < b.chartId ? -1 : 1)).slice(0, CHART_LIMITS.waiting);
}

/** A chart's `_decided` map, read: `{ [chartId]: 'a' | 'r' }`, at most the remembered limit. */
export function decidedOf(chart: unknown): Map<string, ChartAnswer> {
  const out = new Map<string, ChartAnswer>();
  const map = isObj(chart) && isObj(chart._decided) ? chart._decided : {};
  for (const [chartId, v] of Object.entries(map)) {
    if (out.size >= CHART_LIMITS.decided) break;
    if (CHART_ID_RE.test(chartId) && (v === 'a' || v === 'r')) out.set(chartId, v);
  }
  return out;
}

export interface ChartLayer {
  pending: Array<{ chartId: string; side: ChartSide } & PendingBatch>;
  decided: Map<string, ChartAnswer>;
}

/** Both charts' layers of a case's `widgets`, read. */
export function readChartLayer(widgets: Record<string, unknown> | undefined): ChartLayer {
  const pending: ChartLayer['pending'] = [];
  const decided = new Map<string, ChartAnswer>();
  for (const side of CHART_SIDES) {
    const chart = widgets?.[CHART_WIDGET[side]];
    for (const p of pendingOf(chart, side)) if (!pending.some((x) => x.chartId === p.chartId)) pending.push({ ...p, side });
    for (const [id, a] of decidedOf(chart)) if (!decided.has(id)) decided.set(id, a);
  }
  return { pending, decided };
}

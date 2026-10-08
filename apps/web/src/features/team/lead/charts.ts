import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import type { TeamApi } from '../api';
import type { AnsweredBatch } from '../charts/approve';
import { addPending, removePending, pendingFrom } from '../charts/layer';
import { readChartLayer } from '../charts/read';
import { CHART_LIMITS, type ChartBatch } from '../charts/types';
import { sealJsonText } from '../crypto';
import { makeEntry, teamView, type Author } from '../journal';
import type { RosterView, StampedRow } from '../pull';
import { currentCase, mutateCaseQuietly } from './commit';

/**
 * The lead's device and the colleagues' tooth-chart batches (see `charts/types.ts` for the picture):
 *   - `absorbCharts`: a pass of the engine puts every batch that WAITS into the real case's waiting layer (`widgets.*._pending`; the teeth are untouched), and
 *     brings the case in step with answers it has not applied yet (an answer the lead gave on ANOTHER of his devices);
 *   - `settleChart`: the lead's answer on THIS device (approve / refuse) applied to the real case;
 *   - `backfillChartAnswers`: an answer the case remembers whose decision entry never left the device (the app was closed between the two steps) is sent now.
 * All of it is idempotent by `chartId`: any number of passes, any number of lead devices, in any order, end in the same case.
 */

/** The lead's decision entry for a batch has an id made from the batch, so a second write (the other device, a retry, the backfill) is the same entry, never two. */
export const decisionEntryId = (chartId: string): string => `d${chartId.slice(0, 11)}`;

/** Make `d` (a draft) the record `next` is: removed keys go, the others are copied over. */
function becomes(d: CaseRecord, next: CaseRecord): void {
  if (next === d) return;
  for (const k of Object.keys(d)) if (!(k in next)) delete (d as unknown as Record<string, unknown>)[k];
  Object.assign(d, next);
}

const asBatch = (b: ChartBatch): AnsweredBatch => ({ chartId: b.chartId, side: b.side, ops: b.ops, ...(b.note ? { note: b.note } : {}), ...(b.labels ? { labels: b.labels } : {}), ...(b.stageId ? { stageId: b.stageId } : {}), ...(b.steps ? { steps: b.steps } : {}) });

/**
 * The lead answers a batch on THIS device: approve (the ops go onto the real chart, the plan follow-ups run, the steps go into the colleague's stage) or refuse
 * (taken off; the chart is untouched). One quiet change of the real case that survives an undo of an unrelated edit (`patchHistory`). Returns the case as saved.
 */
export async function settleChart(caseId: string, batch: AnsweredBatch, decision: 'accepted' | 'declined', env: { sp: Pick<Specialty, 'steps'>; now: number }): Promise<CaseRecord | null> {
  // The chart models (and the built-in option tree) are loaded only when an answer is applied.
  const [{ treeFor }, { approveChartBatch, refuseChartBatch }] = await Promise.all([import('@/features/specialties/widgets/teeth/options.store'), import('../charts/approve')]);
  return mutateCaseQuietly(
    caseId,
    (d) => becomes(d, decision === 'accepted' ? approveChartBatch(d, batch, { sp: env.sp, tree: treeFor(d), now: env.now }) : refuseChartBatch(d, batch, env.now)),
    { patchHistory: true },
  );
}

/**
 * One pass over the chart batches, on the lead's real case. Returns whether the case changed. Cheap when there is nothing to do (no chart row in the journal and
 * nothing waiting in the case: no work, no import of the chart code).
 */
export async function absorbCharts(caseId: string, sp: Pick<Specialty, 'steps'>, rows: readonly StampedRow[], roster: RosterView, now: number): Promise<boolean> {
  const c = await currentCase(caseId);
  if (!c) return false;
  const layer = readChartLayer(c.widgets);
  if (!layer.pending.length && !rows.some((r) => r.kind === 'chart')) return false;
  const view = teamView(c, sp, [roster.lead], [...roster.events, ...rows.map((r) => r.entry)], roster.lead.userId);
  const batches = view.chartBatches;
  const known = new Set(batches.map((b) => b.chartId));
  // 1. answered by the lead's decision entry (another of his devices) but not yet in this case: the case catches up.
  //    (Not once the case remembers as many answers as it can keep: from then on a missing key may only mean an old one was let go, and an old batch must never be applied again.)
  const settle = layer.decided.size >= CHART_LIMITS.decided ? [] : batches.filter((b) => b.state !== 'waiting' && !layer.decided.has(b.chartId));
  // 2. waiting in the case but no longer valid (its author lost the permission, or left): taken off, not answered.
  const prune = layer.pending.filter((p) => !known.has(p.chartId) && !layer.decided.has(p.chartId));
  // 3. waiting in the journal and not in the case yet: into the waiting layer.
  const pend = batches.filter((b) => b.state === 'waiting' && b.source === 'journal' && !layer.decided.has(b.chartId) && !layer.pending.some((p) => p.chartId === b.chartId));
  if (!settle.length && !prune.length && !pend.length) return false;
  const [{ treeFor }, { approveChartBatch, refuseChartBatch }] = await Promise.all([import('@/features/specialties/widgets/teeth/options.store'), import('../charts/approve')]);
  await mutateCaseQuietly(
    caseId,
    (d) => {
      let next = d;
      for (const b of settle) next = b.state === 'approved' ? approveChartBatch(next, asBatch(b), { sp, tree: treeFor(d), now }) : refuseChartBatch(next, b, now);
      for (const p of prune) next = removePending(next, p.chartId);
      for (const b of pend.slice(0, CHART_LIMITS.waiting)) next = addPending(next, b.side, b.chartId, pendingFrom(b.by, b.at, b));
      becomes(d, next);
    },
    { patchHistory: true },
  );
  return true;
}

/**
 * Send the decision entry of every answer the case remembers (`_decided`) that has none in the journal yet: the lead's app was closed after it applied his answer
 * and before the entry left. The entry has the batch's own id (`decisionEntryId`), so a retry or the other device's copy is the same entry. Never throws (offline, or
 * the case is gone: the next pass tries again).
 */
export async function backfillChartAnswers(api: Pick<TeamApi, 'appendEntry'>, teamId: string, key: CryptoKey, c: CaseRecord, rows: readonly StampedRow[], lead: Author, now: number): Promise<number> {
  const layer = readChartLayer(c.widgets);
  let sent = 0;
  for (const [chartId, answer] of layer.decided) {
    const written = rows.some((r) => r.kind === 'chart' && r.entry.type === 'chart_edit' && r.entry.chartId === chartId);
    if (!written) continue;
    const answered = rows.some((r) => r.authorId === lead.userId && r.entry.type === 'proposal_decision' && r.entry.proposalId === chartId);
    if (answered) continue;
    try {
      const entry = makeEntry(lead, { type: 'proposal_decision', proposalId: chartId, decision: answer === 'a' ? 'accepted' : 'declined' }, now, decisionEntryId(chartId));
      await api.appendEntry(teamId, { id: entry.id, kind: 'decision', data: await sealJsonText({ ...entry, by: { userId: lead.userId, name: lead.name } }, key) });
      sent++;
    } catch {
      /* the next pass tries again */
    }
  }
  return sent;
}

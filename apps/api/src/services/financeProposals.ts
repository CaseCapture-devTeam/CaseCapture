import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import {
  campaignContentSchema,
  creditsSettingsSchema,
  earliestStart,
  planPatchSchema,
  proposalDirection,
  startProblem,
  trialSettingsSchema,
  type CampaignContent,
  type CreditsSettings,
  type FinanceProposalDto,
  type FinanceProposalsResponse,
  type PlanValue,
  type ProposalApproveInput,
  type ProposalCreateInput,
  type ProposalDirection,
  type ProposalEffect,
  type ProposalKind,
  type ProposalNotice,
  type ProposalNoticePutInput,
  type ProposalReason,
  type ProposalValue,
  type TrialSettings,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import type { Db } from '../db/client.js';
import { guardExists, optimistic, queryRows, RETRY, runAtomic, type BatchItem } from '../db/atomic.js';
import { campaigns, financeProposals, plans } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { patchPlan, toAdminPlanDto } from './adminCatalog.js';
import { updateSettingsGroup, type AlsoInBatch } from './adminSettings.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { invalidateActiveCampaigns } from './campaigns.js';
import { getCreditsSettings, getSettingsGroup } from './consoleSettings.js';

/**
 * THE PRICE CHANGES THE OWNER APPROVES. A proposal is only a record until the owner approves it; nothing here changes a price by itself.
 *
 * LIFE OF ONE: proposed -> (approve) scheduled -> (the day comes) applied -> (undo) undone; a proposed one can be rejected, a scheduled one cancelled.
 *   - A RISE (a higher price, fewer cases, fewer free cases) starts 7 days after the approval at the earliest; a CUT may start at once (see packages/shared financePlan.ts).
 *   - The notice dentists read is an ordinary in-app announcement (`campaigns`, kind 'announcement'): it is created WITH the approval, from that moment until the start, and
 *     ended with the change (applied, cancelled, undone) or when the owner switches it off. It has the owner's words, in both languages.
 *   - APPLYING writes the new values through THE SAME writers the Settings and Plans pages use (`updateSettingsGroup`, `patchPlan`: validated, audited as `settings.update` /
 *     `plan.update`, guarded) and marks the proposal applied IN THE SAME BATCH (`also`), so it is applied exactly once however many runs race (the daily job, the owner opening
 *     Finance). A run that loses the race finds the proposal already applied and does nothing. The settings are read just before, so the values written back by an UNDO are the
 *     ones that were really live when the change started.
 * Every step writes its own audit line in the same batch as the change.
 */

type Row = typeof financeProposals.$inferSelect;
const ISO = (d: Date | null): string | null => (d ? d.toISOString() : null);
const TARGET = (id: string) => ({ type: 'finance_proposal', id });

const notFound = () => new ApiError(404, 'not_found', 'Proposal not found.');
const wrongState = (what: string) => new ApiError(409, 'wrong_state', `This proposal is not ${what}.`);
const noChange = () => new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'after', code: 'no_change' }]);

// ---------------------------------------------------------------- the live values

/** The value of this kind as it is saved right now. A plan that is gone is a 404. */
async function currentValue(db: Db, kind: ProposalKind, planCode?: string): Promise<ProposalValue> {
  if (kind === 'price_per_case') return { pricePerCase: (await getCreditsSettings(db)).pricePerCase };
  if (kind === 'trial_cases') return { cases: ((await getSettingsGroup(db, 'trial')) as TrialSettings).cases };
  const [row] = await db.select().from(plans).where(and(eq(plans.code, planCode ?? ''), isNull(plans.removedAt))).limit(1);
  if (!row) throw new ApiError(404, 'not_found', 'Plan not found.');
  const dto = toAdminPlanDto(row);
  return { code: dto.code, priceMonthly: dto.priceMonthly, priceYearly: dto.priceYearly, casesPerMonth: dto.casesPerMonth };
}

const planCodeOf = (kind: ProposalKind, v: ProposalValue): string | undefined => (kind === 'plan' ? (v as PlanValue).code : undefined);

/** Write `value` through the same writer the console's own pages use (validated again there), together with `also`. */
async function writeValue(deps: Pick<AppDeps, 'db' | 'storage'>, ctx: AuditCtx, kind: ProposalKind, value: ProposalValue, also: AlsoInBatch): Promise<void> {
  const { db } = deps;
  if (kind === 'price_per_case') {
    const credits = await getCreditsSettings(db);
    const next: CreditsSettings = { ...credits, pricePerCase: (value as { pricePerCase: number }).pricePerCase };
    const parsed = creditsSettingsSchema.safeParse(next);
    if (!parsed.success) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'after.pricePerCase', code: 'price_invalid' }]);
    await updateSettingsGroup(deps, ctx, 'credits', parsed.data, also);
    return;
  }
  if (kind === 'trial_cases') {
    const trial = (await getSettingsGroup(db, 'trial')) as TrialSettings;
    const parsed = trialSettingsSchema.safeParse({ ...trial, cases: (value as { cases: number }).cases });
    if (!parsed.success) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'after.cases', code: 'cases_invalid' }]);
    await updateSettingsGroup(deps, ctx, 'trial', parsed.data, also);
    return;
  }
  const v = value as PlanValue;
  const patch = planPatchSchema.safeParse({ priceMonthly: v.priceMonthly, priceYearly: v.priceYearly, casesPerMonth: v.casesPerMonth });
  if (!patch.success) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'after', code: 'plan_invalid' }]);
  await patchPlan(db, ctx, v.code, patch.data, also);
}

// ---------------------------------------------------------------- the notice (an announcement)

function noticeContent(kind: ProposalKind, n: ProposalNotice): CampaignContent {
  const content = {
    display: 'banner' as const,
    titleEn: n.titleEn,
    titleAr: n.titleAr,
    bodyEn: n.bodyEn,
    bodyAr: n.bodyAr,
    ...(kind === 'price_per_case' ? { cta: { kind: 'recharge' as const } } : kind === 'plan' ? { cta: { kind: 'plans' as const } } : {}),
    dismissible: true,
  };
  return campaignContentSchema.parse(content);
}

const campaignName = (kind: ProposalKind): string => (kind === 'price_per_case' ? 'Price notice: price per case' : kind === 'plan' ? 'Price notice: plan' : 'Notice: free start');

/** The statement that ends a notice (status 'ended'); harmless when there is none. */
const endNotice = (db: Db, campaignId: string | null, now: number): BatchItem<'sqlite'>[] =>
  campaignId ? [db.update(campaigns).set({ status: 'ended', updatedAt: new Date(now) }).where(eq(campaigns.id, campaignId))] : [];

// ---------------------------------------------------------------- reading

const effectOf = (raw: unknown): ProposalEffect | null => (raw && typeof raw === 'object' ? (raw as ProposalEffect) : null);

export function toProposalDto(r: Row, now: number): FinanceProposalDto {
  const step = (at: Date | null, by: string | null) => (at ? { at: at.toISOString(), by } : null);
  const direction = r.direction as ProposalDirection;
  const startsAt = r.startsAt ? r.startsAt.getTime() : null;
  return {
    id: r.id,
    kind: r.kind as ProposalKind,
    status: r.status as FinanceProposalDto['status'],
    direction,
    before: r.beforeJson as ProposalValue,
    after: r.afterJson as ProposalValue,
    reason: (r.reasonJson as ProposalReason | null) ?? null,
    effect: effectOf(r.effectJson),
    startsAt: ISO(r.startsAt),
    noticeOn: r.noticeOn,
    notice: (r.noticeJson as ProposalNotice | null) ?? null,
    noticeShowing: r.status === 'scheduled' && r.noticeOn && r.noticeCampaignId !== null && startsAt !== null && startsAt > now,
    proposed: { at: r.proposedAt.toISOString(), by: r.proposedBy },
    decided: step(r.decidedAt, r.decidedBy),
    cancelled: step(r.cancelledAt, r.cancelledBy),
    applied: r.appliedAt ? { at: r.appliedAt.toISOString(), by: r.appliedBy, via: r.appliedVia === 'job' || r.appliedVia === 'console' ? r.appliedVia : null } : null,
    undone: step(r.undoneAt, r.undoneBy),
    earliestStart: new Date(earliestStart(direction, now)).toISOString(),
  };
}

async function findRow(db: Db, id: string): Promise<Row> {
  const [row] = await db.select().from(financeProposals).where(eq(financeProposals.id, id)).limit(1);
  if (!row) throw notFound();
  return row;
}

export async function getProposal(db: Db, id: string, now: number): Promise<FinanceProposalDto> {
  return toProposalDto(await findRow(db, id), now);
}

/** The newest proposals first (at most 60). Not the place that applies anything: see {@link listProposals}. */
async function readRows(db: Db): Promise<Row[]> {
  return db.select().from(financeProposals).orderBy(desc(financeProposals.proposedAt), asc(financeProposals.id)).limit(60);
}

/**
 * The list the Approvals panel shows. When the owner opens Finance AFTER a scheduled change's day, this is where it starts (the daily job is the other place): the due ones
 * are applied first, then the list is read again. Without anything due this is ONE database call.
 */
export async function listProposals(deps: Pick<AppDeps, 'db' | 'storage' | 'cache'>, actorId: string | null, now: number): Promise<FinanceProposalsResponse> {
  let rows = await readRows(deps.db);
  const due = rows.filter((r) => r.status === 'scheduled' && r.startsAt !== null && r.startsAt.getTime() <= now);
  let appliedNow = 0;
  for (const r of due) {
    try {
      if (await applyProposal(deps, { actorId, now, via: 'console' }, r.id)) appliedNow += 1;
    } catch (err) {
      console.error('[finance] could not start a scheduled change:', err instanceof Error ? err.name : 'unknown error');
    }
  }
  if (due.length > 0) rows = await readRows(deps.db);
  return { proposals: rows.map((r) => toProposalDto(r, now)), appliedNow };
}

// ---------------------------------------------------------------- create / reject

/** The same target already has an open proposal (proposed or scheduled): the owner decides that one first. */
async function openOnSameTarget(db: Db, kind: ProposalKind, planCode: string | undefined): Promise<boolean> {
  const rows = await queryRows<{ after_json: string }>(db, sql`select after_json from finance_proposals where kind = ${kind} and status in ('proposed', 'scheduled')`);
  if (kind !== 'plan') return rows.length > 0;
  return rows.some((r) => {
    try {
      return (JSON.parse(r.after_json) as { code?: string }).code === planCode;
    } catch {
      return false;
    }
  });
}

export async function createProposal(db: Db, ctx: AuditCtx, input: ProposalCreateInput): Promise<FinanceProposalDto> {
  const planCode = planCodeOf(input.kind, input.after);
  const before = await currentValue(db, input.kind, planCode);
  const direction = proposalDirection(input.kind, before, input.after);
  if (direction === null) throw noChange();
  if (await openOnSameTarget(db, input.kind, planCode)) throw new ApiError(409, 'proposal_open', 'There is already a proposal waiting for this. Decide that one first.');
  const id = randomUUID();
  const ok = await runAtomic(db, [
    db.insert(financeProposals).values({
      id,
      kind: input.kind,
      status: 'proposed',
      direction,
      beforeJson: before,
      afterJson: input.after,
      reasonJson: input.reason,
      effectJson: input.effect,
      noticeOn: false,
      proposedBy: ctx.actorId,
      proposedAt: new Date(ctx.now),
      createdAt: new Date(ctx.now),
      updatedAt: new Date(ctx.now),
    }),
    auditStmt(db, ctx, 'finance.proposal.create', TARGET(id), before, input.after, { kind: input.kind, direction }),
  ]);
  if (!ok) throw new ApiError(409, 'concurrent_update', 'The data was changed at the same moment. Please try again.');
  return getProposal(db, id, ctx.now);
}

export async function rejectProposal(db: Db, ctx: AuditCtx, id: string): Promise<FinanceProposalDto> {
  return optimistic(async () => {
    const row = await findRow(db, id);
    if (row.status !== 'proposed') throw wrongState('waiting for a decision');
    const ok = await runAtomic(db, [
      guardExists(db, sql`select 1 from finance_proposals where id = ${id} and status = 'proposed' and updated_at = ${row.updatedAt.getTime()}`),
      db.update(financeProposals).set({ status: 'rejected', decidedBy: ctx.actorId, decidedAt: new Date(ctx.now), updatedAt: new Date(ctx.now) }).where(eq(financeProposals.id, id)),
      auditStmt(db, ctx, 'finance.proposal.reject', TARGET(id), { status: 'proposed' }, { status: 'rejected' }, { kind: row.kind }),
    ]);
    return ok ? getProposal(db, id, ctx.now) : RETRY;
  });
}

// ---------------------------------------------------------------- approve

const startError = (code: string) => new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'startsAt', code }]);

export async function approveProposal(deps: Pick<AppDeps, 'db' | 'storage' | 'cache'>, ctx: AuditCtx, id: string, input: ProposalApproveInput): Promise<FinanceProposalDto> {
  const { db } = deps;
  const result = await optimistic(async () => {
    const row = await findRow(db, id);
    if (row.status !== 'proposed') throw wrongState('waiting for a decision');
    const kind = row.kind as ProposalKind;
    const after = row.afterJson as ProposalValue;
    // The values are read again: the owner may have changed the price by hand since the proposal was made. The rules follow what is true NOW.
    const before = await currentValue(db, kind, planCodeOf(kind, after));
    const direction = proposalDirection(kind, before, after);
    if (direction === null) throw noChange();
    const startsAt = input.startsAt === null ? earliestStart(direction, ctx.now) : Date.parse(input.startsAt);
    const problem = startProblem(direction, startsAt, ctx.now);
    if (problem) throw startError(problem === 'too_early' ? 'start_too_early' : 'start_too_late');
    // A notice is for a change that starts later; a change that starts at once has nothing to announce in advance.
    const noticeOn = input.noticeOn && input.notice !== null && startsAt > ctx.now;
    const campaignId = noticeOn ? randomUUID() : null;
    const items: BatchItem<'sqlite'>[] = [guardExists(db, sql`select 1 from finance_proposals where id = ${id} and status = 'proposed' and updated_at = ${row.updatedAt.getTime()}`)];
    if (campaignId && input.notice) {
      items.push(
        db.insert(campaigns).values({
          id: campaignId,
          kind: 'announcement',
          name: campaignName(kind),
          status: 'active',
          segmentId: null,
          content: noticeContent(kind, input.notice),
          giftCredits: 0,
          maxRecipients: null,
          startsAt: new Date(ctx.now),
          endsAt: new Date(startsAt),
          createdBy: ctx.actorId,
          createdAt: new Date(ctx.now),
          updatedAt: new Date(ctx.now),
        }),
      );
    }
    items.push(
      db
        .update(financeProposals)
        .set({
          status: 'scheduled',
          direction,
          beforeJson: before,
          startsAt: new Date(startsAt),
          noticeOn,
          noticeJson: input.notice,
          noticeCampaignId: campaignId,
          decidedBy: ctx.actorId,
          decidedAt: new Date(ctx.now),
          updatedAt: new Date(ctx.now),
        })
        .where(eq(financeProposals.id, id)),
      auditStmt(db, ctx, 'finance.proposal.approve', TARGET(id), before, after, { kind, direction, startsAt: new Date(startsAt).toISOString(), noticeOn }),
    );
    const ok = await runAtomic(db, items);
    return ok ? { startsAt } : RETRY;
  });
  if (deps.cache) await invalidateActiveCampaigns(deps.cache);
  // A change that starts now (a cut) is made now, through the same path as every other start.
  if (result.startsAt <= ctx.now + 1) await applyProposal(deps, { actorId: ctx.actorId, now: ctx.now, via: 'console' }, id);
  return getProposal(db, id, ctx.now);
}

// ---------------------------------------------------------------- the notice of a scheduled change

/** The owner decides what dentists read while the change is waiting: new words, or no notice at all. */
export async function putProposalNotice(deps: Pick<AppDeps, 'db' | 'cache'>, ctx: AuditCtx, id: string, input: ProposalNoticePutInput): Promise<FinanceProposalDto> {
  const { db } = deps;
  await optimistic(async () => {
    const row = await findRow(db, id);
    if (row.status !== 'scheduled' || !row.startsAt) throw wrongState('waiting to start');
    const startsAt = row.startsAt.getTime();
    if (startsAt <= ctx.now) throw wrongState('waiting to start');
    const kind = row.kind as ProposalKind;
    const items: BatchItem<'sqlite'>[] = [guardExists(db, sql`select 1 from finance_proposals where id = ${id} and status = 'scheduled' and updated_at = ${row.updatedAt.getTime()}`)];
    let campaignId = row.noticeCampaignId;
    if (input.noticeOn && input.notice) {
      const content = noticeContent(kind, input.notice);
      if (campaignId) {
        items.push(db.update(campaigns).set({ content, status: 'active', endsAt: new Date(startsAt), updatedAt: new Date(ctx.now) }).where(eq(campaigns.id, campaignId)));
      } else {
        campaignId = randomUUID();
        items.push(
          db.insert(campaigns).values({
            id: campaignId,
            kind: 'announcement',
            name: campaignName(kind),
            status: 'active',
            segmentId: null,
            content,
            giftCredits: 0,
            maxRecipients: null,
            startsAt: new Date(ctx.now),
            endsAt: new Date(startsAt),
            createdBy: ctx.actorId,
            createdAt: new Date(ctx.now),
            updatedAt: new Date(ctx.now),
          }),
        );
      }
    } else {
      items.push(...endNotice(db, campaignId, ctx.now));
    }
    items.push(
      db
        .update(financeProposals)
        .set({ noticeOn: input.noticeOn && input.notice !== null, noticeJson: input.notice ?? row.noticeJson, noticeCampaignId: campaignId, updatedAt: new Date(ctx.now) })
        .where(eq(financeProposals.id, id)),
      auditStmt(db, ctx, 'finance.proposal.notice', TARGET(id), { noticeOn: row.noticeOn, notice: row.noticeJson }, { noticeOn: input.noticeOn, notice: input.notice }, { kind }),
    );
    return (await runAtomic(db, items)) ? true : RETRY;
  });
  if (deps.cache) await invalidateActiveCampaigns(deps.cache);
  return getProposal(db, id, ctx.now);
}

// ---------------------------------------------------------------- cancel

export async function cancelProposal(deps: Pick<AppDeps, 'db' | 'cache'>, ctx: AuditCtx, id: string): Promise<FinanceProposalDto> {
  const { db } = deps;
  await optimistic(async () => {
    const row = await findRow(db, id);
    if (row.status !== 'scheduled') throw wrongState('waiting to start');
    const ok = await runAtomic(db, [
      guardExists(db, sql`select 1 from finance_proposals where id = ${id} and status = 'scheduled' and updated_at = ${row.updatedAt.getTime()}`),
      ...endNotice(db, row.noticeCampaignId, ctx.now),
      db.update(financeProposals).set({ status: 'cancelled', cancelledBy: ctx.actorId, cancelledAt: new Date(ctx.now), updatedAt: new Date(ctx.now) }).where(eq(financeProposals.id, id)),
      auditStmt(db, ctx, 'finance.proposal.cancel', TARGET(id), { status: 'scheduled' }, { status: 'cancelled' }, { kind: row.kind }),
    ]);
    return ok ? true : RETRY;
  });
  if (deps.cache) await invalidateActiveCampaigns(deps.cache);
  return getProposal(db, id, ctx.now);
}

// ---------------------------------------------------------------- apply (the day has come)

export interface ApplyWho {
  /** The staff account that opened Finance (null: the daily job). */
  actorId: string | null;
  now: number;
  via: 'job' | 'console';
}

/**
 * Start one scheduled change. Returns true when THIS call made it, false when it was not due, not scheduled any more or another run made it first (idempotent).
 * The write and the "applied" mark are one batch (see the top of the file). A plan that no longer exists cancels the proposal (with its own audit line) instead of failing for ever.
 */
export async function applyProposal(deps: Pick<AppDeps, 'db' | 'storage' | 'cache'>, who: ApplyWho, id: string): Promise<boolean> {
  const { db } = deps;
  const row = await findRow(db, id);
  if (row.status !== 'scheduled' || !row.startsAt || row.startsAt.getTime() > who.now) return false;
  const kind = row.kind as ProposalKind;
  const after = row.afterJson as ProposalValue;
  const ctx: AuditCtx = { actorId: who.actorId, now: who.now };
  let live: ProposalValue;
  try {
    live = await currentValue(db, kind, planCodeOf(kind, after));
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      await runAtomic(db, [
        guardExists(db, sql`select 1 from finance_proposals where id = ${id} and status = 'scheduled'`),
        ...endNotice(db, row.noticeCampaignId, who.now),
        db.update(financeProposals).set({ status: 'cancelled', cancelledBy: who.actorId, cancelledAt: new Date(who.now), updatedAt: new Date(who.now) }).where(eq(financeProposals.id, id)),
        auditStmt(db, ctx, 'finance.proposal.cancel', TARGET(id), { status: 'scheduled' }, { status: 'cancelled' }, { kind, reason: 'plan_missing' }),
      ]);
      return false;
    }
    throw err;
  }
  const also: AlsoInBatch = {
    guards: [guardExists(db, sql`select 1 from finance_proposals where id = ${id} and status = 'scheduled'`)],
    items: [
      ...endNotice(db, row.noticeCampaignId, who.now),
      db
        .update(financeProposals)
        .set({ status: 'applied', beforeJson: live, appliedBy: who.actorId, appliedAt: new Date(who.now), appliedVia: who.via, updatedAt: new Date(who.now) })
        .where(and(eq(financeProposals.id, id), eq(financeProposals.status, 'scheduled'))),
      auditStmt(db, ctx, 'finance.proposal.apply', TARGET(id), live, after, { kind, via: who.via }),
    ],
  };
  try {
    await writeValue(deps, ctx, kind, after, also);
  } catch (err) {
    // Another run made it first (the guard kept tripping): that is a success for the proposal, not an error.
    if (err instanceof ApiError && err.code === 'concurrent_update') {
      const again = await findRow(db, id);
      if (again.status === 'applied') return false;
    }
    throw err;
  }
  if (deps.cache) await invalidateActiveCampaigns(deps.cache);
  return true;
}

/** The daily job's step: start every scheduled change whose day has come. Returns how many it started. Never throws for one bad proposal. */
export async function applyDueProposals(
  deps: Pick<AppDeps, 'db' | 'storage' | 'cache'>,
  now: number,
  who: { actorId: string | null; via: 'job' | 'console' } = { actorId: null, via: 'job' },
): Promise<{ due: number; applied: number }> {
  const due = await queryRows<{ id: string }>(deps.db, sql`select id from finance_proposals where status = 'scheduled' and starts_at <= ${now} order by starts_at, id limit 20`);
  let applied = 0;
  for (const r of due) {
    try {
      if (await applyProposal(deps, { actorId: who.actorId, now, via: who.via }, r.id)) applied += 1;
    } catch (err) {
      console.error('[finance] could not start a scheduled change:', err instanceof Error ? err.name : 'unknown error');
    }
  }
  return { due: due.length, applied };
}

// ---------------------------------------------------------------- undo

/** Put the values back that were live when the change started, through the same writers, as its own audited step. */
export async function undoProposal(deps: Pick<AppDeps, 'db' | 'storage' | 'cache'>, ctx: AuditCtx, id: string): Promise<FinanceProposalDto> {
  const { db } = deps;
  const row = await findRow(db, id);
  if (row.status !== 'applied') throw wrongState('applied');
  const kind = row.kind as ProposalKind;
  const before = row.beforeJson as ProposalValue;
  const current = await currentValue(db, kind, planCodeOf(kind, before));
  const also: AlsoInBatch = {
    guards: [guardExists(db, sql`select 1 from finance_proposals where id = ${id} and status = 'applied'`)],
    items: [
      db.update(financeProposals).set({ status: 'undone', undoneBy: ctx.actorId, undoneAt: new Date(ctx.now), updatedAt: new Date(ctx.now) }).where(and(eq(financeProposals.id, id), eq(financeProposals.status, 'applied'))),
      auditStmt(db, ctx, 'finance.proposal.undo', TARGET(id), current, before, { kind }),
    ],
  };
  try {
    await writeValue(deps, ctx, kind, before, also);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'concurrent_update' && (await findRow(db, id)).status === 'undone') return getProposal(db, id, ctx.now);
    throw err;
  }
  return getProposal(db, id, ctx.now);
}

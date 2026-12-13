import { eq } from 'drizzle-orm';
import type { AdminPaymentRequestDto } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { runAtomic } from '../db/atomic.js';
import { paymentRequests } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { loadRequestJoin, stillPending, toAdminPaymentRequestDto, type BillingDeps } from './billing.js';
import { decideAuto, getPaymentsAuto, jsonOf, loadAutoFacts, parsePaymentsAuto, readOf, receivingFor, type AutoFactsQuery } from './rechargeAuto.js';
import { logRowStmt, readScreenshot, resolveReader } from './receiptReads.js';

export interface RereadResult {
  request: AdminPaymentRequestDto;
  /** false = the reader gave no usable answer this time; the request was left exactly as it was. */
  ok: boolean;
  /** Why not (a reader failure code). */
  reason?: string;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The owner asks the AI to read the STORED picture of a pending request again. A new answer replaces `read_json`, `ai_json` and `auto_json` (and the placeholder
 * transaction id, if the first read had found none) in ONE batch that only runs while the request is still pending, together with one `receipt_reads` row and an
 * audit row `payment.reread`. It never approves anything by itself: the owner sees the new answer and decides. The hourly and daily limits do not apply (the owner
 * asked); a reader that is off or not set up is a 409, and a reader that fails leaves the request untouched (only the log and audit rows are written).
 */
export async function rereadRequest(deps: BillingDeps & Pick<AppDeps, 'receiptReader' | 'receiptReaders'>, ctx: AuditCtx, requestId: string): Promise<RereadResult> {
  const { db, storage, now } = deps;
  const join = await loadRequestJoin(db, requestId);
  if (!join) throw new ApiError(404, 'not_found', 'Payment request not found.');
  const req = join.r;
  if (req.status !== 'pending') throw new ApiError(409, 'request_not_pending', 'This request has already been decided.');

  const settings = await getPaymentsAuto(db);
  const reader = await resolveReader(deps, settings.reader);
  if (!reader) throw new ApiError(409, 'reader_unavailable', 'The AI reader is switched off or not set up.');
  const bytes = await storage.get(join.file.storageKey);
  if (!bytes) throw new ApiError(409, 'receipt_missing', 'The stored picture could not be found.');

  const sha256 = req.imageHash ?? join.file.sha256;
  const attempt = await readScreenshot({ reader, settings, gate: null, bytes, mime: join.file.mime, sha256, now });
  const at = now();
  const stamp = { ...ctx, now: at };

  if (!attempt.ok) {
    await runAtomic(db, [
      logRowStmt(db, attempt, { userId: req.userId, requestId, source: 'reread' }),
      auditStmt(db, stamp, 'payment.reread', { type: 'payment_request', id: requestId }, undefined, undefined, { ok: false, reason: attempt.ai.reason ?? null, provider: attempt.ai.provider, ms: attempt.ai.ms }),
    ]);
    return { request: toAdminPaymentRequestDto((await loadRequestJoin(db, requestId))!), ok: false, ...(attempt.ai.reason ? { reason: attempt.ai.reason } : {}) };
  }

  // What the dentist typed (if anything): the stored id, unless it is our placeholder or just the id the first read found.
  const before = readOf(req.readJson);
  const typedRef = req.transactionRef.startsWith('UNREAD-') || (before?.ref !== undefined && same(before.ref, req.transactionRef)) ? null : req.transactionRef;
  const query: AutoFactsQuery = {
    userId: req.userId,
    refs: [typedRef, attempt.read.ref].filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim()),
    hashes: [sha256],
    now: at,
    excludeId: requestId,
  };
  const facts = await loadAutoFacts(db, query);
  const decision = decideAuto({
    settings: parsePaymentsAuto(jsonOf(facts.settingsText)),
    method: req.method as 'instapay' | 'vodafone_cash',
    amount: req.amount,
    referenceCode: req.referenceCode,
    senderPhone: req.senderPhone,
    accountPhone: join.user.phone,
    typedRef,
    read: attempt.read,
    receiving: receivingFor(jsonOf(facts.instructionsText), req.method as 'instapay' | 'vodafone_cash'),
    facts,
    now: at,
  });

  const replacesPlaceholder = req.transactionRef.startsWith('UNREAD-') && attempt.read.ref !== undefined;
  const done = await runAtomic(db, [
    stillPending(db, requestId),
    db
      .update(paymentRequests)
      .set({ readJson: attempt.read, aiJson: attempt.ai, autoJson: decision, ...(replacesPlaceholder ? { transactionRef: attempt.read.ref! } : {}), updatedAt: new Date(at) })
      .where(eq(paymentRequests.id, requestId)),
    logRowStmt(db, attempt, { userId: req.userId, requestId, source: 'reread' }),
    auditStmt(db, stamp, 'payment.reread', { type: 'payment_request', id: requestId }, { read: before ?? null }, { read: attempt.read }, { ok: true, provider: attempt.ai.provider, model: attempt.ai.model ?? null, ms: attempt.ai.ms, outcome: decision.outcome }),
  ]);
  if (!done) throw new ApiError(409, 'request_not_pending', 'This request has already been decided.');
  return { request: toAdminPaymentRequestDto((await loadRequestJoin(db, requestId))!), ok: true };
}

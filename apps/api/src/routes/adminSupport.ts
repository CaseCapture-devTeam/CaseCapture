import { Hono } from 'hono';
import { z } from 'zod';
import { SUPPORT_STATUSES, supportSendSchema, supportStatusSchema } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { capsOf, scrubSupportUser } from '../lib/staffView.js';
import { parseJsonBody } from '../lib/validate.js';
import { auditCtx } from '../services/audit.js';
import { adminSupportSummary, getAttachmentForStaff, getThreadForStaff, listThreads, purgeExpiredAttachments, setThreadStatus, staffReply } from '../services/support.js';
import { sendError } from '../lib/errors.js';
import { imageResponse } from './support.js';
import { parseQuery, uuidParam } from './adminHelpers.js';

const listQuerySchema = z.object({
  status: z.enum(SUPPORT_STATUSES).optional(),
  unread: z.enum(['0', '1']).optional(),
  needsHuman: z.enum(['0', '1']).optional(),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
const threadQuerySchema = z.object({ after: z.coerce.number().int().min(0).optional(), markRead: z.enum(['0', '1']).optional() });

/** The owner console's support inbox. Everything needs `support.reply`. Only resolve / reopen are audited (not every message). */
export function createAdminSupportRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now, storage } = deps;
  const perm = requirePermission(deps.config, db, 'support.reply');
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());

  app.get('/admin/support/summary', perm, async (c) => c.json(await adminSupportSummary(db)));

  app.get('/admin/support/threads', perm, async (c) => {
    const q = parseQuery(c, listQuerySchema);
    await purgeExpiredAttachments(deps).catch(() => undefined);
    const caps = capsOf(getStaff(c).permissions);
    const list = await listThreads(db, { status: q.status, unread: q.unread === '1', needsHuman: q.needsHuman === '1', q: q.q, nameOnly: !caps.contact, cursor: q.cursor, limit: q.limit }, now());
    // A role without `users.contact` / `users.billing` (the Developer) sees the dentist's name and the conversation, not the phone, the e-mail or the plan.
    return c.json({ ...list, items: list.items.map((i) => ({ ...i, user: scrubSupportUser(i.user, caps) })) });
  });

  app.get('/admin/support/threads/:id', perm, async (c) => {
    const id = uuidParam(c, 'id', 'Conversation');
    const q = parseQuery(c, threadQuerySchema);
    // Opening a conversation marks it read (markRead=0 lets the page poll without clearing the unread count while nobody looks).
    const answer = await getThreadForStaff(db, id, { after: q.after, markRead: q.markRead !== '0' }, now());
    return c.json({ ...answer, thread: { ...answer.thread, user: scrubSupportUser(answer.thread.user, capsOf(getStaff(c).permissions)) } });
  });

  app.get('/admin/support/attachments/:id', perm, async (c) => {
    const file = await getAttachmentForStaff({ db, storage }, uuidParam(c, 'id', 'Picture'));
    if (!file) return sendError(c, 404, 'not_found', 'Picture not found.');
    return imageResponse(file);
  });

  app.post('/admin/support/threads/:id/messages', perm, async (c) => {
    const id = uuidParam(c, 'id', 'Conversation');
    const input = await parseJsonBody(c, supportSendSchema);
    return c.json({ messages: await staffReply(db, getStaff(c).userId, id, { body: input.body, clientId: input.clientId }, now()) });
  });

  app.post('/admin/support/threads/:id/status', perm, async (c) => {
    const id = uuidParam(c, 'id', 'Conversation');
    const { status } = await parseJsonBody(c, supportStatusSchema);
    return c.json({ thread: await setThreadStatus(db, ctxOf(c), id, status) });
  });

  return app;
}

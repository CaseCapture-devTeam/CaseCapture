import { Hono } from 'hono';
import { every } from 'hono/combine';
import type { MiddlewareHandler } from 'hono';
import { ISSUE_SIGNATURE_RE, issuePatchSchema, issuesDrillQuerySchema, issuesExportQuerySchema, issuesListQuerySchema, issuesOverviewQuerySchema } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { csvResponse, toCsv } from '../lib/csv.js';
import { ApiError, sendError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { audit, auditCtx } from '../services/audit.js';
import { exportIssueReports, getIssue, listIssues, patchIssue } from '../services/issues.js';
import { getIssuesDrill, getIssuesOverview } from '../services/issuesOverview.js';
import { parseQuery } from './adminHelpers.js';

const CSV_MAX_ROWS = 5000;

/**
 * The Owner Console "Issues" tab: the grouped list, the overview analysis, a group's drawer, the owner's status / note, and a CSV. OWNER AND MANAGER ONLY (the role is read from the
 * database on every request, like Marketing and Finance are owner-only): no new permission is added to the roles editor.
 */
export function createAdminIssueRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now, config } = deps;
  const guardRole: MiddlewareHandler = every(requirePermission(config, db), async (c, next) => {
    const role = getStaff(c).role;
    if (role !== 'owner' && role !== 'manager') return sendError(c, 403, 'forbidden', 'Only the owner and managers can open Issues.');
    await next();
  });
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());
  const signatureOf = (raw: string | undefined): string => {
    if (!raw || !ISSUE_SIGNATURE_RE.test(raw)) throw new ApiError(404, 'not_found', 'Issue not found.');
    return raw;
  };

  app.get('/admin/issues', guardRole, async (c) => c.json(await listIssues(db, parseQuery(c, issuesListQuerySchema), now())));

  app.get('/admin/issues/overview', guardRole, async (c) => c.json(await getIssuesOverview(db, now(), parseQuery(c, issuesOverviewQuerySchema).days)));

  app.get('/admin/issues/drill', guardRole, async (c) => {
    const q = parseQuery(c, issuesDrillQuerySchema);
    return c.json(await getIssuesDrill(db, now(), q.dim, q.value, q.days));
  });

  app.get('/admin/issues/export', guardRole, async (c) => {
    const { days } = parseQuery(c, issuesExportQuerySchema);
    const rows = await exportIssueReports(db, now(), days, CSV_MAX_ROWS);
    await audit(db, ctxOf(c), 'export.issues', { type: 'export', id: 'issues' }, null, null, { rows: rows.length, days });
    const headers = ['id', 'createdAt', 'kind', 'signature', 'build', 'dentistId', 'dentist', 'formFactor', 'os', 'browser', 'installed', 'country', 'region', 'asn', 'provider', 'colo', 'http', 'netType', 'note'];
    const body = rows.map((r) => [r.id, new Date(r.createdAt).toISOString(), r.kind, r.signature, r.build, r.dentist?.id, r.dentist?.name, r.formFactor, r.os, r.browser, r.installed, r.country, r.region, r.asn, r.asOrg, r.colo, r.http, r.netType, r.note]);
    return csvResponse(c, 'issue-reports.csv', toCsv(headers, body));
  });

  app.get('/admin/issues/:signature', guardRole, async (c) => c.json(await getIssue(db, signatureOf(c.req.param('signature')))));

  app.patch('/admin/issues/:signature', guardRole, async (c) => {
    const signature = signatureOf(c.req.param('signature'));
    const patch = await parseJsonBody(c, issuePatchSchema);
    const build = config.BUILD_ID && config.BUILD_ID !== 'dev' ? config.BUILD_ID : null;
    return c.json({ group: await patchIssue(db, ctxOf(c), signature, patch, build) });
  });

  return app;
}

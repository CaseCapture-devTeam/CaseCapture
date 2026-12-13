import { sql } from 'drizzle-orm';
import type { AdminUserTechnicalDto } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { queryRows } from '../db/atomic.js';
import { getUsageDentist } from './adminUsage.js';

const iso = (ms: unknown): string => new Date(Number(ms)).toISOString();
const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** A device id (made on the device) shortened so it is enough to tell devices apart and nothing more. */
const shortId = (id: string): string => id.slice(0, 6);

/** The technical view of one dentist (see AdminUserTechnicalDto). Returns null when the dentist does not exist. */
export async function getUserTechnical(db: Db, userId: string, now: number, opts: { withReports: boolean }): Promise<AdminUserTechnicalDto | null> {
  const [user] = await queryRows<{ last_login_at: unknown }>(db, sql`select last_login_at from users where id = ${userId}`);
  if (!user) return null;
  const events = await queryRows<{ device_id: string; last_at: unknown; n: unknown }>(
    db,
    sql`select device_id, max(occurred_at) as last_at, count(*) as n from usage_events where user_id = ${userId} group by device_id order by last_at desc limit 10`,
  );
  const reported = await queryRows<{ device_id: string; build: unknown; form_factor: unknown; os: unknown; browser: unknown; installed: unknown; last_at: unknown }>(
    db,
    sql`select r.device_id, r.build, r.form_factor, r.os, r.browser, r.installed, r.created_at as last_at from issue_reports r
      where r.user_id = ${userId} and r.created_at = (select max(x.created_at) from issue_reports x where x.user_id = r.user_id and x.device_id = r.device_id)
      group by r.device_id order by last_at desc limit 10`,
  );
  const reports = opts.withReports
    ? await queryRows<{ id: string; created_at: unknown; kind: string; signature: string; build: unknown; form_factor: string; os: unknown; browser: unknown; note: unknown }>(
        db,
        sql`select id, created_at, kind, signature, build, form_factor, os, browser, note from issue_reports where user_id = ${userId} order by created_at desc limit 20`,
      )
    : [];
  const [sessions] = await queryRows<{ n: unknown }>(db, sql`select count(*) as n from sessions where user_id = ${userId} and revoked_at is null and expires_at > ${now}`);
  const usage = await getUsageDentist(db, now, 7, userId);

  const byDevice = new Map<string, AdminUserTechnicalDto['devices'][number]>();
  for (const e of events) {
    byDevice.set(e.device_id, { deviceId: shortId(e.device_id), lastSeenAt: iso(e.last_at), events: Number(e.n), build: null, formFactor: null, os: null, browser: null, installed: null });
  }
  for (const r of reported) {
    const base = byDevice.get(r.device_id) ?? { deviceId: shortId(r.device_id), lastSeenAt: iso(r.last_at), events: 0, build: null, formFactor: null, os: null, browser: null, installed: null };
    byDevice.set(r.device_id, {
      ...base,
      build: text(r.build),
      formFactor: text(r.form_factor),
      os: text(r.os),
      browser: text(r.browser),
      installed: r.installed === null || r.installed === undefined ? null : Number(r.installed) === 1,
    });
  }
  const devices = [...byDevice.values()].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt)).slice(0, 10);

  const total = { requests: 0, rowsRead: 0, rowsWritten: 0, cpuMs: 0 };
  let lastDay: string | null = null;
  for (const row of usage?.rows ?? []) {
    total.requests += row.counters.requests;
    total.rowsRead += row.counters.rowsRead;
    total.rowsWritten += row.counters.rowsWritten;
    total.cpuMs += row.counters.cpuMs;
    if (!lastDay || row.day > lastDay) lastDay = row.day;
  }
  return {
    devices,
    reports: reports.map((r) => ({ id: r.id, createdAt: iso(r.created_at), kind: r.kind, signature: r.signature, build: text(r.build), formFactor: r.form_factor, os: text(r.os), browser: text(r.browser), note: r.note ? String(r.note).slice(0, 400) : null })),
    sync: { days: 7, ...total, lastDay, lastLoginAt: user.last_login_at ? iso(user.last_login_at) : null, activeSessions: Number(sessions?.n ?? 0) },
  };
}

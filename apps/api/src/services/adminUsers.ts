import { desc, eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type {
  AdminCaseDto,
  AdminNoteDto,
  AdminSessionDto,
  AdminSubscriptionDto,
  AdminUserDetailResponse,
  AdminUserProfileDto,
  AdminUserRowDto,
  AdminUsersResponse,
  BillingCycle,
  ClinicType,
  Governorate,
  Role,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { queryRows } from '../db/atomic.js';
import { isoOrNull, likeCi, likePattern, num } from '../db/sql.js';
import { adminNotes, caseFingerprints, staffRoleMarks, users } from '../db/schema.js';
import { decodeOffsetCursor, encodeOffsetCursor } from '../lib/cursor.js';
import { allowanceWindow } from '../lib/period.js';
import { getEntitlement } from './entitlement.js';
import { getAdminReferralInfo } from './referrals.js';
import { getUsage } from './usage.js';
import { getAppSettings } from './settings.js';
import { getCurrentSubscription, getQueuedSubscriptions, getSubscriptionHistory, toSubscriptionDto, type SubscriptionWithPlan } from './subscriptions.js';
import { listRequestsForUserAdmin } from './billing.js';
import { listActiveSessions } from './sessions.js';
import { getTimeline } from './adminTimeline.js';
import { reuseFlagCount } from './wallet.js';
import { realRole, realRoleSql } from './staffRoles.js';

export interface UserListFilter {
  q?: string;
  role?: string;
  /** 'trial' (no subscription, free cases left) | 'none' (no subscription, trial used up) | a plan code. */
  plan?: string;
  status?: 'active' | 'suspended';
  specialty?: string;
  governorate?: string;
  /** Active (signed in or synced) within this many days. */
  activeWithin?: number;
  /** All-time counted cases at least this many. */
  casesMin?: number;
  sort?: 'createdAt' | 'lastActive' | 'name' | 'casesTotal';
  dir?: 'asc' | 'desc';
  cursor?: string;
  limit?: number;
  /** The search looks at names only (a role that may not see e-mail addresses and phone numbers must not be able to find them by guessing). */
  nameOnly?: boolean;
}

interface ListRow {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  status: string;
  created_at: number;
  governorate: string | null;
  main_specialty: string | null;
  plan_code: string | null;
  billing: string | null;
  sub_starts_at: number | null;
  sub_ends_at: number | null;
  /** The pool of the subscription in force (null = no pool: monthly resets) and the plan's cases per month (null = unlimited). */
  sub_pool_cases: number | null;
  plan_cases_per_month: number | null;
  trial_used: unknown;
  trial_limit: unknown;
  cases_total: unknown;
  last_active_at: number | null;
}

const ORDER_COLUMNS = { createdAt: 'created_at', lastActive: 'last_active_at', name: 'lower(name)', casesTotal: 'cases_total' } as const;

/** The dentists table: one row per account with plan, usage and activity, computed in one query. */
function baseQuery(now: number, trialCases: number): SQL {
  return sql`
    with cur as (
      select user_id, plan_code, billing, starts_at, ends_at, pool_cases, cases_per_month from (
        select s.user_id, p.code as plan_code, s.billing, s.starts_at, s.ends_at, s.pool_cases, p.cases_per_month,
               row_number() over (partition by s.user_id order by s.starts_at desc) as rn
        from subscriptions s join plans p on p.id = s.plan_id
        where s.status in ('active', 'scheduled') and s.starts_at <= ${now} and s.ends_at > ${now}
      ) where rn = 1
    ),
    base as (
      select
        u.id, u.name, u.email, u.phone, ${realRoleSql('u')} as role, u.status, u.created_at, u.governorate, u.main_specialty,
        cur.plan_code, cur.billing,
        cur.starts_at as sub_starts_at,
        cur.ends_at as sub_ends_at,
        cur.pool_cases as sub_pool_cases,
        cur.cases_per_month as plan_cases_per_month,
        (select count(*) from quota_ledger q where q.user_id = u.id and q.source = 'trial') as trial_used,
        coalesce(u.trial_limit_override, ${trialCases}) as trial_limit,
        (select count(*) from quota_ledger q where q.user_id = u.id and q.kind = 'export') as cases_total,
        (select max(t) from (select u.last_login_at as t union all select max(e.occurred_at) from usage_events e where e.user_id = u.id)) as last_active_at
      from users u left join cur on cur.user_id = u.id
    )`;
}

function whereClause(f: UserListFilter, now: number): SQL {
  const parts: SQL[] = [];
  if (f.q && f.q.trim()) {
    const like = likePattern(f.q);
    parts.push(f.nameOnly ? likeCi(sql.raw('name'), like) : sql`(${likeCi(sql.raw('name'), like)} or ${likeCi(sql.raw('email'), like)} or ${likeCi(sql.raw('phone'), like)})`);
  }
  if (f.role === 'staff') parts.push(sql`role <> 'user'`);
  else if (f.role) parts.push(sql`role = ${f.role}`);
  if (f.status) parts.push(sql`status = ${f.status}`);
  if (f.plan === 'trial') parts.push(sql`(plan_code is null and trial_used < trial_limit)`);
  else if (f.plan === 'none') parts.push(sql`(plan_code is null and trial_used >= trial_limit)`);
  else if (f.plan) parts.push(sql`plan_code = ${f.plan}`);
  if (f.specialty) parts.push(sql`main_specialty = ${f.specialty}`);
  if (f.governorate) parts.push(sql`governorate = ${f.governorate}`);
  if (f.activeWithin !== undefined) parts.push(sql`last_active_at >= ${now - f.activeWithin * 86_400_000}`);
  if (f.casesMin !== undefined) parts.push(sql`cases_total >= ${f.casesMin}`);
  return parts.length > 0 ? sql`where ${sql.join(parts, sql` and `)}` : sql``;
}

/** Dentists per query: three bound values each, and D1 allows at most 100 bound values in one statement. */
const PERIOD_CHUNK = 30;

/** Cases counted against each dentist's plan in their CURRENT allowance window (the month, or the whole year of a yearly pool: `allowanceWindow`), for one page of rows (a few queries at most). */
async function casesThisPeriod(db: Db, rows: ListRow[], now: number): Promise<Map<string, number>> {
  const withPlan = rows.filter((r) => r.plan_code && r.sub_starts_at !== null && r.sub_ends_at !== null);
  const out = new Map<string, number>();
  for (let i = 0; i < withPlan.length; i += PERIOD_CHUNK) {
    const tuples = withPlan.slice(i, i + PERIOD_CHUNK).map((r) => {
      const period = allowanceWindow(
        {
          startsAt: Number(r.sub_starts_at),
          endsAt: Number(r.sub_ends_at),
          billing: r.billing === 'yearly' ? 'yearly' : 'monthly',
          poolCases: r.sub_pool_cases === null ? null : Number(r.sub_pool_cases),
        },
        r.plan_cases_per_month === null ? null : Number(r.plan_cases_per_month),
        now,
      );
      return sql`(${r.id}, ${period.start}, ${period.end})`;
    });
    const counts = await queryRows<{ uid: string; n: unknown }>(
      db,
      sql`
        with v(uid, ps, pe) as (values ${sql.join(tuples, sql`, `)})
        select v.uid as uid, count(q.id) as n
        from v
        left join quota_ledger q on q.user_id = v.uid and q.source = 'plan' and q.counted_at >= v.ps and q.counted_at < v.pe
        group by v.uid`,
    );
    for (const r of counts) out.set(r.uid, num(r.n));
  }
  return out;
}

export async function listUsers(db: Db, filter: UserListFilter, now: number, maxLimit = 100): Promise<AdminUsersResponse> {
  const limit = Math.min(Math.max(filter.limit ?? 25, 1), maxLimit);
  const offset = decodeOffsetCursor(filter.cursor);
  const settings = await getAppSettings(db);
  const sort = filter.sort ?? 'createdAt';
  const dir = (filter.dir ?? (sort === 'name' ? 'asc' : 'desc')) === 'asc' ? 'asc' : 'desc';
  const orderBy = sql.raw(`${ORDER_COLUMNS[sort]} ${dir}${sort === 'lastActive' ? ' nulls last' : ''}, id`);
  const base = baseQuery(now, settings.trialCases);
  const where = whereClause(filter, now);

  const rows = await queryRows<ListRow>(db, sql`${base} select * from base ${where} order by ${orderBy} limit ${limit + 1} offset ${offset}`);
  const [count] = await queryRows<{ n: unknown }>(db, sql`${base} select count(*) as n from base ${where}`);
  const page = rows.slice(0, limit);
  const used = await casesThisPeriod(db, page, now);

  const items: AdminUserRowDto[] = page.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    role: r.role as Role,
    status: r.status as 'active' | 'suspended',
    planCode: r.plan_code ?? 'trial',
    billing: (r.billing as BillingCycle | null) ?? null,
    subEndsAt: isoOrNull(r.sub_ends_at),
    casesUsedThisPeriod: used.get(r.id) ?? 0,
    casesTotal: num(r.cases_total),
    trialUsed: num(r.trial_used),
    trialLimit: num(r.trial_limit),
    lastActiveAt: isoOrNull(r.last_active_at),
    createdAt: new Date(Number(r.created_at)).toISOString(),
    governorate: r.governorate,
    mainSpecialty: r.main_specialty,
  }));
  return { items, total: num(count?.n), nextCursor: rows.length > limit ? encodeOffsetCursor(offset + limit) : null };
}

// ---------------------------------------------------------------- one user

function toProfile(u: typeof users.$inferSelect, role: string): AdminUserProfileDto {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    role: role as Role,
    status: u.status as 'active' | 'suspended',
    suspendedReason: u.suspendedReason,
    emailVerified: u.emailVerifiedAt !== null,
    trialLimitOverride: u.trialLimitOverride,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    createdAt: u.createdAt.toISOString(),
    governorate: u.governorate as Governorate | null,
    city: u.city,
    mainSpecialty: u.mainSpecialty,
    clinicType: u.clinicType as ClinicType | null,
    marketingOptIn: u.marketingOptIn,
    whatsappBlocked: u.noWhatsapp,
  };
}

const toAdminSub = (row: SubscriptionWithPlan): AdminSubscriptionDto => ({ ...toSubscriptionDto(row), source: row.sub.source as 'payment' | 'admin' });

/** Everything the dentist's page in the console shows. Never contains patient data (there is none on the server). */
export async function getUserDetail(db: Db, userId: string, now: number, timeline: { cursor?: string; limit?: number } = {}): Promise<AdminUserDetailResponse | undefined> {
  const [found] = await db.select({ user: users, mark: staffRoleMarks.role }).from(users).leftJoin(staffRoleMarks, eq(staffRoleMarks.userId, users.id)).where(eq(users.id, userId)).limit(1);
  if (!found) return undefined;
  const user = found.user;

  const settings = await getAppSettings(db);
  const ent = await getEntitlement(db, userId, now, settings);
  const usage = await getUsage(db, userId, ent);
  const [granted] = await queryRows<{ n: unknown }>(db, sql`select coalesce(sum(cases), 0) as n from bonus_credits where user_id = ${userId}`);

  const [current, queued, history] = await Promise.all([getCurrentSubscription(db, userId, now), getQueuedSubscriptions(db, userId, now), getSubscriptionHistory(db, userId)]);
  const [requests, caseRows, sessionRows, noteRows, timelinePage] = await Promise.all([
    listRequestsForUserAdmin(db, userId, 100, now),
    db.select().from(caseFingerprints).where(eq(caseFingerprints.userId, userId)).orderBy(desc(caseFingerprints.createdAt)).limit(200),
    listActiveSessions(db, userId, now),
    db
      .select({ note: adminNotes, authorName: users.name })
      .from(adminNotes)
      .leftJoin(users, eq(adminNotes.authorId, users.id))
      .where(eq(adminNotes.userId, userId))
      .orderBy(desc(adminNotes.createdAt)),
    getTimeline(db, userId, now, timeline),
  ]);

  const cases: AdminCaseDto[] = caseRows.map((c) => ({
    caseUuid: c.caseUuid,
    specialty: c.specialty,
    caseTypeIndex: c.caseTypeIndex,
    status: c.status,
    createdAt: c.createdAt.toISOString(),
    firstExportedAt: c.firstExportedAt ? c.firstExportedAt.toISOString() : null,
    lastExportedAt: c.lastExportedAt ? c.lastExportedAt.toISOString() : null,
    exportCount: c.exportCount,
    formats: c.formats,
    photoCount: c.photoCount,
    slideCount: c.slideCount,
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
  }));
  const sessions: AdminSessionDto[] = sessionRows.map((s) => ({
    id: s.id,
    deviceLabel: s.deviceLabel,
    userAgent: s.userAgent,
    ip: s.ip,
    createdAt: s.createdAt.toISOString(),
    lastUsedAt: s.lastUsedAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
  }));
  const notes: AdminNoteDto[] = noteRows.map((r) => ({
    id: r.note.id,
    text: r.note.text,
    author: r.note.authorId ? { id: r.note.authorId, name: r.authorName ?? '' } : null,
    createdAt: r.note.createdAt.toISOString(),
  }));

  return {
    profile: toProfile(user, realRole(user.role, found.mark)),
    quota: {
      trial: { limit: ent.trialLimit, used: usage.trialUsed, remaining: Math.max(0, ent.trialLimit - usage.trialUsed), override: user.trialLimitOverride },
      monthlyLimit: ent.monthlyLimit,
      usedThisPeriod: usage.usedThisPeriod,
      periodStart: ent.isTrial ? null : new Date(ent.periodStart).toISOString(),
      periodEnd: ent.isTrial ? null : new Date(ent.periodEnd).toISOString(),
      period: ent.period,
      bonusRemaining: usage.bonusRemaining,
      bonusGranted: num(granted?.n),
    },
    subscriptions: { current: current ? toAdminSub(current) : null, scheduled: queued.map(toAdminSub), history: history.map(toAdminSub) },
    requests,
    cases,
    timeline: timelinePage,
    sessions,
    notes,
    wallet: { balance: user.walletBalance, reuseFlags: await reuseFlagCount(db, userId) },
    referral: await getAdminReferralInfo(db, userId),
  };
}


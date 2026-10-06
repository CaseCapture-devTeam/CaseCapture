import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { emptyInsights, makeInsights } from '@casecapture/shared/insightsFixture';
import { escapeHtml, renderConclusions, type InsightsData } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { makeUser } from '../test/adminHelpers.js';
import { NOW, seedInsightsFixture } from '../test/insightsFixture.js';
import { adminAuditLog, appSettings, users } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { isSunday8, sundayWeek } from '../lib/insightsTime.js';
import { getInsights } from './adminInsights.js';
import { DIGEST_KEY, DIGEST_SUBJECT, buildDigest, getDigestStatus, parseDigestSetting, renderDigest, runWeeklyDigest, sendDigestTo, setDigestEnabled } from './insightsDigest.js';

/** Sunday 4 Oct 2026, 05:00 UTC: Egypt is on summer time (UTC+3), so it is 08:00 in Cairo. */
const SUMMER_SUNDAY_8 = Date.UTC(2026, 9, 4, 5, 0, 0);
/** Sunday 11 Jan 2026, 06:00 UTC: Egypt is on UTC+2, so it is 08:00 in Cairo. */
const WINTER_SUNDAY_8 = Date.UTC(2026, 0, 11, 6, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
});
afterEach(() => ctx.close());

const deps = () => ({ db: ctx.db, mailer: ctx.mailer, config: ctx.config });
const owner = (over: Partial<typeof users.$inferInsert> = {}) => makeUser(ctx, 'owner', over);
const auditRows = (action: string) => ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, action)).orderBy(asc(adminAuditLog.createdAt));
const storedSetting = async () => (await ctx.db.select().from(appSettings).where(eq(appSettings.key, DIGEST_KEY)))[0]?.value as Record<string, unknown> | undefined;

describe('the digest message', () => {
  it('has every sentence of the page in English and Arabic, in both the text and the html', async () => {
    await seedInsightsFixture(ctx.db);
    const data = await getInsights(ctx.db, NOW, 30);
    const digest = await buildDigest(ctx.db, NOW, 'https://app.example');
    const en = renderConclusions(data, 'en');
    const ar = renderConclusions(data, 'ar');
    expect(en.length).toBeGreaterThan(0);
    expect(digest.empty).toBe(false);
    for (const c of [...en, ...ar]) {
      expect(digest.text).toContain(c.title);
      expect(digest.text).toContain(c.body);
      expect(digest.html).toContain(escapeHtml(c.title));
      expect(digest.html).toContain(escapeHtml(c.body));
      // the tone is also a WORD, not only a colour
      expect(digest.text).toContain(`[${c.toneWord}]`);
      expect(digest.html).toContain(escapeHtml(c.toneWord));
    }
    expect(digest.subject).toBe('CaseCapture this week / كيس كابتشر هذا الأسبوع');
    expect(digest.subject).toBe(DIGEST_SUBJECT);
  });

  it('shows the eight numbers and the button, with the link to the Insights page', () => {
    const digest = renderDigest(makeInsights(), SUMMER_SUNDAY_8, 'https://app.example/');
    for (const label of ['New dentists', 'Active dentists', 'Made a first case', 'Went on to pay', 'Cases exported', 'Money this month', 'Still using it after 4 weeks', 'Brought in by sharing']) {
      expect(digest.text).toContain(`- ${label}: `);
      expect(digest.html).toContain(escapeHtml(label));
    }
    expect(digest.text).toContain('- New dentists: 48 (+33.3%)');
    expect(digest.text).toContain('Open Insights: https://app.example/admin/insights');
    expect(digest.text).toContain('افتح التحليلات: https://app.example/admin/insights');
    expect(digest.html).toContain('href="https://app.example/admin/insights"');
    expect(digest.html.match(/>Open Insights</g)).toHaveLength(1);
    expect(digest.html).toContain('>افتح التحليلات<');
    // the period heading names the dates on the Cairo calendar
    expect(digest.text).toMatch(/The last 30 days: 4 Sep(t)? 2026 to 4 Oct 2026/);
  });

  it('has an English block (ltr) and an Arabic block (rtl), narrow, with no images', () => {
    const { html } = renderDigest(makeInsights(), SUMMER_SUNDAY_8, 'https://app.example');
    expect(html).toContain('<div dir="ltr" lang="en">');
    expect(html).toContain('<div dir="rtl" lang="ar">');
    expect(html.indexOf('dir="ltr"')).toBeLessThan(html.indexOf('dir="rtl"'));
    expect(html).toContain('max-width:560px');
    expect(html).toContain('prefers-color-scheme: dark');
    expect(html).not.toMatch(/<img|background-image|url\(/i);
    expect(html).not.toMatch(/<script/i);
  });

  it('escapes everything it prints, even a place code it does not know', () => {
    const data: InsightsData = {
      ...emptyInsights(),
      geography: { governorates: [{ code: '<script>alert(1)</script>', dentists: 6 }, { code: 'giza', dentists: 5 }], governoratesUnknown: 0, clinicTypes: [], clinicTypesUnknown: 0 },
    };
    const digest = renderDigest(data, SUMMER_SUNDAY_8, 'https://app.example/?a=1&b="2"');
    expect(digest.html).not.toContain('<script>');
    expect(digest.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(digest.html).toContain('href="https://app.example/?a=1&amp;b=&quot;2&quot;/admin/insights"');
  });

  it('says the calm line when no sentence applies, and still shows the numbers', async () => {
    const digest = await buildDigest(ctx.db, NOW, 'https://app.example');
    expect(digest.empty).toBe(true);
    expect(digest.text).toContain('Not enough activity yet to say anything useful.');
    expect(digest.text).toContain('لا يوجد نشاط كافٍ بعد لقول شيء مفيد.');
    expect(digest.html).toContain('Not enough activity yet to say anything useful.');
    expect(digest.text).toContain('- New dentists: 0');
    expect(digest.text).not.toContain('[Fix this]');
  });

  it('holds nothing about a person: no name or e-mail of any account', async () => {
    await seedInsightsFixture(ctx.db);
    const o = await owner();
    const digest = await buildDigest(ctx.db, NOW, 'https://app.example');
    const people = await ctx.db.select({ name: users.name, email: users.email, phone: users.phone }).from(users);
    expect(people.length).toBeGreaterThan(20);
    for (const p of people) {
      for (const value of [p.name, p.email, p.phone]) {
        expect(digest.text).not.toContain(value);
        expect(digest.html).not.toContain(value);
      }
    }
    expect(digest.text).not.toContain(o.email);
  });
});

describe('Sunday 08:00 in Cairo', () => {
  it('is 06:00 UTC in winter and 05:00 UTC in summer, and no other hour', () => {
    expect(isSunday8(WINTER_SUNDAY_8)).toBe(true);
    expect(isSunday8(WINTER_SUNDAY_8 - HOUR)).toBe(false); // 07:00
    expect(isSunday8(WINTER_SUNDAY_8 + HOUR)).toBe(false); // 09:00
    expect(isSunday8(WINTER_SUNDAY_8 + 59 * 60_000)).toBe(true); // 08:59
    expect(isSunday8(SUMMER_SUNDAY_8)).toBe(true);
    expect(isSunday8(SUMMER_SUNDAY_8 + HOUR)).toBe(false); // 09:00
    expect(isSunday8(SUMMER_SUNDAY_8 - HOUR)).toBe(false); // 07:00
  });

  it('is not any other day, at either firing hour', () => {
    for (let d = 1; d <= 6; d++) {
      for (const base of [SUMMER_SUNDAY_8, WINTER_SUNDAY_8]) {
        expect(isSunday8(base + d * DAY), `day +${d}`).toBe(false);
        expect(isSunday8(base - d * DAY), `day -${d}`).toBe(false);
      }
    }
  });

  it('a week is the Cairo date of its Sunday, from Sunday to Saturday', () => {
    const sunday = sundayWeek(SUMMER_SUNDAY_8);
    expect(new Date(sunday * DAY).toISOString().slice(0, 10)).toBe('2026-10-04');
    for (let d = 0; d < 7; d++) expect(sundayWeek(SUMMER_SUNDAY_8 + d * DAY)).toBe(sunday);
    expect(sundayWeek(SUMMER_SUNDAY_8 + 7 * DAY)).toBe(sunday + 7);
    expect(sundayWeek(SUMMER_SUNDAY_8 - 9 * HOUR)).toBe(sunday - 7); // Saturday 23:00 in Cairo still belongs to the week before
    // near midnight the Cairo date, not the UTC date, decides: Sunday 21:30 UTC is already Monday 00:30 in Cairo (summer)
    expect(sundayWeek(Date.UTC(2026, 9, 4, 21, 30))).toBe(sunday);
    expect(sundayWeek(Date.UTC(2026, 9, 3, 21, 30))).toBe(sunday);
  });

  it('sends at 08:00 Cairo in winter (06:00 UTC) and in summer (05:00 UTC)', async () => {
    const a = await owner();
    const winter = await runWeeklyDigest(deps(), WINTER_SUNDAY_8);
    expect(winter).toEqual({ sent: 1, skipped: null, delivered: true });
    const summer = await runWeeklyDigest(deps(), SUMMER_SUNDAY_8);
    expect(summer).toEqual({ sent: 1, skipped: null, delivered: true });
    expect(ctx.mailer.sent.map((m) => m.to)).toEqual([a.email, a.email]);
  });

  it('does not send at the other firing hour, nor on other days, and writes nothing then', async () => {
    await owner();
    expect((await runWeeklyDigest(deps(), WINTER_SUNDAY_8 - HOUR)).skipped).toBe('not_time'); // winter 05:00 UTC = 07:00 Cairo
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 + HOUR)).skipped).toBe('not_time'); // summer 06:00 UTC = 09:00 Cairo
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 + DAY)).skipped).toBe('not_time');
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 - DAY)).skipped).toBe('not_time');
    expect(ctx.mailer.sent).toEqual([]);
    expect(await storedSetting()).toBeUndefined();
    expect(await auditRows('insights.digest_sent')).toEqual([]);
  });
});

describe('once per week', () => {
  it('a second run in the same week sends nothing, even at the other firing hour', async () => {
    const a = await owner();
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8)).sent).toBe(1);
    expect(await runWeeklyDigest(deps(), SUMMER_SUNDAY_8)).toEqual({ sent: 0, skipped: 'already_sent', delivered: true });
    // the second cron firing of the same Sunday (it is 09:00 in Cairo then, so the clock says "not time" before it even looks)
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 + HOUR)).skipped).toBe('not_time');
    // and a forced run on Wednesday is still the same week
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 + 3 * DAY, { force: true })).skipped).toBe('already_sent');
    expect(ctx.mailer.sent.map((m) => m.to)).toEqual([a.email]);
    const stored = await storedSetting();
    expect(stored).toMatchObject({ enabled: true, lastWeek: sundayWeek(SUMMER_SUNDAY_8), lastSentAt: SUMMER_SUNDAY_8 });
  });

  it('two runs at the very same moment send once', async () => {
    await owner();
    await owner();
    const results = await Promise.all([runWeeklyDigest(deps(), SUMMER_SUNDAY_8), runWeeklyDigest(deps(), SUMMER_SUNDAY_8), runWeeklyDigest(deps(), SUMMER_SUNDAY_8)]);
    expect(results.map((r) => r.sent).sort()).toEqual([0, 0, 2]);
    expect(results.filter((r) => r.skipped === 'already_sent')).toHaveLength(2);
    expect(ctx.mailer.sent).toHaveLength(2);
    expect(await auditRows('insights.digest_sent')).toHaveLength(1);
  });

  it('sends again the next Sunday', async () => {
    await owner();
    await runWeeklyDigest(deps(), SUMMER_SUNDAY_8);
    const next = await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 + 7 * DAY);
    expect(next.sent).toBe(1);
    expect(ctx.mailer.sent).toHaveLength(2);
  });

  it('force skips only the clock: it still honours the switch and the week', async () => {
    await owner();
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 + 2 * DAY, { force: true })).sent).toBe(1); // a Tuesday
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 + 3 * DAY, { force: true })).skipped).toBe('already_sent');
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 + 9 * DAY, { force: true })).sent).toBe(1); // next week's Tuesday
  });
});

describe('who gets it', () => {
  it('only active owners, once each, through the account mailer without marketing headers', async () => {
    const a = await owner();
    const b = await owner();
    await owner({ status: 'suspended' });
    await makeUser(ctx, 'manager');
    await makeUser(ctx, 'user');
    const result = await runWeeklyDigest(deps(), SUMMER_SUNDAY_8);
    expect(result.sent).toBe(2);
    expect(ctx.mailer.sent.map((m) => m.to).sort()).toEqual([a.email, b.email].sort());
    for (const m of ctx.mailer.sent) {
      expect(m.subject).toBe(DIGEST_SUBJECT);
      expect(m.headers).toBeUndefined();
      expect(m.html).toContain('dir="rtl"');
      expect(m.text).toContain('WHAT THE NUMBERS SAY');
    }
  });

  it('with no owner it sends nothing and does not claim the week, so an owner added later this morning still gets it', async () => {
    await makeUser(ctx, 'manager');
    expect(await runWeeklyDigest(deps(), SUMMER_SUNDAY_8)).toEqual({ sent: 0, skipped: 'no_owners', delivered: true });
    expect(await storedSetting()).toBeUndefined();
    await owner();
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 + 30 * 60_000)).sent).toBe(1);
  });

  it('one owner whose address is refused does not stop the others', async () => {
    const a = await owner();
    const bad = await owner();
    const c = await owner();
    ctx.mailer.failWhen = (m) => m.to === bad.email;
    const result = await runWeeklyDigest(deps(), SUMMER_SUNDAY_8);
    expect(result).toEqual({ sent: 2, skipped: null, delivered: true });
    expect(ctx.mailer.sent.map((m) => m.to).sort()).toEqual([a.email, c.email].sort());
    const [row] = await auditRows('insights.digest_sent');
    expect(row!.data).toMatchObject({ owners: 3, sent: 2, failed: 1 });
    // a partial failure still counts as sent: nobody gets it twice
    ctx.mailer.failWhen = null;
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8)).skipped).toBe('already_sent');
  });

  it('when every send fails the week is given back, so the next firing can try again', async () => {
    await owner();
    ctx.mailer.failWhen = () => true;
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8)).sent).toBe(0);
    expect(await storedSetting()).toMatchObject({ lastWeek: null, lastSentAt: null });
    ctx.mailer.failWhen = null;
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 + 20 * 60_000)).sent).toBe(1);
  });

  it('says whether mail really leaves the server', async () => {
    await owner();
    ctx.mailer.real = false;
    expect(await runWeeklyDigest(deps(), SUMMER_SUNDAY_8)).toEqual({ sent: 1, skipped: null, delivered: false });
  });
});

describe('the owner switch', () => {
  it('is on when nothing is stored, and off means nothing is sent', async () => {
    await owner();
    expect(parseDigestSetting(undefined)).toEqual({ enabled: true, lastWeek: null, lastSentAt: null });
    expect(parseDigestSetting('damaged')).toEqual({ enabled: true, lastWeek: null, lastSentAt: null });
    expect(parseDigestSetting({ enabled: false, lastWeek: 5, lastSentAt: 6 })).toEqual({ enabled: false, lastWeek: 5, lastSentAt: 6 });
    const status = await setDigestEnabled(ctx.db, ctx.mailer, { actorId: null, now: NOW }, false);
    expect(status).toMatchObject({ enabled: false, owners: 1, mailReady: true, lastSentAt: null });
    expect(await runWeeklyDigest(deps(), SUMMER_SUNDAY_8)).toEqual({ sent: 0, skipped: 'disabled', delivered: true });
    expect(ctx.mailer.sent).toEqual([]);
    await setDigestEnabled(ctx.db, ctx.mailer, { actorId: null, now: NOW }, true);
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8)).sent).toBe(1);
  });

  it('switching it keeps the week that was already sent, and a damaged row does not stop the e-mail', async () => {
    await owner();
    await runWeeklyDigest(deps(), SUMMER_SUNDAY_8);
    await setDigestEnabled(ctx.db, ctx.mailer, { actorId: null, now: NOW }, false);
    await setDigestEnabled(ctx.db, ctx.mailer, { actorId: null, now: NOW }, true);
    expect(await storedSetting()).toMatchObject({ enabled: true, lastWeek: sundayWeek(SUMMER_SUNDAY_8) });
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8)).skipped).toBe('already_sent');
    await ctx.db.update(appSettings).set({ value: 'not an object' }).where(eq(appSettings.key, DIGEST_KEY));
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8 + 7 * DAY)).sent).toBe(1);
    expect(await storedSetting()).toMatchObject({ lastWeek: sundayWeek(SUMMER_SUNDAY_8 + 7 * DAY) });
  });

  it('is written to the audit log, and the status line reads the owners and the last send', async () => {
    const a = await owner();
    await owner();
    expect(await getDigestStatus(ctx.db, ctx.mailer)).toEqual({ enabled: true, lastSentAt: null, mailReady: true, owners: 2 });
    await runWeeklyDigest(deps(), SUMMER_SUNDAY_8);
    expect(await getDigestStatus(ctx.db, ctx.mailer)).toEqual({ enabled: true, lastSentAt: new Date(SUMMER_SUNDAY_8).toISOString(), mailReady: true, owners: 2 });
    await setDigestEnabled(ctx.db, ctx.mailer, { actorId: a.id, now: NOW }, false);
    const [row] = await auditRows('insights.digest_setting');
    expect(row).toMatchObject({ actorId: a.id, targetType: 'settings', targetId: DIGEST_KEY, after: { enabled: false } });
  });
});

describe('audit of the Sunday run', () => {
  it('writes one row without an actor, with counts and no names', async () => {
    const a = await owner();
    await owner();
    await runWeeklyDigest(deps(), SUMMER_SUNDAY_8);
    const rows = await auditRows('insights.digest_sent');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: null, targetType: 'settings', targetId: DIGEST_KEY, data: { week: sundayWeek(SUMMER_SUNDAY_8), owners: 2, sent: 2, failed: 0, calm: true } });
    expect(JSON.stringify(rows[0])).not.toContain(a.email);
  });
});

describe('"Send me this now"', () => {
  it('sends to the person who asked, touches no week, and writes an audit row', async () => {
    const asker = await makeUser(ctx, 'manager');
    await owner();
    const answer = await sendDigestTo(deps(), { actorId: asker.id, now: NOW }, asker.id, NOW);
    expect(answer).toEqual({ delivered: true, to: asker.email });
    expect(ctx.mailer.sent.map((m) => m.to)).toEqual([asker.email]);
    expect(ctx.mailer.sent[0]!.subject).toBe(DIGEST_SUBJECT);
    expect(await storedSetting()).toBeUndefined();
    const [row] = await auditRows('insights.digest_test');
    expect(row).toMatchObject({ actorId: asker.id, targetType: 'settings' });
    // the Sunday run is not affected
    expect((await runWeeklyDigest(deps(), SUMMER_SUNDAY_8)).sent).toBe(1);
  });

  it('says so when the server only writes to its log', async () => {
    const asker = await owner();
    ctx.mailer.real = false;
    expect(await sendDigestTo(deps(), { actorId: asker.id, now: NOW }, asker.id, NOW)).toEqual({ delivered: false, to: asker.email });
  });

  it('a mail service that refuses it is a 502 mail_failed, and leaves no audit row', async () => {
    const asker = await owner();
    ctx.mailer.failWhen = () => true;
    await expect(sendDigestTo(deps(), { actorId: asker.id, now: NOW }, asker.id, NOW)).rejects.toMatchObject({ status: 502, code: 'mail_failed' } satisfies Partial<ApiError>);
    expect(await auditRows('insights.digest_test')).toEqual([]);
  });
});

import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql, type SQL } from 'drizzle-orm';
import { createDb } from '../db/node.js';
import { LocalFileStorage } from '../services/filesNode.js';

/**
 * DEV ONLY: the LOCAL demo filler, server side. It fills the local SQLite database (apps/api/.env DATABASE_URL, a `file:` URL) for ONE local test dentist with made-up data
 * the screens read: a wallet with two recharges and the charges of the demo cases, a Pro month, the export rows (levels, weekly goal, streak, portfolio unlock), colleagues who joined
 * through her invite code and her shared links, notifications in the bell, a support chat; and, once the device made the demo cases' patient pages, shared links and team case
 * (window.__ccDemoFill() in the browser, apps/web/src/dev/demoData.ts), the patients' answers (locked with her account key, as a patient's phone does), page visits, link visits and a colleague on the team case.
 *
 *   npm run demo:seed -w @casecapture/api -- --email=<the local test dentist>    (run again after the browser fill for the answers and visits; it replaces its own rows each time)
 *   npm run demo:clear -w @casecapture/api -- --email=<the local test dentist>   (removes every demo row, also the pages, links and team case of the demo cases, and their files)
 *
 * It refuses to run unless NODE_ENV is not production and the database is a local file. Every row it writes is marked: ids start with `de000000-0000-4000-8000-`, the demo
 * cases' anonymous ids too, and the made-up colleagues have `@demo.casecapture.test` addresses (they cannot log in). Nothing is e-mailed or pushed.
 */

const PFX = 'de000000-0000-4000-8000-';
const DEMO_MAIL = '@demo.casecapture.test';
const DAY = 86_400_000;

// ---------------------------------------------------------------- safety

const url = process.env.DATABASE_URL ?? '';
if (process.env.NODE_ENV === 'production') throw new Error('demoSeed: refused, NODE_ENV is production');
if (!url.startsWith('file:') || url.includes('://')) throw new Error('demoSeed: refused, DATABASE_URL is not a local file database');
const mode = process.argv.includes('clear') ? 'clear' : 'fill';
const email = (process.argv.find((a) => a.startsWith('--email='))?.slice(8) ?? process.env.DEMO_EMAIL ?? process.env.DEV_DENTIST_EMAIL ?? '').trim().toLowerCase();
if (!email) throw new Error('demoSeed: give the local test dentist with --email=...');

// ---------------------------------------------------------------- the catalogue the device uses too

interface DemoCase {
  n: number;
  specialty: string;
  status: string;
  created: number;
  visits: number[];
  exported?: number;
  page?: boolean;
  share?: boolean;
  team?: boolean;
  nextVisitIn?: number;
}
const here = path.dirname(fileURLToPath(import.meta.url));
const catalog = JSON.parse(readFileSync(path.resolve(here, '../../../web/src/dev/demoCatalog.json'), 'utf8')) as { cases: DemoCase[] };
const syncId = (n: number) => `${PFX}${String(n).padStart(12, '0')}`;
const caseOfRef = (ref: string): DemoCase | undefined => catalog.cases.find((c) => syncId(c.n) === ref);
/** A demo row id: area + number, inside the demo prefix (never one of the case ids, area 0). */
const did = (area: number, n: number) => `${PFX}${area.toString(16).padStart(4, '0')}${n.toString(16).padStart(8, '0')}`;
const AREA = { user: 1, quota: 2, wallet: 3, notice: 4, request: 5, sub: 6, file: 7, support: 8, answer: 9, pageVisit: 10, shareVisit: 11, referral: 12 } as const;

/** Local clock time of the day `daysAgo` days ago (the machine's zone: a developer's machine in Egypt). */
function dayAt(daysAgo: number, hour = 12, minute = 0): number {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d.getTime() - daysAgo * DAY;
}
const ymd = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const iso = (ms: number) => new Date(ms).toISOString();
const now = Date.now();
/** A small, repeatable pseudo-random sequence (the same demo every run). */
let seed = 20261128;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const visitorId = (k: string) => createHash('sha256').update(`demo-visitor:${k}`).digest('base64url').slice(0, 22);

// ---------------------------------------------------------------- database helpers

const handle = await createDb(url);
const db = handle.db;
const storage = new LocalFileStorage(process.env.UPLOAD_DIR ?? './.data/uploads');
const all = <T = Record<string, unknown>>(q: SQL) => db.all<T>(q);
const run = (q: SQL) => db.run(q);
function insert(table: string, row: Record<string, unknown>): Promise<unknown> {
  const cols = Object.keys(row);
  const values = cols.map((c) => {
    const v = row[c];
    return v !== null && typeof v === 'object' ? sql`${JSON.stringify(v)}` : sql`${v as string | number | null}`;
  });
  return run(sql`insert into ${sql.raw(table)} (${sql.raw(cols.map((c) => `"${c}"`).join(', '))}) values (${sql.join(values, sql`, `)})`);
}

const [me] = await all<{ id: string; name: string }>(sql`select id, name from users where lower(email) = ${email}`);
if (!me) throw new Error('demoSeed: no local account has that e-mail');
const ME = me.id;

// ---------------------------------------------------------------- clearing

async function deleteFiles(keys: Array<string | null | undefined>): Promise<void> {
  for (const k of keys) if (k && !k.startsWith('gone:')) await storage.delete(k).catch(() => undefined);
}

/** The rows this script wrote itself (a fill starts with this, so it can be run again). */
async function clearOwnRows(): Promise<void> {
  const like = `${PFX}%`;
  const files = await all<{ storage_key: string }>(sql`select storage_key from files where id like ${like}`);
  for (const t of ['notifications', 'wallet_ledger', 'subscriptions', 'support_threads', 'patient_page_answers', 'patient_page_visits', 'share_visits', 'referral_rewards']) await run(sql`delete from ${sql.raw(t)} where id like ${like}`);
  await run(sql`delete from quota_ledger where id like ${like}`);
  await run(sql`delete from payment_requests where id like ${like}`);
  await run(sql`delete from files where id like ${like}`);
  await deleteFiles(files.map((f) => f.storage_key));
  await run(sql`delete from share_zooms where share_id in (select id from share_links where user_id = ${ME} and case_ref like ${like})`);
  await run(sql`delete from users where email like ${'%' + DEMO_MAIL}`);
  await run(sql`update users set wallet_balance = (select coalesce(sum(amount), 0) from wallet_ledger where user_id = ${ME}) where id = ${ME}`);
}

/** Also the rows the app's own services made for the demo cases (their charges, patient pages, shared links, team case) and the files behind them. */
async function clearServiceRows(): Promise<void> {
  const like = `${PFX}%`;
  const pages = await all<{ storage_key: string; preview_image_key: string | null }>(sql`select storage_key, preview_image_key from patient_pages where user_id = ${ME} and case_ref like ${like}`);
  const links = await all<{ id: string; storage_key: string; pdf_key: string | null; preview_image_key: string | null }>(sql`select id, storage_key, pdf_key, preview_image_key from share_links where user_id = ${ME} and case_ref like ${like}`);
  const teams = await all<{ id: string; body_key: string | null }>(sql`select id, body_key from team_cases where lead_id = ${ME} and charge_ref like ${like}`);
  const blobs = teams.length ? await all<{ storage_key: string }>(sql`select storage_key from team_blobs where team_case_id in (select id from team_cases where lead_id = ${ME} and charge_ref like ${like})`) : [];
  await run(sql`delete from patient_pages where user_id = ${ME} and case_ref like ${like}`);
  for (const l of links) {
    await run(sql`delete from share_visits where share_id = ${l.id}`);
    await run(sql`delete from share_zooms where share_id = ${l.id}`);
  }
  await run(sql`delete from share_links where user_id = ${ME} and case_ref like ${like}`);
  await run(sql`delete from team_cases where lead_id = ${ME} and charge_ref like ${like}`);
  await run(sql`delete from quota_ledger where user_id = ${ME} and case_uuid like ${like}`);
  await run(sql`delete from wallet_ledger where user_id = ${ME} and case_ref like ${like}`);
  await deleteFiles([...pages.flatMap((p) => [p.storage_key, p.preview_image_key]), ...links.flatMap((l) => [l.storage_key, l.pdf_key, l.preview_image_key]), ...teams.map((t) => t.body_key), ...blobs.map((b) => b.storage_key)]);
  await run(sql`update users set wallet_balance = (select coalesce(sum(amount), 0) from wallet_ledger where user_id = ${ME}) where id = ${ME}`);
}

// ---------------------------------------------------------------- the patients' answers, locked like a patient's phone locks them

const subtle = webcrypto.subtle;
const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
async function sealAnswer(publicKey: string, answer: Record<string, unknown>): Promise<string> {
  const aes = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const raw = new Uint8Array(await subtle.exportKey('raw', aes));
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, aes, new TextEncoder().encode(JSON.stringify(answer))));
  const body = new Uint8Array(12 + sealed.length);
  body.set(iv, 0);
  body.set(sealed, 12);
  const pub = await subtle.importKey('spki', Buffer.from(publicKey, 'base64url'), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const box = b64u(new Uint8Array(await subtle.encrypt({ name: 'RSA-OAEP' }, pub, raw)));
  return `${box}.${b64u(body)}`;
}

interface Said {
  kind: 'confirm' | 'other_time' | 'feel' | 'rating' | 'late' | 'review';
  value: string;
  ref?: string;
  note?: string;
  share?: true;
  /** days ago, hour */
  at: [number, number];
  /** still open (needs a look / a reply) */
  open?: boolean;
}

/** What each demo patient said on their page, by case number. Visit refs `v<k>` follow the case's visit days (see demoCatalog.json). */
function answersOf(d: DemoCase): Said[] {
  const v = [...d.visits].sort((a, b) => b - a);
  const after = (k: number, h = 20): [number, number] => [Math.max(0, (v[k - 1] ?? 0) - (h >= 24 ? 1 : 0)), h % 24];
  switch (d.n) {
    case 1:
      return [
        { kind: 'rating', value: '5', ref: 'v3', at: after(3) },
        { kind: 'rating', value: '4', ref: 'v4', note: 'The new wire was a bit tight for two days, but it settled.', at: after(4, 21) },
        { kind: 'rating', value: '5', ref: 'v5', note: 'My son is much more confident with his smile. Thank you Dr Mona and the whole team.', share: true, at: after(5) },
        { kind: 'review', value: 'sent', ref: 'v5', at: after(5, 21) },
        { kind: 'feel', value: 'fine', ref: 'd1', at: [v[4]! - 1, 18] },
      ];
    case 2:
      return [
        { kind: 'rating', value: '5', ref: 'v2', note: 'Everything was explained clearly before the surgery. No pain at all afterwards.', share: true, at: after(2) },
        { kind: 'feel', value: 'fine', ref: 'd3', at: [v[1]! - 3, 11] },
        { kind: 'confirm', value: 'yes', ref: ymd(dayAt(v[2]!)), at: [v[2]! + 2, 13] },
        { kind: 'rating', value: '5', ref: 'v3', note: 'The implant feels like my own tooth. Very professional and always on time.', share: true, at: after(3) },
        { kind: 'review', value: 'sent', ref: 'v3', at: after(3, 21) },
      ];
    case 3:
      return [
        { kind: 'rating', value: '4', ref: 'v1', note: 'الألم راح تاني يوم الحمد لله', at: after(1) },
        { kind: 'feel', value: 'fine', ref: 'd1', at: [v[0]! - 1, 10] },
        { kind: 'late', value: 'running_late', ref: ymd(dayAt(v[1]!)), at: [v[1]!, 10] },
        { kind: 'rating', value: '5', ref: 'v2', at: after(2) },
      ];
    case 4:
      return [
        { kind: 'rating', value: '4', ref: 'v2', at: after(2) },
        { kind: 'rating', value: '3', ref: 'v3', note: 'النزيف قل كتير بس لسه في حساسية مع المية الساقعة', at: after(3) },
        { kind: 'feel', value: 'fine', ref: 'd7', at: [v[2]! - 7, 12] },
      ];
    case 5:
      return [
        { kind: 'rating', value: '4', ref: 'v1', at: after(1) },
        { kind: 'rating', value: '2', ref: 'v2', note: 'The new denture hurts when I chew on the left side. It needs adjusting.', at: after(2) },
        { kind: 'feel', value: 'pain', ref: 'd1', at: [v[1]! - 1, 9] },
        { kind: 'rating', value: '5', ref: 'v3', note: 'After the adjustment it is comfortable. Thank you for your patience with me.', share: true, at: after(3) },
      ];
    case 6:
      return [
        { kind: 'rating', value: '5', ref: 'v1', at: after(1) },
        { kind: 'other_time', value: 'later', ref: ymd(dayAt(v[1]!)), at: [v[1]! + 3, 16] },
        { kind: 'rating', value: '4', ref: 'v2', note: 'النتيجة طبيعية جدا وكل اللي حواليا لاحظوا الفرق', share: true, at: after(2) },
        { kind: 'rating', value: '5', ref: 'v3', note: 'Exactly the smile I hoped for. I recommend Dr Mona to all my friends.', share: true, at: after(3) },
        { kind: 'review', value: 'sent', ref: 'v3', at: after(3, 21) },
      ];
    case 9:
      return [
        { kind: 'rating', value: '5', ref: 'v2', at: after(2) },
        { kind: 'rating', value: '5', ref: 'v3', note: 'شكرا يا دكتورة، الأسنان بقت مترتبة ومحدش واخد باله إني لابسة تقويم', share: true, at: [0, 9], open: true },
      ];
    case 11:
      return [
        { kind: 'rating', value: '4', ref: 'v1', at: after(1) },
        { kind: 'rating', value: '3', ref: 'v2', note: 'The temporary teeth feel loose when I eat.', at: after(2), open: true },
        { kind: 'feel', value: 'pain', ref: 'd1', at: [v[1]! - 1, 10] },
        { kind: 'confirm', value: 'yes', ref: ymd(dayAt(-(d.nextVisitIn ?? 3))), at: [0, 11], open: true },
      ];
    case 12:
      return [
        { kind: 'rating', value: '4', ref: 'v1', at: after(1) },
        { kind: 'feel', value: 'call', ref: 'd7', at: [0, 10], open: true },
      ];
    default:
      return [];
  }
}

// ---------------------------------------------------------------- filling

const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');

async function fillAccount(): Promise<Record<string, number>> {
  const count: Record<string, number> = {};
  const add = (k: string, n = 1) => (count[k] = (count[k] ?? 0) + n);
  const [pro] = await all<{ id: string; cases_per_month: number; price_monthly: number; name_en: string; name_ar: string }>(sql`select id, cases_per_month, price_monthly, name_en, name_ar from plans where code = 'pro' and removed_at is null`);
  const price = 2000;

  // Colleagues (made up, cannot log in): one on the team case, two who joined with her invite code, three who joined from her shared links.
  const people = [
    { k: 'hany', name: 'Dr Hany Mostafa', spec: 'perio', days: 70 },
    { k: 'rania', name: 'Dr Rania Salah', spec: 'ortho', days: 40, referred: true, firstExport: 33 },
    { k: 'mostafa', name: 'Dr Mostafa Gaber', spec: 'endo', days: 15, referred: true, firstExport: 2 },
    { k: 'dalia', name: 'Dr Dalia Hamed', spec: 'cosmetic', days: 18, share: 1 },
    { k: 'tamer', name: 'Dr Tamer Fikry', spec: 'implant', days: 6, share: 2 },
    { k: 'yasmin', name: 'Dr Yasmin Adly', spec: 'general', days: 1, share: 6 },
  ];
  const ids: Record<string, string> = {};
  for (const [i, p] of people.entries()) {
    const id = did(AREA.user, i + 1);
    ids[p.k] = id;
    const at = dayAt(p.days, 9 + i);
    await insert('users', {
      id,
      name: p.name,
      email: `demo.${p.k}${DEMO_MAIL}`,
      phone: `+2010009000${String(i + 1).padStart(2, '0')}`,
      password_hash: 'demo-account-no-login',
      role: 'user',
      status: 'active',
      email_verified_at: at,
      main_specialty: p.spec,
      marketing_opt_in: 0,
      referred_by: p.referred ? ME : null,
      signup_source: p.share ? 'share' : null,
      signup_visitor: p.share ? visitorId(`signup:${p.k}`) : null,
      signup_share_owner: p.share ? ME : null,
      created_at: at,
      updated_at: at,
    });
    add('colleagues');
  }

  // Money: two recharges (receipts in the file store), then a Pro month.
  const requests = [
    { n: 1, kind: 'topup', amount: 50_000, bonus: 5_000, days: 87, method: 'instapay' },
    { n: 2, kind: 'topup', amount: 20_000, bonus: 0, days: 30, method: 'vodafone_cash' },
    { n: 3, kind: 'plan', amount: pro?.price_monthly ?? 30_000, bonus: 0, days: 18, method: 'instapay' },
  ] as const;
  const subStart = dayAt(18, 9, 40);
  const subEnd = (() => {
    const d = new Date(subStart);
    d.setMonth(d.getMonth() + 1);
    return d.getTime();
  })();
  for (const r of requests) {
    const fileId = did(AREA.file, r.n);
    const key = createHash('sha256').update(`demo-receipt:${r.n}:${ME}`).digest('hex').slice(0, 48);
    await storage.put(key, pngBytes, 'image/png');
    const created = dayAt(r.days, 10, 5);
    await insert('files', { id: fileId, owner_user_id: ME, purpose: 'receipt', mime: 'image/png', size: pngBytes.length, sha256: createHash('sha256').update(pngBytes).digest('hex'), storage_key: key, created_at: created });
    const decided = created + 42 * 60_000;
    const plan = r.kind === 'plan';
    await insert('payment_requests', {
      id: did(AREA.request, r.n),
      user_id: ME,
      kind: r.kind,
      plan_id: plan ? (pro?.id ?? null) : null,
      billing: plan ? 'monthly' : null,
      amount: r.amount,
      method: r.method,
      reference_code: `DEMO${r.n}${ME.slice(0, 4).toUpperCase()}`,
      topup_amount: plan ? null : r.amount,
      topup_bonus: plan ? null : r.bonus,
      client_request_id: did(AREA.request, 100 + r.n),
      sender_phone: '+201001234567',
      transaction_ref: `DEMO-TXN-${r.n}`,
      receipt_file_id: fileId,
      status: 'approved',
      decided_at: decided,
      current_plan_snapshot: plan ? { planId: 'trial', name: 'Free trial', billing: null, endsAt: null, trialRemaining: 1 } : { planId: 'trial', name: 'Free trial', billing: null, endsAt: null, trialRemaining: 1 },
      preview: plan
        ? { kind: 'plan', amount: r.amount, isUpgrade: false, extraDays: 0, startsAt: iso(subStart), endsAt: iso(subEnd), scheduled: false }
        : { kind: 'topup', amount: r.amount, isUpgrade: false, extraDays: 0, startsAt: null, endsAt: null, scheduled: false, bonus: r.bonus },
      created_at: created,
      updated_at: decided,
    });
    add('payment requests');
    if (plan) {
      await insert('subscriptions', { id: did(AREA.sub, 1), user_id: ME, plan_id: pro!.id, billing: 'monthly', status: 'active', starts_at: subStart, ends_at: subEnd, price_paid: r.amount, extra_days: 0, source_request_id: did(AREA.request, r.n), source: 'payment', created_at: decided, updated_at: decided });
      await insert('notifications', { id: did(AREA.notice, 3), user_id: ME, type: 'payment_approved', data: { kind: 'plan', name: { en: pro!.name_en, ar: pro!.name_ar }, endsAt: iso(subEnd), startsAt: iso(subStart), scheduled: false, monthlyCases: pro!.cases_per_month }, read_at: decided + 3_600_000, created_at: decided });
      add('subscriptions');
    } else {
      await insert('wallet_ledger', { id: did(AREA.wallet, r.n * 10), user_id: ME, kind: 'topup', amount: r.amount, payment_request_id: did(AREA.request, r.n), created_at: decided });
      if (r.bonus > 0) await insert('wallet_ledger', { id: did(AREA.wallet, r.n * 10 + 1), user_id: ME, kind: 'bonus', amount: r.bonus, payment_request_id: did(AREA.request, r.n), created_at: decided });
      await insert('notifications', { id: did(AREA.notice, r.n), user_id: ME, type: 'payment_approved', data: { kind: 'topup', amount: r.amount, bonus: r.bonus, credited: r.amount + r.bonus }, read_at: decided + 3_600_000, created_at: decided });
      add('wallet rows', r.bonus > 0 ? 2 : 1);
    }
    add('notifications');
  }

  // The exports of the demo cases: from the wallet before the Pro month, from the plan after (what levels, the weekly goal, the streak and the portfolio count).
  for (const d of catalog.cases) {
    if (d.exported === undefined) continue;
    const at = dayAt(d.exported, d.exported === 0 ? 9 : 20, d.exported === 0 ? d.n : 30);
    const fromPlan = at >= subStart;
    await insert('quota_ledger', { id: did(AREA.quota, d.n), user_id: ME, case_uuid: syncId(d.n), event_id: did(AREA.quota, 1000 + d.n), source: fromPlan ? 'plan' : 'wallet', period_start: fromPlan ? subStart : null, counted_at: at, overage: 0, cycle: 1, reason: 'first', charged: fromPlan ? 0 : price, event_at: at, kind: 'export' });
    if (!fromPlan) await insert('wallet_ledger', { id: did(AREA.wallet, 100 + d.n), user_id: ME, kind: 'charge', amount: -price, case_ref: syncId(d.n), cycle: 1, created_at: at });
    add('exports');
  }

  // Invites: both colleagues exported their first case, so each paid her 2 cases.
  let k = 0;
  for (const p of people) {
    if (!p.referred) continue;
    k++;
    const at = dayAt(p.firstExport!, 15, 10);
    await insert('referral_rewards', { id: did(AREA.referral, k), inviter_id: ME, invitee_id: ids[p.k], inviter_amount: 2 * price, invitee_amount: 0, created_at: at });
    await insert('wallet_ledger', { id: did(AREA.wallet, 200 + k), user_id: ME, kind: 'bonus', amount: 2 * price, reason: `referral:inviter:${ids[p.k]}`, created_at: at });
    await insert('notifications', { id: did(AREA.notice, 10 + k), user_id: ME, type: 'referral_reward', data: { role: 'inviter', credits: 2, amount: 2 * price, trigger: 'first_export' }, read_at: p.firstExport! > 3 ? at + 7_200_000 : null, created_at: at });
    add('referral rewards');
    add('notifications');
  }

  // More in the bell: colleagues who joined from her links, and a colleague who named her specialist of a stage.
  await insert('notifications', { id: did(AREA.notice, 20), user_id: ME, type: 'share_signup', data: {}, read_at: dayAt(17, 21), created_at: dayAt(18, 11) });
  await insert('notifications', { id: did(AREA.notice, 21), user_id: ME, type: 'share_signup', data: {}, read_at: null, created_at: dayAt(1, 12, 40) });
  await insert('notifications', { id: did(AREA.notice, 22), user_id: ME, type: 'stage_specialist', data: { fromName: 'Dr Hany Mostafa', stageTitle: 'Restorative phase' }, read_at: null, created_at: dayAt(5, 18, 15), actor_id: ids.hany });
  add('notifications', 3);

  // The support chat: a question answered, and a second one answered while she was away (one unread reply).
  const thread = did(AREA.support, 1);
  const chat: Array<[string, string, number, string | null]> = [
    ['bot', 'Hello Dr Mona. Ask anything about CaseCapture here; a member of the team answers within working hours.', dayAt(9, 13, 2), 'greeting'],
    ['user', 'Hello, can I export a case in Arabic for a lecture in Riyadh next month?', dayAt(9, 13, 3), null],
    ['staff', 'Yes, Dr Mona. Open the case, go to Export and choose Arabic under "Slide language". The PowerPoint and the PDF are then fully right to left.', dayAt(9, 14, 20), null],
    ['user', 'شكرا، اشتغلت. ممكن أعرف إزاي أضيف لوجو العيادة على الملفات؟', dayAt(2, 19, 45), null],
    ['staff', 'From Settings, open "Clinic brand" and add your logo and colours. Every new export and shared link will carry them.', dayAt(2, 21, 5), null],
  ];
  await insert('support_threads', { id: thread, user_id: ME, status: 'open', needs_human: 0, last_message_at: chat[chat.length - 1]![2], last_user_message_at: chat[3]![2], unread_staff: 0, unread_user: 1, created_at: chat[0]![2] });
  for (const [i, [sender, body, at, botKey]] of chat.entries()) {
    await insert('support_messages', { thread_id: thread, sender, author_id: sender === 'user' ? ME : null, body, kind: 'text', bot_key: botKey, client_id: did(AREA.support, 100 + i), created_at: at });
  }
  add('support messages', chat.length);

  await run(sql`update users set wallet_balance = (select coalesce(sum(amount), 0) from wallet_ledger where user_id = ${ME}) where id = ${ME}`);
  return count;
}

/** What needs the device's demo pages, links and team case first. */
async function fillAfterDevice(): Promise<Record<string, number>> {
  const count: Record<string, number> = {};
  const add = (k: string, n = 1) => (count[k] = (count[k] ?? 0) + n);
  const like = `${PFX}%`;
  const colleagues = await all<{ id: string; email: string; name: string }>(sql`select id, email, name from users where email like ${'%' + DEMO_MAIL} order by email`);
  const idOf = (k: string) => colleagues.find((c) => c.email === `demo.${k}${DEMO_MAIL}`)?.id ?? null;

  // Patient pages: dated back to the first visit, opened by the patient and family, and the answers.
  const [lock] = await all<{ public_key: string }>(sql`select public_key from team_account_keys where user_id = ${ME}`);
  const pages = await all<{ id: string; case_ref: string }>(sql`select id, case_ref from patient_pages where user_id = ${ME} and case_ref like ${like} and revoked_at is null`);
  let a = 0;
  let pv = 0;
  let lowOpen = false;
  for (const p of pages) {
    const d = caseOfRef(p.case_ref);
    if (!d) continue;
    const first = [...d.visits].sort((x, y) => y - x)[0] ?? d.created;
    const visits: number[] = [];
    const devices = ['phone', 'phone', 'phone', 'tablet', 'pc'] as const;
    const people = int(2, 4);
    for (let i = 0; i < people; i++) {
      const vis = visitorId(`page:${p.id}:${i}`);
      const opened = dayAt(Math.max(0, first - int(0, Math.max(1, first))), int(9, 22), int(0, 59));
      const last = Math.min(now - 60_000, opened + int(1, 20) * DAY);
      const taps = (rnd() < 0.7 ? 8 : 0) | (rnd() < 0.5 ? 1 : 0) | (rnd() < 0.35 ? 32 : 0) | (rnd() < 0.3 ? 64 : 0) | (rnd() < 0.25 ? 16 : 0) | (rnd() < 0.3 ? 128 : 0);
      await insert('patient_page_visits', { id: did(AREA.pageVisit, ++pv), page_id: p.id, visitor: vis, opened_at: opened, last_seen_at: last, seconds: int(25, 260), scroll_pct: int(35, 100), device: pick(devices), country: 'EG', region: pick(['Cairo', 'Giza', 'Alexandria', 'Cairo', 'Qalyubia']), taps });
      visits.push(opened, last);
    }
    const lastOpen = Math.max(...visits);
    await run(sql`update patient_pages set created_at = ${dayAt(first, 15, 0)}, open_count = ${people * int(2, 6)}, last_opened_at = ${lastOpen} where id = ${p.id}`);
    add('page visits', people);
    if (!lock) continue;
    for (const s of answersOf(d)) {
      const at = Math.min(now - 5 * 60_000, dayAt(s.at[0], s.at[1], int(0, 55)));
      if (now - at > 60 * DAY) continue;
      const answer: Record<string, unknown> = { kind: s.kind, value: s.value, ...(s.ref ? { ref: s.ref } : {}), ...(s.note ? { note: s.note } : {}), ...(s.share ? { share: true } : {}), at };
      const box = await sealAnswer(lock.public_key, answer);
      const handled = s.open ? null : at + int(1, 6) * 3_600_000;
      await insert('patient_page_answers', { id: did(AREA.answer, ++a), page_id: p.id, owner_user_id: ME, box, urgent: s.kind === 'feel' && s.value === 'call' ? 1 : 0, created_at: at, handled_at: handled && handled < now ? handled : null });
      if (s.open && ((s.kind === 'rating' && Number(s.value) <= 3) || (s.kind === 'feel' && s.value !== 'fine'))) lowOpen = true;
      add('patient answers');
    }
  }
  if (lowOpen) {
    await insert('notifications', { id: did(AREA.notice, 40), user_id: ME, type: 'patient_low', data: {}, read_at: null, created_at: dayAt(0, 10, 5) });
    add('notifications');
  }

  // Shared links: dated back to the export, visited by colleagues in Egypt and the Gulf; three of them signed up.
  const links = await all<{ id: string; case_ref: string }>(sql`select id, case_ref from share_links where user_id = ${ME} and case_ref like ${like} and revoked_at is null order by case_ref`);
  const signups = [
    ['dalia', idOf('dalia')],
    ['tamer', idOf('tamer')],
    ['yasmin', idOf('yasmin')],
  ] as const;
  let sv = 0;
  for (const [li, l] of links.entries()) {
    const d = caseOfRef(l.case_ref);
    if (!d) continue;
    const made = dayAt(Math.min(d.exported ?? 7, 7), 21, 0);
    const n = int(14, 30);
    let lastOpen = made;
    for (let i = 0; i < n; i++) {
      const opened = Math.min(now - 30 * 60_000, made + Math.floor(rnd() * (now - made)));
      lastOpen = Math.max(lastOpen, opened);
      const where = pick([
        ['EG', 'Cairo', 'Cairo'],
        ['EG', 'Cairo', 'Nasr City'],
        ['EG', 'Giza', 'Sheikh Zayed'],
        ['EG', 'Alexandria', 'Alexandria'],
        ['EG', 'Dakahlia', 'Mansoura'],
        ['SA', 'Riyadh', 'Riyadh'],
        ['SA', 'Makkah', 'Jeddah'],
        ['AE', 'Dubai', 'Dubai'],
        ['KW', 'Al Asimah', 'Kuwait City'],
      ] as const);
      // who signed up from which link: the first link brought two colleagues, the second one (or the first again) the third
      const slot = li === 0 && i < 2 ? i : (links.length > 1 ? li === 1 && i === 0 : li === 0 && i === 2) ? 2 : -1;
      const signup = slot >= 0 && signups[slot]![1] ? signups[slot]! : null;
      const cta = signup ? 'signup' : rnd() < 0.12 ? 'signup' : rnd() < 0.08 ? 'forward' : null;
      const visitor = signup ? visitorId(`signup:${signup[0]}`) : visitorId(`share:${l.id}:${i}`);
      await insert('share_visits', {
        id: did(AREA.shareVisit, ++sv),
        share_id: l.id,
        visitor,
        owner_user_id: ME,
        opened_at: opened,
        last_seen_at: opened + int(20, 400) * 1000,
        seconds: int(15, 420),
        scroll_pct: int(20, 100),
        cta,
        signup_user_id: signup ? signup[1] : null,
        device: pick(['phone', 'phone', 'phone', 'pc', 'tablet']),
        country: where[0],
        region: where[1],
        city: where[2],
        asked: 0, // a question needs its locked text too (share_asks): none here
        downloaded: rnd() < 0.1 ? 1 : 0,
      });
    }
    for (const label of ['Frontal smile', 'Upper occlusal', 'Right buccal', 'Panoramic X-ray']) {
      await run(sql`insert into share_zooms (share_id, label, n) values (${l.id}, ${label}, ${int(1, 9)}) on conflict(share_id, label) do update set n = excluded.n`);
    }
    await run(sql`update share_links set created_at = ${made}, first_opened_at = ${made + 3_600_000}, last_opened_at = ${lastOpen}, open_count = ${n + int(3, 12)} where id = ${l.id}`);
    if (li === 0 && idOf('hany')) await run(sql`insert into share_follows (share_id, user_id, created_at) values (${l.id}, ${idOf('hany')}, ${made + DAY}) on conflict do nothing`);
    add('shared links visited');
    add('share visits', n);
  }

  // The team case: a periodontist colleague joined it and commented.
  const teams = await all<{ id: string }>(sql`select id from team_cases where lead_id = ${ME} and charge_ref like ${like}`);
  const hany = idOf('hany');
  for (const t of teams) {
    if (!hany) break;
    await run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values (${t.id}, ${hany}, 'contributor', ${dayAt(4, 17, 30)}) on conflict do nothing`);
    await insert('notifications', { id: did(AREA.notice, 30), user_id: ME, type: 'shared_joined', data: { teamCaseId: t.id, fromName: 'Hany Mostafa' }, read_at: dayAt(4, 20), created_at: dayAt(4, 17, 31), actor_id: hany });
    await insert('notifications', { id: did(AREA.notice, 31), user_id: ME, type: 'shared_activity', data: { teamCaseId: t.id, fromName: 'Hany Mostafa', kind: 'comment' }, read_at: null, created_at: dayAt(1, 16, 10), actor_id: hany });
    await run(sql`update team_cases set active_at = ${now}, changed_at = ${now} where id = ${t.id}`);
    add('team members');
    add('notifications', 2);
    break;
  }
  if (!lock && pages.length) count['answers skipped: no account lock'] = 1;
  return count;
}

try {
  if (mode === 'clear') {
    await clearOwnRows();
    await clearServiceRows();
    console.log('Demo rows removed (server side). Run __ccDemoClear() in the browser for the device side.');
  } else {
    await clearOwnRows();
    const a = await fillAccount();
    const b = await fillAfterDevice();
    console.log('Demo rows written:', JSON.stringify({ ...a, ...b }));
    const [pages] = await all<{ n: number }>(sql`select count(*) as n from patient_pages where user_id = ${ME} and case_ref like ${PFX + '%'}`);
    if (!pages?.n) console.log('No demo patient pages yet: run __ccDemoFill() in the browser, then this script again for the answers and visits.');
  }
} finally {
  await handle.close();
}

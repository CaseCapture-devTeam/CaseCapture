import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  appSettings,
  caseFingerprints,
  files,
  packs,
  paymentRequests,
  plans,
  quotaLedger,
  sessions,
  subscriptions,
  usageEvents,
  users,
  walletLedger,
} from '../db/schema.js';
import { seedSimpleTestCatalog } from './simpleCatalog.js';

/**
 * A small, hand-made world for the Insights tests: 20 dentists (one suspended), one staff member whose data must never
 * show up, payments, sessions and anonymous usage events. Every number the tests expect can be counted on paper from this file.
 *
 * "Now" is Friday 2 Oct 2026, 12:00 UTC. Egypt is on summer time (UTC+3) until 29 Oct 2026 and on UTC+2 before 24 Apr 2026.
 */
export const NOW = Date.UTC(2026, 9, 2, 12, 0, 0);
const at = (month: number, day: number, hour = 12, minute = 0, year = 2026) => Date.UTC(year, month - 1, day, hour, minute);

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  androidPhone: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  androidTablet: 'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
};

export type FixtureKey =
  | 'A' | 'B' | 'C' | 'D' | 'E' | 'T'
  | 'F' | 'G' | 'G2' | 'G3' | 'H' | 'H2' | 'I' | 'J' | 'K' | 'L' | 'M' | 'P' | 'Q' | 'R'
  | 'S';

export type FixtureIds = Record<FixtureKey, string>;

let serial = 0;

/** Put the fixture into `db` (a migrated database; the small sample catalogue with its Monthly plan is added when it is not there yet) and return each person's id. */
export async function seedInsightsFixture(db: Db): Promise<FixtureIds> {
  const [existing] = await db.select({ id: plans.id }).from(plans).where(eq(plans.code, 'monthly'));
  if (!existing) await seedSimpleTestCatalog({ db });
  // The settings the opportunity definitions read: 2 free cases, 10 EGP (1000 piasters) per case. The Monthly plan costs 100 EGP.
  await db.insert(appSettings).values({ key: 'trial_cases', value: 2 }).onConflictDoUpdate({ target: appSettings.key, set: { value: 2 } });
  await db.insert(appSettings).values({ key: 'credits', value: { pricePerCase: 1000 } }).onConflictDoUpdate({ target: appSettings.key, set: { value: { pricePerCase: 1000 } } });
  const [monthly] = await db.select().from(plans).where(eq(plans.code, 'monthly'));
  if (!monthly) throw new Error('The sample catalogue (Monthly plan) could not be seeded.');

  const ids = {} as FixtureIds;
  type PersonValues = Omit<Partial<typeof users.$inferInsert>, 'createdAt' | 'lastLoginAt'> & { createdAt: number; lastLoginAt?: number | null };
  const person = async (key: FixtureKey, values: PersonValues) => {
    serial += 1;
    const { createdAt, lastLoginAt, ...rest } = values;
    const id = randomUUID();
    await db.insert(users).values({
      id,
      name: `Fixture ${key}`,
      email: `fixture-${key.toLowerCase()}-${serial}@example.com`,
      phone: `+20109${String(serial).padStart(7, '0')}`,
      passwordHash: 'not-a-real-hash',
      role: 'user',
      createdAt: new Date(createdAt),
      lastLoginAt: lastLoginAt == null ? null : new Date(lastLoginAt),
      ...rest,
    });
    ids[key] = id;
    return id;
  };

  // ---- people ----------------------------------------------------------------------------------------------------
  // Registered inside the last 30 days
  await person('A', { createdAt: at(9, 20, 10), lastLoginAt: at(9, 21, 11), mainSpecialty: 'ortho', governorate: 'cairo', clinicType: 'private' });
  await person('B', { createdAt: at(9, 22, 10), mainSpecialty: 'ortho', governorate: 'cairo', clinicType: 'private' });
  await person('C', { createdAt: at(9, 25, 10), lastLoginAt: at(9, 25, 11), governorate: 'giza', clinicType: 'center' });
  await person('D', { createdAt: at(9, 30, 7), lastLoginAt: at(9, 30, 8), mainSpecialty: 'endo', governorate: 'alexandria', clinicType: 'private' });
  await person('E', { createdAt: at(10, 1, 9) });
  await person('T', { createdAt: NOW - 3 * 86_400_000 }); // exactly three days old: still counts as "3+ days ago"
  // Older dentists
  await person('F', { createdAt: at(6, 1), lastLoginAt: at(8, 1), mainSpecialty: 'endo', governorate: 'cairo', clinicType: 'hospital' });
  await person('G', { createdAt: at(5, 1), mainSpecialty: 'ortho' });
  await person('G2', { createdAt: at(5, 2) });
  await person('G3', { createdAt: at(5, 3) });
  await person('H', { createdAt: at(5, 10), mainSpecialty: 'perio' });
  await person('H2', { createdAt: at(5, 11) });
  await person('I', { createdAt: at(5, 12), walletBalance: 1500 });
  await person('J', { createdAt: at(5, 13), walletBalance: 2000 });
  await person('K', { createdAt: at(5, 14), walletBalance: 0 });
  await person('L', { createdAt: at(6, 10), lastLoginAt: at(7, 2) });
  await person('M', { createdAt: at(6, 15), status: 'suspended', suspendedReason: 'test' });
  await person('P', { createdAt: at(6, 16), lastLoginAt: at(9, 28, 8), walletBalance: 5000 });
  await person('Q', { createdAt: at(6, 17), lastLoginAt: at(9, 28, 8), trialLimitOverride: 5 });
  await person('R', { createdAt: at(6, 18), lastLoginAt: at(9, 28, 8), trialLimitOverride: 1 });
  // Where people first met us (the "signup sources" of Insights). Set on people who already exist, so no other count changes.
  // K is the inviter of the three "invite" dentists; nobody else is invited by anybody. Source beats invite: C came from a shared link AND has an inviter.
  const source = (key: FixtureKey, values: { signupSource?: 'share' | 'file'; referredBy?: string }) => db.update(users).set(values).where(eq(users.id, ids[key]));
  await source('A', { signupSource: 'share' });
  await source('B', { signupSource: 'file' });
  await source('C', { signupSource: 'share', referredBy: ids.K });
  await source('D', { referredBy: ids.K });
  await source('F', { signupSource: 'share' });
  await source('G', { signupSource: 'file' });
  await source('G2', { referredBy: ids.K });
  await source('H', { referredBy: ids.K });
  // A staff member: nothing of theirs may ever appear in any number
  await person('S', { createdAt: at(4, 1), role: 'viewer', mainSpecialty: 'ortho', governorate: 'cairo', clinicType: 'private' });

  // ---- usage events ----------------------------------------------------------------------------------------------
  const events: (typeof usageEvents.$inferInsert)[] = [];
  const ev = (who: FixtureKey, type: string, ms: number, data: unknown = {}) =>
    events.push({ userId: ids[who], eventId: randomUUID(), type, occurredAt: new Date(ms), deviceId: 'device-1', data });
  const created = (who: FixtureKey, ms: number, specialty = 'ortho') => ev(who, 'case_created', ms, { caseId: randomUUID(), specialty, caseTypeIndex: 1 });
  const exported = (who: FixtureKey, ms: number, formats: string[], specialty = 'ortho') =>
    ev(who, 'case_exported', ms, { caseId: randomUUID(), specialty, caseTypeIndex: 1, formats, slideCount: 5, photoCount: 10 });
  const feature = (who: FixtureKey, ms: number, name: string) => ev(who, 'feature_used', ms, { feature: name });

  created('A', at(9, 20, 10)); // Sunday 13:00 in Cairo
  exported('A', at(9, 21, 10, 30), ['pptx', 'pdf']); // Monday 13:30
  feature('A', at(9, 21, 10, 40), 'ocr');
  feature('A', at(9, 21, 10, 41), 'ocr');
  feature('A', at(9, 21, 10, 42), 'backup');
  ev('A', 'app_opened', at(9, 29, 9));
  feature('B', at(9, 22, 11), 'ocr');
  ev('B', 'app_opened', at(9, 10, 9)); // before B signed up (a device clock that was wrong): never counts as activity
  for (let i = 0; i < 11; i++) exported('H', at(9, 25, 21, 30), ['pptx']); // Saturday 00:30 in Cairo, eleven different cases
  for (let i = 0; i < 10; i++) exported('H2', at(9, 26, 9, 15), ['pdf']); // Saturday 12:15, ten different cases
  exported('J', at(9, 30, 21, 30), ['html', 'pptx']); // Thursday 00:30 in Cairo
  // Long ago (only the 365-day range sees these). Egypt was on UTC+2 then: 22:30 UTC is 00:30 the next day.
  created('F', at(3, 1, 22, 30), 'endo'); // Sunday 22:30 UTC -> Monday 00:30
  exported('F', at(3, 1, 22, 45), ['pdf'], 'endo');
  feature('F', at(3, 1, 22, 50), 'ocr');
  // H2 exported once in the PREVIOUS 90-day period (5 Jun is between 5 Apr and 4 Jul): the only export and the only event-only activity there.
  // Only the 365-day range also sees it as a normal event (one more pdf and one more cell: Friday 13:00 in Cairo).
  exported('H2', at(6, 5, 10), ['pdf']);
  // Staff: excluded everywhere
  created('S', at(9, 21, 10));
  exported('S', at(9, 21, 10, 30), ['html']);
  feature('S', at(9, 21, 10, 31), 'restore');
  for (let i = 0; i < events.length; i += 40) await db.insert(usageEvents).values(events.slice(i, i + 40));

  // ---- cases (anonymous fingerprints) ----------------------------------------------------------------------------
  const fp = async (who: FixtureKey, values: { specialty: string | null; createdAt: number; firstExportedAt?: number; status?: string; formats?: string[] }) => {
    await db.insert(caseFingerprints).values({
      userId: ids[who],
      caseUuid: randomUUID(),
      specialty: values.specialty,
      status: values.status ?? 'draft',
      createdAt: new Date(values.createdAt),
      firstExportedAt: values.firstExportedAt ? new Date(values.firstExportedAt) : null,
      lastExportedAt: values.firstExportedAt ? new Date(values.firstExportedAt) : null,
      exportCount: values.firstExportedAt ? 1 : 0,
      formats: values.formats ?? [],
    });
  };
  await fp('A', { specialty: 'ortho', createdAt: at(9, 20, 10), firstExportedAt: at(9, 21, 10, 30), status: 'completed', formats: ['pptx', 'pdf'] });
  await fp('A', { specialty: 'ortho', createdAt: at(8, 10), firstExportedAt: at(8, 11), status: 'completed', formats: ['pptx'] });
  await fp('B', { specialty: 'ortho', createdAt: at(9, 22, 10) });
  await fp('F', { specialty: 'endo', createdAt: at(3, 1, 22, 30), firstExportedAt: at(3, 1, 22, 45), status: 'completed', formats: ['pdf'] });
  await fp('S', { specialty: 'ortho', createdAt: at(9, 21, 10), firstExportedAt: at(9, 21, 10, 30), status: 'completed' });
  // Everybody else who is meant to "have created a case" gets one draft with no specialty
  for (const who of ['G', 'G2', 'G3', 'H', 'H2', 'I', 'J', 'K', 'M', 'P', 'Q', 'R'] as const) await fp(who, { specialty: null, createdAt: at(8, 1) });

  // ---- counted cases (the quota ledger): trial cases, one plan case, one wallet case ----------------------------
  const counted = async (who: FixtureKey, source: 'trial' | 'plan' | 'wallet', ms: number) => {
    await db.insert(quotaLedger).values({ userId: ids[who], caseUuid: randomUUID(), eventId: randomUUID(), source, countedAt: new Date(ms), charged: source === 'wallet' ? 1000 : 0 });
  };
  await counted('F', 'trial', at(3, 1)); // F used both free cases (limit 2) and never paid
  await counted('F', 'trial', at(3, 2));
  await counted('M', 'trial', at(7, 1)); // suspended: must not be offered anything
  await counted('M', 'trial', at(7, 2));
  await counted('P', 'trial', at(7, 3)); // used both free cases, then paid (a top-up below)
  await counted('P', 'trial', at(7, 4));
  for (const day of [5, 6, 7]) await counted('Q', 'trial', at(7, day)); // 3 used of 5 (the owner gave Q 5 free cases)
  await counted('R', 'trial', at(7, 8)); // 1 used of 1 (the owner gave R only 1)
  await counted('D', 'wallet', at(9, 30, 7, 30)); // D's export is only visible in the ledger
  await counted('L', 'plan', at(7, 1)); // L exported long ago and went quiet

  // ---- wallet books ----------------------------------------------------------------------------------------------
  const wallet = async (who: FixtureKey, kind: 'topup' | 'charge', amount: number, ms: number) => {
    await db.insert(walletLedger).values({ userId: ids[who], kind, amount, createdAt: new Date(ms), ...(kind === 'charge' ? { caseRef: randomUUID(), cycle: 1 } : {}) });
  };
  await wallet('I', 'topup', 1500, at(8, 1)); // 1 case of credit left
  await wallet('J', 'topup', 2000, at(8, 2)); // 2 cases of credit
  await wallet('K', 'topup', 1000, at(8, 3));
  await wallet('K', 'charge', -1000, at(8, 4)); // spent it all: 0 cases left
  await wallet('P', 'topup', 5000, at(9, 12)); // 5 cases

  // ---- subscriptions (Monthly plan) ------------------------------------------------------------------------------
  const sub = async (who: FixtureKey, status: 'active' | 'scheduled', start: number, end: number) => {
    await db.insert(subscriptions).values({ userId: ids[who], planId: monthly.id, billing: 'monthly', status, startsAt: new Date(start), endsAt: new Date(end), pricePaid: 10_000 });
  };
  await sub('G', 'active', at(9, 10), at(10, 7)); // ends in 5 days, nothing queued: the one "plan ends soon"
  await sub('G2', 'active', at(9, 5), at(10, 5)); // ends in 3 days but a renewal is queued
  await sub('G2', 'scheduled', at(10, 5), at(11, 4));
  await sub('G3', 'active', at(9, 20), at(10, 20)); // ends in 18 days

  // ---- payments --------------------------------------------------------------------------------------------------
  const [pack] = await db.insert(packs).values({ code: 'extra5', nameEn: 'Extra 5', nameAr: 'إضافية', cases: 5, price: 3000 }).returning();
  const payment = async (
    who: FixtureKey,
    values: { kind: 'plan' | 'topup' | 'pack'; amount: number; status: 'approved' | 'pending'; decidedAt?: number },
  ) => {
    serial += 1;
    const fileId = randomUUID();
    await db.insert(files).values({ id: fileId, ownerUserId: ids[who], purpose: 'receipt', mime: 'image/png', size: 1, sha256: 'x', storageKey: `fixture-${serial}` });
    await db.insert(paymentRequests).values({
      userId: ids[who],
      kind: values.kind,
      planId: values.kind === 'plan' ? monthly.id : null,
      billing: values.kind === 'plan' ? 'monthly' : null,
      packId: values.kind === 'pack' ? pack!.id : null,
      topupAmount: values.kind === 'topup' ? values.amount : null,
      amount: values.amount,
      method: 'instapay',
      referenceCode: `CC-FIX-${serial}`,
      senderPhone: '01011112222',
      transactionRef: `TX-${serial}`,
      receiptFileId: fileId,
      status: values.status,
      decidedAt: values.decidedAt ? new Date(values.decidedAt) : null,
      currentPlanSnapshot: {},
      preview: {},
    });
  };
  await payment('G', { kind: 'plan', amount: 10_000, status: 'approved', decidedAt: at(9, 10) });
  await payment('P', { kind: 'topup', amount: 5000, status: 'approved', decidedAt: at(9, 12) });
  await payment('J', { kind: 'pack', amount: 3000, status: 'approved', decidedAt: at(9, 12, 15) });
  await payment('A', { kind: 'plan', amount: 10_000, status: 'approved', decidedAt: at(10, 1, 9) });
  await payment('G2', { kind: 'plan', amount: 10_000, status: 'approved', decidedAt: at(11, 15, 12, 0, 2025) }); // the oldest month of the 12-month window
  await payment('P', { kind: 'topup', amount: 7000, status: 'approved', decidedAt: at(10, 20, 12, 0, 2025) }); // too old: before the window
  await payment('C', { kind: 'plan', amount: 99_999, status: 'pending' }); // not approved: never counted

  // ---- sign-ins by device ----------------------------------------------------------------------------------------
  const session = async (who: FixtureKey, userAgent: string | null, lastUsed: number) => {
    serial += 1;
    await db.insert(sessions).values({
      userId: ids[who],
      familyId: randomUUID(),
      tokenHash: `fixture-session-${serial}`,
      userAgent,
      expiresAt: new Date(NOW + 30 * 86_400_000),
      lastUsedAt: new Date(lastUsed),
    });
  };
  await session('A', UA.iphone, at(9, 21));
  await session('A', UA.windows, at(9, 22));
  await session('B', UA.iphone, at(9, 23));
  await session('C', UA.androidPhone, at(9, 25));
  await session('D', UA.androidTablet, at(9, 30));
  await session('E', UA.mac, at(10, 1));
  await session('T', null, at(10, 1));
  await session('F', UA.ipad, at(8, 1)); // only the 90 and 365 day ranges see this one
  await session('S', UA.windows, at(9, 30));

  return ids;
}

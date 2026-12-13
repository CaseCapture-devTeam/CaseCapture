import { describe, expect, it } from 'vitest';
import { AUTO_CHECKS, paymentsAutoSettingsSchema, type AutoCheckId, type PaymentsAutoSettings, type ReceiptRead } from '@casecapture/shared';
import { DEFAULT_PAYMENTS_AUTO, decideAuto, parsePaymentsAuto, readOf, receivingFor, type AutoInput } from './rechargeAuto.js';

const NOW = Date.UTC(2026, 9, 12, 12, 0, 0);
const HOUR = 60 * 60 * 1000;

const settings = (patch: Partial<PaymentsAutoSettings> = {}): PaymentsAutoSettings => ({ ...DEFAULT_PAYMENTS_AUTO, auto: { instapay: true, vodafone_cash: true }, dryRun: false, ...patch });

const goodRead = (): ReceiptRead => ({
  app: 'instapay',
  status: 'success',
  amount: 20000,
  ref: 'REF123456',
  receiver: 'casecapture@instapay',
  paidAt: NOW - 2 * HOUR,
  confidence: 0.93,
  imageHash: 'a'.repeat(64),
  by: 'server',
});

const instructions = { instapay: { ipa: 'casecapture@instapay', holder: 'Case Capture', link: '' }, vodafone_cash: { number: '+201000000000', holder: 'Dr Owner' } };

function input(patch: Partial<AutoInput> = {}): AutoInput {
  return {
    settings: settings(),
    method: 'instapay',
    amount: 20000,
    referenceCode: 'CC-AB12CD',
    senderPhone: '+201012345678',
    accountPhone: '+201012345678',
    typedRef: null,
    read: goodRead(),
    receiving: receivingFor(instructions, 'instapay'),
    facts: { refTaken: false, hashTaken: false, approvedBefore: 3, autoToday: 0 },
    now: NOW,
    ...patch,
  };
}

const failed = (d: ReturnType<typeof decideAuto>) => d.checks.filter((c) => !c.ok).map((c) => c.id);

describe('decideAuto', () => {
  it('approves when every check passes and the method is switched on live', () => {
    const d = decideAuto(input());
    expect(d.checks.map((c) => c.id)).toEqual([...AUTO_CHECKS]);
    expect(failed(d)).toEqual([]);
    expect(d).toMatchObject({ mode: 'live', outcome: 'approve', at: NOW });
  });

  // One row per check: the change that makes exactly that check fail, and the note it carries.
  const cases: [AutoCheckId, Partial<AutoInput>, string][] = [
    ['amount', { read: { ...goodRead(), amount: 19000 } }, 'picture 190 EGP, request 200 EGP'],
    ['amount', { read: { ...goodRead(), amount: undefined } }, 'missing'],
    ['receiver', { read: { ...goodRead(), receiver: '01099998888' } }, 'not our number or name'],
    ['receiver', { read: { ...goodRead(), receiver: undefined } }, 'missing'],
    ['receiver', { read: { ...goodRead(), receiver: 'someone else' }, receiving: { numbers: [], names: [] } }, 'no receiving number is set in Settings'],
    ['ref_unused', { facts: { refTaken: true, hashTaken: false, approvedBefore: 3, autoToday: 0 } }, 'this transaction id was used before'],
    ['ref_unused', { read: { ...goodRead(), ref: undefined }, typedRef: null }, 'missing'],
    ['ref_unused', { typedRef: 'OTHER-ID-99' }, 'typed id differs from the picture'],
    ['image_unique', { facts: { refTaken: false, hashTaken: true, approvedBefore: 3, autoToday: 0 } }, 'this picture was sent before'],
    ['image_unique', { read: { ...goodRead(), imageHash: undefined } }, 'missing'],
    ['recent', { read: { ...goodRead(), paidAt: NOW - 25 * HOUR } }, 'older than 24 hours'],
    ['recent', { read: { ...goodRead(), paidAt: NOW + HOUR } }, 'paid in the future'],
    ['recent', { read: { ...goodRead(), paidAt: undefined } }, 'missing'],
    ['method', { read: { ...goodRead(), app: 'vodafone_cash' } }, 'picture is Vodafone Cash, method chosen InstaPay'],
    ['method', { method: 'vodafone_cash', receiving: receivingFor(instructions, 'vodafone_cash'), read: { ...goodRead(), app: 'instapay', receiver: '01000000000' } }, 'picture is InstaPay, method chosen Vodafone Cash'],
    ['method', { read: { ...goodRead(), app: 'unknown' } }, 'missing'],
    ['method', { read: { ...goodRead(), app: undefined } }, 'missing'],
    ['status', { read: { ...goodRead(), status: 'pending' } }, 'picture says pending'],
    ['status', { read: { ...goodRead(), status: 'failed' } }, 'picture says failed'],
    ['status', { read: { ...goodRead(), status: 'not_a_receipt' } }, 'picture says not a receipt'],
    ['status', { read: { ...goodRead(), status: undefined } }, 'missing'],
    ['unedited', { read: { ...goodRead(), edited: true } }, 'the reader thinks the picture was edited'],
    ['sender', { senderPhone: '+201055550000' }, 'sender phone is not the account phone'],
    ['history', { facts: { refTaken: false, hashTaken: false, approvedBefore: 0, autoToday: 0 } }, 'first payment of this dentist'],
    ['cap', { amount: 60000, read: { ...goodRead(), amount: 60000 } }, 'above 500 EGP'],
    ['cap', { facts: { refTaken: false, hashTaken: false, approvedBefore: 3, autoToday: 90000 } }, 'daily limit of 1,000 EGP reached'],
  ];
  it.each(cases)('the %s check fails alone (%#)', (id, patch, note) => {
    const d = decideAuto(input(patch));
    expect(failed(d)).toEqual([id]);
    expect(d.checks.find((c) => c.id === id)!.note).toBe(note);
    expect(d.outcome).toBe('hold');
    expect(d.mode).toBe('live');
  });

  it('a read with nothing but the id fails every check that needs a field, each saying "missing"', () => {
    const d = decideAuto(input({ read: { ref: 'REF123456' } }));
    expect(failed(d)).toEqual(['method', 'status', 'amount', 'receiver', 'image_unique', 'recent']);
    for (const id of ['method', 'status', 'amount', 'receiver', 'image_unique', 'recent'] as const) expect(d.checks.find((c) => c.id === id)!.note).toBe('missing');
    expect(d.outcome).toBe('hold');
  });

  it('accepts the reference code, the number (any spelling) or the address as the receiver', () => {
    const ok = (receiver: string, method: 'instapay' | 'vodafone_cash' = 'instapay') =>
      failed(decideAuto(input({ method, read: { ...goodRead(), receiver }, receiving: receivingFor(instructions, method) }))).includes('receiver') === false;
    expect(ok('Payment note cc-ab12cd thanks')).toBe(true);
    expect(ok('CC - AB12 CD')).toBe(true);
    expect(ok('CASECAPTURE@instapay')).toBe(true);
    expect(ok('Case Capture')).toBe(true);
    expect(ok('+20 100 000 0000', 'vodafone_cash')).toBe(true);
    expect(ok('0100 000 0000', 'vodafone_cash')).toBe(true);
    expect(ok('01000000001', 'vodafone_cash')).toBe(false);
    expect(ok('Dr Other', 'vodafone_cash')).toBe(false);
  });

  it('sender and account phones are compared after normalising (01012345678 = +201012345678)', () => {
    expect(failed(decideAuto(input({ senderPhone: '01012345678', accountPhone: '+201012345678' })))).toEqual([]);
    expect(failed(decideAuto(input({ senderPhone: '+201012345678', accountPhone: '01012345678' })))).toEqual([]);
  });

  it('without "hold the first payment", a brand-new dentist passes the history check', () => {
    const d = decideAuto(input({ settings: settings({ holdFirst: false }), facts: { refTaken: false, hashTaken: false, approvedBefore: 0, autoToday: 0 } }));
    expect(failed(d)).toEqual([]);
    expect(d.outcome).toBe('approve');
  });

  it('no limits (null) never hold on the cap', () => {
    const big = { ...goodRead(), amount: 5_000_000 };
    const d = decideAuto(input({ amount: 5_000_000, read: big, settings: settings({ holdAbove: null, dailyCap: null }), facts: { refTaken: false, hashTaken: false, approvedBefore: 3, autoToday: 9_000_000 } }));
    expect(failed(d)).toEqual([]);
  });

  it('the recent window follows the owner\'s hours', () => {
    const read = { ...goodRead(), paidAt: NOW - 30 * HOUR };
    expect(failed(decideAuto(input({ read })))).toEqual(['recent']);
    expect(failed(decideAuto(input({ read, settings: settings({ recentHours: 48 }) })))).toEqual([]);
  });

  describe('mode and outcome', () => {
    it('dry run: the same checks, the label says what it WOULD do', () => {
      expect(decideAuto(input({ settings: settings({ dryRun: true }) }))).toMatchObject({ mode: 'dry_run', outcome: 'approve' });
      expect(decideAuto(input({ settings: settings({ dryRun: true }), amount: 1 }))).toMatchObject({ mode: 'dry_run', outcome: 'hold' });
    });

    it('a method that is switched off never approves, whatever the checks say (mode "off"), and its checks are still listed', () => {
      const d = decideAuto(input({ settings: settings({ auto: { instapay: false, vodafone_cash: true } }) }));
      expect(failed(d)).toEqual([]);
      expect(d.checks).toHaveLength(AUTO_CHECKS.length);
      expect(d).toMatchObject({ mode: 'off', outcome: 'hold' });
      // the other method is on
      expect(decideAuto(input({ method: 'vodafone_cash', receiving: receivingFor(instructions, 'vodafone_cash'), read: { ...goodRead(), app: 'vodafone_cash', receiver: '01000000000' } }))).toMatchObject({ mode: 'live', outcome: 'approve' });
    });

    it('the shipped default (both methods off, dry run on) labels every request as a dry run, so the owner sees what would happen', () => {
      expect(decideAuto(input({ settings: DEFAULT_PAYMENTS_AUTO }))).toMatchObject({ mode: 'dry_run', outcome: 'approve' });
      expect(decideAuto(input({ settings: DEFAULT_PAYMENTS_AUTO, amount: 1 }))).toMatchObject({ mode: 'dry_run', outcome: 'hold' });
    });

    // The whole matrix: dry run x this method's own switch x every check passing / one failing. Only live + approve may ever approve anything.
    const matrix: { dryRun: boolean; methodOn: boolean; pass: boolean; mode: 'dry_run' | 'live' | 'off'; outcome: 'approve' | 'hold' }[] = [
      { dryRun: true, methodOn: true, pass: true, mode: 'dry_run', outcome: 'approve' },
      { dryRun: true, methodOn: true, pass: false, mode: 'dry_run', outcome: 'hold' },
      { dryRun: true, methodOn: false, pass: true, mode: 'dry_run', outcome: 'approve' },
      { dryRun: true, methodOn: false, pass: false, mode: 'dry_run', outcome: 'hold' },
      { dryRun: false, methodOn: true, pass: true, mode: 'live', outcome: 'approve' },
      { dryRun: false, methodOn: true, pass: false, mode: 'live', outcome: 'hold' },
      { dryRun: false, methodOn: false, pass: true, mode: 'off', outcome: 'hold' },
      { dryRun: false, methodOn: false, pass: false, mode: 'off', outcome: 'hold' },
    ];
    it.each(matrix)('dry run $dryRun, method on $methodOn, all checks pass $pass -> $mode / $outcome', ({ dryRun, methodOn, pass, mode, outcome }) => {
      const d = decideAuto(input({ settings: settings({ dryRun, auto: { instapay: methodOn, vodafone_cash: methodOn } }), ...(pass ? {} : { amount: 1 }) }));
      expect(d).toMatchObject({ mode, outcome });
      expect(d.checks).toHaveLength(AUTO_CHECKS.length);
      expect(failed(d).length === 0).toBe(pass);
      // nothing is approved by itself unless the mode is live
      expect(d.mode === 'live' && d.outcome === 'approve').toBe(dryRun === false && methodOn && pass);
    });

    it('one failing check in live mode is a hold, and the decision keeps all eleven lines', () => {
      const d = decideAuto(input({ read: { ...goodRead(), amount: 1 } }));
      expect(d).toMatchObject({ mode: 'live', outcome: 'hold' });
      expect(d.checks).toHaveLength(11);
    });
  });

  describe('InstaPay paid to a phone number', () => {
    // A real InstaPay success screen says "To Instapay <masked name> 010xxxxxxxx" when the money goes to a phone number.
    const withPhone = { ...instructions, instapay: { ...instructions.instapay, number: '+201099887766' } };
    const toPhone = (receiver: string, stored: unknown = withPhone) => failed(decideAuto(input({ read: { ...goodRead(), receiver }, receiving: receivingFor(stored, 'instapay') })));

    it('passes the receiver check when the receiver is the InstaPay phone number, in any spelling', () => {
      expect(receivingFor(withPhone, 'instapay').numbers).toEqual(['+201099887766']);
      expect(toPhone('01099887766')).toEqual([]);
      expect(toPhone('To Instapay Mo*** Ta** 010 9988 7766')).toEqual([]);
      expect(toPhone('+20 109 988 7766')).toEqual([]);
    });
    it('fails for another phone number, and for a stored instructions block with no InstaPay number', () => {
      expect(toPhone('01011112222')).toEqual(['receiver']);
      expect(toPhone('01099887766', instructions)).toEqual(['receiver']);
    });
    it('the address still works when a number is set too', () => {
      expect(toPhone('casecapture@instapay')).toEqual([]);
    });
  });

  it('notes never exceed the 120 characters the contract allows', () => {
    for (const [, patch] of cases) for (const c of decideAuto(input(patch)).checks) expect((c.note ?? '').length).toBeLessThanOrEqual(120);
  });
});

describe('the owner switches', () => {
  it('ship as: reading on, nothing automatic, dry-run, hold the first payment, hold above 500 EGP, 1,000 EGP a day, undo for 3 days, 24 hours, Cloudflare AI, 10 reads per dentist per hour, 1 US dollar a day', () => {
    expect(DEFAULT_PAYMENTS_AUTO).toEqual({
      read: true,
      auto: { instapay: false, vodafone_cash: false },
      dryRun: true,
      holdFirst: true,
      holdAbove: 50000,
      dailyCap: 100000,
      undoDays: 3,
      recentHours: 24,
      reader: 'workers_ai',
      readsPerHour: 10,
      aiDailyCapCents: 100,
    });
  });

  it('a stored value is merged over the defaults; anything malformed falls back to them', () => {
    expect(parsePaymentsAuto(undefined)).toEqual(DEFAULT_PAYMENTS_AUTO);
    expect(parsePaymentsAuto({ undoDays: 7, auto: { instapay: true } })).toMatchObject({ undoDays: 7, auto: { instapay: true, vodafone_cash: false }, dryRun: true });
    expect(parsePaymentsAuto({ undoDays: 2 })).toEqual(DEFAULT_PAYMENTS_AUTO);
    expect(parsePaymentsAuto('nope')).toEqual(DEFAULT_PAYMENTS_AUTO);
  });

  it('the schema takes a no-limit (null) and refuses odd values', () => {
    expect(paymentsAutoSettingsSchema.safeParse({ holdAbove: null, dailyCap: null }).success).toBe(true);
    for (const bad of [{ holdAbove: 0 }, { dailyCap: -5 }, { undoDays: 2 }, { recentHours: 0 }, { recentHours: 169 }, { holdAbove: 1.5 }]) {
      expect(paymentsAutoSettingsSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('readOf keeps only the contract fields of a stored read', () => {
    expect(readOf({ ...goodRead(), rawText: 'secret' })).toEqual(goodRead());
    expect(readOf({ amount: -5 })).toBeUndefined();
    expect(readOf(null)).toBeUndefined();
  });
});

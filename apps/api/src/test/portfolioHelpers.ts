import { sql } from 'drizzle-orm';
import type { TestContext } from './helpers.js';
import { makeUser, type TestUser } from './adminHelpers.js';

/** A tiny "JPEG": the first bytes the server recognises, then filler. */
export const jpeg = (size = 600, fill = 5): Uint8Array<ArrayBuffer> => {
  const b = new Uint8Array(new ArrayBuffer(size)).fill(fill);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};

/** A dentist who has finished `exports` cases (the count the loyalty levels use). */
export async function dentistWithExports(ctx: TestContext, exports: number): Promise<TestUser> {
  const u = await makeUser(ctx);
  for (let i = 0; i < exports; i++) {
    await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind) values (${crypto.randomUUID()}, ${u.id}, ${crypto.randomUUID()}, ${crypto.randomUUID()}, 'plan', ${ctx.now()}, 'export')`);
  }
  return u;
}

export const PAGE = { name: 'Dr. Sara Hassan', clinic: 'Smile Dental Clinic', city: 'Cairo, Egypt', specialty: 'cosmetic', whatsappOn: false, whatsapp: null, published: true };

const REF = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export function caseMeta(n = 1, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    caseRef: REF(n),
    title: `Smile makeover ${n}`,
    specialty: 'cosmetic',
    month: '2026-10',
    highlights: { plan: [{ en: 'Whiten the front teeth' }], done: [{ en: 'Two whitening visits', ar: 'جلستا تبييض' }] },
    consent: true,
    pictures: [{ role: 'before' }, { role: 'after' }],
    ...overrides,
  };
}

export function caseForm(meta: Record<string, unknown>, pictures: Uint8Array<ArrayBuffer>[] = [jpeg(600, 1), jpeg(700, 2)]): FormData {
  const form = new FormData();
  form.set('meta', JSON.stringify(meta));
  pictures.forEach((p, i) => form.set(`p${i}`, new Blob([p], { type: 'image/jpeg' }), `p${i}.jpg`));
  return form;
}

export const asUser = (u: TestUser | null) => ({ ...(u ? { Authorization: `Bearer ${u.token}` } : {}) });

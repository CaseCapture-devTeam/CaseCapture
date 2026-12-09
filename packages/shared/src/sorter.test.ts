import { describe, expect, it } from 'vitest';
import {
  SORTER_BATCH_MAX,
  SORTER_KINDS,
  SORTER_VEC_RE,
  librarySchema,
  postSorterExamplesSchema,
  sorterExampleSchema,
  sorterModelSchema,
} from './index.js';

const VEC = 'A'.repeat(86) + '==';
const ok = { kind: 'face', specialty: 'ortho', vec: VEC, source: 'corrected' };

describe('what a device may tell the shared photo sorter', () => {
  it('a fingerprint, a kind, a specialty id and a source', () => {
    expect(sorterExampleSchema.safeParse(ok).success).toBe(true);
    for (const kind of SORTER_KINDS) expect(sorterExampleSchema.safeParse({ ...ok, kind }).success).toBe(true);
  });

  it('NOTHING ELSE: every extra field is refused, never ignored', () => {
    for (const extra of ['fileName', 'name', 'caseId', 'photoId', 'note', 'at', 'device', 'userId']) {
      expect(sorterExampleSchema.safeParse({ ...ok, [extra]: 'x' }).success, extra).toBe(false);
    }
    expect(postSorterExamplesSchema.safeParse({ v: 1, examples: [ok], extra: 1 }).success).toBe(false);
  });

  it('the fingerprint is exactly 64 numbers in text form: no room for a name or a sentence', () => {
    expect(SORTER_VEC_RE.test(VEC)).toBe(true);
    for (const vec of ['', 'abc', 'A'.repeat(88), 'A'.repeat(85) + '==', 'Ahmed Ali, front smile, 2026-10-20, file IMG_0042.jpg', `${'A'.repeat(86)}=!`]) {
      expect(sorterExampleSchema.safeParse({ ...ok, vec }).success, vec).toBe(false);
    }
  });

  it('only the kinds that say what a picture is, never the cover, steps, diagnosis or "Don\'t use"', () => {
    for (const kind of ['unused', 'steps', 'diagnosis', 'cover', 'x']) expect(sorterExampleSchema.safeParse({ ...ok, kind }).success, kind).toBe(false);
    expect(sorterExampleSchema.safeParse({ ...ok, source: 'guess' }).success).toBe(false);
    expect(sorterExampleSchema.safeParse({ ...ok, specialty: 'Dr. Ahmed' }).success).toBe(false);
  });

  it('a send has one version and between 1 and 25 examples', () => {
    expect(postSorterExamplesSchema.safeParse({ v: 1, examples: [ok] }).success).toBe(true);
    expect(postSorterExamplesSchema.safeParse({ v: 1, examples: Array.from({ length: SORTER_BATCH_MAX }, () => ok) }).success).toBe(true);
    expect(postSorterExamplesSchema.safeParse({ v: 1, examples: Array.from({ length: SORTER_BATCH_MAX + 1 }, () => ok) }).success).toBe(false);
    expect(postSorterExamplesSchema.safeParse({ v: 1, examples: [] }).success).toBe(false);
    expect(postSorterExamplesSchema.safeParse({ v: 2, examples: [ok] }).success).toBe(false);
  });
});

describe('the shared model', () => {
  it('is a version and a few prototype fingerprints per kind', () => {
    expect(sorterModelSchema.safeParse({ version: 3, ev: 1, builtAt: 5, kinds: { face: { protos: [VEC, VEC], n: 40 } } }).success).toBe(true);
    expect(sorterModelSchema.safeParse({ version: 0, ev: 1, builtAt: 0, kinds: {} }).success).toBe(true);
    expect(sorterModelSchema.safeParse({ version: 3, ev: 1, builtAt: 5, kinds: { face: { protos: ['junk'], n: 40 } } }).success).toBe(false);
    expect(sorterModelSchema.safeParse({ version: 3, ev: 1, builtAt: 5, kinds: { face: { protos: Array.from({ length: 9 }, () => VEC), n: 40 } } }).success).toBe(false);
    expect(sorterModelSchema.safeParse({ version: 3, ev: 1, builtAt: 5, kinds: {}, extra: 1 }).success).toBe(false);
  });
});

describe('the dentist\'s library carries the same fingerprint with a correction', () => {
  const lib = (c: Record<string, unknown>) => ({ v: 1, templates: [], learned: [], pairs: [], corrections: [{ specialty: 'ortho', features: [0.1], nameHint: '', from: 'a', to: 'b', at: 1, ...c }] });
  it('optional kind and fingerprint; older apps send none', () => {
    expect(librarySchema.safeParse(lib({})).success).toBe(true);
    expect(librarySchema.safeParse(lib({ kind: 'intra', embed: VEC })).success).toBe(true);
    expect(librarySchema.safeParse(lib({ kind: 'steps' })).success).toBe(false);
    expect(librarySchema.safeParse(lib({ embed: 'a note about Ahmed' })).success).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { mergeCase } from '@/storage/merge';
import { mergeCaseFields } from '@/storage/mergeFields';
import { parseCaseVideoCharge, mergeVideoCharge, mergeVideoStudio, parseCaseVideoStudio, STUDIO_MAX_IDS, STUDIO_TEXT_MAX } from './model';
import { makeCase } from '@/features/drive/fakeDrive';

describe('the memory that a case video was paid for', () => {
  it('is read tolerantly: a time is kept, anything else is no memory', () => {
    expect(parseCaseVideoCharge({ chargedAt: 5 })).toEqual({ chargedAt: 5 });
    expect(parseCaseVideoCharge({ chargedAt: 5, money: 100, extra: 'x' })).toEqual({ chargedAt: 5 });
    for (const bad of [null, undefined, 3, 'x', [], {}, { chargedAt: -1 }, { chargedAt: 'soon' }, { chargedAt: Number.NaN }]) expect(parseCaseVideoCharge(bad), String(bad)).toBeUndefined();
  });

  it('is never lost in a merge: the later confirmation wins, a missing one gives way', () => {
    expect(mergeVideoCharge({ chargedAt: 5 }, { chargedAt: 9 })).toEqual({ chargedAt: 9 });
    expect(mergeVideoCharge({ chargedAt: 9 }, { chargedAt: 5 })).toEqual({ chargedAt: 9 });
    expect(mergeVideoCharge({ chargedAt: 5 }, undefined)).toEqual({ chargedAt: 5 });
    expect(mergeVideoCharge(undefined, { chargedAt: 5 })).toEqual({ chargedAt: 5 });
    expect(mergeVideoCharge({ chargedAt: 5 }, {})).toEqual({ chargedAt: 5 });
    expect(mergeVideoCharge(undefined, undefined)).toBeUndefined();
  });
});

describe('a copy of a case that came from another device or a backup keeps the memory', () => {
  it('whichever copy wins, the case keeps "this video was paid for" (a newer copy from a device that never made the video does not wipe it)', () => {
    const device = makeCase('c1', 5000, { videoCharge: { chargedAt: 7 } });
    const newer = makeCase('c1', 9000);
    expect(mergeCase(device, newer)?.videoCharge).toEqual({ chargedAt: 7 });
    // and the other way: the device never made it, the incoming copy did
    expect(mergeCase(makeCase('c1', 5000), makeCase('c1', 9000, { videoCharge: { chargedAt: 7 } }))?.videoCharge).toEqual({ chargedAt: 7 });
  });

  it('the whole-case merge of two devices that both changed the case keeps it from either side', () => {
    const a = makeCase('c1', 5000, { videoCharge: { chargedAt: 7 } });
    const b = makeCase('c1', 6000);
    expect(mergeCaseFields(a, b).videoCharge).toEqual({ chargedAt: 7 });
    expect(mergeCaseFields(b, a).videoCharge).toEqual({ chargedAt: 7 });
  });
});

describe('the studio choices a case remembers', () => {
  const full = {
    at: 50,
    format: 'wide',
    style: 'elegant',
    length: 'full',
    mood: 'cinematic',
    brandLine: false,
    edits: { off: ['a', 'b'], on: ['c'], text: { t1: 'A new line' }, photoOrder: { s1: ['p2', 'p1'] }, cover: 'ph3', wipe: { before: 'ph1', after: 'ph2' } },
  };

  it('keeps a good value whole', () => {
    expect(parseCaseVideoStudio(full)).toEqual(full);
    expect(parseCaseVideoStudio({ at: 5 })).toEqual({ at: 5 });
    expect(parseCaseVideoStudio({ at: 5, edits: { cover: null } })).toEqual({ at: 5, edits: { cover: null } });
  });

  it('never throws: no time is no memory, and every part it cannot read is dropped on its own', () => {
    for (const bad of [null, undefined, 3, 'x', [], {}, { at: -1 }, { at: 'soon' }, { at: Number.NaN }, { format: 'story' }]) expect(parseCaseVideoStudio(bad), String(bad)).toBeUndefined();
    expect(parseCaseVideoStudio({ at: 5, format: 'cinema', style: 7, length: null, mood: 'loud', brandLine: 'no', edits: 'x' })).toEqual({ at: 5 });
    expect(parseCaseVideoStudio({ at: 5, edits: { off: [1, '', 'ok', 'ok', 'x'.repeat(81)], text: { a: '', b: 5, c: '  spaced   out  ' }, photoOrder: { s: 'p', t: ['q'] }, wipe: { before: 3 } } })).toEqual({
      at: 5,
      edits: { off: ['ok'], text: { c: 'spaced out' }, photoOrder: { t: ['q'] } },
    });
  });

  it('is bounded: a huge list or a very long line is cut', () => {
    const many = Array.from({ length: STUDIO_MAX_IDS + 50 }, (_, i) => 'id' + i);
    expect(parseCaseVideoStudio({ at: 1, edits: { off: many } })!.edits!.off).toHaveLength(STUDIO_MAX_IDS);
    expect(parseCaseVideoStudio({ at: 1, edits: { text: { a: 'w'.repeat(1000) } } })!.edits!.text!.a).toHaveLength(STUDIO_TEXT_MAX);
  });

  it('two copies: the one changed later wins whole, a tie goes to the incoming one, a missing one gives way', () => {
    const a = { at: 5, style: 'bold' as const };
    const b = { at: 9, style: 'warm' as const };
    expect(mergeVideoStudio(a, b)).toBe(b);
    expect(mergeVideoStudio(b, a)).toBe(b);
    expect(mergeVideoStudio(a, { at: 5, style: 'clean' })).toEqual({ at: 5, style: 'clean' });
    expect(mergeVideoStudio(a, undefined)).toBe(a);
    expect(mergeVideoStudio(undefined, b)).toBe(b);
    expect(mergeVideoStudio(undefined, undefined)).toBeUndefined();
  });

  it('travel with the case between devices: the newer choice wins in both merges, and a copy from a device that never opened the studio does not wipe them', () => {
    const device = makeCase('c1', 5000, { videoStudio: { at: 7, style: 'bold' }, videoCleanCharge: { chargedAt: 3 } });
    expect(mergeCase(device, makeCase('c1', 9000))?.videoStudio).toEqual({ at: 7, style: 'bold' });
    expect(mergeCase(device, makeCase('c1', 9000))?.videoCleanCharge).toEqual({ chargedAt: 3 });
    expect(mergeCase(makeCase('c1', 5000, { videoStudio: { at: 7, style: 'bold' } }), makeCase('c1', 9000, { videoStudio: { at: 12, style: 'warm' } }))?.videoStudio).toEqual({ at: 12, style: 'warm' });
    const a = makeCase('c1', 5000, { videoStudio: { at: 20, style: 'elegant' } });
    const b = makeCase('c1', 6000, { videoStudio: { at: 10, style: 'bold' }, videoCleanCharge: { chargedAt: 4 } });
    // b is the newer case, but a's choices were made later: the later choice wins, and the paid memory is kept from either side
    expect(mergeCaseFields(a, b).videoStudio).toEqual({ at: 20, style: 'elegant' });
    expect(mergeCaseFields(b, a).videoStudio).toEqual({ at: 20, style: 'elegant' });
    expect(mergeCaseFields(a, b).videoCleanCharge).toEqual({ chargedAt: 4 });
    expect(mergeCaseFields(b, a).videoCleanCharge).toEqual({ chargedAt: 4 });
  });
});

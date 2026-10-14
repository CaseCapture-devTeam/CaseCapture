import { describe, expect, it } from 'vitest';
import { mergeCase } from '@/storage/merge';
import { mergeCaseFields } from '@/storage/mergeFields';
import { parseCaseVideoCharge, mergeVideoCharge } from './model';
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

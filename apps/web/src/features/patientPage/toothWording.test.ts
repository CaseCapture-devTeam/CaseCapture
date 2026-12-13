import { describe, expect, it } from 'vitest';
import { TOOTH_OPTION_WORDING_IDS, plainToothOption } from '@casecapture/shared';
import { PLAN_ITEM_IDS, TOOTH_STATUS_IDS } from '@/features/specialties/widgets/teeth/builtinRoots';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';

describe('the friendly words of the built-in tooth options', () => {
  it('cover every root of the findings tree and of the plan tree, and nothing else', () => {
    expect([...TOOTH_OPTION_WORDING_IDS.findings].sort()).toEqual([...TOOTH_STATUS_IDS].sort());
    expect([...TOOTH_OPTION_WORDING_IDS.plan].sort()).toEqual([...PLAN_ITEM_IDS].sort());
    expect(BUILTIN_TREE.findings.map((n) => n.id).sort()).toEqual([...TOOTH_OPTION_WORDING_IDS.findings].sort());
    expect(BUILTIN_TREE.plan.map((n) => n.id).sort()).toEqual([...TOOTH_OPTION_WORDING_IDS.plan].sort());
  });

  it('every root has a line in both languages', () => {
    for (const side of ['findings', 'plan'] as const) for (const root of BUILTIN_TREE[side]) for (const lang of ['en', 'ar'] as const) expect(plainToothOption(side, root.id, lang), `${side}/${root.id}/${lang}`).toBeTruthy();
  });
});

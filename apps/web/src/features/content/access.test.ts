// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { defaultContentDoc, type ContentDoc, type LicenceClaims } from '@casecapture/shared';
import { DEFAULT_OUTPUT } from '@/features/cases/repo';
import { isDesignAllowed, newCaseOutput, planCodeOf, resolveOutput, watermarkFor } from './access';

const doc = (edit: (d: ContentDoc) => void = () => undefined): ContentDoc => {
  const d = defaultContentDoc();
  edit(d);
  return { ...d, version: 3 };
};
const plan = (id: string) => ({ plan: { id, name: id, billing: null } }) as Pick<LicenceClaims, 'plan'>;

describe('plan code', () => {
  it('is the licence plan id ("trial" for the free trial); an old card without plan details is null', () => {
    expect(planCodeOf(plan('trial'))).toBe('trial');
    expect(planCodeOf(plan('pro'))).toBe('pro');
    expect(planCodeOf(null)).toBeNull();
    expect(planCodeOf({} as Pick<LicenceClaims, 'plan'>)).toBeNull();
  });
});

describe('export access by plan', () => {
  const d = doc((x) => {
    x.exportAccess.themes.gold = ['pro'];
    x.exportAccess.designs.luxe = ['basic', 'pro'];
    x.exportAccess.webStyles.onyx = ['trial', 'pro'];
    x.exportAccess.fonts.boldonse = [];
  });

  it('locks what the plan does not include and opens what it does', () => {
    expect(isDesignAllowed(d, 'theme', 'gold', 'pro')).toBe(true);
    expect(isDesignAllowed(d, 'theme', 'gold', 'basic')).toBe(false);
    expect(isDesignAllowed(d, 'theme', 'gold', 'trial')).toBe(false);
    expect(isDesignAllowed(d, 'design', 'luxe', 'basic')).toBe(true);
    expect(isDesignAllowed(d, 'design', 'luxe', 'trial')).toBe(false);
    expect(isDesignAllowed(d, 'istyle', 'onyx', 'trial')).toBe(true);
    expect(isDesignAllowed(d, 'ifont', 'boldonse', 'pro')).toBe(false);
  });

  it('everything not mentioned, and everything with no document or an unknown plan card, stays open', () => {
    expect(isDesignAllowed(d, 'theme', 'teal', 'trial')).toBe(true);
    expect(isDesignAllowed(null, 'theme', 'gold', 'trial')).toBe(true);
    expect(isDesignAllowed(d, 'theme', 'gold', null)).toBe(true);
  });

  it("swaps a locked choice for the owner's default (or the first design the plan may use)", () => {
    const out = { ...DEFAULT_OUTPUT, theme: 'gold', design: 'luxe', istyle: 'onyx', ifont: 'boldonse' };
    const r = resolveOutput(out, d, 'trial');
    expect([...r.changed].sort()).toEqual(['design', 'ifont', 'theme']);
    expect(r.output).toMatchObject({ theme: 'teal', design: 'cards', istyle: 'onyx', ifont: 'auto' });
    // nothing changes for a plan that may use them all
    expect(resolveOutput({ ...out, ifont: 'auto' }, d, 'pro')).toEqual({ output: { ...out, ifont: 'auto' }, changed: [] });
  });

  it('when the default is locked too, the first allowed design is used', () => {
    const tight = doc((x) => {
      x.exportAccess.themes.teal = ['pro'];
      x.exportAccess.themes.gold = ['pro'];
    });
    const r = resolveOutput({ ...DEFAULT_OUTPUT, theme: 'gold' }, tight, 'trial');
    expect(r.output.theme).toBe('slate'); // teal and gold are locked; next in the catalogue is slate
  });
});

describe('export styles per plan', () => {
  const d = doc((x) => {
    x.exportAccess.exportStyles.social = ['pro'];
    x.exportAccess.exportStyles.journal = ['basic', 'pro'];
    x.exportAccess.exportStyles.brand = [];
  });

  it('locks the styles the plan does not include and opens the rest (default: everything open)', () => {
    expect(isDesignAllowed(d, 'style', 'social', 'pro')).toBe(true);
    expect(isDesignAllowed(d, 'style', 'social', 'trial')).toBe(false);
    expect(isDesignAllowed(d, 'style', 'journal', 'basic')).toBe(true);
    expect(isDesignAllowed(d, 'style', 'journal', 'trial')).toBe(false);
    expect(isDesignAllowed(d, 'style', 'brand', 'pro')).toBe(false);
    expect(isDesignAllowed(d, 'style', 'dark', 'trial')).toBe(true);
    expect(isDesignAllowed(doc(), 'style', 'social', 'trial')).toBe(true);
    expect(isDesignAllowed(null, 'style', 'social', 'trial')).toBe(true);
    expect(isDesignAllowed(d, 'style', 'social', null)).toBe(true); // an old licence card locks nothing
  });

  it('no style (the own look of the case, every older case) is never locked', () => {
    expect(isDesignAllowed(d, 'style', undefined, 'trial')).toBe(true);
    const r = resolveOutput({ ...DEFAULT_OUTPUT }, d, 'trial');
    expect(r.changed).toEqual([]);
    expect(r.output.style).toBeUndefined();
  });

  it('a style the plan may not use is dropped (back to the own look of the case), never swapped for another style', () => {
    const r = resolveOutput({ ...DEFAULT_OUTPUT, theme: 'ocean', style: 'social' }, d, 'trial');
    expect(r.changed).toEqual(['style']);
    expect('style' in r.output).toBe(false);
    expect(r.output.theme).toBe('ocean'); // the fine-tune choice underneath is untouched
    expect(resolveOutput({ ...DEFAULT_OUTPUT, style: 'social' }, d, 'pro')).toEqual({ output: { ...DEFAULT_OUTPUT, style: 'social' }, changed: [] });
    expect(resolveOutput({ ...DEFAULT_OUTPUT, style: 'brand' }, d, 'pro').changed).toEqual(['style']);
  });

  it('a new case starts with no style', () => {
    expect(newCaseOutput(d, 'trial').style).toBeUndefined();
    expect('style' in newCaseOutput(d, 'pro')).toBe(false);
  });

  it('a published document from before the styles existed (no exportStyles key) keeps every style open', () => {
    const old = doc((x) => {
      delete (x.exportAccess as Partial<typeof x.exportAccess>).exportStyles;
    });
    expect(isDesignAllowed(old, 'style', 'social', 'trial')).toBe(true);
    expect(resolveOutput({ ...DEFAULT_OUTPUT, style: 'dark' }, old, 'trial').changed).toEqual([]);
  });
});

describe('export defaults for a new case', () => {
  it("uses the owner's defaults", () => {
    const d = doc((x) => {
      x.exportDefaults = {
        ...x.exportDefaults,
        theme: 'ocean',
        design: 'editorial',
        istyle: 'cobalt',
        motion: 'cinematic',
        ifont: 'lora',
        arrange: 'panel',
        bgfx: 'mesh',
        transition: 'wipe',
        lang: 'ar',
      };
    });
    expect(newCaseOutput(d, 'pro')).toEqual({
      theme: 'ocean',
      design: 'editorial',
      istyle: 'cobalt',
      motion: 'cinematic',
      ifont: 'lora',
      arrange: 'panel',
      bgfx: 'mesh',
      transition: 'wipe',
      lang: 'ar',
    });
  });

  it('never starts a case with a design the plan is locked out of', () => {
    const d = doc((x) => {
      x.exportDefaults = { ...x.exportDefaults, theme: 'ocean' };
      x.exportAccess.themes.ocean = ['pro'];
    });
    expect(newCaseOutput(d, 'trial').theme).toBe('teal');
    expect(newCaseOutput(d, 'pro').theme).toBe('ocean');
  });

  it("with no document it is the app's classic defaults", () => {
    const { formats: _f, ...classic } = DEFAULT_OUTPUT;
    expect(newCaseOutput(null, 'trial')).toEqual(classic);
  });
});

describe('watermark text', () => {
  it("comes from the owner's content, in the slide language", () => {
    const d = doc((x) => {
      x.exportDefaults.watermarkText = { en: 'Made by Dr Owner', ar: 'صنع بواسطة الدكتور' };
    });
    expect(watermarkFor(d, 'en')).toBe('Made by Dr Owner');
    expect(watermarkFor(d, 'ar')).toBe('صنع بواسطة الدكتور');
  });
  it('falls back to the classic line', () => {
    expect(watermarkFor(null, 'en')).toBe('Made with CaseCapture');
  });
});

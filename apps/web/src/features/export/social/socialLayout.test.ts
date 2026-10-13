import { describe, expect, it } from 'vitest';
import { SOCIAL_PX_PER_IN, SOCIAL_SIZES, fitPt, fitText, mirror, placePhoto, socialLayout, storyArrangement, type Box, type SocialLayoutOpts } from './socialLayout';

const opts = (o: Partial<SocialLayoutOpts> = {}): SocialLayoutOpts => ({ shape: 'square', rtl: false, logo: true, footer: true, subtitle: true, ...o });
const right = (b: Box) => b.x + b.w;
const bottom = (b: Box) => b.y + b.h;
const inside = (b: Box, safe: Box) => b.x >= safe.x - 1e-9 && right(b) <= safe.x + safe.w + 1e-9 && b.y >= safe.y - 1e-9 && bottom(b) <= safe.y + safe.h + 1e-9;
const boxes = (l: ReturnType<typeof socialLayout>): [string, Box | null][] =>
  Object.entries({ logo: l.logo, clinic: l.clinic, doctor: l.doctor, before: l.before, after: l.after, title: l.title, subtitle: l.subtitle, rule: l.rule, address: l.address, madeText: l.madeText, madeLogo: l.madeLogo });

describe('picture sizes', () => {
  it('the square post is 1080 x 1080 and the story is 1080 x 1920, both at 144 pixels per inch', () => {
    expect(SOCIAL_SIZES.square.px).toEqual({ w: 1080, h: 1080 });
    expect(SOCIAL_SIZES.story.px).toEqual({ w: 1080, h: 1920 });
    for (const s of Object.values(SOCIAL_SIZES)) {
      expect(Math.round(s.w * SOCIAL_PX_PER_IN)).toBe(s.px.w);
      expect(Math.round(s.h * SOCIAL_PX_PER_IN)).toBe(s.px.h);
    }
  });
});

describe('the layout stays inside the safe area, top to bottom, without touching', () => {
  for (const shape of ['square', 'story'] as const)
    for (const rtl of [false, true])
      for (const logo of [false, true])
        for (const footer of [false, true])
          for (const subtitle of [false, true]) {
            it(`${shape} rtl=${rtl} logo=${logo} footer=${footer} subtitle=${subtitle}`, () => {
              const l = socialLayout(opts({ shape, rtl, logo, footer, subtitle }));
              for (const [name, b] of boxes(l)) if (b) expect(inside(b, l.safe), name).toBe(true);
              // present only when asked for
              expect(!!l.logo).toBe(logo);
              expect(!!l.address && !!l.madeText && !!l.madeLogo && !!l.rule).toBe(footer);
              expect(!!l.subtitle).toBe(subtitle);
              // header above the photos, photos above the title, title above the subtitle above the rule above the footer
              const header = Math.max(bottom(l.clinic), bottom(l.doctor));
              expect(header).toBeLessThanOrEqual(Math.min(l.before.y, l.after.y));
              expect(Math.max(bottom(l.before), bottom(l.after))).toBeLessThanOrEqual(l.title.y);
              if (l.subtitle) expect(bottom(l.title)).toBeLessThanOrEqual(l.subtitle.y + 0.03);
              const lastText = l.subtitle ?? l.title;
              if (l.rule) expect(bottom(lastText)).toBeLessThanOrEqual(l.rule.y);
              if (l.rule && l.address) expect(bottom(l.rule)).toBeLessThanOrEqual(l.address.y);
              // the header's pieces do not overlap
              const row = [l.logo, l.clinic, l.doctor].filter((b): b is Box => !!b).sort((a, b) => a.x - b.x);
              for (let i = 1; i < row.length; i++) expect(row[i].x).toBeGreaterThanOrEqual(right(row[i - 1]) - 1e-9);
              // the two photo places do not overlap each other
              if (shape === 'square') expect(Math.abs(l.before.x - l.after.x)).toBeGreaterThanOrEqual(l.before.w);
              else expect(l.after.y).toBeGreaterThanOrEqual(bottom(l.before));
              // the footer pieces do not overlap
              if (l.address && l.madeText && l.madeLogo) {
                const foot = [l.address, l.madeText, l.madeLogo].sort((a, b) => a.x - b.x);
                for (let i = 1; i < foot.length; i++) expect(foot[i].x).toBeGreaterThanOrEqual(right(foot[i - 1]) - 1e-9);
              }
            });
          }

  it('a story keeps clear of the top bar and the reply bar of the apps', () => {
    const l = socialLayout(opts({ shape: 'story' }));
    expect(l.safe.y).toBeGreaterThanOrEqual(1.4); // about 200 px
    expect(l.safe.y + l.safe.h).toBeLessThanOrEqual(l.page.h - 1.6); // about 230 px
  });

  it('the square keeps a margin of at least 0.3 in (about 45 px) all round', () => {
    const l = socialLayout(opts({ shape: 'square' }));
    expect(l.safe.x).toBeGreaterThanOrEqual(0.35);
    expect(l.safe.y).toBeGreaterThanOrEqual(0.3);
    expect(l.page.h - (l.safe.y + l.safe.h)).toBeGreaterThanOrEqual(0.3);
  });

  it('the photos are the biggest part of a square post', () => {
    const l = socialLayout(opts({ shape: 'square' }));
    expect(l.before.h * l.before.w * 2).toBeGreaterThan(l.page.w * l.page.h * 0.3);
  });

  it('without a footer the photos grow into the room', () => {
    expect(socialLayout(opts({ footer: false })).before.h).toBeGreaterThan(socialLayout(opts({ footer: true })).before.h);
  });
});

describe('right to left mirrors everything and keeps the order of reading', () => {
  it('the before photo sits at the right edge of a square post in Arabic, the logo at the right of the header', () => {
    const ltr = socialLayout(opts({ rtl: false }));
    const rtl = socialLayout(opts({ rtl: true }));
    expect(ltr.before.x).toBeLessThan(ltr.after.x);
    expect(rtl.before.x).toBeGreaterThan(rtl.after.x);
    expect(rtl.before).toEqual(mirror(ltr.before, 7.5));
    expect(rtl.clinic.x).toBeGreaterThan(rtl.doctor.x);
    expect(rtl.logo!.x).toBeGreaterThan(rtl.clinic.x);
  });
  it('a story stacks before above after in both directions', () => {
    for (const rtl of [false, true]) {
      const l = socialLayout(opts({ shape: 'story', rtl }));
      expect(l.before.y).toBeLessThan(l.after.y);
    }
  });
});


describe('stacked or side by side in a story', () => {
  const zone = { w: 6.5, h: 6.9 };
  it('stays stacked (the way a story is read) when nothing is known, or for wide photos', () => {
    expect(storyArrangement(zone, 0.3, undefined)).toBe('stacked');
    expect(storyArrangement(zone, 0.3, { before: 4 / 3, after: 4 / 3 })).toBe('stacked');
    expect(storyArrangement(zone, 0.3, { before: 1, after: 1 })).toBe('stacked');
  });
  it('two portrait photos go side by side, where they come out much bigger', () => {
    expect(storyArrangement(zone, 0.3, { before: 3 / 4, after: 3 / 4 })).toBe('side');
    expect(storyArrangement(zone, 0.3, { before: 0.6, after: 0.8 })).toBe('side');
  });
  it('a square post is always side by side; the layout reports it', () => {
    expect(socialLayout(opts({ shape: 'square', aspects: { before: 4 / 3, after: 4 / 3 } })).arrangement).toBe('side');
    expect(socialLayout(opts({ shape: 'story', aspects: { before: 3 / 4, after: 3 / 4 } })).arrangement).toBe('side');
    expect(socialLayout(opts({ shape: 'story', aspects: { before: 4 / 3, after: 4 / 3 } })).arrangement).toBe('stacked');
  });
  it('a story of portrait photos still keeps every piece inside the safe area, and before at the start', () => {
    for (const rtl of [false, true]) {
      const l = socialLayout(opts({ shape: 'story', rtl, aspects: { before: 0.75, after: 0.75 } }));
      for (const [name, b] of boxes(l)) if (b) expect(inside(b, l.safe), name).toBe(true);
      expect(rtl ? l.before.x > l.after.x : l.before.x < l.after.x).toBe(true);
      const photos = placePhoto(l.before, 1200, 1600);
      expect(photos.image.w * photos.image.h).toBeGreaterThan(8); // square inches: a real picture, not a stamp
    }
  });
});

describe('placing a photo', () => {
  const slot: Box = { x: 1, y: 1, w: 3, h: 4 };
  it('a photo of about the slot shape fills it', () => {
    const p = placePhoto(slot, 1500, 2000);
    expect(p.mode).toBe('cover');
    expect(p.frame).toEqual(slot);
    expect(p.image.w).toBeCloseTo(2.88);
  });
  it('another shape is shown whole: never stretched, the frame hugs it and is centred', () => {
    const p = placePhoto(slot, 1600, 1200);
    expect(p.mode).toBe('contain');
    expect(p.image.w / p.image.h).toBeCloseTo(1600 / 1200, 3);
    expect(p.frame.x + p.frame.w / 2).toBeCloseTo(slot.x + slot.w / 2);
    expect(p.frame.y + p.frame.h / 2).toBeCloseTo(slot.y + slot.h / 2);
    expect(inside(p.frame, slot)).toBe(true);
    expect(inside(p.image, p.frame)).toBe(true);
  });
  it('a photo of unknown size does not break', () => {
    expect(placePhoto(slot, 0, 0).mode).toBe('cover');
  });
});

describe('fitting words', () => {
  const m = (t: string, pt: number) => [...t].length * pt * 0.5;
  it('the largest size that fits, never below the smallest', () => {
    expect(fitPt('abcd', 10, 30, 12, m)).toBe(30);
    expect(fitPt('a'.repeat(50), 4, 40, 14, m)).toBe(14);
    const pt = fitPt('x'.repeat(20), 2, 40, 10, m);
    expect(m('x'.repeat(20), pt)).toBeLessThanOrEqual(2 * 72);
    expect(m('x'.repeat(20), pt + 1)).toBeGreaterThan(2 * 72);
  });
  it('a long text is cut with an ellipsis so it fits', () => {
    const t = fitText('a'.repeat(80), 2, 14, m);
    expect(t.endsWith('…')).toBe(true);
    expect(m(t, 14)).toBeLessThanOrEqual(2 * 72);
    expect(fitText('short', 2, 14, m)).toBe('short');
  });
});

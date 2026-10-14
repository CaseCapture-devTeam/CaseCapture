import { describe, expect, it } from 'vitest';
import { FADE, MAX_SECONDS, MIN_SECONDS, SIZES, buildStoryboard, clip, sceneAt, storyboardTexts, videoMissing } from './storyboard';
import { AR_INPUT, EN_INPUT, MINIMAL_INPUT } from './testKit';

const kinds = (sb: ReturnType<typeof buildStoryboard>) => sb.scenes.map((s) => s.kind);

describe('the storyboard of a full case', () => {
  const sb = buildStoryboard(EN_INPUT, 'story');

  it('tells the story in order: clinic, problem, findings, plan, steps, result, before / after, closing card', () => {
    expect(kinds(sb)).toEqual(['intro', 'problem', 'findings', 'plan', 'steps', 'after', 'wipe', 'card']);
  });

  it('is a 9:16 story of 1080 x 1920 and lasts between 15 and 30 seconds', () => {
    expect([sb.width, sb.height, sb.format]).toEqual([1080, 1920, 'story']);
    expect(sb.duration).toBeGreaterThanOrEqual(MIN_SECONDS);
    expect(sb.duration).toBeLessThanOrEqual(MAX_SECONDS);
  });

  it('every scene starts when the one before ended, with no gap and no overlap, and the last one ends with the film', () => {
    sb.scenes.forEach((s, i) => {
      expect(s.end).toBeGreaterThan(s.start);
      if (i > 0) expect(s.start).toBeCloseTo(sb.scenes[i - 1]!.end, 5);
    });
    expect(sb.scenes[0]!.start).toBe(0);
    expect(sb.scenes[sb.scenes.length - 1]!.end).toBeCloseTo(sb.duration, 1);
  });

  it('shows the before photos on the problem, the after photos on the result and the first of each in the wipe', () => {
    const problem = sb.scenes.find((s) => s.kind === 'problem');
    const after = sb.scenes.find((s) => s.kind === 'after');
    const wipe = sb.scenes.find((s) => s.kind === 'wipe');
    expect(problem).toMatchObject({ photos: ['p-before-1', 'p-before-2'] });
    expect(after).toMatchObject({ photos: ['p-after-1', 'p-after-2'] });
    expect(wipe).toMatchObject({ before: 'p-before-1', after: 'p-after-1' });
  });

  it('names every photo it draws, once: the before, the after and the step photos, nothing else', () => {
    expect([...sb.photoIds].sort()).toEqual(['p-after-1', 'p-after-2', 'p-before-1', 'p-before-2', 'p-profile', 'p-shade']);
  });

  it('the plan is numbered and the steps carry their day and month', () => {
    const plan = sb.scenes.find((s) => s.kind === 'plan');
    const steps = sb.scenes.find((s) => s.kind === 'steps');
    expect(plan).toMatchObject({ items: [{ n: '1', title: 'Whitening' }, { n: '2' }, { n: '3' }] });
    expect(steps).toMatchObject({ items: [{ date: '29 Aug' }, { date: '14 Sep' }, { date: '8 Oct' }] });
  });

  it('closes with the clinic, its WhatsApp number and "Made with CaseCapture"', () => {
    expect(sb.scenes[sb.scenes.length - 1]).toMatchObject({ kind: 'card', clinicName: 'Nile Smile Studio', whatsapp: '+201005550142', madeWith: 'Made with CaseCapture' });
  });

  it('is a pure function: the same input gives the same film', () => {
    expect(buildStoryboard(EN_INPUT, 'story')).toEqual(sb);
  });

  it('the square shape is 1080 x 1080 and has the same scenes', () => {
    const sq = buildStoryboard(EN_INPUT, 'square');
    expect([sq.width, sq.height]).toEqual([SIZES.square.width, SIZES.square.height]);
    expect(kinds(sq)).toEqual(kinds(sb));
  });
});

describe('the storyboard of a small case', () => {
  const sb = buildStoryboard(MINIMAL_INPUT, 'story');

  it('keeps only the scenes it has something for, and is never shorter than 15 seconds', () => {
    expect(kinds(sb)).toEqual(['intro', 'problem', 'after', 'wipe', 'card']);
    expect(sb.duration).toBeGreaterThanOrEqual(MIN_SECONDS);
  });

  it('draws one photo per side, and the card has no call to action without a WhatsApp number and no Made-with line when the plan switched it off', () => {
    expect(sb.scenes.find((s) => s.kind === 'problem')).toMatchObject({ photos: ['p-before-1'] });
    expect(sb.scenes[sb.scenes.length - 1]).toMatchObject({ kind: 'card', cta: '', whatsapp: '', madeWith: null });
  });

  it('a clinic with no name and no doctor still has an intro and a card (empty words are simply not drawn)', () => {
    expect(storyboardTexts(sb)).not.toContain('');
  });

  it('takes longer for more to read, but never more than 30 seconds', () => {
    const long = buildStoryboard({ ...EN_INPUT, problem: 'word '.repeat(60), findings: ['a', 'b', 'c', 'd', 'e'], plan: [...EN_INPUT.plan, ...EN_INPUT.plan], steps: [...EN_INPUT.steps, ...EN_INPUT.steps] }, 'story');
    expect(long.duration).toBeGreaterThan(sb.duration);
    expect(long.duration).toBeLessThanOrEqual(MAX_SECONDS);
    expect(long.scenes.find((s) => s.kind === 'findings')).toMatchObject({ items: expect.any(Array) });
    expect((long.scenes.find((s) => s.kind === 'findings') as { items: string[] }).items).toHaveLength(3);
    expect((long.scenes.find((s) => s.kind === 'plan') as { items: unknown[] }).items).toHaveLength(3);
    expect((long.scenes.find((s) => s.kind === 'steps') as { items: unknown[] }).items).toHaveLength(3);
  });
});

describe('a case without before and after photos cannot make a video', () => {
  it('says what is missing', () => {
    expect(videoMissing(true, true)).toBeNull();
    expect(videoMissing(false, true)).toBe('before');
    expect(videoMissing(true, false)).toBe('after');
    expect(videoMissing(false, false)).toBe('both');
  });

  it('the storyboard refuses to be built without them', () => {
    expect(() => buildStoryboard({ ...EN_INPUT, before: [] }, 'story')).toThrow('video_missing_before');
    expect(() => buildStoryboard({ ...EN_INPUT, after: [] }, 'story')).toThrow('video_missing_after');
    expect(() => buildStoryboard({ ...EN_INPUT, before: [], after: [] }, 'story')).toThrow('video_missing_both');
  });
});

describe('Arabic', () => {
  const sb = buildStoryboard(AR_INPUT, 'story');

  it('is a right-to-left film with the fixed words in Arabic', () => {
    expect(sb.rtl).toBe(true);
    expect(sb.lang).toBe('ar');
    const texts = storyboardTexts(sb);
    for (const word of ['المشكلة', 'ما وجدناه', 'الخطة', 'الخطوات', 'النتيجة', 'قبل وبعد', 'قبل', 'بعد', 'تم']) expect(texts).toContain(word);
    expect(texts).not.toContain('The problem');
  });

  it('English is left to right', () => {
    expect(buildStoryboard(EN_INPUT, 'story').rtl).toBe(false);
  });
});

describe('the sample case', () => {
  it('puts the SAMPLE mark among the words the film draws', () => {
    const sb = buildStoryboard({ ...EN_INPUT, sample: true }, 'story');
    expect(sb.sample).toBe(true);
    expect(storyboardTexts(sb)).toContain('SAMPLE');
    expect(storyboardTexts(buildStoryboard(EN_INPUT, 'story'))).not.toContain('SAMPLE');
  });
});

describe('the words are cut, never overflowed', () => {
  it('clips at a word end with an ellipsis', () => {
    expect(clip('short', 10)).toBe('short');
    const c = clip('Yellow-brown stain on all the teeth and more', 25);
    expect(c.length).toBeLessThanOrEqual(25);
    expect(c.endsWith('…')).toBe(true);
    expect(c).not.toMatch(/\s…$/);
  });

  it('a long problem and long names are clipped in the storyboard', () => {
    const sb = buildStoryboard({ ...EN_INPUT, problem: 'x '.repeat(200), findings: ['y'.repeat(300)] }, 'story');
    const problem = sb.scenes.find((s) => s.kind === 'problem') as { body: string };
    expect(problem.body.length).toBeLessThanOrEqual(150);
    const findings = sb.scenes.find((s) => s.kind === 'findings') as { items: string[] };
    expect(findings.items[0]!.length).toBeLessThanOrEqual(72);
  });
});

describe('which scene is on screen', () => {
  it('is the one that started last, and the closing card after the end', () => {
    const sb = buildStoryboard(EN_INPUT, 'story');
    expect(sceneAt(sb, 0).kind).toBe('intro');
    expect(sceneAt(sb, sb.scenes[1]!.start + 0.01).kind).toBe('problem');
    expect(sceneAt(sb, sb.duration + 5).kind).toBe('card');
    expect(FADE).toBeGreaterThan(0);
  });
});

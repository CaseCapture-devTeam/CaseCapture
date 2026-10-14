import { describe, expect, it } from 'vitest';
import { FULL_MAX, MAX_LIST, MIN_SECONDS, SHORT_MAX, SIZES, applyEdits, buildStoryboard, clip, cuesOf, outline, photoIdsOf, sceneAt, storyboardTexts, videoMissing, type StoryEdits } from './storyboard';
import { playable } from './timeline';
import { AR_INPUT, EN_INPUT, MINIMAL_INPUT } from './testKit';
import type { Scene, StoryInput, Storyboard } from './types';

const kinds = (sb: Storyboard) => playable(sb).map((s) => s.kind);
const ids = (sb: Storyboard) => playable(sb).map((s) => s.id);
const full = (input: StoryInput = EN_INPUT, o: Record<string, unknown> = {}) => buildStoryboard(input, { format: 'story', length: 'full', ...o });
const scene = <K extends Scene['kind']>(sb: Storyboard, id: string, kind: K): Extract<Scene, { kind: K }> => {
  const s = sb.scenes.find((x) => x.id === id);
  if (!s || s.kind !== kind) throw new Error(`no ${kind} scene ${id}`);
  return s as Extract<Scene, { kind: K }>;
};

/** A case with a lot to say: a stage with nine steps, four stages in all, a dozen findings. */
function big(): StoryInput {
  const steps = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ name: `Step number ${from + i} of the treatment`, typed: false, date: `${1 + ((from + i) % 27)} Sep`, photoIds: i % 2 ? ['p-profile'] : ['p-shade', 'p-mock'] }));
  return {
    ...EN_INPUT,
    findings: Array.from({ length: 12 }, (_, i) => ({ text: `Finding number ${i + 1} written out in plain words`, typed: false, photoIds: [] })),
    plan: Array.from({ length: 8 }, (_, i) => ({ title: `Stage ${i + 1} of the plan`, sub: 'what is done first', typed: false })),
    chapters: [
      { id: 'p:0', title: 'First stage', typed: false, steps: steps(9) },
      { id: 'p:1', title: 'Second stage', typed: false, steps: steps(7, 10) },
      { id: 'p:2', title: 'Third stage', typed: false, steps: steps(6, 20) },
      { id: 'p:3', title: 'Fourth stage', typed: false, steps: steps(5, 30) },
    ],
  };
}

describe('the storyboard of a full case, full length', () => {
  const sb = full();

  it('tells the whole story in the order of the specialty: clinic, problem, first pictures, findings, plan, every treatment chapter, result, before / after, closing card', () => {
    expect(ids(sb)).toEqual(['intro', 'problem', 'records', 'findings-1', 'plan-1', 'treatment-1-1', 'treatment-2-1', 'result', 'wipe', 'card']);
    expect(kinds(sb)).toEqual(['intro', 'problem', 'gallery', 'findings', 'plan', 'steps', 'steps', 'after', 'wipe', 'card']);
  });

  it('is a 9:16 story of 1080 x 1920, never shorter than 15 seconds', () => {
    expect([sb.width, sb.height, sb.format, sb.length]).toEqual([1080, 1920, 'story', 'full']);
    expect(sb.duration).toBeGreaterThanOrEqual(MIN_SECONDS);
    expect(sb.duration).toBeLessThanOrEqual(FULL_MAX);
  });

  it('every scene starts when the one before ended, with no gap and no overlap, and the last one ends with the film', () => {
    const on = playable(sb);
    on.forEach((s, i) => {
      expect(s.end).toBeGreaterThan(s.start);
      if (i > 0) expect(s.start).toBeCloseTo(on[i - 1]!.end, 9);
    });
    expect(on[0]!.start).toBe(0);
    expect(on[on.length - 1]!.end).toBeCloseTo(sb.duration, 9);
  });

  it('shows the before photos on the problem, the after photos on the result and the first of each in the wipe', () => {
    expect(scene(sb, 'problem', 'problem').photos.map((p) => p.photoId)).toEqual(['p-before-1', 'p-before-2']);
    expect(scene(sb, 'result', 'after').photos.map((p) => p.photoId)).toEqual(['p-after-1', 'p-after-2']);
    const wipe = scene(sb, 'wipe', 'wipe');
    expect([wipe.before.photoId, wipe.after.photoId]).toEqual(['p-before-1', 'p-after-1']);
  });

  it('puts the specialty first pictures on a gallery, the finding photo on its row and the step photos on their steps', () => {
    expect(scene(sb, 'records', 'gallery').photos.map((p) => p.photoId)).toEqual(['p-smile', 'p-gum']);
    expect(scene(sb, 'findings-1', 'findings').items[0]!.photos.map((p) => p.photoId)).toEqual(['p-find']);
    const t1 = scene(sb, 'treatment-1-1', 'steps');
    expect(t1.items.map((i) => i.photos.map((p) => p.photoId))).toEqual([['p-profile'], ['p-shade']]);
    expect(t1.items.map((i) => i.date)).toEqual(['29 Aug', '14 Sep']);
  });

  it('every picture it draws has a shape taken from the photo real size', () => {
    const p = scene(sb, 'problem', 'problem').photos;
    expect(p[0]!.aspect).toBeCloseTo(1.5);
    expect(p[1]!.aspect).toBeCloseTo(1);
    expect(scene(sb, 'records', 'gallery').photos[1]!.aspect).toBeCloseTo(1.5);
    expect(sb.aspects['p-xray']).toBeCloseTo(4000 / 1800);
    // a photo whose size is not known is taken for a camera photo
    const unknown = buildStoryboard({ ...EN_INPUT, pics: { ...EN_INPUT.pics, 'p-before-1': { kind: 'face', w: 0, h: 0 } } }, 'story');
    expect(scene(unknown, 'problem', 'problem').photos[0]!.aspect).toBeCloseTo(4 / 3);
  });

  it('names every photo it draws, once, and nothing else', () => {
    expect([...sb.photoIds].sort()).toEqual(['p-after-1', 'p-after-2', 'p-before-1', 'p-before-2', 'p-find', 'p-gum', 'p-mock', 'p-profile', 'p-shade', 'p-smile', 'p-try'].sort());
    expect(photoIdsOf(sb)).toEqual(sb.photoIds);
  });

  it('closes with the clinic, its WhatsApp number and "Made with CaseCapture"', () => {
    expect(sb.scenes[sb.scenes.length - 1]).toMatchObject({ kind: 'card', clinicName: 'Nile Smile Studio', whatsapp: '+201005550142', madeWith: 'Made with CaseCapture' });
  });

  it('is a pure function: the same input gives the same film', () => {
    expect(full()).toEqual(sb);
  });

  it('the square and the wide shapes have their sizes and tell the same story', () => {
    const sq = buildStoryboard(EN_INPUT, { format: 'square', length: 'full' });
    expect([sq.width, sq.height]).toEqual([SIZES.square.width, SIZES.square.height]);
    const wide = buildStoryboard(EN_INPUT, { format: 'wide', length: 'full' });
    expect([wide.width, wide.height]).toEqual([1920, 1080]);
    expect(kinds(sq).slice(0, 3)).toEqual(kinds(sb).slice(0, 3));
  });

  it('the old call with a bare format still works', () => {
    expect(buildStoryboard(EN_INPUT, 'story').format).toBe('story');
    expect(buildStoryboard(EN_INPUT, 'story').length).toBe('short');
    expect(buildStoryboard(EN_INPUT, 'story').style).toBe('clean');
  });
});

describe('every done step is in the film', () => {
  it('has all the done steps of all the chapters, with their dates, in the order of the treatment (full length)', () => {
    const sb = full(big(), { style: 'bold' });
    const shown = playable(sb).filter((s) => s.kind === 'steps').flatMap((s) => (s.kind === 'steps' ? s.items.filter((i) => i.on) : []));
    const expected = big().chapters.flatMap((c) => c.steps);
    // the film may be squeezed or lose its latest pages when it is too long, so check a case that fits first
    expect(expected).toHaveLength(27);
    const small = full();
    const smallShown = playable(small).flatMap((s) => (s.kind === 'steps' ? s.items : []));
    expect(smallShown.map((i) => i.text)).toEqual(EN_INPUT.chapters.flatMap((c) => c.steps.map((st) => st.name)));
    expect(smallShown.map((i) => i.date)).toEqual(EN_INPUT.chapters.flatMap((c) => c.steps.map((st) => st.date)));
    expect(shown.length).toBeGreaterThan(0);
  });

  it('a chapter with more steps than fit one scene continues on the next, with "1/3" on each page', () => {
    const sb = full(big(), { style: 'bold' });
    const first = sb.scenes.filter((s) => s.kind === 'steps' && s.id.startsWith('treatment-1-'));
    expect(first.length).toBe(3);
    expect(first.map((s) => (s.kind === 'steps' ? s.part : ''))).toEqual(['1/3', '2/3', '3/3']);
    expect(first.every((s) => s.kind === 'steps' && s.title.text === 'First stage')).toBe(true);
    // every page of a chapter holds the steps in order, three to a page on a tall film
    expect(first.map((s) => (s.kind === 'steps' ? s.items.length : 0))).toEqual([3, 3, 3]);
  });

  it('a chapter without a usable name is called by the specialty word for the treatment', () => {
    const sb = full({ ...EN_INPUT, chapters: [{ id: 'p:0', title: '', typed: false, steps: EN_INPUT.chapters[0]!.steps }] });
    expect(scene(sb, 'treatment-1-1', 'steps').title.text).toBe('Creating the smile');
  });
});

describe('the length of the film', () => {
  it('"short" is about 30 seconds of the best moments: the problem, one finding, the plan, three key steps, before / after', () => {
    const sb = buildStoryboard(big(), { format: 'story', length: 'short' });
    expect(sb.duration).toBeGreaterThan(20);
    expect(sb.duration).toBeLessThanOrEqual(SHORT_MAX);
    expect(ids(sb)).toEqual(['intro', 'problem', 'findings-1', 'plan-1', 'treatment-1-1', 'result', 'wipe', 'card']);
    expect(scene(sb, 'findings-1', 'findings').items).toHaveLength(1);
    const steps = scene(sb, 'treatment-1-1', 'steps');
    expect(steps.items).toHaveLength(3);
    // the first, one from the middle and the last done step
    expect(steps.items[0]!.text).toBe('Step number 1 of the treatment');
    expect(steps.items[2]!.text).toBe('Step number 34 of the treatment');
  });

  it('"short" tells a finding that has a picture, when there is one', () => {
    const input = { ...EN_INPUT, findings: [{ text: 'A first finding', typed: false, photoIds: [] }, { text: 'A second one with a picture', typed: false, photoIds: ['p-find'] }] };
    expect(scene(buildStoryboard(input, { format: 'story', length: 'short' }), 'findings-1', 'findings').items[0]!.text).toBe('A second one with a picture');
  });

  it('"full" runs up to 90 seconds, and a big case is squeezed and trimmed to fit, keeping the opening, the result, the wipe and the card', () => {
    const b = big();
    // eight stages of nine steps: far more than 90 seconds can hold
    const huge = { ...b, chapters: Array.from({ length: 8 }, (_, i) => ({ ...b.chapters[0]!, id: `p:${i}`, title: `Stage ${i + 1}`, steps: b.chapters[0]!.steps })) };
    const sb = full(huge);
    expect(sb.duration).toBeLessThanOrEqual(FULL_MAX + 0.01);
    expect(sb.duration).toBeGreaterThan(60);
    const on = ids(sb);
    for (const must of ['intro', 'problem', 'result', 'wipe', 'card']) expect(on).toContain(must);
    // what was left out is still in the storyboard, switched off, for the studio to offer
    expect(sb.scenes.some((s) => !s.on)).toBe(true);
    // the first page of each chapter stays before the later pages
    expect(on.filter((i) => i.startsWith('treatment')).length).toBeGreaterThanOrEqual(4);
  });

  it('tells at most eight findings and eight plan stages, however many the case has', () => {
    const sb = full(big());
    const rows = (kind: 'findings' | 'plan') => sb.scenes.filter((s) => s.kind === kind).flatMap((s) => (s.kind === 'findings' || s.kind === 'plan' ? s.items : []));
    expect(rows('findings')).toHaveLength(MAX_LIST);
    expect(rows('plan')).toHaveLength(MAX_LIST);
  });

  it('a short case is never shorter than 15 seconds', () => {
    expect(buildStoryboard(MINIMAL_INPUT, 'story').duration).toBeGreaterThanOrEqual(MIN_SECONDS);
  });

  it('takes longer for more to read', () => {
    const small = buildStoryboard(MINIMAL_INPUT, 'story');
    const long = buildStoryboard({ ...MINIMAL_INPUT, problem: 'word '.repeat(60) }, 'story');
    expect(long.scenes.find((s) => s.id === 'problem')!.end - long.scenes.find((s) => s.id === 'problem')!.start).toBeGreaterThan(small.scenes.find((s) => s.id === 'problem')!.end - small.scenes.find((s) => s.id === 'problem')!.start);
  });

  it('a quick look (bold) is shorter than a slow one (elegant) for the same case, and a child film is shorter than a general one', () => {
    const bold = full(EN_INPUT, { style: 'bold' });
    const elegant = full(EN_INPUT, { style: 'elegant' });
    expect(bold.duration).toBeLessThan(elegant.duration);
    expect(full({ ...EN_INPUT, specialtyId: 'pedo' }).duration).toBeLessThan(full({ ...EN_INPUT, specialtyId: 'general' }).duration);
  });
});

describe('all the before and after pairs', () => {
  const six = {
    ...EN_INPUT,
    pics: { ...EN_INPUT.pics, 'b3': { kind: 'face' as const, w: 800, h: 600 }, 'b4': { kind: 'face' as const, w: 800, h: 600 }, 'a3': { kind: 'face' as const, w: 800, h: 600 } },
    before: ['p-before-1', 'p-before-2', 'b3', 'b4'],
    after: ['p-after-1', 'p-after-2', 'a3'],
  };

  it('puts the first two on the problem and the result and the others on their own pictures in the full film', () => {
    const sb = full(six);
    expect(scene(sb, 'problem-more', 'gallery').photos.map((p) => p.photoId)).toEqual(['b3', 'b4']);
    expect(scene(sb, 'result-more', 'gallery').photos.map((p) => p.photoId)).toEqual(['a3']);
    expect(sb.wipePool).toEqual({ before: six.before, after: six.after });
    expect(ids(sb).indexOf('problem-more')).toBe(ids(sb).indexOf('problem') + 1);
  });

  it('a short film keeps to two and two', () => {
    const sb = buildStoryboard(six, { format: 'story', length: 'short' });
    expect(sb.scenes.find((s) => s.id === 'problem-more')).toBeUndefined();
  });
});

describe('the storyboard of a small case', () => {
  const sb = buildStoryboard(MINIMAL_INPUT, 'story');

  it('keeps only the scenes it has something for', () => {
    expect(kinds(sb)).toEqual(['intro', 'problem', 'after', 'wipe', 'card']);
  });

  it('draws one photo per side, and the card has no call to action without a WhatsApp number and no Made-with line when the plan switched it off', () => {
    expect(scene(sb, 'problem', 'problem').photos).toHaveLength(1);
    expect(sb.scenes[sb.scenes.length - 1]).toMatchObject({ kind: 'card', cta: '', whatsapp: '', madeWith: null });
  });

  it('a clinic with no name and no doctor still has an intro and a card (empty words are simply not drawn)', () => {
    expect(storyboardTexts(sb)).not.toContain('');
  });
});

describe('the Made-with line is a switch of the engine', () => {
  it('draws it by default when the input has it, omits it with brandLine false, and never invents one', () => {
    const card = (sb: Storyboard) => sb.scenes[sb.scenes.length - 1] as Extract<Scene, { kind: 'card' }>;
    expect(card(buildStoryboard(EN_INPUT, { format: 'story' })).madeWith).toBe('Made with CaseCapture');
    expect(card(buildStoryboard(EN_INPUT, { format: 'story', brandLine: true })).madeWith).toBe('Made with CaseCapture');
    expect(card(buildStoryboard(EN_INPUT, { format: 'story', brandLine: false })).madeWith).toBeNull();
    expect(storyboardTexts(buildStoryboard(EN_INPUT, { format: 'story', brandLine: false }))).not.toContain('Made with CaseCapture');
    expect(card(buildStoryboard(MINIMAL_INPUT, { format: 'story', brandLine: true })).madeWith).toBeNull();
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
  const sb = buildStoryboard(AR_INPUT, { format: 'story', length: 'full' });

  it('is a right-to-left film with the fixed words in Arabic', () => {
    expect(sb.rtl).toBe(true);
    expect(sb.lang).toBe('ar');
    const texts = storyboardTexts(sb);
    for (const word of ['الابتسامة قبل العلاج', 'ما لاحظناه', 'قبل وبعد', 'قبل', 'بعد', 'تم']) expect(texts).toContain(word);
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
    const sb = full({ ...EN_INPUT, problem: 'x '.repeat(200), findings: [{ text: 'y'.repeat(300), typed: false, photoIds: [] }] });
    expect(scene(sb, 'problem', 'problem').body.text.length).toBeLessThanOrEqual(150);
    expect(scene(sb, 'findings-1', 'findings').items[0]!.text.length).toBeLessThanOrEqual(90);
  });
});

describe('which scene is on screen', () => {
  it('is the one that started last, and the closing card after the end', () => {
    const sb = buildStoryboard(EN_INPUT, 'story');
    expect(sceneAt(sb, 0).kind).toBe('intro');
    expect(sceneAt(sb, sb.scenes[1]!.start + 0.01).kind).toBe('problem');
    expect(sceneAt(sb, sb.duration + 5).kind).toBe('card');
  });
});

describe('the cuts the music marks', () => {
  it('are the start of every scene after the first', () => {
    const sb = full();
    expect(cuesOf(sb).map((c) => c.t)).toEqual(playable(sb).slice(1).map((s) => s.start));
  });
});

describe('what the video will say, and the dentist’s changes (applyEdits)', () => {
  const sb = full();

  it('lists every scene with its lines and pictures, each with an id and an on flag', () => {
    const o = outline(sb);
    expect(o.map((s) => s.id)).toEqual(sb.scenes.map((s) => s.id));
    const findings = o.find((s) => s.id === 'findings-1')!;
    expect(findings.lines.map((l) => l.kind)).toEqual(['title', 'row', 'row', 'row']);
    expect(findings.lines[1]).toMatchObject({ id: 'findings-1.item.1', text: 'Yellow-brown stain on all the teeth', on: true });
    expect(findings.lines[1]!.photos).toEqual([{ id: 'findings-1.item.1.photo.1', photoId: 'p-find', on: true }]);
    expect(o.find((s) => s.id === 'problem')!.photos.map((p) => p.photoId)).toEqual(['p-before-1', 'p-before-2']);
    // every id in the outline is unique
    const all = o.flatMap((s) => [s.id, ...s.lines.flatMap((l) => [l.id, ...l.photos.map((p) => p.id)]), ...s.photos.map((p) => p.id)]);
    expect(new Set(all).size).toBe(all.length);
    expect(o.every((s) => typeof s.on === 'boolean' && typeof s.playing === 'boolean')).toBe(true);
  });

  it('switches a line, a row, a picture and a whole scene off, and the film gets shorter', () => {
    const edits: StoryEdits = { off: ['findings-1.item.2', 'findings-1.item.1.photo.1', 'plan-1'] };
    const next = applyEdits(sb, edits);
    expect(scene(next, 'findings-1', 'findings').items.map((i) => i.on)).toEqual([true, false, true]);
    expect(scene(next, 'findings-1', 'findings').items[0]!.photos[0]!.on).toBe(false);
    expect(next.photoIds).not.toContain('p-find');
    expect(ids(next)).not.toContain('plan-1');
    expect(next.duration).toBeLessThan(sb.duration);
    // the original is untouched
    expect(scene(sb, 'findings-1', 'findings').items.every((i) => i.on)).toBe(true);
    expect(ids(sb)).toContain('plan-1');
    // and it can be switched back on (on wins over off)
    const back = applyEdits(next, { on: ['plan-1', 'findings-1.item.2'], off: ['plan-1'] });
    expect(ids(back)).toContain('plan-1');
    expect(scene(back, 'findings-1', 'findings').items[1]!.on).toBe(true);
  });

  it('rewrites a line, and an edited row is marked as the dentist own words', () => {
    const next = applyEdits(sb, { text: { 'findings-1.item.1': '  Stain on   every tooth ', 'problem.title': 'Where she started' } });
    const row = scene(next, 'findings-1', 'findings').items[0]!;
    expect(row.text).toBe('Stain on every tooth');
    expect(row.typed).toBe(true);
    expect(scene(next, 'problem', 'problem').title.text).toBe('Where she started');
    expect(storyboardTexts(next)).toContain('Stain on every tooth');
    // an empty edit changes nothing, and a very long one is cut
    expect(scene(applyEdits(sb, { text: { 'findings-1.item.1': '   ' } }), 'findings-1', 'findings').items[0]!.text).toBe('Yellow-brown stain on all the teeth');
    expect(scene(applyEdits(sb, { text: { 'findings-1.item.1': 'z'.repeat(500) } }), 'findings-1', 'findings').items[0]!.text.length).toBe(160);
  });

  it('refuses a line the guard says is unsafe (a patient name typed in the studio)', () => {
    const next = applyEdits(sb, { text: { 'findings-1.item.1': 'Mona grinds her teeth', 'findings-1.item.2': 'Grinds teeth at night' } }, { isSafe: (t) => !t.includes('Mona') });
    const items = scene(next, 'findings-1', 'findings').items;
    expect(items[0]!.text).toBe('Yellow-brown stain on all the teeth');
    expect(items[1]!.text).toBe('Grinds teeth at night');
  });

  it('puts the pictures of a scene in a new order and ignores ids it does not know', () => {
    const next = applyEdits(sb, { photoOrder: { problem: ['problem.photo.2', 'nope', 'problem.photo.1'], records: ['records.photo.2'] } });
    expect(scene(next, 'problem', 'problem').photos.map((p) => p.photoId)).toEqual(['p-before-2', 'p-before-1']);
    expect(scene(next, 'records', 'gallery').photos.map((p) => p.photoId)).toEqual(['p-gum', 'p-smile']);
  });

  it('chooses the cover picture of the opening, and takes it away again', () => {
    expect(scene(sb, 'intro', 'intro').cover).toBeNull();
    const next = applyEdits(sb, { cover: 'p-after-1' });
    const cover = scene(next, 'intro', 'intro').cover!;
    expect(cover).toMatchObject({ photoId: 'p-after-1', on: true });
    expect(cover.aspect).toBeCloseTo(1.5);
    expect(next.photoIds).toContain('p-after-1');
    expect(next.duration).toBeGreaterThan(applyEdits(sb, {}).duration);
    expect(scene(applyEdits(next, { cover: null }), 'intro', 'intro').cover).toBeNull();
    expect(scene(applyEdits(next, { off: ['intro.cover'] }), 'intro', 'intro').cover!.on).toBe(false);
  });

  it('chooses the pair the wipe is made from', () => {
    const next = applyEdits(sb, { wipe: { before: 'p-before-2', after: 'p-after-2' } });
    const wipe = scene(next, 'wipe', 'wipe');
    expect([wipe.before.photoId, wipe.after.photoId]).toEqual(['p-before-2', 'p-after-2']);
    expect(wipe.after.aspect).toBeCloseTo(0.75);
  });

  it('is pure: the same edits on the same film give the same film, and no edits keep the film as it was', () => {
    const e: StoryEdits = { off: ['plan-1'], text: { 'problem.title': 'X' }, cover: 'p-after-1' };
    expect(applyEdits(sb, e)).toEqual(applyEdits(sb, e));
    const same = applyEdits(sb, {});
    expect(same.duration).toBeCloseTo(sb.duration, 9);
    expect(ids(same)).toEqual(ids(sb));
  });

  it('keeps every scene start on a frame after an edit', () => {
    const next = applyEdits(sb, { off: ['findings-1', 'treatment-2-1'], cover: 'p-after-2' });
    for (const s of playable(next)) {
      expect(s.start * 30).toBeCloseTo(Math.round(s.start * 30), 6);
      expect(s.end * 30).toBeCloseTo(Math.round(s.end * 30), 6);
    }
    expect(next.duration * 30).toBeCloseTo(Math.round(next.duration * 30), 6);
  });
});

describe('the typed words of the dentist', () => {
  it('are in the film as typed, marked, and the plain words are preferred where they exist', () => {
    const input: StoryInput = {
      ...EN_INPUT,
      findings: [
        { text: 'Cracked cusp on the upper left', typed: true, photoIds: [] },
        { text: 'A plain-words finding', typed: false, photoIds: [] },
      ],
    };
    const sb = full(input);
    const items = scene(sb, 'findings-1', 'findings').items;
    expect(items.map((i) => [i.text, i.typed])).toEqual([
      ['Cracked cusp on the upper left', true],
      ['A plain-words finding', false],
    ]);
  });
});

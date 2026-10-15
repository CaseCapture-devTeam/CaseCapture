import { describe, expect, it } from 'vitest';
import { FULL_MAX, ROWS, STORY_MAX, SHORT_MAX, applyEdits, buildStoryboard, orientOf, outline, photoIdsOf, scenePhotos, sceneSeconds, schedule, storyboardTexts } from './storyboard';
import { hasContent, playable } from './timeline';
import { PATIENT_WORDS, STORY_INPUT, STORY_INPUT_AR } from './testKit';
import type { Scene, StoryInput, StoryTooth, Storyboard } from './types';

/**
 * The "whole story" length: one chapter for every treated tooth (a scene where the chart zooms to it, then pages with ALL its pictures), up to three minutes.
 */
const story = (input: StoryInput = STORY_INPUT, o: Record<string, unknown> = {}) => buildStoryboard(input, { format: 'story', length: 'story', ...o });
const ids = (sb: Storyboard) => playable(sb).map((s) => s.id);
const kinds = (sb: Storyboard) => playable(sb).map((s) => s.kind);
const toothScene = (sb: Storyboard, id: string) => sb.scenes.find((s) => s.id === id) as Extract<Scene, { kind: 'tooth' }>;
const pagesOf = (sb: Storyboard, unit: string) => playable(sb).filter((s): s is Extract<Scene, { kind: 'toothPhotos' }> => s.kind === 'toothPhotos' && s.unit === unit);

/** A case with `n` treated teeth, each with `photos` pictures (the pictures of the base fixture are reused by id; only their number matters). */
function teethCase(n: number, photos: number): StoryInput {
  const pics = { ...STORY_INPUT.pics };
  const teeth: StoryTooth[] = Array.from({ length: n }, (_, i) => ({
    id: `u${i + 1}`,
    fdis: [`${i < 8 ? 1 : 2}${(i % 8) + 1}`],
    label: `Tooth ${i < 8 ? 1 : 2}${(i % 8) + 1}`,
    problems: [{ id: 'caries.deep', tag: 'Caries, deep', text: 'Decay in the tooth · deep', color: '#C2410C' }],
    treatment: 'Crown · zirconia',
    reasons: ['It hurts when chewing'],
    photos: Array.from({ length: photos }, (_, k) => {
      const id = `x${i + 1}-${k + 1}`;
      pics[id] = { kind: 'intra', w: 1800, h: 1200 };
      return { id, role: (k % 3 === 0 ? 'before' : k % 3 === 1 ? 'during' : 'after') as 'before', caption: 'A step of the crown', date: `${1 + k} Sep` };
    }),
    watched: false,
  }));
  return { ...STORY_INPUT, pics, teeth };
}

describe('the whole story: tooth by tooth', () => {
  const sb = story();

  it('tells the case in the order of the specialty, then the steps about no tooth, then one chapter per tooth, then the result, the wipe and the card', () => {
    expect(ids(sb)).toEqual([
      'intro',
      'problem',
      'records',
      'findings-1',
      'plan-1',
      'treatment-1-1',
      'treatment-2-1',
      'tooth-1',
      'tooth-1-p1',
      'tooth-1-p2',
      'tooth-2',
      'tooth-2-p1',
      'tooth-3',
      'tooth-3-p1',
      'result',
      'wipe',
      'card',
    ]);
    expect(kinds(sb).filter((k) => k === 'tooth' || k === 'toothPhotos')).toEqual(['tooth', 'toothPhotos', 'toothPhotos', 'tooth', 'toothPhotos', 'tooth', 'toothPhotos']);
    expect(sb.length).toBe('story');
    expect(sb.maxDuration).toBe(STORY_MAX);
    expect(STORY_MAX).toBe(180);
    expect(sb.duration).toBeLessThanOrEqual(STORY_MAX);
    expect(sb.chart).not.toBeNull();
  });

  it('the short and the full film are told as before: no tooth chapter, and the steps about a tooth are in the flat treatment pages', () => {
    for (const length of ['short', 'full'] as const) {
      const other = buildStoryboard(STORY_INPUT, { format: 'story', length });
      expect(kinds(other)).not.toContain('tooth');
      expect(kinds(other)).not.toContain('toothPhotos');
      expect(other.maxDuration).toBe(length === 'short' ? SHORT_MAX : FULL_MAX);
    }
    const flat = buildStoryboard(STORY_INPUT, { format: 'story', length: 'full' }).scenes.filter((s) => s.kind === 'steps');
    expect(flat.flatMap((s) => (s.kind === 'steps' ? s.items.map((i) => i.text) : []))).toContain('Zirconia crown');
  });

  it('the steps about a tooth are told in the tooth chapter only; the other steps stay with the treatment', () => {
    const steps = playable(sb).filter((s) => s.kind === 'steps').flatMap((s) => (s.kind === 'steps' ? s.items.map((i) => i.text) : []));
    expect(steps).not.toContain('Zirconia crown');
    expect(steps).not.toContain('Root canal of the molar');
    expect(steps).toContain('Mock-up try-in');
    expect(steps).toContain('Photos and smile design');
  });

  it('a tooth scene has the label, the problem, what is done and why, with the colour of the problem', () => {
    const t = toothScene(sb, 'tooth-1');
    expect(t).toMatchObject({ chapter: 'tooth', unit: 'u1', fdis: ['16'], color: '#C2410C', watched: false });
    expect(t.title.text).toBe('Tooth 16');
    expect(t.tag.text).toBe('Caries, deep');
    expect(t.problem.text).toBe('Decay in the tooth · deep');
    expect(t.treatment.text).toBe('Root canal, Crown · zirconia');
    expect(t.why.text).toBe('Why: It hurts when chewing · The tooth is cracked');
    // a group is one scene for all its teeth
    expect(toothScene(sb, 'tooth-2').fdis).toEqual(['24', '25', '26']);
    expect(toothScene(sb, 'tooth-2').title.text).toBe('Teeth 24 to 26');
    // no reason: the line is off
    expect(toothScene(sb, 'tooth-2').why.on).toBe(false);
  });

  it('the label on the chart names the first problem and how many more; the problem line under it tells them all', () => {
    const more = story({
      ...STORY_INPUT,
      teeth: [
        {
          ...STORY_INPUT.teeth[0]!,
          problems: [
            { id: 'caries.deep', tag: 'Caries, deep', text: 'Decay in the tooth · deep', color: '#C2410C' },
            { id: 'wear', tag: 'Wear, attrition', text: 'The surface has worn down', color: '#B45309' },
            { id: 'missing', tag: 'Gap', text: 'A gap', color: '#6B7280' },
          ],
        },
      ],
    });
    const t = toothScene(more, 'tooth-1');
    expect(t.tag.text).toBe('Caries, deep +2');
    expect(t.problem.text).toBe('Decay in the tooth · deep. The surface has worn down. A gap');
    expect(t.color).toBe('#C2410C');
  });

  it('a tooth that was only watched says so, and has no treatment line', () => {
    const t = toothScene(sb, 'tooth-3');
    expect(t.watched).toBe(true);
    expect(t.tag.text).toBe('Filling');
    expect(t.treatment.on).toBe(false);
    const noProblem = story({ ...STORY_INPUT, teeth: [{ ...STORY_INPUT.teeth[2]!, problems: [] }] });
    expect(toothScene(noProblem, 'tooth-1').tag.text).toBe('We are keeping an eye on it');
  });

  it('ALL the pictures of a tooth are shown, each on a page with its role and its day, before then during then after', () => {
    const pages = pagesOf(sb, 'u1');
    const all = pages.flatMap((p) => p.photos);
    expect(all.map((p) => p.photoId)).toEqual(['t16-found', 't16-before', 't16-during-1', 't16-during-2', 't16-after']);
    expect(all.map((p) => p.role)).toEqual(['before', 'before', 'during', 'during', 'after']);
    expect(all.map((p) => p.date)).toEqual(['29 Aug', '3 Sep', '3 Sep', '3 Sep', '20 Sep']);
    expect(all[0]!.caption).toBe('Caries, deep');
    expect(all[4]!.caption).toBe('Zirconia crown');
    expect(pages[0]!.badges).toEqual({ before: 'Before', during: 'During', after: 'After' });
    // a page holds as many pictures as the shape allows, and says which page it is
    expect(ROWS.tall.photos).toBe(4);
    expect(pages.map((p) => p.photos.length)).toEqual([4, 1]);
    expect(pages.map((p) => p.part)).toEqual(['1/2', '2/2']);
    expect(pagesOf(sb, 'u2')[0]!.part).toBe('');
  });

  it('every picture of every chapter is a picture of the film, each once; the film asks for exactly the pictures it shows', () => {
    const shown = playable(sb).flatMap((s) => scenePhotos(s).map((p) => p.photoId));
    for (const t of sb.scenes.filter((s) => s.kind === 'toothPhotos')) for (const p of t.photos) expect(shown).toContain(p.photoId);
    for (const id of STORY_INPUT.teeth.flatMap((t) => t.photos.map((p) => p.id))) expect(sb.photoIds, id).toContain(id);
    expect(sb.photoIds).toEqual(photoIdsOf(sb));
    expect(new Set(sb.photoIds).size).toBe(sb.photoIds.length);
  });

  it('the shape decides how many pictures a page holds (three in a square or wide film)', () => {
    for (const format of ['square', 'wide'] as const) {
      const f = story(STORY_INPUT, { format });
      expect(orientOf(f.width, f.height)).not.toBe('tall');
      expect(pagesOf(f, 'u1').map((p) => p.photos.length)).toEqual([3, 2]);
    }
  });

  it('every other picture of the case is still shown: the first pictures and the X-rays are paged, not cut at one page', () => {
    const records = Array.from({ length: 9 }, (_, i) => `r${i + 1}`);
    const pics = { ...STORY_INPUT.pics, ...Object.fromEntries(records.map((id) => [id, { kind: 'face' as const, w: 1500, h: 1000 }])) };
    const input: StoryInput = { ...STORY_INPUT, pics, records, xrays: { before: ['p-xray'], after: ['p-xray-after'] }, before: ['p-before-1', 'p-before-2', 'p-profile', 'p-smile', 'p-gum', 'p-shade'], after: ['p-after-1', 'p-after-2', 'p-try'] };
    const s = story(input);
    const gal = playable(s).filter((x) => x.kind === 'gallery');
    expect(gal.flatMap((g) => (g.kind === 'gallery' ? g.photos.map((p) => p.photoId) : []))).toEqual(expect.arrayContaining(records));
    expect(playable(s).filter((x) => x.id.startsWith('records')).length).toBe(3);
    // the before photos beyond the first two, and the after photos beyond the first two, have pages too
    expect(playable(s).find((x) => x.id === 'problem-more')).toBeDefined();
    expect(scenePhotos(playable(s).find((x) => x.id === 'problem-more')!).map((p) => p.photoId)).toEqual(['p-profile', 'p-smile', 'p-gum', 'p-shade']);
    expect(scenePhotos(playable(s).find((x) => x.id === 'result-more')!).map((p) => p.photoId)).toEqual(['p-try']);
    // the full film cuts them at one page
    expect(playable(buildStoryboard(input, { format: 'story', length: 'full' })).filter((x) => x.id.startsWith('records')).length).toBe(1);
  });

  it('a step with more pictures than its row can show gets them in a gallery after its stage', () => {
    const input: StoryInput = {
      ...STORY_INPUT,
      chapters: [{ id: 'p:0', title: 'Getting ready', typed: false, steps: [{ name: 'Photos and smile design', typed: false, date: '29 Aug', photoIds: ['p-profile', 'p-shade', 'p-smile', 'p-gum'] }] }],
    };
    const s = story(input);
    expect(ids(s)).toContain('treatment-1-more');
    expect(scenePhotos(playable(s).find((x) => x.id === 'treatment-1-more')!).map((p) => p.photoId)).toEqual(['p-smile', 'p-gum']);
  });

  it('a case with no tooth chart is told in full, with every picture', () => {
    const s = story({ ...STORY_INPUT, teeth: [], chart: null });
    expect(kinds(s)).not.toContain('tooth');
    expect(s.chart).toBeNull();
  });

  it('Arabic: the chapter words are Arabic and the film runs right to left', () => {
    const ar = story(STORY_INPUT_AR);
    expect(ar.rtl).toBe(true);
    expect(toothScene(ar, 'tooth-1').title.text).toBe('السن 16');
    expect(toothScene(ar, 'tooth-1').why.text).toBe('السبب: يؤلم عند المضغ');
    expect(pagesOf(ar, 'u1')[0]!.badges).toEqual({ before: 'قبل', during: 'أثناء العلاج', after: 'بعد' });
  });

  it('says only what it is allowed to say: no word of the patient, in either language', () => {
    for (const input of [STORY_INPUT, STORY_INPUT_AR]) {
      const words = storyboardTexts(story(input)).join(' ');
      for (const w of PATIENT_WORDS) expect(words).not.toContain(w);
    }
    const texts = storyboardTexts(sb);
    expect(texts).toContain('Tooth 16');
    expect(texts).toContain('Caries, deep');
    expect(texts).toContain('Why: It hurts when chewing · The tooth is cracked');
    expect(texts).toContain('20 Sep');
    expect(texts).toContain('1/2');
  });
});

describe('the three minutes', () => {
  it('a case with a lot to tell is squeezed and then cut to 180 seconds, and no chapter loses its tooth scene while a later chapter keeps its pictures', () => {
    const big = teethCase(9, 13);
    const s = story(big);
    expect(s.duration).toBeLessThanOrEqual(STORY_MAX);
    expect(s.duration).toBeGreaterThan(100);
    const teethOn = playable(s).filter((x) => x.kind === 'tooth').map((x) => x.id);
    // a chapter is dropped from the end first: the chapters that stay are the first ones, in order
    const wanted = Array.from({ length: teethOn.length }, (_, i) => `tooth-${i + 1}`);
    expect(teethOn).toEqual(wanted);
    // a chapter whose tooth scene is gone has no pictures left either, and no chapter has pictures without its tooth scene
    for (const t of big.teeth) {
      const pages = pagesOf(s, t.id);
      if (!teethOn.includes(`tooth-${t.id.slice(1)}`)) expect(pages).toHaveLength(0);
    }
  });

  it('pages are dropped from the longest chapter first: whenever a chapter has lost a page, no other chapter has more than one page more than it', () => {
    const input = teethCase(4, 4);
    // the second tooth has 12 pictures (3 pages), the fourth 8 (2 pages), the others 4 (1 page)
    const more = teethCase(4, 12);
    input.pics = { ...input.pics, ...more.pics };
    input.teeth[1] = { ...input.teeth[1]!, photos: more.teeth[1]!.photos };
    input.teeth[3] = { ...input.teeth[3]!, photos: more.teeth[3]!.photos.slice(0, 8) };
    const sb0 = story(input);
    const original = ['u1', 'u2', 'u3', 'u4'].map((u) => pagesOf(sb0, u).length);
    expect(original).toEqual([1, 3, 1, 2]);
    let lost = false;
    for (let max = Math.floor(sb0.duration); max >= 24; max -= 1) {
      const cut = schedule(sb0.scenes, { pace: sb0.pace, max, drop: true }).scenes;
      const counts = ['u1', 'u2', 'u3', 'u4'].map((u) => cut.filter((x) => x.kind === 'toothPhotos' && x.unit === u && hasContent(x)).length);
      counts.forEach((n, i) => {
        if (n >= original[i]!) return;
        lost = true;
        // a chapter that gave up a page was one of the longest at that moment
        for (const other of counts) expect(other, `max ${max}: ${counts}`).toBeLessThanOrEqual(n + 1);
      });
      // a tooth scene is never dropped while a later chapter keeps its tooth scene
      const teethLeft = ['tooth-1', 'tooth-2', 'tooth-3', 'tooth-4'].map((id) => cut.some((x) => x.id === id && hasContent(x)));
      const firstGone = teethLeft.indexOf(false);
      if (firstGone >= 0) expect(teethLeft.slice(firstGone).every((v) => !v), `max ${max}: ${teethLeft}`).toBe(true);
    }
    expect(lost).toBe(true);
  });

  it('the tooth scene and its first page are the last to go; the closing card, the wipe and the result are never dropped', () => {
    const s = story(teethCase(40, 8));
    expect(s.duration).toBeLessThanOrEqual(STORY_MAX);
    const k = kinds(s);
    expect(k).toContain('after');
    expect(k).toContain('wipe');
    expect(k).toContain('card');
    expect(k[k.length - 1]).toBe('card');
    const teeth = playable(s).filter((x) => x.kind === 'tooth');
    expect(teeth.length).toBeGreaterThan(0);
    expect(teeth.length).toBeLessThan(40);
  });

  it('what a tooth scene and its pages take is short enough to read', () => {
    const t = toothScene(story(), 'tooth-1');
    expect(sceneSeconds(t)).toBeGreaterThanOrEqual(5);
    expect(sceneSeconds(t)).toBeLessThanOrEqual(10);
    const page = pagesOf(story(), 'u1')[0]!;
    expect(sceneSeconds(page)).toBeCloseTo(2.2 + 0.9 * 4, 5);
  });
});

describe('editing the whole story', () => {
  const sb = story();

  it('lists the chapters: the tooth scene has its five lines, a picture page its pictures', () => {
    const o = outline(sb);
    const tooth = o.find((s) => s.id === 'tooth-1')!;
    expect(tooth.chapter).toBe('tooth');
    expect(tooth.lines.map((l) => l.text)).toEqual(['Tooth 16', 'Caries, deep', 'Decay in the tooth · deep', 'Root canal, Crown · zirconia', 'Why: It hurts when chewing · The tooth is cracked']);
    expect(o.find((s) => s.id === 'tooth-1-p1')!.photos.map((p) => p.photoId)).toEqual(['t16-found', 't16-before', 't16-during-1', 't16-during-2']);
  });

  it('switching a chapter off takes its scenes out of the film and the film gets shorter', () => {
    const off = applyEdits(sb, { off: ['tooth-1', 'tooth-1-p1', 'tooth-1-p2'] });
    expect(ids(off)).not.toContain('tooth-1');
    expect(ids(off)).toContain('tooth-2');
    expect(off.duration).toBeLessThan(sb.duration);
    expect(off.photoIds).not.toContain('t16-found');
  });

  it('a picture can be switched off and the pictures of a page put in another order', () => {
    const edited = applyEdits(sb, { off: ['tooth-1-p1.photo.2'], photoOrder: { 'tooth-1-p1': ['tooth-1-p1.photo.4', 'tooth-1-p1.photo.1'] } });
    const page = edited.scenes.find((s) => s.id === 'tooth-1-p1');
    if (page?.kind !== 'toothPhotos') throw new Error('page');
    expect(page.photos.map((p) => p.id)).toEqual(['tooth-1-p1.photo.4', 'tooth-1-p1.photo.1', 'tooth-1-p1.photo.2', 'tooth-1-p1.photo.3']);
    expect(page.photos.filter((p) => p.on).map((p) => p.photoId)).toEqual(['t16-during-2', 't16-found', 't16-during-1']);
    expect(edited.photoIds).not.toContain('t16-before');
    // the roles and the days travel with the pictures
    expect(page.photos[0]).toMatchObject({ role: 'during', date: '3 Sep' });
  });

  it('a page with all its pictures off is skipped', () => {
    const edited = applyEdits(sb, { off: ['tooth-2-p1.photo.1', 'tooth-2-p1.photo.2'] });
    expect(ids(edited)).not.toContain('tooth-2-p1');
    expect(ids(edited)).toContain('tooth-2');
  });

  it('the lines of a tooth scene are edited, switched off, and checked by the identity guard', () => {
    const edited = applyEdits(sb, { text: { 'tooth-1.why': 'Why: because of Mona', 'tooth-1.problem': 'A deep cavity' }, off: ['tooth-1.treatment'] }, { isSafe: (t) => !t.includes('Mona') });
    const t = toothScene(edited, 'tooth-1');
    expect(t.problem.text).toBe('A deep cavity');
    expect(t.why.text).toBe('Why: It hurts when chewing · The tooth is cracked');
    expect(t.treatment.on).toBe(false);
    // with every line off the tooth scene is skipped
    const none = applyEdits(sb, { off: ['tooth-3.title', 'tooth-3.tag', 'tooth-3.problem', 'tooth-3.treatment', 'tooth-3.why'] });
    expect(ids(none)).not.toContain('tooth-3');
  });
});

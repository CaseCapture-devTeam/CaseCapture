import { describe, expect, it } from 'vitest';
import { createRenderer, type Bitmap } from '../draw';
import { VIDEO_STYLE_IDS, type VideoStyleId } from '../style';
import { applyEdits, buildStoryboard, outline, storyboardTexts } from '../storyboard';
import { frameTimes, playable } from '../timeline';
import { AR_INPUT, EN_INPUT, MINIMAL_INPUT, PATIENT_WORDS, fakeCanvas, fakeContext, newLog } from '../testKit';
import type { StoryInput, Storyboard, VideoFormat } from '../types';
import { PERSON_H, drawPerson, looksFor } from './characters';

const makeCanvas = (log?: ReturnType<typeof newLog>) => (w: number, h: number) => fakeCanvas(w, h, log) as unknown as HTMLCanvasElement;
const photosOf = (sb: Storyboard): Map<string, Bitmap> => new Map(sb.photoIds.map((id) => [id, { src: { photo: id } as unknown as CanvasImageSource, w: Math.round((sb.aspects[id] ?? 4 / 3) * 1000), h: 1000 }]));

function rig(input: StoryInput, o: { format?: VideoFormat; style?: VideoStyleId; length?: 'short' | 'full' } = {}) {
  const sb = buildStoryboard(input, { format: o.format ?? 'story', length: o.length ?? 'short', style: o.style, characters: true });
  const log = newLog();
  const r = createRenderer(fakeContext(log).ctx, sb, { photos: photosOf(sb), logo: null }, { makeCanvas: makeCanvas(log) });
  return { sb, r, log };
}

describe('the cartoon dentist and patient in the storyboard', () => {
  it('open the film after the clinic card and close it before the closing card, only when the switch is on', () => {
    const on = buildStoryboard(EN_INPUT, { format: 'story', characters: true });
    const kinds = playable(on).map((s) => s.kind);
    expect(kinds[0]).toBe('intro');
    expect(kinds[1]).toBe('cast');
    expect(kinds[kinds.length - 2]).toBe('cast');
    expect(kinds[kinds.length - 1]).toBe('card');
    expect(on.characters).toBe(true);
    const off = buildStoryboard(EN_INPUT, { format: 'story' });
    expect(off.scenes.some((s) => s.kind === 'cast')).toBe(false);
    expect(off.characters).toBe(false);
  });

  it('say the story in plain words: "Dr. Salma Farouk\'s patient" with the problem, a question, an answer, thanks, and the new smile', () => {
    const sb = buildStoryboard(EN_INPUT, { characters: true });
    const texts = storyboardTexts(sb);
    expect(texts.some((t) => t.startsWith("Dr. Salma Farouk's patient: Stained, uneven teeth"))).toBe(true);
    expect(texts).toContain('Can you help me with my smile?');
    expect(texts).toContain('Of course. Let us take a look.');
    expect(texts).toContain('Thank you, doctor!');
    expect(texts).toContain('Here is your new smile.');
    const ar = buildStoryboard(AR_INPUT, { characters: true });
    const arTexts = storyboardTexts(ar);
    expect(arTexts.some((t) => t.startsWith('مريض د. سلمى فاروق'))).toBe(true);
    expect(arTexts).toContain('هل تساعدني في ابتسامتي؟');
    expect(arTexts).toContain('شكرا يا دكتور!');
  });

  it('are lines the dentist can read, rewrite and switch off, like every other line', () => {
    const sb = buildStoryboard(EN_INPUT, { characters: true });
    const scenes = outline(sb).filter((s) => s.kind === 'cast');
    expect(scenes.map((s) => s.id)).toEqual(['cast-intro', 'cast-outro']);
    expect(scenes[0]!.lines).toHaveLength(3);
    const edited = applyEdits(sb, { text: { 'cast-intro.patient': 'Hello doctor' }, off: ['cast-outro'] });
    expect(storyboardTexts(edited)).toContain('Hello doctor');
    expect(playable(edited).some((s) => s.id === 'cast-outro')).toBe(false);
  });

  it('a case with no clinic name or doctor has no "patient of" line, and the minimal case still makes the scenes', () => {
    const sb = buildStoryboard(MINIMAL_INPUT, { characters: true });
    const intro = sb.scenes.find((s) => s.id === 'cast-intro');
    expect(intro && intro.kind === 'cast' && intro.lead.text).toBe('');
    expect(playable(sb).filter((s) => s.kind === 'cast').length).toBe(2);
  });
});

describe('the characters drawn', () => {
  for (const style of VIDEO_STYLE_IDS) {
    for (const format of ['story', 'square', 'wide'] as const) {
      it(`in the ${style} look, ${format} shape, English and Arabic: every second draws, with only the words of the storyboard`, () => {
        for (const input of [EN_INPUT, AR_INPUT]) {
          const { sb, r, log } = rig(input, { style, format });
          const cast = playable(sb).filter((s) => s.kind === 'cast');
          for (const scene of cast) for (let t = scene.start; t < scene.end; t += 0.2) r.frame(t);
          const allowed = storyboardTexts(sb).join(' ');
          for (const text of new Set(log.texts)) {
            expect(allowed.includes(text) || /^\d$/.test(text) || text === 'WhatsApp', `${style}/${format}: ${text}`).toBe(true);
            for (const w of PATIENT_WORDS) expect(text.includes(w)).toBe(false);
          }
          expect(log.texts.length).toBeGreaterThan(5);
        }
      });
    }
  }

  it('the bubble words come in one by one, word by word (Arabic too), after the people have come in', () => {
    const { sb, r, log } = rig(EN_INPUT);
    const intro = playable(sb).find((s) => s.id === 'cast-intro')!;
    r.frame(intro.start + 0.2);
    const early = new Set(log.texts);
    expect(early.has('help')).toBe(false);
    for (let t = intro.start + 0.3; t < intro.start + 2.6; t += 0.1) r.frame(t);
    expect(log.texts).toContain('help');
  });

  it('the people move gently: turning an arm and bobbing, only by transforms (rotate, translate, scale), and nothing jumps between frames', () => {
    const calls: { rot: number[]; tr: number[] } = { rot: [], tr: [] };
    const record = (t: number): { rot: number[]; tr: number[] } => {
      const rot: number[] = [];
      const tr: number[] = [];
      const log = newLog();
      const { ctx } = fakeContext(log);
      const proxy = new Proxy(ctx, {
        get(target, p) {
          if (p === 'rotate') return (a: number) => rot.push(a);
          if (p === 'translate') return (_x: number, y: number) => tr.push(y);
          return (target as never)[p];
        },
      });
      const looks = looksFor({ col: { accent: '#0780a6', deep: '#0b3c7d' }, mixHex: (a: string) => a } as never);
      drawPerson(proxy, looks.dentist, { mood: 'smile', arm: 'wave' }, t, 1, 70);
      calls.rot.push(...rot);
      return { rot, tr };
    };
    const a = record(1.0);
    const b = record(1.1);
    // the arm turned a little between two frames a tenth of a second apart (the wave), by less than 15 degrees
    const diffs = a.rot.map((x, i) => Math.abs(x - (b.rot[i] ?? x)));
    expect(Math.max(...diffs)).toBeGreaterThan(0);
    expect(Math.max(...diffs)).toBeLessThan((15 * Math.PI) / 180);
    // the head and body bob by a few pixels only
    const bobs = a.tr.map((x, i) => Math.abs(x - (b.tr[i] ?? x)));
    expect(Math.max(...bobs)).toBeLessThan(12);
    expect(PERSON_H).toBeGreaterThan(800);
  });

  it('the scene is a pure function of the second, and it is not still: two seconds apart are two pictures', () => {
    const { sb, r, log } = rig(EN_INPUT);
    const intro = playable(sb).find((s) => s.id === 'cast-intro')!;
    const run = (t: number) => {
      const before = log.calls;
      const fills = log.fills.length;
      r.frame(t);
      return `${log.calls - before}|${log.fills.slice(fills).join(',')}|${log.texts.slice(-6).join('')}`;
    };
    const a = run(intro.start + 2.0);
    run(intro.start + 3.5);
    const b = run(intro.start + 2.0);
    expect(b).toBe(a);
    expect(run(intro.start + 3.5)).not.toBe(a);
  });

  it('draws the whole film with the characters in it, from the first second to past the end', () => {
    for (const length of ['short', 'full'] as const) {
      const { sb, r, log } = rig(EN_INPUT, { length });
      for (const t of frameTimes(sb.duration).filter((_, i) => i % 7 === 0)) r.frame(t);
      expect(() => r.frame(sb.duration + 5)).not.toThrow();
      expect(log.calls).toBeGreaterThan(300);
    }
  });
});

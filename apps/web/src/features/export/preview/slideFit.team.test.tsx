import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext } from '../context';
import { wrapRuns } from '../layout/wrap';
import { TEAM_MARGIN } from '../teamPlan';
import { buildPreviewDeck } from './buildPreview';
import { fakeThumbs, journeyCase, sampleTeam } from './fixtures';
import { approxMeasure } from './measure';
import { renderSlideSvg } from './renderSvg';

const FOOTER_TOP = 7.5 - 0.72;
const W = 13.333;

type Box = { x: number; y: number; w: number; h: number; fontSize?: number; bold?: boolean };
type Op = unknown[] & { 1: unknown; 2: Box };

const linesIn = (op: Op): number => {
  const raw = op[1];
  const size = op[2].fontSize ?? 14;
  const runs = (Array.isArray(raw) ? raw : [{ text: String(raw), options: {} }]) as { text: string; options?: { fontSize?: number; bold?: boolean; breakLine?: boolean } }[];
  const logical: (typeof runs)[] = [[]];
  runs.forEach((r) => {
    logical[logical.length - 1]!.push(r);
    if (r.options?.breakLine) logical.push([]);
  });
  let lines = 0;
  for (const l of logical.filter((x) => x.length)) lines += wrapRuns(l, (r) => r.text, op[2].w * 72, (r, t) => approxMeasure(t, r.options?.fontSize ?? size, !!r.options?.bold, false)).length;
  return lines;
};

describe('the Treatment team slide never overflows', () => {
  for (const lang of ['en', 'ar'] as const) {
    for (const people of [2, 4, 9]) {
      it(`${people} dentists, ${lang === 'en' ? 'English' : 'Arabic'}: every text fits its box, every chip stays inside its card, nothing reaches the footer`, () => {
        const f = journeyCase('ortho', { lang, stages: 9, steps: 3 });
        const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), team: sampleTeam(people, { lang }) });
        const sec = buildPreviewDeck(ctx).sections.find((s) => s.entry.kind === 'team')!;
        expect(sec.slides).toHaveLength(Math.ceil(people / 8));
        expect(sec.slides.length).toBe(sec.entry.pages);
        const problems: string[] = [];
        let names = 0;
        sec.slides.forEach((slide, n) => {
          const cards = (slide.ops as Op[]).filter((o) => o[0] === 'shape' && o[1] === 'roundRect' && o[2].y > 1.1 && o[2].w > 12);
          names += cards.length;
          for (const op of slide.ops as Op[]) {
            const o = op[2];
            if (op[0] === 'text' && o.y > 1.1 && o.y < FOOTER_TOP) {
              const size = Math.max(...((Array.isArray(op[1]) ? (op[1] as { options?: { fontSize?: number } }[]) : []).map((r) => r.options?.fontSize ?? 0)), o.fontSize ?? 0);
              const need = (linesIn(op) * size * 1.2) / 72;
              if (need > o.h + 0.03) problems.push(`slide ${n + 1}: text needs ${need.toFixed(2)} in, box is ${o.h.toFixed(2)} in`);
            }
            if ((op[0] === 'shape' || op[0] === 'text') && o.y > 1.1 && o.y < FOOTER_TOP) {
              if (o.y + o.h > FOOTER_TOP + 1e-6) problems.push(`slide ${n + 1}: a ${String(op[0])} ends at ${(o.y + o.h).toFixed(2)} in`);
              if (o.x < TEAM_MARGIN - 1e-6 || o.x + o.w > W - TEAM_MARGIN + 1e-6) problems.push(`slide ${n + 1}: a ${String(op[0])} leaves the slide's margins (${o.x.toFixed(2)}..${(o.x + o.w).toFixed(2)})`);
              const card = cards.find((cd) => o.y >= cd[2].y - 1e-6 && o.y < cd[2].y + cd[2].h);
              if (card && o !== card[2] && (o.y + o.h > card[2].y + card[2].h + 1e-6 || o.x < card[2].x - 1e-6 || o.x + o.w > card[2].x + card[2].w + 1e-6)) problems.push(`slide ${n + 1}: a ${String(op[0])} sticks out of its card`);
            }
          }
          expect(renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }))).not.toMatch(/NaN|undefined|Infinity/);
        });
        expect(names).toBe(people);
        expect(problems).toEqual([]);
      });
    }
  }

  it('cuts a long list of stages to one "+N more" chip instead of overflowing (the lead of eight dentists)', () => {
    const f = journeyCase('ortho', { lang: 'en', stages: 4, steps: 2 });
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), team: sampleTeam(8, { lang: 'en' }) });
    const long = Array.from({ length: 14 }, (_, k) => `Surgical stage number ${k + 1}`);
    const deck = buildPreviewDeck({ ...ctx, team: ctx.team!.map((r, k) => (k === 0 ? { ...r, stages: long } : r)) });
    const slide = deck.sections.find((s) => s.entry.kind === 'team')!.slides[0]!;
    const texts = (slide.ops as Op[]).filter((o) => o[0] === 'text').map((o) => String(o[1]));
    expect(texts.some((t) => /^\+\d+ more$/.test(t))).toBe(true);
    expect(texts.filter((t) => t.startsWith('Surgical stage number')).length).toBeLessThan(long.length);
    for (const op of slide.ops as Op[]) if (op[0] === 'text' && op[2].y > 1.1 && op[2].y < FOOTER_TOP) expect(op[2].y + op[2].h).toBeLessThanOrEqual(FOOTER_TOP + 1e-6);
  });
});

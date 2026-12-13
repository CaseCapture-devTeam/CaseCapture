import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext } from './context';
import { fingerprintOf } from './kept';
import { slidePlan } from './slidePlan';
import { hasTeamSlide, planTeam, TEAM_MAX_ROWS } from './teamPlan';
import { deckLabels } from './labels';
import { fakeThumbs, fixtureCase, journeyCase, sampleTeam } from './preview/fixtures';

function planFor(o: { lang?: 'en' | 'ar'; team?: number; journey?: boolean; hidden?: string[]; style?: string }) {
  const f = o.journey === false ? fixtureCase('ortho', { lang: o.lang }) : journeyCase('ortho', { lang: o.lang, stages: 4, steps: 3 });
  if (o.hidden) f.c.slides.hidden = o.hidden;
  if (o.style) f.c.output = { ...f.c.output, style: o.style as never };
  const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), team: o.team ? sampleTeam(o.team, { lang: o.lang }) : null });
  return { ctx, plan: slidePlan(ctx), f };
}

describe('the Treatment team slide in the slide plan', () => {
  it('is in the plan by default for a shared case with a colleague, right after the journey slide', () => {
    const { plan } = planFor({ team: 3 });
    const ids = plan.map((s) => s.id);
    const at = ids.indexOf('team');
    expect(at).toBeGreaterThan(0);
    expect(ids[at - 1]).toBe('journey');
    const e = plan[at]!;
    expect(e).toMatchObject({ kind: 'team', hidden: false, pages: 1, title: 'Treatment team', defaultTitle: 'Treatment team' });
  });

  it('follows the steps slide when the journey has not started', () => {
    const { plan } = planFor({ team: 2, journey: false });
    const ids = plan.map((s) => s.id);
    expect(ids).not.toContain('journey');
    expect(ids[ids.indexOf('team') - 1]).toBe('steps');
  });

  it('is hidden like any slide once the dentist unticks it, and renamed like any slide', () => {
    expect(planFor({ team: 3, hidden: ['team'] }).plan.find((s) => s.id === 'team')!.hidden).toBe(true);
    const { f, ctx } = planFor({ team: 3 });
    f.c.slides.titles = { team: 'Our team' };
    const renamed = slidePlan({ ...ctx, c: f.c });
    expect(renamed.find((s) => s.id === 'team')!.title).toBe('Our team');
  });

  it('is absent when the case is not shared (no roster) or has no colleague', () => {
    expect(planFor({}).plan.some((s) => s.kind === 'team')).toBe(false);
    expect(planFor({ team: 1 }).plan.some((s) => s.kind === 'team')).toBe(false);
  });

  it('is absent from the patient-friendly deck (it names no colleague there)', () => {
    const { ctx, plan } = planFor({ team: 3, style: 'patient' });
    expect(ctx.look.patient).toBe(true);
    expect(hasTeamSlide(ctx)).toBe(false);
    expect(plan.some((s) => s.kind === 'team')).toBe(false);
  });

  it('is named in Arabic in an Arabic deck', () => {
    expect(planFor({ team: 2, lang: 'ar' }).plan.find((s) => s.id === 'team')!.title).toBe(deckLabels('ar').teamTitle);
    expect(deckLabels('ar').teamTitle).toBe('فريق العلاج');
  });

  it('counts its pages: up to eight dentists on a slide, more are shared out evenly', () => {
    expect(planTeam(planFor({ team: 8 }).ctx)).toHaveLength(1);
    const nine = planTeam(planFor({ team: 9 }).ctx);
    expect(nine.map((p) => p.rows.length)).toEqual([5, 4]);
    expect(planFor({ team: 9 }).plan.find((s) => s.id === 'team')!.pages).toBe(2);
    expect(TEAM_MAX_ROWS).toBe(8);
  });
});

describe('the "made before your last changes" fingerprint', () => {
  it('is exactly the old one for a case that is not shared, or whose team slide is unticked', () => {
    const { f, ctx } = planFor({ team: 3 });
    const plain = fingerprintOf(f.c, f.photos);
    expect(fingerprintOf(f.c, f.photos, [])).toBe(plain);
    expect(fingerprintOf(f.c, f.photos, undefined)).toBe(plain);
    expect(fingerprintOf({ ...f.c, slides: { ...f.c.slides, hidden: ['team'] } }, f.photos, ctx.team)).toBe(fingerprintOf({ ...f.c, slides: { ...f.c.slides, hidden: ['team'] } }, f.photos));
    // a lead alone has nothing to credit
    expect(fingerprintOf(f.c, f.photos, planFor({ team: 1 }).ctx.team)).toBe(plain);
  });

  it('changes when a colleague joins, leaves or changes their stages while the slide is shown', () => {
    const three = planFor({ team: 3 });
    const base = fingerprintOf(three.f.c, three.f.photos, three.ctx.team);
    expect(base).not.toBe(fingerprintOf(three.f.c, three.f.photos));
    expect(fingerprintOf(three.f.c, three.f.photos, planFor({ team: 3 }).ctx.team)).toBe(base);
    expect(fingerprintOf(three.f.c, three.f.photos, planFor({ team: 4 }).ctx.team)).not.toBe(base);
    expect(fingerprintOf(three.f.c, three.f.photos, planFor({ team: 2 }).ctx.team)).not.toBe(base);
  });
});

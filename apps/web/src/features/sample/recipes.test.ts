import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES, photoCategoriesFor } from '@/features/specialties/catalog';
import { ensureCaseTools, toolOf } from '@/features/specialties/widgets/registry';
import { interpret, isFilled, parseWidgetData } from '@/features/specialties/widgets/schema';
import { readContextForSpecialty } from '@/features/specialties/widgets/effective';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { parseToothChart } from '@/features/specialties/widgets/teeth/model';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { deriveJourney, parseJourney } from '@/features/cases/journey';
import { coverageOf } from '@/features/cases/cycle/coverage';
import { chipKey } from '@/lib/chipAlias';
import { buildSampleCase, resolveBi, say } from './build';
import { hasSample, loadRecipe, SAMPLE_SPECIALTY_IDS } from './recipes';
import type { SampleRecipe, Txt } from './recipe';
import { isSample } from './flag';

/**
 * Every specialty's sample, checked the way a specialist would read it (as far as a machine can): the recipe builds a real case in both languages, the case passes the app's
 * own parsers, every clinical tool has believable values inside its own limits, the plan answers every problem, the journey has finished and open steps, the pictures
 * include a before / after pair, and the words are presets or typed in both languages.
 */

const ARABIC = /[؀-ۿ]/;
const TOOTH_TOOLS = new Set(['teeth', 'teethPlan']);

/** Every string anywhere in a value. */
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
}
const isBi = (v: unknown): v is { en: string; ar: string } => !!v && typeof v === 'object' && Object.keys(v).length === 2 && 'en' in v && 'ar' in v;
function bis(v: unknown, out: Array<{ en: string; ar: string }> = []): Array<{ en: string; ar: string }> {
  if (isBi(v)) out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => bis(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => bis(x, out));
  return out;
}
const preset = (list: readonly string[], t: Txt) => typeof t === 'string' && list.some((p) => chipKey(p) === chipKey(t));

describe('the sample list', () => {
  it('has a sample for every built-in specialty', () => {
    expect([...SAMPLE_SPECIALTY_IDS].sort()).toEqual(Object.keys(BUILT_IN_SPECIALTIES).sort());
    for (const id of SAMPLE_SPECIALTY_IDS) expect(hasSample(id)).toBe(true);
    expect(hasSample('t_mine')).toBe(false);
  });
});

describe.each([...SAMPLE_SPECIALTY_IDS])('the %s sample', (id) => {
  const sp = BUILT_IN_SPECIALTIES[id]!;

  it('is written down well: presets, both languages, a believable patient, pictures with a before / after pair', async () => {
    const r = (await loadRecipe(id)) as SampleRecipe;
    expect(r.specialty).toBe(id);
    expect(sp.caseTypes).toContain(r.caseType);
    expect(r.patient.name).toEqual(expect.objectContaining({ en: 'Sample Patient' }));
    expect(r.patient.name).toHaveProperty('ar');
    expect(Number(r.patient.age)).toBeGreaterThan(0);
    // a chief complaint is one of the specialty's own, or typed in both languages
    expect(typeof r.patient.cc === 'string' ? sp.cc.includes(r.patient.cc) : isBi(r.patient.cc)).toBe(true);
    // every plain-text chip is one of the specialty's presets (so the Arabic exists); anything else is typed in both languages
    for (const [label, chips] of Object.entries(r.problems ?? {})) {
      const col = sp.problem.find((c) => c.label.toLowerCase() === label.toLowerCase());
      expect(col, `problem column ${label}`).toBeTruthy();
      for (const chip of chips) expect(typeof chip !== 'string' || preset(col!.presets, chip), `${label}: ${String(chip)}`).toBe(true);
    }
    for (const [label, chips] of Object.entries(r.steps ?? {})) {
      const col = sp.steps.find((c) => c.label.toLowerCase() === label.toLowerCase());
      expect(col, `step phase ${label}`).toBeTruthy();
      for (const chip of chips) expect(typeof chip !== 'string' || preset(col!.presets, chip), `${label}: ${String(chip)}`).toBe(true);
    }
    const allWhy = sp.plan.flatMap((p) => p.why ?? []);
    for (const [label, rows] of Object.entries(r.planRows ?? {})) {
      const row = sp.plan.find((p) => p.label.toLowerCase() === label.toLowerCase());
      expect(row, `plan row ${label}`).toBeTruthy();
      for (const x of rows) {
        expect(typeof x.value !== 'string' || preset(row!.presets, x.value), `${label}: ${String(x.value)}`).toBe(true);
        for (const w of x.why ?? []) expect(typeof w !== 'string' || preset(row!.why ?? [], w), `${label} why: ${String(w)}`).toBe(true);
      }
    }
    for (const t of r.treatments ?? []) for (const w of t.why ?? []) expect(typeof w !== 'string' || preset(allWhy, w) || /^[\d\s.,]+$/.test(w), `why: ${String(w)}`).toBe(true);
    for (const f of r.keyFindings ?? []) expect(typeof f.text !== 'string' || preset(sp.findings, f.text), String(f.text)).toBe(true);
    // typed pairs: English says no Arabic, Arabic says Arabic
    for (const b of bis(r)) {
      expect(ARABIC.test(b.en), b.en).toBe(false);
      expect(ARABIC.test(b.ar), b.ar).toBe(true);
    }
    // (A preset chip is shown as it is written in both languages: clinical terms stay English in an Arabic file, as the app does everywhere.)
    // no em-dash in anything a dentist reads
    // (the specialty's own case-type presets may hold one: that name is the app's, not ours)
    for (const s of strings({ ...r, caseType: '' })) expect(s, s).not.toMatch(/[—–]/);
    // pictures
    const cats = new Set(photoCategoriesFor(sp).map((c) => c.id));
    expect(r.photos.length).toBeGreaterThanOrEqual(4);
    for (const p of r.photos) {
      expect(cats.has(p.cat), `category ${p.cat}`).toBe(true);
      expect(p.name).toMatch(/^[A-Za-z0-9 _-]+\.jpg$/);
    }
    expect(r.photos.some((p) => p.role === 'before')).toBe(true);
    expect(r.photos.some((p) => p.role === 'after')).toBe(true);
    const covers = r.photos.filter((p) => p.cover).length;
    expect(covers).toBeGreaterThanOrEqual(1);
    expect(covers).toBeLessThanOrEqual(5);
  });

  describe.each(['en', 'ar'] as const)('built in %s', (lang) => {
    it('is a real case: the app’s parsers read it, the plan answers every problem, and the journey has done and open steps', async () => {
      const r = (await loadRecipe(id)) as SampleRecipe;
      const now = Date.UTC(2026, 9, 14, 9, 0, 0);
      const c = await buildSampleCase(r, { lang, now, untitled: (n) => `Stage ${n}` });
      expect(isSample(c)).toBe(true);
      expect(c.output.lang).toBe(lang);
      expect(c.patient.name).toBe(say(r.patient.name, lang));
      expect(c.patient.phone).toBeUndefined();
      expect(c.patient.fileNo).toBe('');
      // nothing that makes it count, travel or share
      for (const k of ['exportedAt', 'countedAt', 'charge', 'driveFolderId', 'driveSyncedAt', 'team', 'patientPage'] as const) expect(c[k] ?? null, k).toBeNull();
      // the app's own parsers read what was written
      expect(parseJourney(c.journey)).toBeTruthy();
      const chart = parseToothChart(c.widgets.teeth, BUILTIN_TREE);
      const plan = parseToothPlan(c.widgets.teethPlan, BUILTIN_TREE);
      if (r.teeth) expect(Object.keys(chart.teeth).length).toBeGreaterThan(0);
      for (const t of r.treatments ?? []) for (const f of t.teeth) expect(plan.teeth[f]?.plan.some((p) => p === t.item || p.startsWith(`${t.item}.`) || t.item.startsWith(`${p}.`)), `${t.item} on ${f}`).toBe(true);
      // findings are written, and the plan has something for every row it uses
      expect(c.findings.length).toBeGreaterThan(0);
      expect(Object.values(c.problem).some((x) => x.length > 0)).toBe(true);
      expect(c.plan.some((p) => p.values.length > 0)).toBe(true);
      // the plan answers every problem the tooth chart implies
      if (r.teeth) {
        const cov = coverageOf(c, sp, BUILTIN_TREE, lang);
        expect(cov.rows.filter((x) => x.status && x.status !== 'planned' && x.kind === 'problem').map((x) => x.text)).toEqual([]);
      }
      // the journey has finished steps and steps still to do
      const view = deriveJourney(c, sp);
      const steps = view.stages.flatMap((s) => s.steps);
      expect(steps.filter((s) => s.status === 'done').length).toBeGreaterThan(0);
      expect(steps.filter((s) => s.status === 'planned').length).toBeGreaterThan(0);
    }, 30_000);

    it('has every clinical tool of the specialty, filled, inside its limits, and consistent', async () => {
      const r = (await loadRecipe(id)) as SampleRecipe;
      const c = await buildSampleCase(r, { lang, now: Date.UTC(2026, 9, 14), untitled: (n) => `Stage ${n}` });
      await ensureCaseTools(c, sp.widgets);
      const rc = readContextForSpecialty(c, sp, new Date(Date.UTC(2026, 9, 14)));
      for (const tid of sp.widgets) {
        if (TOOTH_TOOLS.has(tid)) continue;
        expect(r.tools?.[tid], `${id} has no values for the "${tid}" tool`).toBeTruthy();
        const tool = toolOf(tid)!;
        const raw = c.widgets[tid];
        expect(tool.def.isFilled(raw), `${tid} is empty`).toBe(true);
        if (tool.schema) {
          const parsed = parseWidgetData(tool.schema, raw);
          expect(parsed._flagged ?? {}, `${tid}: values outside their limits`).toEqual({});
          expect(isFilled(tool.schema, raw)).toBe(true);
          // no key the schema does not know (a typing mistake would be lost silently)
          const known = new Set(Object.keys(parsed));
          // (an empty list is simply dropped by the parser: not an unknown key)
          for (const [k, v] of Object.entries(raw as object)) expect(known.has(k) || k.startsWith('_') || (Array.isArray(v) && v.length === 0), `${tid}: unknown key ${k}`).toBe(true);
          const reading = interpret(tool.schema, raw, rc);
          expect(reading.flagged, `${tid} flagged`).toEqual([]);
        }
      }
      // no tool the recipe fills that the specialty does not have
      for (const tid of Object.keys(r.tools ?? {})) expect(sp.widgets, `${tid} is not a tool of ${id}`).toContain(tid);
      expect(resolveBi(r.tools, lang)).toBeTruthy();
    }, 30_000);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { BUILT_IN_ORDER } from '@/features/specialties/catalog';
import { deckLabels, presetAr } from '../labels';
import { buildDeck } from '../pptx/deck';
import { makeRecorder } from '../pdf/render';
import { slidePlan } from '../slidePlan';
import { buildInteractiveHtml } from '../html';
import { deckFixture } from './fixtures';

vi.setConfig({ testTimeout: 120000 });

/** Every piece of text a deck draws (plain boxes, rich-text runs, table cells), one entry per line. */
function deckTexts(rec: ReturnType<typeof makeRecorder>): string[] {
  const out: string[] = [];
  const add = (t: unknown) => (Array.isArray(t) ? t.map((r: { text?: string }) => r?.text ?? '') : [String(t ?? '')]).forEach((x) => x.split('\n').forEach((l) => out.push(l.trim())));
  for (const s of rec.slides)
    for (const op of s._ops) {
      if (op[0] === 'text') add(op[1]);
      if (op[0] === 'table') for (const row of op[1]) for (const c of row) add(c?.text);
    }
  return out.filter(Boolean);
}

/** The English words the app itself prints (labels.ts), longer than 3 letters so a chance shared word is not flagged. */
function englishUiWords(): string[] {
  const en = deckLabels('en');
  const flat: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === 'string') flat.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(en);
  return [...new Set(flat.map((s) => s.replace(/[:：]\s*$/, '').trim()))].filter((s) => s.length > 3 && /[A-Za-z]/.test(s) && !/^\[\d\]/.test(s));
}

describe('Arabic decks: no English word of the app', () => {
  it('has Arabic age units and the doctor title in the context', () => {
    const f = deckFixture({ lang: 'ar' });
    expect(f.ctx.ageStr).toBe('27 سنة');
    expect(f.ctx.doctor).toBe('د. سارة');
    const f2 = deckFixture({ lang: 'ar', mutate: (x) => { x.c.doctor = 'الدكتورة منى'; x.c.patient.age = '8 Y 6 M'; } });
    expect(f2.ctx.doctor).toBe('الدكتورة منى');
    expect(f2.ctx.ageStr).toBe('8 سنوات و6 أشهر');
    const en = deckFixture({ lang: 'en' });
    expect(en.ctx.ageStr).toBe('27 years');
    expect(en.ctx.doctor).toBe('Dr. Sara Hassan');
  });

  it('draws no English UI word, age unit or "Dr." on any slide of any specialty (the dentist\'s own preset content is not scanned)', async () => {
    const words = englishUiWords();
    const bad: string[] = [];
    for (const id of BUILT_IN_ORDER) {
      const f = deckFixture({ lang: 'ar', specialty: id });
      const rec = makeRecorder();
      buildDeck(f.ctx, rec);
      const texts = deckTexts(rec);
      // the preset content of the specialty (case types, problems, phases, plan rows, photo groups, titles): English by design
      const preset = new Set<string>();
      const sp = f.sp;
      [sp.titles.problem, sp.titles.steps, sp.titles.plan, ...sp.findings, ...sp.cc, ...sp.caseTypes, ...sp.photoCats.map((c) => c.label)].forEach((x) => preset.add(x.toLowerCase()));
      [...sp.problem, ...sp.steps].forEach((c) => [c.label, ...c.presets].forEach((x) => preset.add(x.toLowerCase())));
      sp.plan.forEach((p) => [p.label, ...p.presets, ...(p.why ?? [])].forEach((x) => preset.add(x.toLowerCase())));
      for (const t of texts) {
        const plain = t.replace(/^[•\s]+/, '').trim().toLowerCase();
        if (preset.has(plain)) continue;
        // a label is a whole line (or a line that starts with it): typed clinical text such as a site name is not one
        for (const w of words) if (plain === w.toLowerCase() || plain.startsWith(w.toLowerCase() + ':')) bad.push(`${id}: "${t}" is the English label "${w}"`);
        if (/\byears?\b|\bDr\.? /i.test(t)) bad.push(`${id}: "${t}" has an English age unit or doctor title`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('shows the standard section titles in Arabic on the cover, the slide list and the web page', async () => {
    const f = deckFixture({ lang: 'ar', specialty: 'ortho' });
    const rec = makeRecorder();
    buildDeck(f.ctx, rec);
    const texts = deckTexts(rec);
    expect(texts).toContain(presetAr('Problem list', 'ar').toUpperCase());
    expect(texts).toContain(presetAr('Treatment steps', 'ar').toUpperCase());
    expect(texts.join('\n')).not.toMatch(/PROBLEM LIST|TREATMENT STEPS/);
    const titles = slidePlan(f.ctx).map((e) => e.title);
    expect(titles).toContain('قائمة المشكلات');
    expect(titles).toContain('خطة العلاج');
    expect(titles).toContain('خطوات العلاج');
    expect(titles).toContain('خارج الفم (الوجه)');
    const html = await buildInteractiveHtml(f.ctx);
    expect(html).toContain('<h2 class="stitle reveal">قائمة المشكلات</h2>');
    expect(html).not.toMatch(/>(Problem list|Treatment plan|Treatment steps)</i);
    expect(html).toContain('27 سنة');
    expect(html).toContain('<b dir="auto">د. سارة</b>');
    expect(html).not.toContain('Dr. ');
    expect(html).not.toMatch(/د\.\s*د\./);
  });

  it('translates only exact standard names: a renamed title and an English deck stay as they are', () => {
    expect(presetAr('My own title', 'ar')).toBe('My own title');
    expect(presetAr('Problem list', 'en')).toBe('Problem list');
    expect(presetAr('Problem list', 'ar')).toBe('قائمة المشكلات');
  });
});

describe('web page top bar', () => {
  it('keeps clinic and presenter in one row, and the CaseCapture credit out of it on phones', async () => {
    for (const lang of ['en', 'ar'] as const) {
      const f = deckFixture({ lang });
      const html = await buildInteractiveHtml(f.ctx);
      expect(html).toContain('<header class="topbar">');
      expect(html).toMatch(/<div class="brand">.*<span class="gen">.*<img class="gen-logo"/s);
      expect(html).toContain('.brand .gen,.brand .gen-logo,.brand.no-clinic{display:none}');
      expect(html).toContain('.scrollcue{display:none}');
      expect(html).toMatch(/\.clinic b\{flex:1 1 auto;min-width:0;white-space:normal/);
    }
    const none = await buildInteractiveHtml(deckFixture({ lang: 'en', mutateCtx: (ctx) => (ctx.brand = { ...ctx.brand, clinic: '', logoDataUrl: null }) }).ctx);
    expect(none).toContain('<div class="brand no-clinic">');
  });
});

describe('Arabic decks with a started treatment journey: no English word of the app', () => {
  it('draws the journey slide, the steps and the web page in Arabic only (the dentist\'s own words aside)', async () => {
    const words = englishUiWords();
    expect(words).toEqual(expect.arrayContaining(['Treatment journey', 'Skipped', 'Done', 'Next']));
    const bad: string[] = [];
    for (const id of BUILT_IN_ORDER) {
      const f = deckFixture({ lang: 'ar', specialty: id, journey: { stages: 9, steps: 4 } });
      const rec = makeRecorder();
      buildDeck(f.ctx, rec);
      // only the journey slides are scanned here: the rest of the deck is covered by the test above
      const isJourney = (sl: (typeof rec.slides)[number]) => sl._ops.some((op: unknown[]) => op[0] === 'text' && String(op[1]).startsWith(deckLabels('ar').journeyTitle));
      const texts = deckTexts({ ...rec, slides: rec.slides.filter(isJourney) });
      expect(texts.length, id).toBeGreaterThan(10);
      for (const t of texts) {
        const plain = t.replace(/^[•\s]+/, '').trim().toLowerCase();
        for (const w of words) if (plain === w.toLowerCase() || plain.startsWith(w.toLowerCase() + ':') || plain.startsWith(w.toLowerCase() + ' (')) bad.push(`${id}: "${t}" is the English label "${w}"`);
        if (/\byears?\b|\bDr\.? /i.test(t)) bad.push(`${id}: "${t}" has an English age unit or doctor title`);
        if (/\bwith\b|\bmore\b|\bStage\b/.test(t)) bad.push(`${id}: "${t}" has an English journey word`);
      }
    }
    expect(bad).toEqual([]);
    const f = deckFixture({ lang: 'ar', journey: { stages: 4, steps: 3 } });
    const html = await buildInteractiveHtml(f.ctx);
    expect(html).toContain(`<h2 class="stitle reveal">${deckLabels('ar').journeyTitle}</h2>`);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const section = doc.querySelector('section.journey')!.textContent ?? '';
    expect(section).not.toMatch(/\b(Done|Now|Next|Skipped|with|journey)\b/i);
  });
});

describe('Arabic decks with a Treatment team: no English word of the app', () => {
  it('draws the team slides and the web section in Arabic only (the dentist\'s own words aside)', async () => {
    const words = englishUiWords();
    expect(words).toEqual(expect.arrayContaining(['Treatment team', 'Lead dentist', 'Colleague']));
    const bad: string[] = [];
    for (const id of BUILT_IN_ORDER) {
      const f = deckFixture({ lang: 'ar', specialty: id, journey: { stages: 6, steps: 3 }, team: 9 });
      const rec = makeRecorder();
      buildDeck(f.ctx, rec);
      const isTeam = (sl: (typeof rec.slides)[number]) => sl._ops.some((op: unknown[]) => op[0] === 'text' && String(op[1]).startsWith(deckLabels('ar').teamTitle));
      const texts = deckTexts({ ...rec, slides: rec.slides.filter(isTeam) });
      expect(rec.slides.filter(isTeam), id).toHaveLength(2);
      expect(texts.length, id).toBeGreaterThan(20);
      for (const t of texts) {
        const plain = t.replace(/^[•\s]+/, '').trim().toLowerCase();
        for (const w of words) if (plain === w.toLowerCase() || plain.startsWith(w.toLowerCase() + ' (')) bad.push(`${id}: "${t}" is the English label "${w}"`);
        if (/\bDr\.? |\bDr$|\bmore\b|\bColleague\b|\bLead\b/i.test(t)) bad.push(`${id}: "${t}" has an English team word`);
      }
    }
    expect(bad).toEqual([]);
    const html = await buildInteractiveHtml(deckFixture({ lang: 'ar', journey: { stages: 4, steps: 3 }, team: 4 }).ctx);
    const section = new DOMParser().parseFromString(html, 'text/html').querySelector('section.team')!.textContent ?? '';
    expect(section).toContain(deckLabels('ar').teamTitle);
    expect(section).not.toMatch(/\b(Treatment|team|Colleague|Lead|dentist|Dr)\b/);
  });
});

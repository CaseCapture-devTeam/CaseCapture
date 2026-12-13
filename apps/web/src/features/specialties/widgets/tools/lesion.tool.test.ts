import { describe, expect, it } from 'vitest';
import type { DeckContext } from '@/features/export/context';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { blankCase } from '@/features/cases/repo';
import { interpret, parseWidgetData, suggestions, type GroupReading } from '../schema';
import { placementOf } from '../suggest';
import { widgetPages } from '../slides';
import { LESION_SCHEMA, diagnosisChips, lesionReview } from './lesion.tool';

const les = (values: Record<string, unknown>): GroupReading => interpret(LESION_SCHEMA, { lesions: [{ id: 'a', ...values }] }).groups.lesions[0];

describe('lesion / cyst record', () => {
  it('records site, size, features, provisional diagnosis, biopsy and histopathology', () => {
    const g = les({ site: 'Mandible, angle and ramus', teeth: ['38'], sizeLong: 30, sizeShort: 20, clinical: ['swelling', 'pain'], locularity: 'uni', border: 'corticated', density: 'lucent', effects: ['displacement', 'cortex'], provisional: 'Dentigerous cyst', biopsy: 'incisional', histo: 'Dentigerous cyst, no atypia' });
    expect(g.filled).toBe(12);
    expect(g.fields.sizeLong.display.en).toBe('30 mm');
    expect(g.fields.clinical.display).toEqual({ en: 'Swelling, Pain', ar: 'تورم، ألم' });
    expect(g.fields.effects.display.en).toBe('Displaced teeth, Thinned or expanded cortex');
    expect(g.fields.biopsy.display.en).toBe('Incisional biopsy (part of the lesion)');
    expect(g.notes).toEqual([]);
  });

  it('an ill-defined border is flagged; a well-defined one is not', () => {
    expect(les({ border: 'ill' }).fields.border.status).toBe('flag');
    expect(les({ border: 'corticated' }).fields.border.status).toBe('none');
    expect(les({ border: 'defined' }).fields.border.status).toBe('none');
  });

  it('altered sensation, cortical perforation and root resorption are flagged like the ill-defined border, with a quiet prompt (not a diagnosis)', () => {
    expect(les({ clinical: ['paraesthesia'] }).fields.clinical.status).toBe('flag');
    expect(les({ effects: ['perforation'] }).fields.effects.status).toBe('flag');
    expect(les({ effects: ['resorption'] }).fields.effects.status).toBe('flag');
    expect(les({ clinical: ['swelling', 'pain'] }).fields.clinical.status).toBe('none');
    expect(les({ effects: ['displacement', 'cortex'] }).fields.effects.status).toBe('none');
    const notes = les({ border: 'ill', clinical: ['paraesthesia'], effects: ['perforation', 'resorption'] }).notes;
    expect(notes.map((n) => n.key)).toEqual(['aggressive']);
    expect(notes[0]!.tone).toBe('info');
    expect(notes[0]!.text!.en).toContain('an ill-defined or moth-eaten border, altered sensation, cortical perforation, root resorption');
    expect(notes[0]!.text!.en).toContain('not a diagnosis');
    expect(notes[0]!.text!.ar).toMatch(/[؀-ۿ]/);
    expect(lesionReview({ border: 'corticated', clinical: ['swelling'], effects: ['cortex'] })).toEqual([]);
  });

  it('is the jaw lesion record: no mucocele or fibroma suggestion and no soft-tissue site suggestion', () => {
    const fields = (LESION_SCHEMA.sections[0].fields[0] as unknown as { fields: { key: string; suggestions?: readonly string[] }[] }).fields;
    const dx = fields.find((f) => f.key === 'provisional')!.suggestions!;
    expect(dx).not.toContain('Mucocele');
    expect(dx).not.toContain('Fibroma');
    expect(dx).toContain('Dentigerous cyst');
    const sites = fields.find((f) => f.key === 'site')!.suggestions!;
    for (const soft of ['Tongue', 'Floor of mouth', 'Buccal mucosa', 'Gingiva', 'Lip']) expect(sites).not.toContain(soft);
    expect(sites).toContain('Mandible, body');
  });

  it('sizes are entry checks: 1 to 150 mm; anything else is kept but flagged', () => {
    expect(les({ sizeLong: 0 }).fields.sizeLong.filled).toBe(false);
    expect(les({ sizeLong: 151 }).fields.sizeLong.filled).toBe(false);
    expect(les({ sizeLong: 150 }).fields.sizeLong.filled).toBe(true);
    expect(les({ sizeLong: 1 }).fields.sizeLong.filled).toBe(true);
    const kept = parseWidgetData(LESION_SCHEMA, { lesions: [{ id: 'a', sizeLong: 400 }] }).lesions as { _flagged?: Record<string, unknown> }[];
    expect(kept[0]._flagged).toEqual({ sizeLong: 400 });
  });

  it('asks for the histopathology result once an incisional or excisional biopsy was taken (form only)', () => {
    expect(lesionReview({ biopsy: 'incisional' }).map((n) => n.key)).toEqual(['histo']);
    expect(lesionReview({ biopsy: 'excisional', histo: ' ' }).map((n) => n.key)).toEqual(['histo']);
    expect(lesionReview({ biopsy: 'excisional', histo: 'Fibroma' })).toEqual([]);
    expect(lesionReview({ biopsy: 'aspiration' })).toEqual([]);
    expect(lesionReview({ biopsy: 'none' })).toEqual([]);
    expect(lesionReview({})).toEqual([]);
    expect(les({ biopsy: 'incisional' }).notes[0].tone).toBe('info');
  });

  it('the heading names the lesion and its site', () => {
    expect(les({ site: 'Palate' }).heading).toEqual({ en: 'Lesion 1: Palate', ar: 'الآفة 1: Palate' });
    expect(les({}).heading.en).toBe('Lesion 1');
  });
});

describe('lesion chips: only where they clearly help, all in the surgery specialty', () => {
  it('diagnosis text suggests the matching cyst chips', () => {
    expect(diagnosisChips('Dentigerous cyst').map((s) => s.text)).toEqual(['Dentigerous cyst']);
    expect(diagnosisChips('follicular cyst?').map((s) => s.text)).toEqual(['Dentigerous cyst']);
    expect(diagnosisChips('Radicular (periapical) cyst').map((s) => s.text)).toEqual(['Periapical cyst']);
    expect(diagnosisChips('Ameloblastoma')).toEqual([]);
    expect(diagnosisChips('')).toEqual([]);
  });

  it('every chip has a place in the specialty and is one of its presets', () => {
    const sp = BUILT_IN_SPECIALTIES.surgery;
    const c = blankCase(sp);
    const data = { lesions: [{ id: 'a', clinical: ['expansion', 'mobility', 'pain'], density: 'lucent', provisional: 'Dentigerous cyst', biopsy: 'excisional' }] };
    const s = suggestions(LESION_SCHEMA, data, 'surgery');
    expect(s.map((x) => `${x.hint[0]}: ${x.text}`).sort()).toEqual(['Clinical / Radiographic: Bony expansion', 'Clinical / Radiographic: Radiolucency', 'Clinical / Radiographic: Tooth mobility', 'Diagnosis: Dentigerous cyst', 'Follow-up: Histopathology', 'Procedure: Biopsy']);
    for (const x of s) {
      const p = placementOf(c, sp, x);
      expect(p, x.id).toBeTruthy();
      expect(p?.presets, x.id).toContain(x.text);
    }
    expect(suggestions(LESION_SCHEMA, { lesions: [{ id: 'a', biopsy: 'aspiration', clinical: ['swelling'] }] }, 'surgery')).toEqual([]);
  });
});

describe('lesion slides', () => {
  const ctx = (lang: 'en' | 'ar') => ({ c: { patient: {}, widgets: { lesion: { lesions: [{ id: 'a', site: 'Mandible, body', sizeLong: 25, border: 'ill', biopsy: 'incisional', histo: 'Pending' }, { id: 'e' }] } }, output: { lang } } }) as unknown as DeckContext;

  it('one slide per lesion, the flag drawn, English and Arabic', () => {
    const en = widgetPages(ctx('en'), 'lesion');
    expect(en).toHaveLength(1);
    expect(en[0].suffix).toBe('Lesion 1: Mandible, body');
    expect(en[0].table.rows.map((r) => r[0])).toEqual(['Site', 'Size, longest diameter', 'Radiograph: border', 'Biopsy', 'Histopathology result']);
    expect(en[0].table.rows[2][1]).toMatchObject({ flag: true });
    expect(widgetPages(ctx('ar'), 'lesion')[0].table.rows[0][0]).toBe('الموضع');
  });
});

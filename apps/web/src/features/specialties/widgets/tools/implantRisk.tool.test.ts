import { describe, expect, it } from 'vitest';
import type { DeckContext } from '@/features/export/context';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { blankCase } from '@/features/cases/repo';
import { interpret, suggestions, toTable } from '../schema';
import { placementOf } from '../suggest';
import { widgetTable } from '../slides';
import { FACTORS, IMPLANT_RISK_SCHEMA, SAC_DISCLAIMER, sacProposal } from './implantRisk.tool';

const KEYS = FACTORS.map((f) => f.key);
const all = (level: string, over: Record<string, unknown> = {}) => ({ ...Object.fromEntries(KEYS.map((k) => [k, level])), ...over });
const read = (data: unknown) => interpret(IMPLANT_RISK_SCHEMA, data);

describe('implant esthetic risk: the twelve factors', () => {
  it('has the twelve factors, each low / medium / high, in English and Arabic', () => {
    expect(KEYS).toEqual(['medical', 'smoking', 'expectations', 'smileLine', 'phenotype', 'crownShape', 'infection', 'adjacentBone', 'neighbours', 'span', 'softTissue', 'boneAnatomy']);
    const fields = IMPLANT_RISK_SCHEMA.sections[0].fields;
    expect(fields).toHaveLength(12);
    for (const f of fields) {
      if (f.kind !== 'select') throw new Error(f.key);
      expect(f.options.map((o) => o.value)).toEqual(['low', 'medium', 'high']);
      for (const o of f.options) expect(o.label.ar.length, `${f.key}.${o.value}`).toBeGreaterThan(3);
    }
  });

  it('high is flagged, low is normal, medium is neutral', () => {
    const r = read(all('low', { smoking: 'high', span: 'medium' }));
    expect(r.fields.smoking.status).toBe('flag');
    expect(r.fields.medical.status).toBe('normal');
    expect(r.fields.span.status).toBe('none');
    expect(r.fields.smoking.display.en).toBe('High: Heavy smoker (more than 10 a day)');
  });
});

describe('overall class proposals (the app proposes, the dentist confirms)', () => {
  it('all low: straightforward for both sides', () => {
    const r = read(all('low'));
    expect(r.fields.sacSurgery.proposal?.suggested).toMatchObject({ value: 'straightforward', reason: { en: 'every factor is low' } });
    expect(r.fields.sacProsthetics.proposal?.suggested?.value).toBe('straightforward');
  });

  it('one medium factor: advanced; one high factor: complex (either side of each limit)', () => {
    expect(sacProposal(all('low', { smoking: 'medium' }), 'surgery')?.value).toBe('advanced');
    expect(sacProposal(all('low', { smoking: 'high' }), 'surgery')?.value).toBe('complex');
    expect(sacProposal(all('medium', { smoking: 'high' }), 'prosthetics')?.value).toBe('complex');
    expect(sacProposal(all('medium'), 'prosthetics')?.value).toBe('advanced');
    const r = read(all('low', { phenotype: 'high', span: 'medium' }));
    expect(r.fields.sacSurgery.proposal?.suggested).toMatchObject({ value: 'complex', reason: { en: 'high: Gingival phenotype' } });
    expect(r.fields.sacSurgery.proposal?.suggested?.reason.ar).toBe('مرتفع: النمط اللثوي');
    expect(read(all('low', { span: 'medium' })).fields.sacSurgery.proposal?.suggested?.reason.en).toBe('medium: Width of the gap');
  });

  it('each side reads only its own factors', () => {
    // infection, neighbouring bone level, soft tissue and bone matter for the surgery only
    for (const k of ['infection', 'adjacentBone', 'softTissue', 'boneAnatomy']) {
      expect(sacProposal(all('low', { [k]: 'high' }), 'surgery')?.value, k).toBe('complex');
      expect(sacProposal(all('low', { [k]: 'high' }), 'prosthetics')?.value, k).toBe('straightforward');
    }
    // smile line, crown shape and neighbouring restorations matter for the prosthetics only
    for (const k of ['smileLine', 'crownShape', 'neighbours']) {
      expect(sacProposal(all('low', { [k]: 'high' }), 'prosthetics')?.value, k).toBe('complex');
      expect(sacProposal(all('low', { [k]: 'high' }), 'surgery')?.value, k).toBe('straightforward');
    }
    // the rest matter for both
    for (const k of ['medical', 'smoking', 'expectations', 'phenotype', 'span']) {
      expect(sacProposal(all('low', { [k]: 'medium' }), 'surgery')?.value, k).toBe('advanced');
      expect(sacProposal(all('low', { [k]: 'medium' }), 'prosthetics')?.value, k).toBe('advanced');
    }
  });

  it('nothing is guessed: an unanswered factor of that side means no proposal, and it is named', () => {
    const data = all('low');
    delete (data as Record<string, unknown>).smileLine;
    const r = read(data);
    expect(r.fields.sacProsthetics.proposal?.suggested).toBeUndefined();
    expect(r.fields.sacProsthetics.missing?.map((m) => m.en)).toEqual(['Smile line (lip line)']);
    expect(r.fields.sacSurgery.proposal?.suggested?.value).toBe('straightforward'); // smile line is not read by the surgery
    expect(read({}).fields.sacSurgery.missing?.length).toBe(9);
    expect(sacProposal({ medical: 'zzz' }, 'surgery')).toBeUndefined();
  });

  it('counts the high and medium factors, only once something is answered', () => {
    expect(read({}).fields.highCount.filled).toBe(false);
    const r = read(all('low', { smoking: 'high', span: 'high', medical: 'medium' }));
    expect(r.fields.highCount).toMatchObject({ value: 2, status: 'flag' });
    expect(r.fields.mediumCount).toMatchObject({ value: 1, status: 'none' });
    expect(read(all('low')).fields.highCount).toMatchObject({ value: 0, status: 'none' });
  });

  it('keeps the dentist’s choice only and prints it, never the suggestion', () => {
    const data = { ...all('low', { smoking: 'high' }), sacSurgery: { value: 'advanced', decision: 'overridden', suggested: 'complex' } };
    const rows = toTable(IMPLANT_RISK_SCHEMA, data, 'en').rows;
    expect(rows.find((r) => String(r[0]).startsWith('Class for the surgery'))![1]).toEqual({ text: 'Advanced', flag: false });
    expect(JSON.stringify(rows)).not.toContain('every factor');
    expect(rows.some((r) => String(r[0]).startsWith('Class for the prosthetics'))).toBe(false);
  });

  it('says it is not the official ITI tool', () => {
    expect(SAC_DISCLAIMER).toBe('Based on the ITI SAC classification / Esthetic Risk Assessment (not the official ITI tool)');
    expect(IMPLANT_RISK_SCHEMA.standard?.en).toBe(SAC_DISCLAIMER);
    expect(IMPLANT_RISK_SCHEMA.standard?.ar).toContain('ITI');
  });
});

describe('chips and the slide', () => {
  it('a thin phenotype and a bone deficiency give chips that exist in the implant specialty', () => {
    const sp = BUILT_IN_SPECIALTIES.implant;
    const c = blankCase(sp);
    const horizontal = suggestions(IMPLANT_RISK_SCHEMA, all('low', { phenotype: 'high', boneAnatomy: 'medium' }), 'implant');
    expect(horizontal.map((x) => x.text).sort()).toEqual(['Insufficient bone width', 'Thin biotype']);
    const vertical = suggestions(IMPLANT_RISK_SCHEMA, all('low', { boneAnatomy: 'high' }), 'implant');
    expect(vertical.map((x) => x.text)).toEqual(['Insufficient bone height']);
    for (const x of [...horizontal, ...vertical]) {
      const p = placementOf(c, sp, x);
      expect(p?.where, x.text).toBe('Bone & soft tissue');
      expect(p?.presets, x.text).toContain(x.text);
    }
    expect(suggestions(IMPLANT_RISK_SCHEMA, all('medium'), 'implant').map((x) => x.text)).toEqual(['Insufficient bone width']);
  });

  it('prints one table, in English and Arabic', () => {
    const ctx = (lang: 'en' | 'ar') => ({ c: { patient: {}, widgets: { implantRisk: all('low', { smoking: 'high', sacSurgery: { value: 'complex', decision: 'accepted', suggested: 'complex' } }) }, output: { lang } } }) as unknown as DeckContext;
    const en = widgetTable(ctx('en'), 'implantRisk')!;
    expect(en.rows).toHaveLength(12 + 2 + 1); // twelve factors, two counts, the chosen class
    expect(en.rows.at(-1)![1]).toMatchObject({ text: 'Complex', flag: true });
    const ar = widgetTable(ctx('ar'), 'implantRisk')!;
    expect(ar.rows[0][0]).toBe('الحالة الطبية');
    expect(ar.rows.at(-1)![1]).toMatchObject({ text: 'معقد (Complex)', flag: true });
  });
});

import { describe, expect, it } from 'vitest';
import type { DeckContext } from '@/features/export/context';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { blankCase } from '@/features/cases/repo';
import { interpret, parseWidgetData, suggestions, type FieldStatus, type GroupReading } from '../schema';
import { placementOf } from '../suggest';
import { widgetPages } from '../slides';
import { IMPLANT_SURGERY_SCHEMA, SURGERY_NORMS, surgeryReview } from './implantSurgery.tool';

const imp = (values: Record<string, unknown>): GroupReading => interpret(IMPLANT_SURGERY_SCHEMA, { implants: [{ id: 'a', ...values }] }).groups.implants[0];
type Row = [number, string | undefined, FieldStatus];
const check = (key: string, rows: Row[]) => {
  for (const [v, label, status] of rows) {
    const r = imp({ [key]: v }).fields[key];
    expect(r.interpretation?.en, `${key} = ${v}`).toBe(label);
    expect(r.status, `${key} = ${v} status`).toBe(status);
  }
};

describe('implant surgery record: every band, both sides', () => {
  it('insertion torque: under 35 Ncm is low, 35 or more is fine', () => {
    check('torque', [
      [34, 'Under 35 Ncm: below the figure most often used for immediate loading', 'none'],
      [35, '35 Ncm or more: at or above the figure most often used for immediate loading', 'normal'],
      [45, '35 Ncm or more: at or above the figure most often used for immediate loading', 'normal'],
    ]);
    expect(SURGERY_NORMS.torqueImmediate).toBe(35);
  });

  it('ISQ: under 60 low (flag), 60 to 70 medium, over 70 high', () => {
    check('isq', [
      [59, 'ISQ under 60: low stability', 'flag'],
      [60, 'ISQ 60 to 70: medium stability', 'none'],
      [70, 'ISQ 60 to 70: medium stability', 'none'],
      [71, 'ISQ over 70: high stability', 'normal'],
    ]);
    expect(imp({ isq: 59 }).fields.isq.suggest.map((s) => s.text)).toEqual(['Delayed / conventional']);
    expect(imp({ isq: 60 }).fields.isq.suggest).toEqual([]);
  });

  it('bone quality by Misch or by Lekholm & Zarb; D4 and quality 4 suggest delayed loading', () => {
    expect(imp({ misch: 'D4' }).fields.misch).toMatchObject({ status: 'flag', suggest: [{ text: 'Delayed / conventional' }] });
    expect(imp({ misch: 'D2' }).fields.misch.status).toBe('none');
    expect(imp({ lz: '4' }).fields.lz).toMatchObject({ status: 'flag', suggest: [{ text: 'Delayed / conventional' }] });
    expect(imp({ lz: '3' }).fields.lz.suggest).toEqual([]);
    const both = imp({ misch: 'D3', lz: '2' });
    expect(both.fields.misch.filled && both.fields.lz.filled).toBe(true);
    expect(imp({ lz: '5' }).fields.lz.filled).toBe(false); // not a quality: kept but flagged, never lost
    const kept = parseWidgetData(IMPLANT_SURGERY_SCHEMA, { implants: [{ id: 'a', lz: '5' }] }).implants as { _flagged?: Record<string, unknown> }[];
    expect(kept[0]._flagged).toEqual({ lz: '5' });
  });

  it('healing cap or cover screw; brand and lot are free text', () => {
    const g = imp({ healing: 'cover', system: 'Any brand 4.1 x 10', lot: 'LOT-123' });
    expect(g.fields.healing.display.en).toBe('Cover screw, flap closed (two stages, covered)');
    expect(g.fields.system.display.en).toBe('Any brand 4.1 x 10');
    expect(g.fields.lot.value).toBe('LOT-123');
    expect(imp({ healing: 'cap' }).fields.healing.display.ar).toBe('غطاء التئام (مرحلة واحدة، غير مغطى)');
  });

  it('a lot number is asked for once something was placed (form only)', () => {
    expect(surgeryReview({ torque: 35 }).map((n) => n.key)).toEqual(['lot']);
    expect(surgeryReview({ torque: 35, lot: ' ' }).map((n) => n.key)).toEqual(['lot']);
    expect(surgeryReview({ torque: 35, lot: 'A1' })).toEqual([]);
    expect(surgeryReview({})).toEqual([]);
    expect(imp({ torque: 35 }).notes[0].tone).toBe('info');
  });
});

describe('implant surgery chips and slides', () => {
  it('the loading chip is a plan row of the implant specialty', () => {
    const sp = BUILT_IN_SPECIALTIES.implant;
    const s = suggestions(IMPLANT_SURGERY_SCHEMA, { implants: [{ id: 'a', isq: 55, misch: 'D4' }] }, 'implant');
    expect(s.map((x) => x.text)).toEqual(['Delayed / conventional']);
    expect(placementOf(blankCase(sp), sp, s[0])?.where).toBe('Loading protocol');
  });

  it('one slide per implant with its heading, in English and Arabic', () => {
    const ctx = (lang: 'en' | 'ar') => ({ c: { patient: {}, widgets: { implantSurgery: { implants: [{ id: 'a', tooth: ['36'], torque: 30, isq: 65, system: 'X' }, { id: 'e' }] } }, output: { lang } } }) as unknown as DeckContext;
    const en = widgetPages(ctx('en'), 'implantSurgery');
    expect(en).toHaveLength(1);
    expect(en[0].suffix).toBe('Implant: tooth 36');
    expect(en[0].table.rows.map((r) => r[0])).toEqual(['Implant system / brand and type', 'Insertion torque', 'ISQ (lowest reading)']);
    expect(en[0].table.rows[1][1]).toEqual({ text: '30 Ncm', flag: false });
    expect(widgetPages(ctx('ar'), 'implantSurgery')[0].suffix).toBe('زرعة: السن 36');
  });
});

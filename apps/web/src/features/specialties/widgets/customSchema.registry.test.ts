import { describe, expect, it } from 'vitest';
import type { ToolSetting } from './clinicalConfig';
import { applySettings, bandId, carriesAdvice, editableFields, normValues, numbersIn, ruleReadKeys } from './customSchema';
import { WIDGET_SCHEMAS } from './registry';
import type { Band, Field, NumberField, WidgetSchema } from './schema';

/**
 * Words never contradict the number in force. For EVERY tool of the app: a band or norm a dentist may edit is one whose wording is made from
 * its limits (every number in it is one of them, so it is written again from the effective limit); anything else stays as the standard.
 */

const top = (s: WidgetSchema): Field[] => s.sections.flatMap((x) => [...x.fields]);
const numeric = (s: WidgetSchema) => top(s).filter((f): f is NumberField => f.kind === 'number' || f.kind === 'computed');
const SHIFT = 0.37;

describe('every editable band states only numbers that come from its own limits', () => {
  for (const [id, schema] of Object.entries(WIDGET_SCHEMAS)) {
    it(`${id}`, () => {
      const fixed = ruleReadKeys(schema);
      for (const ef of editableFields(schema)) {
        const field = numeric(schema).find((f) => f.key === ef.key)!;
        for (const b of ef.bands) {
          const band = field.bands![b.index] as Band;
          const limits = Object.values(band.when!);
          for (const label of [band.label.en, band.label.ar]) {
            for (const n of numbersIn(label)) expect(limits, `${id}.${ef.key} ${b.id}: "${label}" states ${n}`).toContainEqual(n);
            expect(label, `${id}.${ef.key} ${b.id}`).not.toMatch(/[٠-٩۰-۹]/);
          }
          expect(fixed.has(ef.key), `${id}.${ef.key} is read by a rule of the tool`).toBe(false);
          expect(carriesAdvice(band.label), `${id}.${ef.key} ${b.id}: advice stays as published`).toBe(false);
          expect(b.id).toBe(bandId(band.when!));
        }
        // a field with a norm that can be edited: the bands that follow the norm state only numbers of the norm
        if (ef.norm && !ef.normLocked) {
          const values = Object.values(normValues(ef.norm));
          for (const band of field.bands ?? []) {
            if (band.at === undefined) continue;
            for (const label of [band.label.en, band.label.ar]) for (const n of numbersIn(label)) expect(values.map((v) => Math.round(v * 1e6) / 1e6), `${id}.${ef.key} "${label}"`).toContain(n);
          }
        }
      }
    });
  }
});

describe('after an edit the wording shows the new number and not the old one', () => {
  for (const [id, schema] of Object.entries(WIDGET_SCHEMAS)) {
    it(`${id}`, () => {
      const edits: NonNullable<ToolSetting['edits']> = {};
      for (const ef of editableFields(schema)) {
        const bands: Record<string, Record<string, number>> = {};
        for (const b of ef.bands) bands[b.id] = Object.fromEntries(b.editable.map((k) => [k, Math.round((b.limits[k]! + SHIFT) * 100) / 100]));
        edits[ef.key] = {
          ...(ef.norm && !ef.normLocked ? { norm: 'mean' in ef.norm ? { mean: Math.round((ef.norm.mean + SHIFT) * 100) / 100, sd: ef.norm.sd } : { low: Math.round((ef.norm.low + SHIFT) * 100) / 100, high: Math.round((ef.norm.high + SHIFT) * 100) / 100 } } : {}),
          ...(Object.keys(bands).length ? { bands } : {}),
        };
      }
      const eff = applySettings(schema, { id, on: true, edits }).plain;
      for (const ef of editableFields(schema)) {
        const before = numeric(schema).find((f) => f.key === ef.key)!;
        const after = numeric(eff).find((f) => f.key === ef.key)!;
        const newNumbers = new Set<number>();
        for (const b of ef.bands) for (const k of b.editable) newNumbers.add(Math.round((b.limits[k]! + SHIFT) * 100) / 100);
        (before.bands ?? []).forEach((band, i) => {
          const was = band.label;
          const now = (after.bands ?? [])[i]!.label;
          if (band.when && ef.bands.some((b) => b.index === i)) {
            const edited = ef.bands.find((b) => b.index === i)!;
            for (const [lang, w, n] of [['en', was.en, now.en], ['ar', was.ar, now.ar]] as const) {
              const stated = numbersIn(w);
              if (!stated.length) expect(n, `${id}.${ef.key}[${i}] ${lang}`).toBe(w);
              else {
                const nowNums = numbersIn(n);
                expect(nowNums.length).toBe(stated.length);
                nowNums.forEach((v, j) => {
                  const k = edited.editable.find((kk) => edited.limits[kk] === stated[j]);
                  // a number that is a limit that could be edited is the new limit; a zero limit stays
                  if (k) expect(v, `${id}.${ef.key}[${i}] ${lang}: ${n}`).toBeCloseTo(stated[j]! + SHIFT, 2);
                  else expect(v).toBe(stated[j]);
                });
              }
            }
          } else if (band.at !== undefined && ef.norm && !ef.normLocked) {
            const stated = numbersIn(was.en);
            const nowNums = numbersIn(now.en);
            expect(nowNums.length).toBe(stated.length);
          }
        });
        void newNumbers;
      }
    });
  }
});

describe('what cannot be made honest stays as the standard (and the panel says why)', () => {
  it('a band whose wording states a number that is not one of its limits is not editable', () => {
    const all = Object.entries(WIDGET_SCHEMAS).flatMap(([id, schema]) => editableFields(schema).flatMap((f) => f.fixedBands.map((b) => ({ tool: id, key: f.key, ...b }))));
    expect(all.length).toBeGreaterThan(0);
    for (const b of all.filter((x) => x.reason === 'label')) {
      const limits = Object.values(b.limits);
      const stated = [...numbersIn(b.label.en), ...numbersIn(b.label.ar)];
      const other = /[٠-٩۰-۹]/.test(b.label.en + b.label.ar);
      expect(other || stated.some((n) => !limits.includes(n)), `${b.id}.${b.key}.${b.reason} ${b.label.en}`).toBe(true);
    }
    for (const b of all.filter((x) => x.reason === 'advice')) expect(carriesAdvice(b.label), `${b.id}.${b.key}`).toBe(true);
    for (const b of all.filter((x) => x.reason === 'zero')) expect(Object.values(b.limits).every((v) => v === 0), `${b.id}.${b.key}`).toBe(true);
  });

  it('the fields a rule of the tool reads keep their standard limits (fixedReads names real fields)', () => {
    for (const [id, schema] of Object.entries(WIDGET_SCHEMAS)) {
      const keys = new Set(top(schema).map((f) => f.key));
      for (const k of schema.fixedReads ?? []) expect(keys.has(k), `${id}.${k}`).toBe(true);
      for (const ef of editableFields(schema)) {
        if (!ruleReadKeys(schema).has(ef.key)) continue;
        if (ef.norm) expect(ef.normLocked, `${id}.${ef.key}`).toBe('rule');
        expect(ef.bands).toEqual([]);
      }
    }
    // the cephalometric skeletal class proposal says "Class I is 0° to 4°": ANB (and Wits) keep the standard
    const ceph = editableFields(WIDGET_SCHEMAS.ceph!);
    expect(ceph.find((f) => f.key === 'anb')?.normLocked).toBe('rule');
    expect(ceph.find((f) => f.key === 'wits')?.normLocked).toBe('rule');
    // BMI over 35 and the neck 40 cm of the sleep screen
    const sleep = editableFields(WIDGET_SCHEMAS.sleepScreen!);
    expect(sleep.find((f) => f.key === 'bmi')?.bands ?? []).toEqual([]);
  });
});

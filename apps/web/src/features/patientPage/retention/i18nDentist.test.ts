import { describe, expect, it } from 'vitest';
import { patientRetentionI18n as w } from './i18nDentist';
import en from '@/i18n/en';
import ar from '@/i18n/ar';

const PLURAL = /_(zero|one|two|few|many|other)$/;
const keys = (o: unknown, prefix = '', out = new Set<string>()): Set<string> => {
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') keys(v, key, out);
    else out.add(key.replace(PLURAL, ''));
  }
  return out;
};

describe('the dentist words for patient reminders and answers', () => {
  it('English and Arabic hold the same keys, and no string is empty', () => {
    expect([...keys(w.en)].filter((k) => !keys(w.ar).has(k))).toEqual([]);
    expect([...keys(w.ar)].filter((k) => !keys(w.en).has(k))).toEqual([]);
    const empty = (o: unknown): string[] => Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (typeof v === 'string' ? (v.trim() ? [] : [k]) : empty(v)));
    expect(empty(w.en)).toEqual([]);
    expect(empty(w.ar)).toEqual([]);
  });

  it('are merged into the app translations, with the Settings tab name and hint', () => {
    expect(en.patientRetention).toBe(w.en);
    expect(ar.patientRetention).toBe(w.ar);
    expect(en.settings.reminders).toBe('Patient reminders');
    expect(en.settings.sectionHint.reminders).toBeTruthy();
    expect(ar.settings.reminders).toBeTruthy();
    expect((ar.settings.sectionHint as Record<string, string>).reminders).toBeTruthy();
  });

  it('Arabic spells out every plural form of the weeks and of the "need a call" pill', () => {
    for (const base of ['weeks', 'needCall']) {
      const group = base === 'weeks' ? w.ar.settings : w.ar.answers;
      for (const c of ['zero', 'one', 'two', 'few', 'many', 'other']) expect(Object.keys(group), `${base}_${c}`).toContain(`${base}_${c}`);
    }
  });

  it('every key the screens build from a name exists (specialty groups, messages, times, choices, kinds)', () => {
    for (const g of ['ortho', 'endo', 'implant', 'perio', 'general']) for (const p of [w.en, w.ar]) expect(p.settings.group[g as 'ortho'].name).toBeTruthy();
    for (const m of ['dayBefore', 'confirm', 'checkin', 'late', 'finished']) for (const p of [w.en, w.ar]) expect(p.settings.msg[m as 'late'].hint).toBeTruthy();
    for (const c of ['earlier', 'later', 'other_day']) for (const p of [w.en, w.ar]) expect(p.answers.chip.choice[c as 'later']).toBeTruthy();
    for (const k of ['call', 'pain', 'fine', 'confirm', 'otherTime', 'late', 'thanks', 'sorry']) for (const p of [w.en, w.ar]) expect(p.answers.msg[k as 'call']).toBeTruthy();
  });
});

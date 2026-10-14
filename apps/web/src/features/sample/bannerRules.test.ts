import { describe, expect, it } from 'vitest';
import { sampleI18n } from './i18n';
import { bannerLineKey } from './bannerRules';
import type { StepId } from '@/features/cases/editor/steps';

const STEPS: StepId[] = ['photos', 'patient', 'diagnose', 'clinical', 'findings', 'problem', 'plan', 'justify', 'steps', 'track', 'notes', 'export'];

describe('the banner line follows the step', () => {
  it('every step has its own line, in English and Arabic, and none is empty', () => {
    for (const step of STEPS) {
      const key = bannerLineKey(step, false);
      for (const lang of ['en', 'ar'] as const) {
        const line = (sampleI18n[lang].banner as Record<string, string>)[key];
        expect(line, `${step} ${lang}`).toBeTruthy();
      }
    }
  });
  it('Photos tells the dentist to tap Export; the export step says what the files are once they are on screen', () => {
    expect(sampleI18n.en.banner[bannerLineKey('photos', false) as 'photos']).toBe('Tap Export to see the files CaseCapture makes');
    expect(bannerLineKey('export', false)).toBe('export');
    expect(bannerLineKey('export', true)).toBe('exportDone');
    expect(sampleI18n.en.banner.exportDone).toBe('These are the files your own cases will make');
    // the files line only changes the export step
    expect(bannerLineKey('photos', true)).toBe('photos');
  });
  it('no em-dash in anything a dentist reads, and the Arabic has Arabic letters', () => {
    const walk = (v: unknown, out: string[] = []): string[] => (typeof v === 'string' ? (out.push(v), out) : v && typeof v === 'object' ? (Object.values(v).forEach((x) => walk(x, out)), out) : out);
    for (const lang of ['en', 'ar'] as const) for (const s of walk(sampleI18n[lang])) expect(s).not.toMatch(/[—–]/);
    for (const s of walk(sampleI18n.ar)) if (s !== 'SAMPLE · نموذج' && s !== 'SAMPLE') expect(s).toMatch(/[؀-ۿ]/);
    const keys = (v: unknown, p = ''): string[] => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => keys(x, `${p}${k}.`)) : [p]);
    expect(keys(sampleI18n.ar).sort()).toEqual(keys(sampleI18n.en).sort());
  });
});

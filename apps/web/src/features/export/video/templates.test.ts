import { describe, expect, it } from 'vitest';
import { BUILT_IN_ORDER } from '@/features/specialties/catalog';
import { STORY_TEMPLATES, TEMPLATE_IDS, templateFor } from './templates';
import { buildStoryboard } from './storyboard';
import { EN_INPUT } from './testKit';

const WORD_KEYS = ['problem', 'records', 'xrayBefore', 'findings', 'plan', 'treatment', 'xrayAfter', 'result', 'wipe'] as const;

describe('a story for every specialty', () => {
  it('has a template for each of the 15 built-in specialties', () => {
    expect(BUILT_IN_ORDER).toHaveLength(15);
    for (const id of BUILT_IN_ORDER) {
      const t = templateFor(id);
      expect(t.id, id).toBe(id);
      expect(STORY_TEMPLATES[id]).toBe(t);
    }
    expect(TEMPLATE_IDS.length).toBe(14);
  });

  it('tells a dentist own template, and any id it does not know, as a general case', () => {
    for (const id of ['t_abc123', 'custom', '', 'ORTHO']) expect(templateFor(id).id).toBe('general');
  });

  it('has the words of every chapter, in English and in Arabic, plain and not empty', () => {
    for (const t of Object.values(STORY_TEMPLATES)) {
      for (const lang of ['en', 'ar'] as const) {
        for (const k of WORD_KEYS) {
          const w = t.words[lang][k];
          expect(w.trim().length, `${t.id}.${lang}.${k}`).toBeGreaterThan(1);
          expect(w, `${t.id}.${lang}.${k}`).not.toMatch(/[—–]/);
        }
      }
      expect(t.words.ar.problem).toMatch(/\p{Script=Arabic}/u);
      expect(t.words.ar.result).toMatch(/\p{Script=Arabic}/u);
    }
  });

  it('each tells its own story: which parts come first, which pictures lead, how fast', () => {
    const t = (id: string) => templateFor(id);
    // an orthodontic case opens with the smile, the profile and the bite
    expect(t('ortho').lead.slice(0, 2)).toEqual(['face', 'intra']);
    expect(t('ortho').before).toContain('records');
    // endo and implant lead with the X-ray, before and after
    for (const id of ['endo', 'implant']) {
      expect(t(id).before).toContain('xrayBefore');
      expect(t(id).after).toContain('xrayAfter');
      expect(t(id).lead).toContain('xray');
    }
    // gums first for perio, the smile for cosmetic
    expect(t('perio').lead[0]).toBe('intra');
    expect(t('cosmetic').lead[0]).toBe('face');
    // a child film is quicker, a full-mouth film slower
    expect(t('pedo').pace).toBeLessThan(t('general').pace);
    expect(t('fullrehab').pace).toBeGreaterThan(t('general').pace);
    const orders = new Set(Object.values(STORY_TEMPLATES).map((x) => x.before.join('>') + '|' + x.after.join('>')));
    expect(orders.size).toBeGreaterThanOrEqual(4);
  });

  it('shapes the film: the specialty own chapter words are the ones on the scenes', () => {
    const word = (specialtyId: string, lang: 'en' | 'ar') => {
      const sb = buildStoryboard({ ...EN_INPUT, specialtyId, lang }, { format: 'story', length: 'full' });
      const problem = sb.scenes.find((s) => s.kind === 'problem');
      const result = sb.scenes.find((s) => s.kind === 'after');
      if (problem?.kind !== 'problem' || result?.kind !== 'after') throw new Error('scenes expected');
      return { template: sb.template, problem: problem.title.text, result: result.title.text };
    };
    expect(word('ortho', 'en')).toEqual({ template: 'ortho', problem: 'Where your smile started', result: 'The new smile' });
    expect(word('endo', 'en').result).toBe('A healthy tooth again');
    expect(word('implant', 'ar').problem).toBe('السن المفقود');
    expect(word('t_custom', 'en')).toEqual({ template: 'general', problem: 'Where we started', result: 'The result' });
  });

  it('puts the X-rays in the story of an endo or implant case, before and after, and not in an orthodontic first pictures', () => {
    const ids = (specialtyId: string) => buildStoryboard({ ...EN_INPUT, specialtyId }, { format: 'story', length: 'full' }).scenes.map((s) => s.id);
    const endo = ids('endo');
    expect(endo).toContain('xray-before');
    expect(endo).toContain('xray-after');
    expect(endo.indexOf('xray-before')).toBeLessThan(endo.indexOf('findings-1'));
    expect(endo.indexOf('xray-after')).toBeGreaterThan(endo.indexOf('treatment-1-1'));
    expect(endo.indexOf('xray-after')).toBeLessThan(endo.indexOf('result'));
    const ortho = ids('ortho');
    expect(ortho).not.toContain('xray-before');
    expect(ortho).toContain('records');
    expect(ids('pedo')).not.toContain('records');
  });
});

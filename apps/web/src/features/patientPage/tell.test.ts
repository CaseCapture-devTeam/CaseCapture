import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { tellPatientText, type TellInput } from './tell';

const URL = 'https://app.test/p/AAAAAAAAAAAAAAAA#key';
const t = (key: string, options: Record<string, unknown>) => String(i18n.t(key, options));
const say = (over: Partial<TellInput>) => tellPatientText({ lang: 'en', url: URL, firstName: null, reason: { kind: 'step' }, ...over }, t);

describe('tellPatientText', () => {
  it('a finished tooth, in English: the tooth named in plain lower-case words, no tooth number, and the link', () => {
    expect(say({ reason: { kind: 'tooth', fdi: '16' } })).toBe(`Good news: the treatment of your upper right first molar is finished. You can see your progress here:\n${URL}`);
    expect(say({ reason: { kind: 'tooth', fdi: '16' } })).not.toMatch(/\b16\b/);
  });

  it('adds the first name only when the page shows it', () => {
    expect(say({ firstName: 'Mona', reason: { kind: 'tooth', fdi: '16' } })).toMatch(/^Good news, Mona: the treatment of your upper right first molar is finished\./);
    expect(say({ firstName: null, reason: { kind: 'tooth', fdi: '16' } })).toMatch(/^Good news: /);
  });

  it('several teeth: one message with the count', () => {
    expect(say({ reason: { kind: 'tooth', fdi: '16', count: 3 } })).toBe(`Good news: the treatment of 3 of your teeth is finished. You can see your progress here:\n${URL}`);
    expect(say({ firstName: 'Mona', reason: { kind: 'tooth', fdi: '16', count: 2 } })).toContain('Good news, Mona: the treatment of 2 of your teeth is finished.');
  });

  it('a finished stage quotes the stage title as the page words it', () => {
    expect(say({ reason: { kind: 'stage', stageId: 'p:1' }, stageTitle: 'Straightening your teeth' })).toBe(
      `Good news: this part of your treatment is finished: Straightening your teeth. You can see your progress here:\n${URL}`,
    );
    expect(say({ firstName: 'Mona', reason: { kind: 'stage', stageId: 'p:1' }, stageTitle: ' Debond ' })).toContain('Good news, Mona: this part of your treatment is finished: Debond.');
  });

  it('a plain step (or a stage with no title to quote) is today\'s "here is your page" message', () => {
    const today = i18n.t('patientPage.link.whatsappText', { url: URL, lng: 'en' });
    expect(say({ reason: { kind: 'step' } })).toBe(today);
    expect(say({ reason: { kind: 'stage', stageId: 'p:1' } })).toBe(today);
    expect(say({ reason: { kind: 'stage', stageId: 'p:1' }, stageTitle: '  ' })).toBe(today);
  });

  it('Arabic page: the same structure in natural Arabic, name with "يا", tooth in plain Arabic words', () => {
    const ar = (over: Partial<TellInput>) => say({ lang: 'ar', ...over });
    const tooth = ar({ reason: { kind: 'tooth', fdi: '16' } });
    expect(tooth).toBe(`خبر سار: اكتمل علاج الرحى الأولى — أعلى اليمين. يمكنك متابعة تقدّمك من هنا:\n${URL}`);
    expect(ar({ firstName: 'منى', reason: { kind: 'tooth', fdi: '16' } })).toMatch(/^خبر سار يا منى: اكتمل علاج /);
    expect(ar({ reason: { kind: 'tooth', fdi: '16', count: 4 } })).toBe(`خبر سار: اكتمل علاج 4 من أسنانك. يمكنك متابعة تقدّمك من هنا:\n${URL}`);
    expect(ar({ reason: { kind: 'stage', stageId: 'p:0' }, stageTitle: 'تقويم الأسنان' })).toBe(`خبر سار: اكتمل جزء من علاجك: تقويم الأسنان. يمكنك متابعة تقدّمك من هنا:\n${URL}`);
    expect(ar({ reason: { kind: 'step' } })).toBe(i18n.t('patientPage.link.whatsappText', { url: URL, lng: 'ar' }));
  });

  it('the message language is the PAGE language whatever the app language is', async () => {
    const before = i18n.language;
    await i18n.changeLanguage('ar');
    expect(say({ lang: 'en', reason: { kind: 'tooth', fdi: '16' } })).toMatch(/^Good news: /);
    await i18n.changeLanguage(before);
  });

  it('never promises a result', () => {
    for (const lang of ['en', 'ar'] as const) {
      const all = [say({ lang, reason: { kind: 'tooth', fdi: '16' } }), say({ lang, reason: { kind: 'tooth', fdi: '16', count: 2 } }), say({ lang, reason: { kind: 'stage', stageId: 'x' }, stageTitle: 'X' })].join(' ');
      expect(all).not.toMatch(/guarantee|perfect|cured|ضمان|مثالي|شفاء/i);
    }
  });
});

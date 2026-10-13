import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import type { PageContent } from './content';
import { captionPageOf, patientCaption, type CaptionInput, type CaptionPage } from './tell';

const URL = 'https://casecapture.pro/p/AAAAAAAAAAAAAAAA#key';
const t = (key: string, options: Record<string, unknown>) => String(i18n.t(key, options));
const say = (over: Partial<CaptionInput>) => patientCaption({ lang: 'en', url: URL, firstName: null, ...over }, t);

const RICH: CaptionPage = { found: true, teeth: true, steps: true, photos: true, progress: { done: 3, total: 7 }, nextVisit: 'Tuesday 14 October 2026', ask: true };
const NONE: CaptionPage = { found: false, teeth: false, steps: false, photos: false, progress: null, nextVisit: null, ask: false };
const EN_CLOSING = 'This page is private. Anyone who has the link can open it, so share it only with people you trust.\nFor any question, reply to this message.';

const EN_RICH = [
  'Hello Mona,',
  '',
  'Dr Yousef Samy (Smile Clinic) prepared a private page for your treatment.',
  '',
  '*On your page:*',
  '• What we found, in simple words',
  '• A map of your teeth: tap a tooth to read its story',
  '• Your treatment plan, step by step',
  '• Your progress: 3 of 7 steps done',
  '• Photos of your case',
  '• Your next visit: Tuesday 14 October 2026',
  '• A button to send us your questions',
  '',
  '*Open your page:*',
  URL,
  '',
  EN_CLOSING,
].join('\n');

const AR_RICH = [
  'السلام عليكم منى،',
  '',
  'أعدّ لك د. يوسف سامي (عيادة الابتسامة) صفحة خاصة لمتابعة علاجك.',
  '',
  '*في صفحتك:*',
  '• ما وجدناه، بكلمات بسيطة',
  '• خريطة لأسنانك: اضغط على أي سن لتقرأ قصته',
  '• خطة علاجك خطوة بخطوة',
  '• تقدّمك: اكتمل 3 من 7 من خطوات العلاج',
  '• صور حالتك',
  '• موعدك القادم: الثلاثاء 14 أكتوبر 2026',
  '• زر لإرسال أسئلتك إلينا',
  '',
  '*افتح صفحتك:*',
  URL,
  '',
  'هذه الصفحة خاصة بك. يستطيع فتحها كل من لديه الرابط، فلا تشاركها إلا مع من تثق به.',
  'لأي سؤال، ردّ على هذه الرسالة.',
].join('\n');

describe('patientCaption', () => {
  it('a rich page, in English: the whole organised message', () => {
    expect(say({ firstName: 'Mona', doctor: 'Dr Yousef Samy', clinic: 'Smile Clinic', page: RICH })).toBe(EN_RICH);
  });

  it('a rich page, in Arabic: the whole organised message with Western digits', () => {
    const text = say({ lang: 'ar', firstName: 'منى', doctor: 'د. يوسف سامي', clinic: 'عيادة الابتسامة', page: { ...RICH, nextVisit: 'الثلاثاء 14 أكتوبر 2026' } });
    expect(text).toBe(AR_RICH);
    expect(text).not.toMatch(/[٠-٩]/);
  });

  it('without content: greeting, plain introduction, link and closing only', () => {
    expect(say({})).toBe(['Hello,', '', 'Here is the private page for your treatment.', '', '*Open your page:*', URL, '', EN_CLOSING].join('\n'));
  });

  it('the introduction follows the doctor and the clinic that are known', () => {
    expect(say({ doctor: 'Dr Sara' })).toContain('\n\nDr Sara prepared a private page for your treatment.\n\n');
    expect(say({ clinic: 'Smile Clinic' })).toContain('\n\nHere is the private page for your treatment.\n\n');
    expect(say({ doctor: '  ', clinic: 'Smile Clinic' })).toContain('Here is the private page for your treatment.');
  });

  it('each bullet appears only when its flag is on', () => {
    const only = (p: Partial<CaptionPage>) => say({ page: { ...NONE, ...p } });
    expect(only({})).not.toContain('On your page');
    expect(only({ found: true })).toContain('*On your page:*\n• What we found, in simple words\n\n*Open your page:*');
    expect(only({ teeth: true })).toContain('• A map of your teeth');
    expect(only({ steps: true })).toContain('• Your treatment plan, step by step');
    expect(only({ progress: { done: 1, total: 4 } })).toContain('• Your progress: 1 of 4 steps done');
    expect(only({ photos: true })).toContain('• Photos of your case');
    expect(only({ nextVisit: 'Monday 1 June 2026' })).toContain('• Your next visit: Monday 1 June 2026');
    expect(only({ ask: true })).toContain('• A button to send us your questions');
    for (const [flag, words] of [
      ['found', 'What we found'],
      ['teeth', 'A map of your teeth'],
      ['steps', 'treatment plan'],
      ['photos', 'Photos of your case'],
      ['ask', 'send us your questions'],
    ] as const) {
      expect(only({ [flag]: true })).toContain(words);
      expect(say({ page: { ...RICH, [flag]: false } })).not.toContain(words);
    }
    expect(say({ page: { ...RICH, progress: null } })).not.toContain('Your progress');
    expect(say({ page: { ...RICH, nextVisit: null } })).not.toContain('next visit');
  });

  it('when every step is done the progress line says so, in both languages', () => {
    expect(say({ page: { ...NONE, progress: { done: 7, total: 7 } } })).toContain('• All the steps of your treatment are done');
    expect(say({ lang: 'ar', page: { ...NONE, progress: { done: 7, total: 7 } } })).toContain('• اكتملت جميع خطوات علاجك');
  });

  it('a finished tooth: the news instead of the introduction, the tooth in plain words, never a number', () => {
    const text = say({ firstName: 'Mona', doctor: 'Dr Sara', reason: { kind: 'tooth', fdi: '16' }, page: RICH });
    expect(text).toContain('Hello Mona,\n\nGood news: the treatment of your upper right first molar is finished.\nYour page is updated.\n\n*On your page:*');
    expect(text).not.toContain('prepared a private page');
    expect(text).not.toMatch(/\b16\b/);
  });

  it('several teeth and a finished stage', () => {
    expect(say({ reason: { kind: 'tooth', fdi: '16', count: 3 } })).toContain('Good news: the treatment of 3 of your teeth is finished.\nYour page is updated.');
    expect(say({ reason: { kind: 'stage', stageId: 'p:1' }, stageTitle: ' Straightening your teeth ' })).toContain(
      'Good news: this part of your treatment is finished: Straightening your teeth.\nYour page is updated.',
    );
  });

  it('the first name is only in the greeting', () => {
    for (const reason of [
      { kind: 'tooth', fdi: '16' },
      { kind: 'tooth', fdi: '16', count: 2 },
      { kind: 'stage', stageId: 'p:1' },
    ] as const) {
      const named = say({ firstName: 'Mona', reason, stageTitle: 'Debond', page: RICH });
      expect(named.split('\n')[0]).toBe('Hello Mona,');
      expect(named.split('Mona').length - 1).toBe(1);
      expect(say({ firstName: null, reason, stageTitle: 'Debond' })).not.toContain('Mona');
    }
  });

  it('a plain step (or a stage with no title to quote) is the plain "here is your page" message', () => {
    const plain = say({ doctor: 'Dr Sara' });
    expect(say({ doctor: 'Dr Sara', reason: { kind: 'step' } })).toBe(plain);
    expect(say({ doctor: 'Dr Sara', reason: { kind: 'stage', stageId: 'p:1' } })).toBe(plain);
    expect(say({ doctor: 'Dr Sara', reason: { kind: 'stage', stageId: 'p:1' }, stageTitle: '  ' })).toBe(plain);
  });

  it('Arabic news lines: a tooth in plain Arabic words, several teeth, a stage', () => {
    const ar = (over: Partial<CaptionInput>) => say({ lang: 'ar', ...over });
    expect(ar({ reason: { kind: 'tooth', fdi: '16' } })).toContain('خبر سار: اكتمل علاج الرحى الأولى — أعلى اليمين.\nتم تحديث صفحتك.');
    expect(ar({ reason: { kind: 'tooth', fdi: '16', count: 4 } })).toContain('خبر سار: اكتمل علاج 4 من أسنانك.');
    expect(ar({ reason: { kind: 'stage', stageId: 'p:0' }, stageTitle: 'تقويم الأسنان' })).toContain('خبر سار: اكتمل جزء من علاجك: تقويم الأسنان.');
    expect(ar({ firstName: 'منى', reason: { kind: 'tooth', fdi: '16' } }).split('\n')[0]).toBe('السلام عليكم منى،');
  });

  it('the link sits alone on its own line, last before the closing block', () => {
    for (const text of [say({ page: RICH, doctor: 'Dr Sara' }), say({}), say({ lang: 'ar', page: RICH })]) {
      const lines = text.split('\n');
      const at = lines.indexOf(URL);
      expect(at).toBeGreaterThan(0);
      expect(lines.filter((l) => l.includes('http'))).toEqual([URL]);
      expect(lines[at - 1]).toMatch(/^\*.*\*$/);
      expect(lines[at + 1]).toBe('');
      expect(lines.slice(at + 2)).toHaveLength(2);
    }
  });

  it('never two empty lines in a row, no trailing spaces, no leading or trailing blank', () => {
    for (const lang of ['en', 'ar'] as const) {
      for (const page of [undefined, NONE, RICH]) {
        const text = say({ lang, page, doctor: 'Dr Sara', clinic: 'Clinic', firstName: 'Mona', reason: { kind: 'tooth', fdi: '16' } });
        expect(text).not.toContain('\n\n\n');
        expect(text).not.toMatch(/[ \t]\n/);
        expect(text).toBe(text.trim());
      }
    }
  });

  it('a clinic or a name with & or an apostrophe reaches the patient as typed', () => {
    const text = say({ firstName: "D'Arcy", doctor: 'Dr Sara', clinic: 'Smith & Sons <Dental>' });
    expect(text).toContain('Dr Sara (Smith & Sons <Dental>) prepared');
    expect(text).toContain("Hello D'Arcy,");
    expect(text).not.toMatch(/&amp;|&#39;|&lt;/);
  });

  it('never promises a result', () => {
    for (const lang of ['en', 'ar'] as const) {
      const all = [
        say({ lang, doctor: 'Dr Sara', page: RICH }),
        say({ lang, reason: { kind: 'tooth', fdi: '16' }, page: RICH }),
        say({ lang, reason: { kind: 'tooth', fdi: '16', count: 2 } }),
        say({ lang, reason: { kind: 'stage', stageId: 'x' }, stageTitle: 'X' }),
      ].join(' ');
      expect(all).not.toMatch(/guarantee|perfect|cured|ضمان|مثالي|شفاء/i);
    }
  });

  it('the message language is the given language whatever the app language is', async () => {
    const before = i18n.language;
    await i18n.changeLanguage('ar');
    expect(say({ lang: 'en' })).toMatch(/^Hello,/);
    await i18n.changeLanguage(before);
  });
});

describe('captionPageOf', () => {
  const line = { key: 'k', text: 'x', source: 'plain', auto: 'x' };
  const base = {
    clinic: { name: 'C', doctor: 'D', logo: null },
    photos: [],
    found: [],
    stages: [],
    progress: { done: 2, total: 5, percent: 40 },
    nextVisit: 'Tuesday 14 October 2026',
    whatsapp: '+201000000000',
  } as unknown as PageContent;

  it('reads what the page holds', () => {
    const got = captionPageOf(
      {
        ...base,
        found: [line],
        stages: [{ id: 's', title: line, owner: null, state: 'current', steps: [{ ...line, status: 'now' }] }],
        teeth: { items: [{ fdi: '16' }] },
        photos: [{ id: 'p1' }],
      } as unknown as PageContent,
      { fresh: true },
    );
    expect(got).toEqual({ found: true, teeth: true, steps: true, photos: true, progress: { done: 2, total: 5 }, nextVisit: 'Tuesday 14 October 2026', ask: true });
  });

  it('an empty page holds nothing', () => {
    const got = captionPageOf({ ...base, whatsapp: null, progress: { done: 0, total: 0, percent: 0 } } as unknown as PageContent, { fresh: true });
    expect(got).toEqual({ found: false, teeth: false, steps: false, photos: false, progress: null, nextVisit: 'Tuesday 14 October 2026', ask: false });
  });

  it('no progress line before the first step is done', () => {
    expect(captionPageOf({ ...base, progress: { done: 0, total: 5, percent: 0 } } as unknown as PageContent, { fresh: true }).progress).toBeNull();
  });

  it('a photo on a step or in a diagnosis counts', () => {
    const onStep = { ...base, stages: [{ id: 's', title: line, owner: null, state: 'todo', steps: [{ ...line, status: 'next', photos: [{ id: 'p' }] }] }] } as unknown as PageContent;
    expect(captionPageOf(onStep, { fresh: true }).photos).toBe(true);
    const onFinding = { ...base, found: [{ key: 'f:a', text: 'A', source: 'plain', auto: 'A', photos: [{ id: 'f', role: 'other' }] }] } as unknown as PageContent;
    expect(captionPageOf(onFinding, { fresh: true }).photos).toBe(true);
  });

  it('a page that is not fresh quotes no numbers and no date', () => {
    const got = captionPageOf(base, { fresh: false });
    expect(got.progress).toBeNull();
    expect(got.nextVisit).toBeNull();
    expect(got.ask).toBe(true);
    expect(say({ page: got })).not.toMatch(/progress|next visit/i);
  });
});

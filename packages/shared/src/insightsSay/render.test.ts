import { describe, expect, it } from 'vitest';
import { GOVERNORATES } from '../profile.js';
import { OPPORTUNITY_IDS } from '../insights.js';
import { DEFAULT_SPECIALTY_ORDER } from '../contentDefaults.js';
import { CONCLUSION_IDS, conclude } from './engine.js';
import { formatDecimal, formatEgp, formatNumber, formatPercent, hourRange, percentChange, weekdayNames } from './format.js';
import { emptyInsights, makeInsights } from './fixture.js';
import { GOVERNORATE_NAMES, governorateName, specialtyName, trackName } from './names.js';
import { SAY_WORDS, SCORE_WORDS } from './words.js';
import { SCORE_TILE_IDS, calmLine, changeText, interpolate, rangeText, renderConclusions, renderScoreboard, sayText, scoreTiles, toneWord } from './render.js';

/** Arabic numbers carry invisible direction marks; the readable assertions below strip them, the exact ones spell them out. */
const MARKS = new RegExp('[' + String.fromCharCode(0x200e, 0x200f, 0x61c) + ']', 'g');
const plain = (s: string) => s.replace(MARKS, '').replace(new RegExp(String.fromCharCode(0xa0), 'g'), ' ');
const norm = <T,>(x: T): T => JSON.parse(plain(JSON.stringify(x))) as T;

describe('formatters: exactly what the console printed before they moved', () => {
  it('English', () => {
    expect(formatEgp(250000, 'en')).toBe('EGP\u00a02,500');
    expect(formatEgp(12345, 'en')).toBe('EGP\u00a0123.45');
    expect(formatEgp(0, 'en')).toBe('EGP\u00a00');
    expect(formatNumber(1234567, 'en')).toBe('1,234,567');
    expect(formatPercent(33.3, 'en')).toBe('33.3%');
    expect(formatPercent(33.333, 'en', true)).toBe('+33.3%');
    expect(formatPercent(-5, 'en', true)).toBe('-5%');
    expect(formatPercent(0, 'en', true)).toBe('0%');
    expect(formatDecimal(3.25, 'en')).toBe('3.3');
    expect(hourRange(21, 'en')).toBe('21:00-22:00');
    expect(hourRange(23, 'en')).toBe('23:00-00:00');
    expect(weekdayNames('en', 'long')).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
    expect(weekdayNames('en')[0]).toBe('Mon');
  });

  it('Arabic (Eastern digits, Arabic separators, direction marks kept)', () => {
    expect(formatEgp(250000, 'ar')).toBe('\u200f٢٬٥٠٠\u00a0ج.م.\u200f');
    expect(formatEgp(250050, 'ar')).toBe('\u200f٢٬٥٠٠٫٥٠\u00a0ج.م.\u200f');
    expect(formatNumber(1234567, 'ar')).toBe('١٬٢٣٤٬٥٦٧');
    expect(formatPercent(33.3, 'ar')).toBe('٣٣٫٣٪\u061c');
    expect(formatPercent(33.333, 'ar', true)).toBe('\u061c+٣٣٫٣٪\u061c');
    expect(formatDecimal(3.2, 'ar')).toBe('٣٫٢');
    expect(hourRange(21, 'ar')).toBe('٢١:٠٠-٢٢:٠٠');
    expect(weekdayNames('ar', 'long')[6]).toBe('الأحد');
  });

  it('percentChange: nothing to compare with is null, nothing at all is 0', () => {
    expect(percentChange(5, 0)).toBeNull();
    expect(percentChange(0, 0)).toBe(0);
    expect(percentChange(8, 6)).toBe(33.3);
    expect(percentChange(0, 4)).toBe(-100);
  });
});

describe('interpolate', () => {
  it('fills {{name}}, also with spaces, and leaves a name it does not know alone', () => {
    expect(interpolate('{{a}} of {{ b }} and {{c}}', { a: 3, b: 'x' })).toBe('3 of x and {{c}}');
  });
});

describe('names', () => {
  it('every governorate code has a name in both languages', () => {
    for (const lang of ['en', 'ar'] as const) {
      expect(Object.keys(GOVERNORATE_NAMES[lang]).sort()).toEqual([...GOVERNORATES].sort());
    }
  });
  it('governorates: names, unknown codes as they are, none as a dash', () => {
    expect(governorateName('cairo', 'en')).toBe('Cairo');
    expect(governorateName('cairo', 'ar')).toBe('القاهرة');
    expect(governorateName('qaliubiya', 'en')).toBe('Qalyubia');
    expect(governorateName('atlantis', 'ar')).toBe('atlantis');
    expect(governorateName(null, 'en')).toBe('—');
  });
  it('specialties come from the built-in content; an unknown id shows as it is', () => {
    expect(specialtyName('ortho', 'en')).toBe('Orthodontics');
    expect(specialtyName('ortho', 'ar')).toBe('تقويم الأسنان');
    expect(specialtyName('made_up', 'ar')).toBe('made_up');
    expect(specialtyName(undefined, 'en')).toBe('—');
    for (const id of DEFAULT_SPECIALTY_ORDER) expect(specialtyName(id, 'ar').length).toBeGreaterThan(0);
  });
  it('kinds of payment', () => {
    expect(trackName('topup', 'en')).toBe('Top-ups');
    expect(trackName('pack', 'ar')).toBe('الحزم');
    expect(trackName('other', 'en')).toBe('other');
  });
});

describe('the words', () => {
  it('every sentence has a title and a body in both languages, and the tone words exist', () => {
    for (const lang of ['en', 'ar'] as const) {
      const words = SAY_WORDS[lang] as unknown as Record<string, { title: string; body: string }>;
      for (const id of CONCLUSION_IDS) {
        expect(typeof words[id]?.title, `${lang} ${id} title`).toBe('string');
        expect(typeof words[id]?.body, `${lang} ${id} body`).toBe('string');
      }
      expect(Object.keys(SAY_WORDS[lang].tone)).toEqual(['fix', 'keep', 'grow']);
      for (const id of SCORE_TILE_IDS) expect(typeof (SCORE_WORDS[lang].tile as Record<string, { label: string }>)[id]?.label).toBe('string');
    }
  });
});

describe('renderConclusions', () => {
  it('writes the seven sentences of the busy fixture in English', () => {
    const got = renderConclusions(makeInsights(), 'en');
    expect(got.map((c) => c.id)).toEqual(['leak_pay', 'quiet', 'planEnds', 'sharingWorks', 'moneyUp', 'bestSpecialty', 'geography']);
    expect(got.map((c) => c.toneWord)).toEqual(['Fix this', 'Fix this', 'Fix this', 'Keep doing this', 'Keep doing this', 'Idea to grow', 'Idea to grow']);
    expect(got[0]).toMatchObject({ tone: 'fix', title: '17 of 24 dentists who exported a case never paid' });
    expect(got[0]!.body).toMatch(/^Only 29% of the dentists who exported a case went on to pay\./);
    // the sharing sentence lists the facts it could work out before its own text
    expect(got[3]!.body).toBe(
      'That is 13% of the new dentists. Each opened link was seen by about 3.2 people. 1 in 9 visitors signed up. More shared links means more dentists: remind dentists to share after they export.',
    );
    expect(got[4]!.title).toBe('Money is up 10% on last month');
    expect(plain(got[4]!.body)).toContain('EGP 9,500 so far this month, against EGP 8,650 last month. Plans are the biggest part: 82% of it.');
    expect(got[5]!.title).toBe('Implantology is your most active specialty');
    expect(got[6]!.title).toBe('78% of dentists are in Cairo and Giza');
  });

  it('writes the same sentences in Arabic with Arabic digits, places and specialties', () => {
    const got = renderConclusions(makeInsights(), 'ar');
    expect(got.map((c) => c.id)).toEqual(['leak_pay', 'quiet', 'planEnds', 'sharingWorks', 'moneyUp', 'bestSpecialty', 'geography']);
    expect(got[0]!.toneWord).toBe('أصلِح هذا');
    expect(plain(got[0]!.title)).toBe('لم يدفع ١٧ من أصل ٢٤ من الأطباء الذين صدّروا حالة');
    expect(plain(got[3]!.body)).toBe('وهذا ١٣٪ من الأطباء الجدد. شاهد كل رابط فُتح نحو ٣٫٢ شخص. وسجّل واحد من كل ٩ زائر. كلما زادت الروابط المشاركة زاد عدد الأطباء: ذكّر الأطباء بالمشاركة بعد كل تصدير.');
    expect(plain(got[4]!.body)).toContain('٩٬٥٠٠ ج.م. حتى الآن');
    expect(got[5]!.title).toBe('زراعة الأسنان هو أنشط تخصص عندك');
    expect(plain(got[6]!.title)).toBe('٧٨٪ من الأطباء في القاهرة والجيزة');
  });

  it('names the busiest weekday and hour (Cairo time) in both languages', () => {
    const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    grid[6]![21] = 12;
    const data = emptyInsights({ activity: { timezone: 'Africa/Cairo', total: 12, grid, activeDentists: 0, prevActiveDentists: 0 } });
    expect(renderConclusions(data, 'en').map((c) => c.title)).toEqual(['Dentists are busiest on Sunday, 21:00-22:00 (Cairo time)']);
    expect(plain(renderConclusions(data, 'ar')[0]!.title)).toBe('يبلغ الأطباء ذروة نشاطهم يوم الأحد، ٢١:٠٠-٢٢:٠٠ (بتوقيت القاهرة)');
  });

  it('never leaves a {{placeholder}} behind, for every sentence the engine can write', () => {
    // nothing to fix and a lot to say: the whole range of sentences over several different answers
    const cases = [makeInsights(), makeInsights({ shareFunnel: { ...makeInsights().shareFunnel, visits: 0 } }), emptyInsights({ totals: { dentists: 9 } })];
    const seen = new Set<string>();
    for (const data of cases) {
      for (const lang of ['en', 'ar']) {
        for (const c of conclude(data)) {
          const text = sayText(c, lang);
          seen.add(c.id);
          expect(text.title + text.body).not.toMatch(/\{\{/);
        }
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(8);
  });

  it('says nothing for an empty answer, and the calm line is the page\'s own', () => {
    expect(renderConclusions(emptyInsights(), 'en')).toEqual([]);
    expect(calmLine('en')).toBe('Not enough activity yet to say anything useful. The conclusions appear as dentists sign up and export.');
    expect(calmLine('ar')).toBe(SAY_WORDS.ar.empty);
    expect(toneWord('grow', 'ar')).toBe('فكرة للنمو');
  });
});

describe('the scoreboard', () => {
  it('has the eight tiles in the page\'s order', () => {
    expect(scoreTiles(makeInsights(), 'en').map((t) => t.id)).toEqual([...SCORE_TILE_IDS]);
  });

  it('English, from the busy fixture', () => {
    expect(norm(renderScoreboard(makeInsights(), 'en'))).toEqual([
      { id: 'newDentists', label: 'New dentists', value: '48', sub: 'signed up in the last 30 days', change: '+33.3%' },
      { id: 'activeDentists', label: 'Active dentists', value: '96', sub: 'used the app in the last 30 days', change: '+20%' },
      { id: 'firstCase', label: 'Made a first case', value: '64.6%', sub: '31 of 48 new dentists', change: '+47.6%', status: 'good', statusWord: 'Good' },
      { id: 'paid', label: 'Went on to pay', value: '14.6%', sub: '7 of 48 new dentists', change: '+75%', status: 'good', statusWord: 'Good' },
      { id: 'exports', label: 'Cases exported', value: '173', sub: 'in the last 30 days', change: '+44.2%' },
      { id: 'money', label: 'Money this month', value: 'EGP 9,500', sub: 'approved payments', change: '+9.8%', status: 'good', statusWord: 'Good' },
      { id: 'week4', label: 'Still using it after 4 weeks', value: '47.2%', sub: '34 of 72 who joined at least 4 weeks ago', status: 'good', statusWord: 'Good' },
      { id: 'sharing', label: 'Brought in by sharing', value: '6', sub: '12.5% of new dentists came from a shared case', change: '+500%', status: 'good', statusWord: 'Good' },
    ]);
  });

  it('Arabic, from the busy fixture', () => {
    const got = renderScoreboard(makeInsights(), 'ar');
    expect(got.map((t) => t.label)).toEqual(['أطباء جدد', 'أطباء نشطون', 'أنشأوا أول حالة', 'انتقلوا إلى الدفع', 'حالات صُدّرت', 'المال هذا الشهر', 'ما زالوا يستخدمونه بعد 4 أسابيع', 'جاؤوا عن طريق المشاركة']);
    expect(got[0]).toMatchObject({ value: '٤٨', sub: 'سجّلوا خلال آخر ٣٠ يومًا' });
    expect(plain(got[0]!.change!)).toBe('+٣٣٫٣٪');
    expect(got[2]).toMatchObject({ status: 'good', statusWord: 'جيد' });
    expect(plain(got[2]!.sub!)).toBe('٣١ من أصل ٤٨ من الأطباء الجدد');
    expect(plain(got[5]!.value)).toBe('٩٬٥٠٠ ج.م.');
  });

  it('an empty answer: dashes, no verdicts, no sentence about sharing', () => {
    const got = renderScoreboard(emptyInsights(), 'en');
    expect(got.map((t) => plain(t.value))).toEqual(['0', '0', '—', '—', '0', 'EGP 0', '—', '0']);
    expect(got.find((t) => t.id === 'week4')).toEqual({ id: 'week4', label: 'Still using it after 4 weeks', value: '—', sub: 'needs dentists who joined at least 4 weeks ago' });
    expect(got.find((t) => t.id === 'sharing')!.sub).toBeUndefined();
    expect(got.some((t) => t.status !== undefined)).toBe(false);
    expect(got.find((t) => t.id === 'newDentists')!.change).toBe('0%'); // 0 against 0 is flat, exactly like the badge
  });

  it('"1 of 1 new dentist" is singular in English', () => {
    const data = emptyInsights({ funnel: { steps: (['registered', 'created_case', 'exported', 'paid'] as const).map((id, i) => ({ id, count: i === 0 ? 1 : i === 1 ? 1 : 0, prevCount: 0, ofPrevious: null, ofRegistered: null })) } });
    expect(renderScoreboard(data, 'en').find((t) => t.id === 'firstCase')!.sub).toBe('1 of 1 new dentist');
  });

  it('every tile has a meaning for the page\'s info button', () => {
    for (const lang of ['en', 'ar']) for (const t of scoreTiles(makeInsights(), lang)) expect(t.meaning.length).toBeGreaterThan(10);
  });

  it('change text follows the badge: signed percent, New, dash, zero', () => {
    expect(changeText(8, 6, 'en')).toEqual({ text: '+33.3%', direction: 'up' });
    expect(changeText(3, 6, 'en')).toEqual({ text: '-50%', direction: 'down' });
    expect(changeText(4, 0, 'en')).toEqual({ text: 'New', direction: 'up' });
    expect(changeText(4, 0, 'ar').text).toBe('جديد');
    expect(changeText(0, 0, 'en')).toEqual({ text: '0%', direction: 'flat' });
    expect(changeText(6, 6, 'en')).toEqual({ text: '0%', direction: 'flat' });
  });

  it('the range reads "30 days" / "٣٠ يومًا"', () => {
    expect(rangeText(30, 'en')).toBe('30 days');
    expect(rangeText(1, 'en')).toBe('1 day');
    expect(rangeText(365, 'en')).toBe('365 days');
    expect(rangeText(30, 'ar')).toBe('٣٠ يومًا');
    expect(rangeText(7, 'ar')).toBe('٧ أيام');
  });

  it('opportunity ids in the fixture are the real ones (the fixture is a faithful answer)', () => {
    expect(makeInsights().opportunities.map((o) => o.id)).toEqual([...OPPORTUNITY_IDS]);
  });
});

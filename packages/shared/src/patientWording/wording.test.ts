import { describe, expect, it } from 'vitest';
import { DEFAULT_SPECIALTY_ITEMS, DEFAULT_SPECIALTY_ORDER } from '../contentDefaults.js';
import { loadPatientLabels, loadPatientWording, PATIENT_WORDING_SPECIALTIES, plainLabel, plainWords } from './index.js';
import { wordingKey, wordingMap } from './key.js';
import type { LabelWording, WordingMap } from './types.js';

const MAX_CHARS = 90;
const ARABIC_LETTER = /(?=\p{L})\p{Script=Arabic}/u;
const ANY_ARABIC = /\p{Script=Arabic}/u;
/** Latin letters are allowed in Arabic text only if they are in this list (none at the moment: every term has an Arabic spelling). */
const LATIN_ALLOWED_IN_AR: readonly string[] = [];

/**
 * The chips the patient page twins: the problem list, the plan rows' presets and the steps columns' presets
 * (not findings, complaints, case types or "why" options).
 */
function presetChips(id: string): string[] {
  const sp = DEFAULT_SPECIALTY_ITEMS[id]!;
  return [...sp.problem.flatMap((c) => c.presets), ...sp.plan.flatMap((r) => r.presets), ...sp.steps.flatMap((c) => c.presets)];
}

async function mapOf(id: string): Promise<WordingMap> {
  const map = await loadPatientWording(id);
  if (!map) throw new Error(`No patient wording for ${id}`);
  return map;
}

describe("wordingKey (the plain rule of the web app's chipKey, without its rename table)", () => {
  // The rule is: trimmed and lower-cased. The samples come from apps/web/src/lib/chipAlias.test.ts and from real chips.
  const table: [string, string][] = [
    ['STOP-BANG ≥ 3', 'stop-bang ≥ 3'],
    [' stop-bang ≥ 3 ', 'stop-bang ≥ 3'],
    ['osa RISK factors ≥ 3', 'osa risk factors ≥ 3'],
    ['OSA risk factors ≥ 3', 'osa risk factors ≥ 3'],
    ['STOP-BANG >= 3', 'stop-bang >= 3'],
    ['Epworth > 10', 'epworth > 10'],
    ['Bruxism', 'bruxism'],
    ['  Class II elastics\t', 'class ii elastics'],
    ['UR4 / UL4 / LR4 / LL4', 'ur4 / ul4 / lr4 / ll4'],
    ['Ca(OH)₂ medicament', 'ca(oh)₂ medicament'],
    ['', ''],
  ];
  it.each(table)('%j -> %j', (input, key) => {
    expect(wordingKey(input)).toBe(key);
  });

  it('does not apply the rename table: an old wording keeps its own key (callers map it to the current wording first)', () => {
    expect(wordingKey('STOP-BANG ≥ 3')).not.toBe(wordingKey('OSA risk factors ≥ 3'));
  });
});

describe('wordingMap', () => {
  it('files each chip under its key', () => {
    expect(wordingMap([[' Spacing ', 'Gaps', 'فراغات']])).toEqual({ spacing: { en: 'Gaps', ar: 'فراغات' } });
  });
  it('refuses a chip written twice, whatever its case', () => {
    expect(() =>
      wordingMap([
        ['None', 'a', 'ب'],
        ['none ', 'c', 'د'],
      ]),
    ).toThrow(/twice/);
  });
});

describe('loader', () => {
  it('knows every built-in specialty and nothing else', () => {
    expect([...PATIENT_WORDING_SPECIALTIES].sort()).toEqual([...DEFAULT_SPECIALTY_ORDER].sort());
    expect([...PATIENT_WORDING_SPECIALTIES].sort()).toEqual(Object.keys(DEFAULT_SPECIALTY_ITEMS).sort());
  });
  it('loads a map for every id it lists (the list and the loaders agree)', async () => {
    for (const id of PATIENT_WORDING_SPECIALTIES) expect(await loadPatientWording(id), id).not.toBeNull();
  });
  it('gives null for an unknown specialty id, including names that exist on every object', async () => {
    expect(await loadPatientWording('nope')).toBeNull();
    expect(await loadPatientWording('')).toBeNull();
    expect(await loadPatientWording('constructor')).toBeNull();
    expect(await loadPatientWording('__proto__')).toBeNull();
  });
});

describe('plainWords', () => {
  const map: WordingMap = { spacing: { en: 'Gaps between your teeth', ar: 'فراغات بين الأسنان' } };
  it('finds the twin whatever the chip case or spacing', () => {
    expect(plainWords(map, 'Spacing', 'en')).toBe('Gaps between your teeth');
    expect(plainWords(map, '  SPACING ', 'ar')).toBe('فراغات بين الأسنان');
  });
  it('gives null when there is no twin, so the caller shows the chip as written', () => {
    expect(plainWords(map, 'Something the dentist typed', 'en')).toBeNull();
    expect(plainWords(map, 'Something the dentist typed', 'ar')).toBeNull();
    expect(plainWords(null, 'Spacing', 'en')).toBeNull();
    expect(plainWords(map, 'constructor', 'en')).toBeNull();
    expect(plainWords(map, 'toString', 'en')).toBeNull();
  });
});

describe.each(DEFAULT_SPECIALTY_ORDER)('patient wording: %s', (id) => {
  it('has a twin for every preset chip of the problem list, plan rows and steps, and no dead entries', async () => {
    const map = await mapOf(id);
    const chips = presetChips(id);
    const missing = chips.filter((c) => !Object.hasOwn(map, wordingKey(c)));
    expect(missing).toEqual([]);
    const chipKeys = new Set(chips.map(wordingKey));
    const dead = Object.keys(map).filter((k) => !chipKeys.has(k));
    expect(dead).toEqual([]);
    expect(Object.keys(map).length).toBe(chipKeys.size);
  });

  it('files every entry under its own key (trimmed and lower-cased)', async () => {
    for (const k of Object.keys(await mapOf(id))) expect(k).toBe(wordingKey(k));
  });

  it('has non-empty English and Arabic of at most 90 characters each, with no stray spaces', async () => {
    const bad: string[] = [];
    for (const [k, v] of Object.entries(await mapOf(id))) {
      for (const lang of ['en', 'ar'] as const) {
        const s = v[lang];
        if (typeof s !== 'string' || s.trim() === '' || s !== s.trim() || [...s].length > MAX_CHARS) bad.push(`${k} [${lang}]`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('keeps the languages apart: Arabic has Arabic letters and no Latin ones (bar the allow-list); English has no Arabic', async () => {
    const bad: string[] = [];
    for (const [k, v] of Object.entries(await mapOf(id))) {
      if (!ARABIC_LETTER.test(v.ar)) bad.push(`${k}: the Arabic text has no Arabic letters`);
      let latin = v.ar;
      for (const ok of LATIN_ALLOWED_IN_AR) latin = latin.split(ok).join('');
      if (/[A-Za-z]/.test(latin)) bad.push(`${k}: Latin letters in the Arabic text`);
      if (ANY_ARABIC.test(v.en)) bad.push(`${k}: Arabic letters in the English text`);
      if (/\p{Extended_Pictographic}/u.test(v.en + v.ar)) bad.push(`${k}: emoji`);
      if (/[^\P{Nd}0-9]/u.test(v.ar)) bad.push(`${k}: Eastern digits (use 0-9)`);
    }
    expect(bad).toEqual([]);
  });

  it('keeps the numbers that are in the chip (tooth numbers, counts, durations)', async () => {
    // An ordinal such as "3rd molar" is a name (wisdom tooth), not a quantity, so it is not counted. Arabic says one week / two weeks / the first and second bleach shade in words (an idiom), so those four have no digit there.
    const WORDS_IN_AR = new Set(['review in 1 week', 'review in 2 weeks', 'bl1', 'bl2']);
    const map = await mapOf(id);
    const bad: string[] = [];
    for (const chip of presetChips(id)) {
      const words = map[wordingKey(chip)];
      if (!words) continue;
      for (const d of chip.match(/\d+(?!\d|(?:st|nd|rd|th)\b)/g) ?? []) {
        if (!words.en.includes(d)) bad.push(`${chip} [en] lost "${d}"`);
        if (!WORDS_IN_AR.has(wordingKey(chip)) && !words.ar.includes(d)) bad.push(`${chip} [ar] lost "${d}"`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('uses none of the words the brief rules out: promises, prices, blame', async () => {
    const BANNED_EN = /\b(perfect|perfectly|guarantee|guaranteed|permanent|permanently|forever|cured|free|discount|cheap|price|cost|fault|you did not)\b/i;
    const BANNED_AR = /(مضمون|ضمان|للأبد|مجاني|سعر|تكلفة|بسببك|بسبب إهمالك|ممتاز|مثالي)/;
    const bad: string[] = [];
    for (const [k, v] of Object.entries(await mapOf(id))) {
      if (BANNED_EN.test(v.en)) bad.push(`${k}: ${v.en}`);
      if (BANNED_AR.test(v.ar)) bad.push(`${k}: ${v.ar}`);
    }
    expect(bad).toEqual([]);
  });
});

describe('the wording as a whole', () => {
  it('has one twin per distinct chip: 741 over the 14 built-in specialties', async () => {
    let total = 0;
    for (const id of DEFAULT_SPECIALTY_ORDER) total += Object.keys(await mapOf(id)).length;
    expect(total).toBe(741);
  });
});

const LABEL_MAX_CHARS = 60;

async function labelsOf(id: string): Promise<LabelWording> {
  const labels = await loadPatientLabels(id);
  if (!labels) throw new Error(`No patient label wording for ${id}`);
  return labels;
}

/** The names of the stages (steps column labels) and the titles of the plan rows of a specialty: the labels with a name (an unnamed column is not shown). */
const stageLabels = (id: string): string[] => DEFAULT_SPECIALTY_ITEMS[id]!.steps.map((c) => c.label).filter((l) => l.trim() !== '');
const planRowLabels = (id: string): string[] => DEFAULT_SPECIALTY_ITEMS[id]!.plan.map((r) => r.label).filter((l) => l.trim() !== '');

describe('plainLabel', () => {
  const labels: LabelWording = { stage: { initial: { en: 'First stage', ar: 'المرحلة الأولى' } }, planRow: { prognosis: { en: 'What to expect', ar: 'المتوقع من العلاج' } } };
  it('finds the twin of a stage or a plan row, whatever the case or spacing', () => {
    expect(plainLabel(labels, 'stage', ' INITIAL ', 'en')).toBe('First stage');
    expect(plainLabel(labels, 'planRow', 'Prognosis', 'ar')).toBe('المتوقع من العلاج');
  });
  it('keeps the two kinds apart, and gives null when there is no twin', () => {
    expect(plainLabel(labels, 'planRow', 'Initial', 'en')).toBeNull();
    expect(plainLabel(labels, 'stage', 'Prognosis', 'en')).toBeNull();
    expect(plainLabel(labels, 'stage', 'My own stage', 'ar')).toBeNull();
    expect(plainLabel(labels, 'stage', 'constructor', 'en')).toBeNull();
    expect(plainLabel(null, 'stage', 'Initial', 'en')).toBeNull();
  });
  it('gives null for a specialty with no wording', async () => {
    expect(await loadPatientLabels('nope')).toBeNull();
    expect(await loadPatientLabels('constructor')).toBeNull();
  });
});

describe.each(DEFAULT_SPECIALTY_ORDER)('patient label wording: %s', (id) => {
  it('has a twin for every stage name and every plan row label, and no dead entries', async () => {
    const labels = await labelsOf(id);
    for (const [kind, list] of [['stage', stageLabels(id)], ['planRow', planRowLabels(id)]] as const) {
      const keys = new Set(list.map(wordingKey));
      expect(list.filter((l) => !Object.hasOwn(labels[kind], wordingKey(l))), `${kind} missing`).toEqual([]);
      expect(Object.keys(labels[kind]).filter((k) => !keys.has(k)), `${kind} dead`).toEqual([]);
    }
  });

  it('has English and Arabic of at most 60 characters, no stray spaces, languages kept apart, no Eastern digits, no emoji', async () => {
    const labels = await labelsOf(id);
    const bad: string[] = [];
    for (const kind of ['stage', 'planRow'] as const) {
      for (const [k, v] of Object.entries(labels[kind])) {
        expect(k).toBe(wordingKey(k));
        for (const lang of ['en', 'ar'] as const) {
          const s = v[lang];
          if (typeof s !== 'string' || s.trim() === '' || s !== s.trim() || [...s].length > LABEL_MAX_CHARS) bad.push(`${kind}/${k} [${lang}]`);
        }
        if (!ARABIC_LETTER.test(v.ar)) bad.push(`${kind}/${k}: no Arabic letters in the Arabic`);
        if (/[A-Za-z]/.test(v.ar)) bad.push(`${kind}/${k}: Latin letters in the Arabic`);
        if (ANY_ARABIC.test(v.en)) bad.push(`${kind}/${k}: Arabic letters in the English`);
        if (/\p{Extended_Pictographic}/u.test(v.en + v.ar)) bad.push(`${kind}/${k}: emoji`);
        if (/[^\P{Nd}0-9]/u.test(v.ar)) bad.push(`${kind}/${k}: Eastern digits`);
        if (/\b(perfect|guarantee|guaranteed|permanent|forever|cured|free|discount|cheap|price|cost)\b/i.test(v.en) || /(مضمون|ضمان|للأبد|مجاني|سعر|تكلفة|ممتاز|مثالي)/.test(v.ar)) bad.push(`${kind}/${k}: a word the brief rules out`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('the label wording as a whole', () => {
  it('has a twin for every stage name and plan row of the 14 built-in specialties', async () => {
    let stages = 0;
    let rows = 0;
    for (const id of DEFAULT_SPECIALTY_ORDER) {
      const labels = await labelsOf(id);
      stages += Object.keys(labels.stage).length;
      rows += Object.keys(labels.planRow).length;
    }
    expect({ stages, rows }).toEqual({ stages: 42, rows: 61 });
  });
});

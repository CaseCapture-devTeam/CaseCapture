import { conclude, type Conclusion, type InsightsData, type Tone } from './engine.js';
import { formatDecimal, formatEgp, formatNumber, formatPercent, hourRange, percentChange, weekdayNames } from './format.js';
import { journeySteps, monthMoney, moneyStatus, ratio, scoreStatus, week4, type ScoreStatus } from './logic.js';
import { governorateName, specialtyName, trackName } from './names.js';
import { CHANGE_NEW_WORD, RANGE_WORDS, SAY_WORDS, SCORE_WORDS } from './words.js';

/**
 * Turns the engine's numbers and codes into sentences and tiles, in one language. The console page and the weekly e-mail both use this,
 * so they can never say different things. Pure: no clock, no database, no translation library.
 */

type Lang = 'en' | 'ar';
const asLang = (lang: string): Lang => (lang === 'ar' ? 'ar' : 'en');

/** The tiny template language of the words: `{{name}}` is replaced by the value; an unknown name is left as it is (like i18next does). */
export function interpolate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));
}

/** A word by its dotted path ("tile.money.label"); the path itself when it is missing, so a gap is visible rather than blank. */
function word(tree: unknown, path: string): string {
  const found = path.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), tree);
  return typeof found === 'string' ? found : path;
}

const PERCENTS = new Set(['percent', 'percentOfNew', 'shareOfDentists', 'shareOfExports', 'topShare']);
const MONEY = new Set(['thisMonth', 'lastMonth']);

/** The numbers and codes of a conclusion as words for the language: percents, money, places, specialties and times are all localised. */
export function sayValues(c: Conclusion, lang: string): Record<string, string> {
  const days = weekdayNames(lang, 'long');
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(c.params)) {
    if (PERCENTS.has(key)) out[key] = formatPercent(Number(value), lang);
    else if (MONEY.has(key)) out[key] = formatEgp(Number(value), lang);
    else if (key === 'specialty') out[key] = specialtyName(String(value), lang);
    else if (key === 'first' || key === 'second') out[key] = governorateName(String(value), lang);
    else if (key === 'weekday') out[key] = days[Number(value)] ?? '';
    else if (key === 'hour') out.hours = hourRange(Number(value), lang);
    else if (key === 'topTrack') out[key] = trackName(String(value), lang);
    else if (typeof value === 'number') out[key] = formatDecimal(value, lang);
    else out[key] = String(value);
  }
  return out;
}

/** The sentence of one conclusion: its title and body. `sharingWorks` also lists the facts it could work out, before its own body. */
export function sayText(c: Conclusion, lang: string): { title: string; body: string } {
  const words = SAY_WORDS[asLang(lang)];
  const values = sayValues(c, lang);
  const title = interpolate(word(words, `${c.id}.title`), values);
  let body = interpolate(word(words, `${c.id}.body`), values);
  if (c.id === 'sharingWorks') {
    const facts = (['percent', 'perLink', 'oneIn'] as const)
      .filter((k) => values[k === 'percent' ? 'percentOfNew' : k] !== undefined)
      .map((k) => interpolate(word(words, `sharingWorks.${k}`), values));
    body = [...facts, body].join(' ');
  }
  return { title, body };
}

export const toneWord = (tone: Tone, lang: string): string => SAY_WORDS[asLang(lang)].tone[tone];

/** The line the page shows when no sentence applies. */
export const calmLine = (lang: string): string => SAY_WORDS[asLang(lang)].empty;

export interface RenderedConclusion {
  id: string;
  tone: Tone;
  /** "Fix this" / "Keep doing this" / "Idea to grow": the tone as a word, so colour is never the only signal. */
  toneWord: string;
  title: string;
  body: string;
}

/** "What the numbers say" as text: what the page shows for each conclusion, in the same order. */
export function renderConclusions(data: InsightsData, lang: string): RenderedConclusion[] {
  return conclude(data).map((c) => ({ id: c.id, tone: c.tone, toneWord: toneWord(c.tone, lang), ...sayText(c, lang) }));
}

/* ------------------------------ the scoreboard ------------------------------ */

export const SCORE_TILE_IDS = ['newDentists', 'activeDentists', 'firstCase', 'paid', 'exports', 'money', 'week4', 'sharing'] as const;
export type ScoreTileId = (typeof SCORE_TILE_IDS)[number];

/** "30 days" in the language (the range the numbers cover). */
export function rangeText(range: number, lang: string): string {
  const l = asLang(lang);
  const form = new Intl.PluralRules(l).select(range);
  const forms = RANGE_WORDS[l] as Record<string, string>;
  return interpolate(forms[form] ?? forms.other!, { n: formatNumber(range, lang) });
}

/** How a number changed against the previous period, as text and as a direction ("+33.3%", "New", "—", "0%"). Same rules as the console's change badge. */
export function changeText(current: number, previous: number, lang: string): { text: string; direction: 'up' | 'down' | 'flat' } {
  const change = percentChange(current, previous);
  const flat = change === 0 || (change === null && current === 0);
  const text = change === null ? (current === 0 ? '—' : CHANGE_NEW_WORD[asLang(lang)]) : flat ? '0%' : formatPercent(change, lang, true);
  const up = change === null ? current > 0 : change > 0;
  return { text, direction: flat ? 'flat' : up ? 'up' : 'down' };
}

export interface ScoreTile {
  id: ScoreTileId;
  label: string;
  value: string;
  sub?: string;
  /** The numbers behind the change against the previous period; missing when the tile has no such comparison. */
  change?: { current: number; previous: number };
  status: ScoreStatus | null;
  /** The plain explanation behind the little "i" button on the page. */
  meaning: string;
}

/** The eight numbers an owner looks at first, worked out from the Insights answer and worded for the language. */
export function scoreTiles(data: InsightsData, lang: string): ScoreTile[] {
  const words = SCORE_WORDS[asLang(lang)];
  const n = (v: number) => formatNumber(v, lang);
  const pct = (share: number | null) => (share === null ? '—' : formatPercent(share * 100, lang));
  const range = rangeText(data.range, lang);

  const [registered, madeCase, , paid] = journeySteps(data);
  const reg = registered!.count;
  const money = monthMoney(data.revenue);
  const w4 = week4(data.retention.cohorts);
  const viaShare = ratio(data.signupSources.share, reg);
  const ofNew = (part: number) => {
    const key = asLang(lang) === 'en' ? (reg === 1 ? 'ofNew_one' : 'ofNew_other') : 'ofNew';
    return interpolate(word(words, key), { n: n(part), total: n(reg) });
  };
  const m = (key: string, values: Record<string, string | number> = {}) => interpolate(word(words, `tile.${key}`), values);

  return [
    { id: 'newDentists', label: m('newDentists.label'), value: n(reg), sub: m('newDentists.sub', { range }), change: { current: reg, previous: registered!.prevCount }, status: null, meaning: m('newDentists.meaning') },
    {
      id: 'activeDentists',
      label: m('activeDentists.label'),
      value: n(data.activity.activeDentists),
      sub: m('activeDentists.sub', { range }),
      change: { current: data.activity.activeDentists, previous: data.activity.prevActiveDentists },
      status: null,
      meaning: m('activeDentists.meaning'),
    },
    {
      id: 'firstCase',
      label: m('firstCase.label'),
      value: pct(ratio(madeCase!.count, reg)),
      sub: ofNew(madeCase!.count),
      change: { current: madeCase!.count, previous: madeCase!.prevCount },
      status: scoreStatus('firstCase', ratio(madeCase!.count, reg), reg),
      meaning: m('firstCase.meaning'),
    },
    {
      id: 'paid',
      label: m('paid.label'),
      value: pct(ratio(paid!.count, reg)),
      sub: ofNew(paid!.count),
      change: { current: paid!.count, previous: paid!.prevCount },
      status: scoreStatus('paid', ratio(paid!.count, reg), reg),
      meaning: m('paid.meaning'),
    },
    { id: 'exports', label: m('exports.label'), value: n(data.exports.count), sub: m('exports.sub', { range }), change: { current: data.exports.count, previous: data.exports.prevCount }, status: null, meaning: m('exports.meaning') },
    {
      id: 'money',
      label: m('money.label'),
      value: formatEgp(money.thisMonth, lang),
      sub: m('money.sub'),
      change: { current: money.thisMonth, previous: money.lastMonth },
      status: moneyStatus(money.thisMonth, money.lastMonth),
      meaning: m('money.meaning'),
    },
    {
      id: 'week4',
      label: m('week4.label'),
      value: pct(w4.share),
      sub: w4.share === null ? m('week4.subNone') : m('week4.sub', { active: n(w4.active), size: n(w4.size) }),
      status: scoreStatus('week4', w4.share, w4.size),
      meaning: m('week4.meaning'),
    },
    {
      id: 'sharing',
      label: m('sharing.label'),
      value: n(data.shareFunnel.signedUp),
      ...(viaShare === null ? {} : { sub: m('sharing.sub', { percent: pct(viaShare) }) }),
      change: { current: data.shareFunnel.signedUp, previous: data.shareFunnel.prev.signedUp },
      status: scoreStatus('sharing', viaShare, reg),
      meaning: m('sharing.meaning'),
    },
  ];
}

export interface RenderedScoreTile {
  id: ScoreTileId;
  label: string;
  value: string;
  sub?: string;
  /** "+33.3%", "New", "—" or "0%"; missing when the tile has no comparison. */
  change?: string;
  /** Missing when there is nothing to judge (or too few dentists to judge by). */
  status?: ScoreStatus;
  /** The status as a word ("Good" / "Watch" / "Needs action"), so colour is never the only signal. */
  statusWord?: string;
}

/** The scoreboard as text: the eight tiles, each with its value, a short line, the change and (where there is a rule of thumb) a verdict. */
export function renderScoreboard(data: InsightsData, lang: string): RenderedScoreTile[] {
  const statusWords = SCORE_WORDS[asLang(lang)].status;
  return scoreTiles(data, lang).map((t) => ({
    id: t.id,
    label: t.label,
    value: t.value,
    ...(t.sub !== undefined ? { sub: t.sub } : {}),
    ...(t.change ? { change: changeText(t.change.current, t.change.previous, lang).text } : {}),
    ...(t.status ? { status: t.status, statusWord: statusWords[t.status] } : {}),
  }));
}

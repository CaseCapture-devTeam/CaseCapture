import { plainToothOption, rootOf, wordingKey } from '@casecapture/shared';
import type { CaseRecord, Tag } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { deriveJourney, fromDateInput, stepWhen, toDateInput, type StageView } from '@/features/cases/journey';
import { toothJourney } from '@/features/cases/toothJourney';
import { toothName, toothText, type Dentition, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import type { StoryEntry } from '@/features/specialties/widgets/teeth/story';
import { slotKey } from '@/features/templates/identity';
import { presetAr } from '@/features/export/labels';
import { currentChipText } from '@/lib/chipAlias';
import { hasColleague, teamCredit, type CreditMember, type CreditRow } from '@/features/team/credit';
import { formatDoctor } from '@/lib/text';
import { pairOf, type PhotoMeta } from './photos';
import { sha256Hex } from './sha256';
import { chipTwin, labelTwin, type PageWording } from './wording';

/**
 * What the patient page SAYS, as plain data: no HTML, no picture bytes, no clock of its own. `patientPageContent` works it out from the case in ONE language;
 * `patientPageContents` does it for both (the page carries an English and an Arabic copy and the patient switches between them); `template.ts` turns the pair
 * into the page; `hashOfContent` tells whether anything the patient would read, in either language, has changed since the last upload.
 *
 * THE WORDS OF A LINE, in this order: the dentist's own wording for that line in this language (`say[key]`), else the plain-language twin of the chip, else the chip
 * exactly as typed. LINE KEYS (how `say` is addressed; a chip's text goes through `currentChipText` + `wordingKey` first, so it is lower-case):
 *   found        `f:<chip>`                    a chip of the problem list
 *   stage title  `t:<stage id>`                `p:<slot>` of a phase, `x:<id>` of an added stage
 *   step         `s:<stage id>|<chip>`         one step of a stage (the same chip in two stages is two lines)
 *   tooth found  `tooth:<fdi>:f:<option id>`   what was found on a tooth ("tooth:16:f:caries.deep")
 *   tooth plan   `tooth:<fdi>:p:<option id>`   what is planned for it ("tooth:16:p:crown.zirconia")
 * The page no longer prints the whole-mouth plan rows (what is planned for a tooth lives in that tooth), so the keys that addressed them, `pg:…` and
 * `p:<row label>|<chip>`, belong to no line any more: `withoutRetiredSay` drops them when the dentist's wording is saved.
 */

export type PageLang = 'ar' | 'en';

/** Where a line's words came from: the dentist's own edit, the plain-language twin, or the chip as typed (no twin: the dialog flags these). */
export type LineSource = 'edited' | 'plain' | 'typed';

export interface PageLine {
  key: string;
  /** What the patient reads. */
  text: string;
  source: LineSource;
  /** What the words would be without the dentist's edit (so "Reset" can show and restore it). */
  auto: string;
}

export interface PagePhoto {
  id: string;
  role: 'before' | 'after' | 'other';
}

export type PageStepStatus = 'done' | 'now' | 'next';

/** Where a tooth stands on the page: done (every step about it is done), now, or planned. A tooth with nothing to show is not listed at all. */
export type PageToothState = 'done' | 'now' | 'planned';

/** One tooth of the "Your teeth" section. */
export interface PageTooth {
  /** FDI number (how the tooth is stored and linked). */
  fdi: string;
  /** The number as the dentist's numbering system writes it ("16", "3", "UR6"). */
  label: string;
  /** The tooth's name in the page language ("Upper right first molar"). */
  name: string;
  state: PageToothState;
  /** What was found on it. */
  found: PageLine[];
  /** What is planned for it. */
  plan: PageLine[];
  /** The steps of the journey about this tooth, in journey order, with the words the step has on the page. `key` is the `key` of that step's `PageStep` (turn it around to tell which teeth a step is about). */
  steps: Array<{ key: string; text: string; status: PageStepStatus }>;
  /** The ticked photos of those steps. */
  photos: PagePhoto[];
}

export interface PageTeeth {
  system: NumberingSystem;
  dentition: Dentition;
  items: PageTooth[];
}

export interface PageStep extends PageLine {
  status: PageStepStatus;
  /** The photos the dentist put on this step AND ticked for the page (before, after, or 'other' for one taken during the step). Absent when there are none. */
  photos?: PagePhoto[];
}

export interface PageStage {
  id: string;
  title: PageLine;
  /** Who is responsible, as the dentist typed it; null = the dentist themself. */
  owner: string | null;
  state: 'done' | 'current' | 'todo';
  /** Only the steps the patient sees: a skipped step is left out. */
  steps: PageStep[];
}

export type Milestone = 'ready' | 'started' | 'half' | 'almost' | 'complete';

export interface PageContent {
  v: 1;
  lang: PageLang;
  clinic: { name: string; doctor: string; logo: string | null };
  /** The patient's first name, only when the dentist switched it on. */
  firstName: string | null;
  /** The photos of the page's first block ("Your situation"): the ticked ones that no step of the page holds. */
  photos: PagePhoto[];
  found: PageLine[];
  stages: PageStage[];
  /** The "Your teeth" section: only the teeth a step or the plan chart is about. Absent when there are none (or the dentist switched it off). */
  teeth?: PageTeeth;
  /** The "Your treatment team" section: one row per dentist, the lead first. Absent unless the dentist switched it on and the case has a colleague. */
  team?: CreditRow[];
  progress: { done: number; total: number; percent: number };
  milestone: Milestone | null;
  /** The next visit written in the page language ("Tuesday 14 October 2026"), or null. */
  nextVisit: string | null;
  /** The clinic's WhatsApp number (digits, optional +), or null: the "I have a question" button needs it. */
  whatsapp: string | null;
  madeWith: boolean;
}

/** The dentist's own wording, by line key, for each language of the page (a line edited in English is not edited in Arabic). */
export interface PageSay {
  en: Readonly<Record<string, string>>;
  ar: Readonly<Record<string, string>>;
}

export const NO_SAY: PageSay = { en: {}, ar: {} };

export interface ContentOptions {
  lang: PageLang;
  photoIds: readonly string[];
  showName: boolean;
  /** The dentist's own wording for THIS language, by line key. */
  say: Readonly<Record<string, string>>;
  /** `false` = the dentist switched "Show the mouth map" off. Anything else: the section shows whenever there are teeth to show. */
  teeth?: false;
  /** `true` = each stage says who is doing it ("with Dr Sara"). Anything else: the page names no specialist (the stage's `owner` is null). */
  showSpecialists?: boolean;
  /** `true` = a "Your treatment team" section lists the dentists of a shared case. Anything else: the page names no team. */
  showTeam?: boolean;
  /** The people of the shared case (the lead and the colleagues), for the team section; null / missing = none. */
  roster?: readonly CreditMember[] | null;
  /** Every photo of the case (to tell which chosen one is the "before" and the "after"). */
  photos: readonly PhotoMeta[];
  clinic: string;
  /** The doctor as saved in Settings; the case's own doctor wins. */
  doctor: string;
  logo: string | null;
  whatsapp: string | null;
  madeWith: boolean;
  /** The name of a specialty in both languages (the title of a stage added from another specialty is its name). Default: none known. */
  specialtyName?: (specialtyId: string) => { en: string; ar: string } | null;
  /** Today as YYYY-MM-DD: a next visit before today is not shown. Default: today on this device. */
  today?: string;
}

/** The longest wording a dentist may give one line. */
export const SAY_MAX = 400;

const norm = (s: string): string => s.trim().toLowerCase();
const chipOf = (text: string): string => wordingKey(currentChipText(text));

function tagsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const t of raw as Tag[]) if (t && typeof t.text === 'string' && t.text.trim()) out.push(t.text.trim());
  return out;
}

/** Cut a typed override to what a line may hold; empty = no override. */
export function cleanSay(text: string | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim().slice(0, SAY_MAX);
}

/** Wording keys that once addressed the plan rows (`pg:<row label>`, `p:<row label>|<chip>`); the page has no such lines now. Stage keys (`t:p:0`, `s:p:0|…`) do not start with these. */
const RETIRED_SAY = /^(?:pg|p):/;

/** The dentist's wording without the keys of lines that left the page for good (the old plan rows): they are not kept for ever, they go on the next save. */
export function withoutRetiredSay(say: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(say).filter(([k]) => !RETIRED_SAY.test(k)));
}

/** The dentist's own words for a line, or '' when there are none. */
const ownOf = (key: string, say: Readonly<Record<string, string>>): string => (Object.hasOwn(say, key) ? cleanSay(say[key]) : '');

/** A step made from the plan is worded "treatment: teeth" ("Extraction: 16", "Crown: UR6, UL6 (2)"): the head, and the teeth tail (short numbers or letters, a list). */
const TEETH_TAIL = /^(.*\S)\s*:\s+([0-9A-Za-z]{1,3}(?:\s*,\s*[0-9A-Za-z]{1,3})*(?:\s+\(\d+\))?)$/u;

/**
 * The plain twin of a chip. A step made from the plan has its teeth in the name ("Extraction: 16"), so it has no twin of its own: the twin of the treatment
 * ("Extraction") is looked up and the teeth are put back after it, in the page language.
 */
function twinOf(wording: PageWording | null, specialtyId: string, typed: string, lang: PageLang): string | null {
  const whole = chipTwin(wording, specialtyId, currentChipText(typed), lang);
  if (whole) return whole;
  const m = TEETH_TAIL.exec(typed);
  const head = m ? chipTwin(wording, specialtyId, currentChipText(m[1]!), lang) : null;
  return head ? `${head}: ${m![2]}` : null;
}

/** One line: the override, else the plain twin, else the typed text. `specialtyId` is the specialty the chip belongs to (an added stage's steps belong to ITS specialty). */
function lineOf(key: string, typed: string, specialtyId: string, lang: PageLang, wording: PageWording | null, say: Readonly<Record<string, string>>): PageLine {
  const twin = twinOf(wording, specialtyId, typed, lang);
  const auto = twin ?? typed;
  const own = ownOf(key, say);
  if (own) return { key, text: own, source: 'edited', auto };
  return { key, text: auto, source: twin ? 'plain' : 'typed', auto };
}

const ARABIC_LETTER = /\p{Script=Arabic}/u;
const LATIN_LETTER = /[A-Za-z]/;
/** Text that an Arabic reader cannot read: it has Latin letters and no Arabic ones. */
const foreignToArabic = (text: string): boolean => LATIN_LETTER.test(text) && !ARABIC_LETTER.test(text);

/**
 * A title that is not a chip (a stage name): the dentist's own words, else the plain twin of the label, else the label as typed
 * (in Arabic when the app knows the name). `standIn` is what an ARABIC page shows when the label has no twin and is still in English letters (a label
 * of the dentist's own template): a neutral stand-in, null for "no title at all", or false to keep it as typed (words the dentist wrote for this very page). `lookUpTwin` false = the dentist's own typed name: no plain twin and no known-name translation either. An English page, and a label typed in Arabic, show it as typed.
 */
function titleOf(key: string, typed: string, kind: 'stage', specialtyId: string, lang: PageLang, wording: PageWording | null, say: Readonly<Record<string, string>>, standIn: string | null | false, lookUpTwin = true): PageLine {
  const twin = lookUpTwin ? labelTwin(wording, kind, typed, lang, specialtyId) : null;
  const own = ownOf(key, say);
  if (twin) return own ? { key, text: own, source: 'edited', auto: twin } : { key, text: twin, source: 'plain', auto: twin };
  const asTyped = lookUpTwin ? presetAr(typed, lang) : typed;
  const auto = lang === 'ar' && standIn !== false && foreignToArabic(asTyped) ? (standIn ?? '') : asTyped;
  return own ? { key, text: own, source: 'edited', auto } : { key, text: auto, source: 'typed', auto };
}

/** "Tuesday 14 October 2026", or the Arabic of it with Western digits (the wording rule of the patient pages). */
export function formatVisit(date: string, lang: PageLang): string | null {
  const ms = fromDateInput(date);
  if (ms === null) return null;
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(ms));
}

export function milestoneOf(done: number, total: number): Milestone | null {
  if (total <= 0) return null;
  if (done >= total) return 'complete';
  const pct = (done / total) * 100;
  if (pct >= 80) return 'almost';
  if (pct >= 50) return 'half';
  return done > 0 ? 'started' : 'ready';
}

/** The first word of the patient's name (what the greeting uses), or null. */
export function firstNameOf(name: string): string | null {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  return first ? first.slice(0, 40) : null;
}

/**
 * The title of a stage. A stage of the case's own phases: the plain twin of its name, else as typed, else (on an Arabic page, when it is still in English
 * letters) "المرحلة n". A stage ADDED from another specialty is named after that specialty ("Endodontics"), which is shown in the page language, unless the
 * dentist gave it a name of their own: then it is theirs, as typed.
 */
function stageTitle(c: CaseRecord, s: StageView, n: number, lang: PageLang, wording: PageWording | null, say: Readonly<Record<string, string>>, nameOf: ContentOptions['specialtyName']): PageLine {
  const key = `t:${s.id}`;
  // A name the dentist typed for this stage in this case is their own wording on any page: as typed, no plain twin, no "المرحلة n" stand-in.
  if (s.renamed) return titleOf(key, s.title, 'stage', s.specialty, lang, wording, say, false, false);
  if (s.kind === 'added') {
    const typed = c.journey?.added?.find((a) => a.id === s.id)?.title ?? s.title;
    const name = nameOf?.(s.specialty) ?? null;
    const isName = !!name && (!typed.trim() || norm(typed) === norm(name.en) || norm(typed) === norm(name.ar));
    if (name && isName) {
      const own = ownOf(key, say);
      const auto = name[lang] || name.en;
      return own ? { key, text: own, source: 'edited', auto } : { key, text: auto, source: 'plain', auto };
    }
  }
  // A stage the dentist renamed after adding it is their own wording: kept as typed.
  const standIn = s.kind === 'added' ? false : lang === 'ar' ? `المرحلة ${n}` : `Stage ${n}`;
  return titleOf(key, s.title, 'stage', s.specialty, lang, wording, say, standIn);
}

const BRANCH_SEP = ' · ';

/**
 * One option on a tooth as a line of the page. The words: the dentist's own (`say`), else the friendly line of the option's ROOT with the branch's own
 * words after it ("Removing the tooth · surgical · with cyst"), else (an option the dentist made, with no friendly line) its path as named.
 */
function toothOptionLine(side: 'findings' | 'plan', fdi: string, e: StoryEntry, lang: PageLang, say: Readonly<Record<string, string>>): PageLine {
  const key = `tooth:${fdi}:${side === 'findings' ? 'f' : 'p'}:${e.id}`;
  const path = e.path[lang] || e.path.en;
  const twin = plainToothOption(side, rootOf(e.id), lang);
  const branch = path.split(BRANCH_SEP).slice(1).join(BRANCH_SEP);
  let auto = twin ? (branch ? `${twin}${BRANCH_SEP}${branch}` : twin) : path;
  // The dentist's short note on an "Other" option is the only thing that says what it is.
  if (e.note) auto = `${twin ?? path}: ${e.note}`;
  const own = ownOf(key, say);
  if (own) return { key, text: own, source: 'edited', auto };
  return { key, text: auto, source: twin ? 'plain' : 'typed', auto };
}

/**
 * "Your teeth": the teeth that a step of the journey or the planned-treatment chart is about, each with what was found, what is planned and the steps
 * about it. A tooth with only a finding is not listed (findings alone say nothing about what happens to the tooth), but a listed tooth shows its findings.
 */
function teethOf(c: CaseRecord, view: ReturnType<typeof deriveJourney>, stages: readonly PageStage[], lang: PageLang, say: Readonly<Record<string, string>>, chosen: ReadonlySet<string>): PageTeeth | undefined {
  const tj = toothJourney(c, view, treeFor(c));
  const pageSteps = new Map(stages.flatMap((s) => s.steps.map((x) => [x.key, x] as const)));
  const items: PageTooth[] = [];
  for (const t of tj.teeth) {
    const steps = t.steps.flatMap((st) => {
      const shown = pageSteps.get(`s:${st.stageId}|${st.stepKey}`);
      return shown ? [{ key: shown.key, text: shown.text, status: shown.status }] : [];
    });
    if (!steps.length && !t.plan.length) continue;
    const seen = new Set<string>();
    const photos: PagePhoto[] = [];
    for (const st of t.steps) {
      for (const x of st.photos) {
        if (!chosen.has(x.id) || seen.has(x.id)) continue;
        seen.add(x.id);
        photos.push({ id: x.id, role: x.role === 'during' ? 'other' : x.role });
      }
    }
    items.push({
      fdi: t.fdi,
      label: toothText(t.fdi, tj.system),
      name: toothName(t.fdi, lang),
      state: t.state === 'none' ? 'planned' : t.state,
      found: t.findings.map((e) => toothOptionLine('findings', t.fdi, e, lang, say)),
      plan: t.plan.map((e) => toothOptionLine('plan', t.fdi, e, lang, say)),
      steps,
      photos,
    });
  }
  return items.length ? { system: tj.system, dentition: tj.dentition, items } : undefined;
}

export function patientPageContent(c: CaseRecord, sp: Specialty, wording: PageWording | null, opts: ContentOptions): PageContent {
  const { lang, say } = opts;
  const known = new Set(opts.photos.map((p) => p.id));
  const chosen = new Set(opts.photoIds.filter((id) => known.has(id)));
  // A link to a photo that is gone is skipped; the pictures put on steps are printed under their step, only when ticked.
  const view = deriveJourney(c, sp, { untitled: (n) => (lang === 'ar' ? `المرحلة ${n}` : `Stage ${n}`), photoIds: known });

  // What we found: the chips of the problem list, in the order of the columns, each once.
  const found: PageLine[] = [];
  const seenFound = new Set<string>();
  sp.problem.forEach((col, i) => {
    for (const text of tagsOf(c.problem?.[slotKey(col, i)])) {
      const key = `f:${chipOf(text)}`;
      if (seenFound.has(key)) continue;
      seenFound.add(key);
      found.push(lineOf(key, text, c.specialty, lang, wording, say));
    }
  });

  // The journey: what is done, what is now (the first planned step of the current stage) and what is next. A skipped step is simply not shown,
  // and no date of any past step is carried (the content has no field for one).
  const stages: PageStage[] = [];
  const onSteps = new Set<string>();
  for (const s of view.stages) {
    if (s.state === 'empty') continue;
    const when = stepWhen(s);
    const steps: PageStep[] = [];
    for (const [i, st] of s.steps.entries()) {
      const status: PageStepStatus | null = when[i]!;
      if (!status) continue;
      // A step is looked up in the wording of the specialty of ITS stage (an endodontic stage added to a periodontal case).
      const shown: PagePhoto[] = st.photos.filter((x) => chosen.has(x.id)).map((x) => ({ id: x.id, role: x.role === 'during' ? ('other' as const) : x.role }));
      shown.forEach((x) => onSteps.add(x.id));
      steps.push({ ...lineOf(`s:${s.id}|${st.key}`, st.text, s.specialty, lang, wording, say), status, ...(shown.length ? { photos: shown } : {}) });
    }
    if (!steps.length) continue;
    stages.push({ id: s.id, title: stageTitle(c, s, stages.length + 1, lang, wording, say, opts.specialtyName), owner: opts.showSpecialists ? s.owner : null, state: s.state, steps });
  }

  const teeth = opts.teeth === false ? undefined : teethOf(c, view, stages, lang, say, chosen);
  // The team, with each stage titled as the patient reads it (the page's own words, the dentist's edit included). Only on request, and only with a colleague.
  const team = opts.showTeam && opts.roster?.length ? teamCredit(opts.roster, stages.map((s) => ({ id: s.id, title: s.title.text })), lang) : [];

  const all = stages.flatMap((s) => s.steps);
  const done = all.filter((x) => x.status === 'done').length;
  const total = all.length;
  const today = opts.today ?? toDateInput(Date.now());
  const visit = view.nextVisit && view.nextVisit >= today ? formatVisit(view.nextVisit, lang) : null;

  const pair = pairOf(c, sp, opts.photos);
  const photos: PagePhoto[] = [...new Set(opts.photoIds)]
    .filter((id) => known.has(id) && !onSteps.has(id))
    .map((id) => ({ id, role: id === pair.before ? ('before' as const) : id === pair.after ? ('after' as const) : ('other' as const) }));

  const doctor = formatDoctor(c.doctor || opts.doctor || '', lang);
  return {
    v: 1,
    lang,
    clinic: { name: opts.clinic.trim(), doctor, logo: opts.logo },
    firstName: opts.showName ? firstNameOf(c.patient?.name ?? '') : null,
    photos,
    found,
    stages,
    ...(teeth ? { teeth } : {}),
    ...(hasColleague(team) ? { team } : {}),
    progress: { done, total, percent: total ? Math.round((done / total) * 100) : 0 },
    milestone: milestoneOf(done, total),
    nextVisit: visit,
    whatsapp: opts.whatsapp && /\d/.test(opts.whatsapp) ? opts.whatsapp : null,
    madeWith: opts.madeWith,
  };
}

/** The page as it is written: one content per language. Both are built from the same case, so the facts (steps, teeth, photos, clinic, progress) are the same; the words differ. */
export interface BilingualContent {
  en: PageContent;
  ar: PageContent;
}

export interface BilingualOptions extends Omit<ContentOptions, 'lang' | 'say'> {
  /** The dentist's own wording, per language. */
  say: PageSay;
}

/** The content of the page in English AND in Arabic, from one case (the wording of both languages is already in memory once it is loaded). */
export function patientPageContents(c: CaseRecord, sp: Specialty, wording: PageWording | null, opts: BilingualOptions): BilingualContent {
  const { say, ...rest } = opts;
  return {
    en: patientPageContent(c, sp, wording, { ...rest, lang: 'en', say: say.en }),
    ar: patientPageContent(c, sp, wording, { ...rest, lang: 'ar', say: say.ar }),
  };
}

/** The same change made to both languages. */
export const mapContents = (b: BilingualContent, fn: (c: PageContent) => PageContent): BilingualContent => ({ en: fn(b.en), ar: fn(b.ar) });

/**
 * The fingerprint of what the patient would read now, in both languages: the content with the logo cut down to its size (a picture is not worth hashing, and a
 * changed logo still changes the size). Two builds of an unchanged case give the same hash, on any device; a tapped step, a new line or a new date changes it.
 * It holds no time of its own, which is why "nothing changed" can be told.
 */
export function hashOfContent(content: BilingualContent): string {
  const lean = (c: PageContent) => ({ ...c, clinic: { ...c.clinic, logo: c.clinic.logo ? c.clinic.logo.length : 0 } });
  return sha256Hex(JSON.stringify({ en: lean(content.en), ar: lean(content.ar) }));
}

/** Every line of the page that the dentist can reword, in reading order (the dialog's "What the patient will read"). */
export interface PreviewGroup {
  id: 'found' | 'teeth' | 'journey';
  lines: PageLine[];
}

export function previewLines(content: PageContent): PreviewGroup[] {
  const journey: PageLine[] = content.stages.flatMap((s) => [s.title, ...s.steps]);
  const groups: PreviewGroup[] = [
    { id: 'found', lines: content.found },
    { id: 'teeth', lines: (content.teeth?.items ?? []).flatMap((t) => [...t.found, ...t.plan]) },
    { id: 'journey', lines: journey },
  ];
  return groups.filter((g) => g.lines.length > 0);
}

/** The content with the "Your teeth" section left out: the same as a page built with `teeth: false`. */
export function withoutTeeth(content: PageContent): PageContent {
  const { teeth: _off, ...rest } = content;
  void _off;
  return rest;
}

/** The counts a page can say ("3 of 5 teeth done", "2 steps left"), worked out from the content (so they are not stored and not in the hash). No teeth section = zeros. */
export interface TeethSummary {
  teeth: { done: number; now: number; planned: number; total: number };
  steps: { done: number; left: number; total: number };
}

export function teethSummary(content: PageContent): TeethSummary {
  const items = content.teeth?.items ?? [];
  const count = (state: PageToothState) => items.filter((t) => t.state === state).length;
  const { done, total } = content.progress;
  return { teeth: { done: count('done'), now: count('now'), planned: count('planned'), total: items.length }, steps: { done, left: Math.max(0, total - done), total } };
}

/** Every photo the page shows, the first block's and the ones under steps, each once, in reading order. */
export function pagePhotoIds(content: PageContent): string[] {
  return [...new Set([...content.photos.map((p) => p.id), ...content.stages.flatMap((s) => s.steps.flatMap((x) => (x.photos ?? []).map((p) => p.id)))])];
}

/** The same content with only the photos in `keep` (the others are left out of the first block and of every step). */
export function withPhotos(content: PageContent, keep: ReadonlySet<string>): PageContent {
  return {
    ...content,
    photos: content.photos.filter((p) => keep.has(p.id)),
    ...(content.teeth ? { teeth: { ...content.teeth, items: content.teeth.items.map((t) => ({ ...t, photos: t.photos.filter((p) => keep.has(p.id)) })) } } : {}),
    stages: content.stages.map((s) => ({
      ...s,
      steps: s.steps.map((x) => {
        if (!x.photos) return x;
        const left = x.photos.filter((p) => keep.has(p.id));
        const { photos: _drop, ...rest } = x;
        void _drop;
        return left.length ? { ...rest, photos: left } : rest;
      }),
    })),
  };
}

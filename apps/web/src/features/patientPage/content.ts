import { formatDateOnly, plainToothOption, rootOf, shortened, type PatientReminders } from '@casecapture/shared';
import type { CaseRecord, Tag } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { readProtoCalm } from '@/app/diagnoseProto';
import { STEP_FOR_WHOLE, deriveJourney, isGrouped, showsFor, stepWhen, toDateInput, visitDate, type JourneyView, type StageView } from '@/features/cases/journey';
import { coverageOf } from '@/features/cases/cycle/coverage';
import { problemRows, stepProblems } from '@/features/cases/cycle/stepLinks';
import { NO_APP_WORDS, buildAppWords, type AppWords } from '@/features/cases/appWords';
import { toothJourney, toothState } from '@/features/cases/toothJourney';
import { toothName, toothText, type Dentition, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { GROUP_IDS, groupIdOf, groupTeeth, groupOfId, toothGroupOf, type GroupId } from '@/features/specialties/widgets/teeth/toothGroups';
import type { StoryEntry } from '@/features/specialties/widgets/teeth/story';
import { slotKey } from '@/features/templates/identity';
import { presetAr } from '@/features/export/labels';
import { currentChipText } from '@/lib/chipAlias';
import { hasColleague, teamCredit, type CreditMember, type CreditRow } from '@/features/team/credit';
import { formatDoctor } from '@/lib/text';
import { diagnosisPoints } from '@/features/cases/diagnosisPoints';
import type { PointKind } from '@/features/cases/cycle/pointKind';
import { buildFacts, mergeFacts } from './retention/facts';
import type { RetentionFacts } from './retention/types';
import { chipOf, findingRefs, photosByLine, placeInPanels, type FindingRef } from './findingPhotos';
import { pageWords } from './pageWords';
import { pairOf, type PhotoMeta } from './photos';
import { sha256Hex } from './sha256';
import { chipShortName, chipTwin, labelTwin, type PageWording } from './wording';

/**
 * What the patient page SAYS, as plain data: no HTML, no picture bytes, no clock of its own. `patientPageContent` works it out from the case in ONE language;
 * `patientPageContents` does it for both (the page carries an English and an Arabic copy and the patient switches between them); `template.ts` turns the pair
 * into the page; `hashOfContent` tells whether anything the patient would read, in either language, has changed since the last upload.
 *
 * THE WORDS OF A LINE, in this order: the dentist's own wording for that line in this language (`say[key]`), else the plain-language twin of the chip, else the chip
 * exactly as typed. LINE KEYS (how `say` is addressed; a chip's text goes through `currentChipText` + `wordingKey` first, so it is lower-case):
 *   found        `f:<chip>`                    a chip of the problem list (a PROBLEM under "What we found", a FINDING under "Also noted": the key is the same either way, so the dentist's own wording survives a flip)
 *   stage title  `t:<stage id>`                `p:<slot>` of a phase, `x:<id>` of an added stage
 *   step         `s:<stage id>|<chip>`         one step of a stage (the same chip in two stages is two lines)
 *   tooth found  `tooth:<fdi>:f:<option id>`   what was found on a tooth ("tooth:16:f:caries.deep")
 *   tooth plan   `tooth:<fdi>:p:<option id>`   what is planned for it ("tooth:16:p:crown.zirconia")
 *   group name   `group:<id>`                   what a GROUP of teeth is called ("group:upper"; ids: whole, upper, lower, UR, UL, LR, LL)
 *   group found  `group:<id>:f:<option id>`     what was found on the whole group      group plan  `group:<id>:p:<option id>`
 * A treatment, a finding or a step whose teeth are EXACTLY a group (all the teeth, one arch, one quarter) is ONE entry of that group, never one per tooth.
 * DIAGNOSIS PHOTOS: a photo linked to a diagnosis point (see findingPhotos.ts) that the dentist ticked is `photos` of THE LINE of "What we found" that says that point, whatever kind of point it is
 * (a point the problem list does not print gets a line of its own, worded like any chip and editable like any line), and also `foundPhotos` of the tooth or group whose sheet tells that finding's story.
 * They add no field at all when there is none, so a case without a ticked diagnosis photo keeps the fingerprint it always had.
 * The page no longer prints the whole-mouth plan rows (what is planned for a tooth lives in that tooth), so the keys that addressed them, `pg:…` and
 * `p:<row label>|<chip>`, belong to no line any more: `withoutRetiredSay` drops them when the dentist's wording is saved.
 */

export type PageLang = 'ar' | 'en';

/** Where a line's words came from: the dentist's own edit, the plain-language twin, or the chip as typed (no twin: the dialog flags these). */
type LineSource = 'edited' | 'plain' | 'typed';

export interface PageLine {
  key: string;
  /** What the patient reads. */
  text: string;
  source: LineSource;
  /** What the words would be without the dentist's edit (so "Reset" can show and restore it). */
  auto: string;
}

/** A line of "What we found" with its own photos: the ticked ones linked to the point it is about, in the order they were linked. Absent when there are none. */
export interface FoundLine extends PageLine {
  photos?: PageLinePhoto[];
}

export interface PagePhoto {
  id: string;
  role: 'before' | 'after' | 'other';
  /** Words the page already prints for the picture (a finding's line, a tooth's name), shown under it. Absent when it needs none. */
  caption?: string;
}

/** A diagnosis photo the dentist ticked, in the story (the sheet) of its tooth or group. `caption` is words the page already prints (the finding's line), only when they say something the place does not. */
export type PageFindingPhoto = PagePhoto;

/** A diagnosis photo under its line of "What we found". `caption` is the name of the one tooth it was taken for, when the line covers several. */
export interface PageLinePhoto extends PagePhoto {
  /** The sheet the photo opens when tapped: the id of the tooth's or group's sheet without the copy's prefix (`t47`, `g-upper`). Absent when its tooth or group has no sheet. */
  sheet?: string;
}

type PageStepStatus = 'done' | 'now' | 'next';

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
  /** The groups (listed in `PageTeeth.groups`) this tooth is also part of; absent when it is in none. */
  groups?: GroupId[];
  /** The diagnosis photos the dentist ticked for this tooth (shown under "What we found"); absent when there are none. */
  foundPhotos?: PageFindingPhoto[];
}

/**
 * A GROUP of teeth as the patient meets it: "Your upper teeth" with a night guard, one entry instead of sixteen. Its story is the story of a tooth
 * (what was found, the plan, the steps, the photos), made only of the things whose teeth are exactly the group.
 */
export interface PageGroup {
  id: GroupId;
  /** What the group is called on the page (the patient wording, or the dentist's own: key `group:<id>`). */
  name: PageLine;
  state: PageToothState;
  found: PageLine[];
  plan: PageLine[];
  steps: PageTooth['steps'];
  photos: PagePhoto[];
  /** The diagnosis photos the dentist ticked for this group (shown under "What we found"); absent when there are none. */
  foundPhotos?: PageFindingPhoto[];
}

export interface PageTeeth {
  system: NumberingSystem;
  dentition: Dentition;
  /** The teeth that have something of their own. A tooth that is only part of a group is not here. */
  items: PageTooth[];
  /** The groups of teeth that have a treatment or a step, the biggest group first. Absent when there are none. */
  groups?: PageGroup[];
}

export interface PageStep extends PageLine {
  status: PageStepStatus;
  /**
   * Only when the dentist switched "Show what each step is for" on: the problems this step is for, in the page's own plain words (the same words "What we found" says them in, the dentist's own wording
   * included). `forAll` instead says the step is for the whole treatment. Absent for a step nobody linked, and for every page made without the switch (so its content and its hash are what they were).
   */
  for?: string[];
  forAll?: true;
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
  /** PROTOTYPE (flat steps): the case's steps are one list with no stage heading; this one stage holds them all and the page prints no title for it. */
  flat?: true;
}

export type Milestone = 'ready' | 'started' | 'half' | 'almost' | 'complete';

export interface PageContent {
  v: 1;
  lang: PageLang;
  clinic: { name: string; doctor: string; logo: string | null };
  /** The patient's first name, only when the dentist switched it on. */
  firstName: string | null;
  /**
   * The general group of photos, at the top of "What we found": the ticked photos that are linked to no problem and sit on no step (the general situation: smile, front view, x-rays), in the
   * order the dentist set. A photo linked to a problem is under that problem's line, a photo of a step is under its step. With the build option `everyPhotoAtTop` (picture B) it holds EVERY ticked photo.
   */
  photos: PagePhoto[];
  /** The PROBLEMS, in the dentist's order (the problem list's, then the points that only a photo brought). A line carries its own photos. */
  found: FoundLine[];
  /**
   * The points that are findings, not problems (a normal or neutral state: "Your face profile is straight"): listed quietly under "What we found" with a small heading, never
   * worded as a problem. A line keeps its photos. Absent when there are none, so a case with only problems keeps the content (and the hash) it always had.
   */
  alsoNoted?: FoundLine[];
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
  /** What the page needs to bring the patient back (visit, delay, care after surgery, finish, notifications): the dentist's device works it out, the patient's phone decides what is due today. Absent when "Patient reminders" is off, so such a page keeps the content (and the fingerprint) it always had. */
  retention?: RetentionFacts;
}

/** Text with its Latin letters taken out ("زاوية منخفضة Low angle (نمو أفقي)" -> "زاوية منخفضة (نمو أفقي)"), for an Arabic page; '' when nothing Arabic is left. */
function withoutLatin(text: string): string {
  const cut = text
    .replace(/\([^()]*[A-Za-z][^()]*\)/g, ' ')
    .replace(/[A-Za-z][A-Za-z0-9\-–./']*(?:\s+[A-Za-z][A-Za-z0-9\-–./']*)*/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–:·،,]+|[\s\-–:·،,]+$/g, '');
  return ARABIC_LETTER.test(cut) ? cut : '';
}

/**
 * The SHORT name of a problem for the line "for <problem>" under a step, in the page's language: the dentist's own words (cut short), else the problem's short name, else its plain twin cut short,
 * else the words as typed (cut short; on an Arabic page without their Latin letters). A problem that has nothing in the page's language gives null: it is left out, never printed in English
 * on an Arabic page, and never as a whole sentence.
 */
function shortProblemName(typed: string, hasTeeth: boolean, specialtyId: string, lang: PageLang, wording: PageWording | null, say: Readonly<Record<string, string>>, words: AppWords): string | null {
  const line = lineOf(`f:${chipOf(typed)}`, typed, specialtyId, lang, wording, say, words);
  const chip = currentChipText(words.say(typed, 'en'));
  const tail = (text: string) => (hasTeeth ? text.replace(/:\s+[^:]*$/, '') : text);
  let name: string | null;
  if (line.source === 'edited') name = shortened(tail(line.text));
  else {
    const short = chipShortName(wording, specialtyId, chip, lang);
    if (short) name = short;
    else {
      const raw = tail(line.text);
      const readable = lang === 'ar' ? withoutLatin(raw) : raw.trim();
      name = readable ? shortened(readable) : null;
    }
  }
  return name && name.trim() ? name : null;
}

/**
 * What each step is for, in the page's words, when the dentist switched it on (`journey.showFor`): `<stageId>|<chipKey(text)>` -> the problems' plain-language lines, or `all` for the whole
 * treatment. The links are the case editor's own (see cycle/stepLinks.ts). Empty while the switch is off.
 */
function stepForOf(
  c: CaseRecord,
  sp: Specialty,
  view: JourneyView,
  lang: PageLang,
  wording: PageWording | null,
  say: Readonly<Record<string, string>>,
  words: AppWords,
): Map<string, { for?: string[]; all?: true }> {
  const out = new Map<string, { for?: string[]; all?: true }>();
  if (!showsFor(c.journey)) return out;
  const rows = (() => {
    try {
      return coverageOf(c, sp, treeFor(c), lang, { view }).rows;
    } catch {
      return []; // a case that cannot be read says nothing about its steps, never a broken page
    }
  })();
  const derived: AppWords = { ...words, say: words.sayDerived };
  const names = new Map<string, string>();
  for (const r of problemRows(rows)) {
    const name = shortProblemName(r.text, r.teeth.length > 0, c.specialty, lang, wording, say, derived);
    if (!name) continue; // a problem that cannot be named in the page's language is left out of the line, never printed in another one
    names.set(r.key, name);
    for (const k of r.alsoKeys ?? []) if (!names.has(k)) names.set(k, name);
  }
  for (const [key, link] of stepProblems(c, view, rows)) {
    if (link.keys.includes(STEP_FOR_WHOLE)) out.set(key, { all: true });
    else {
      const list = [...new Set(link.keys.map((k) => names.get(k)).filter((x): x is string => !!x))];
      if (list.length) out.set(key, { for: list });
    }
  }
  return out;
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
  /** `true` = the general group at the top holds EVERY ticked photo, also those shown with their problem or step (picture B of the owner's choice). Anything else: it holds only the unlinked ones. */
  everyPhotoAtTop?: boolean;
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
  /** The words the app wrote in the case, in both languages (worked out from the case when left out; `patientPageContents` works them out once for both languages). */
  words?: AppWords;
  /** The dentist's "Patient reminders" choices and account public key: when given (and switched on), the content carries `retention`. */
  retention?: { prefs: PatientReminders; pro?: boolean; engine?: boolean };
}

/** The longest wording a dentist may give one line. */
export const SAY_MAX = 400;

const norm = (s: string): string => s.trim().toLowerCase();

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
function lineOf(key: string, typed: string, specialtyId: string, lang: PageLang, wording: PageWording | null, say: Readonly<Record<string, string>>, words: AppWords = NO_APP_WORDS): PageLine {
  // A name the app wrote ("تاج: 16") is looked up by its English form, which is what the twins are keyed by, and shown in the language of the page when it has no twin.
  // The KEY stays the stored text, so the dentist's own wording for the line is not lost.
  const twin = twinOf(wording, specialtyId, words.say(typed, 'en'), lang);
  const auto = twin ?? words.say(typed, lang);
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
  // The next visit is a date with no time zone: it is printed as it was picked, on the calendar, and can never move to another day.
  return formatDateOnly(date, lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, true) || null;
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

/** The words of a group's name: the dentist's own (`group:<id>`), else the patient wording of the page. */
function groupName(id: GroupId, lang: PageLang, say: Readonly<Record<string, string>>): PageLine {
  const key = `group:${id}`;
  const auto = pageWords(lang).teeth.group.name[id];
  const own = ownOf(key, say);
  return own ? { key, text: own, source: 'edited', auto } : { key, text: auto, source: 'plain', auto };
}

/** One option (a finding or a planned treatment) as a thing that can belong to a group: the same option, and the same note on an "other", on exactly the teeth of a group. */
const itemKey = (e: StoryEntry): string => `${e.id}\u0000${e.note ?? ''}`;

/**
 * One option on a whole GROUP of teeth as a line of the page: "Night guard", "Crown · zirconia". The friendly line of an option ("A crown on the tooth") speaks of ONE tooth,
 * so a group says the option as it is named instead (in the page language), with the dentist's short note on an "Other" after it.
 */
function groupOptionLine(side: 'findings' | 'plan', id: GroupId, e: StoryEntry, lang: PageLang, say: Readonly<Record<string, string>>): PageLine {
  const key = `group:${id}:${side === 'findings' ? 'f' : 'p'}:${e.id}`;
  const path = e.path[lang] || e.path.en;
  const auto = e.note ? `${path}: ${e.note}` : path;
  const own = ownOf(key, say);
  return own ? { key, text: own, source: 'edited', auto } : { key, text: auto, source: 'plain', auto };
}

/**
 * "Your teeth": the teeth that a step of the journey or the planned-treatment chart is about, each with what was found, what is planned and the steps
 * about it. A tooth with only a finding is not listed (findings alone say nothing about what happens to the tooth), but a listed tooth shows its findings.
 *
 * A GROUP: a planned treatment, a finding or a step whose teeth are EXACTLY a group (see `toothGroups.ts`: all the teeth, one arch, one quarter) is one entry of
 * that group (`teeth.groups`), not one per tooth. A tooth keeps its own entry only for what is its own: a tooth that is nothing but part of group items is not
 * listed, and a tooth that also has something of its own (a crown on 16 and a night guard on the upper arch) is listed with the crown, and says it is also part
 * of the group (`groups`). The state of a tooth is worked out from its own steps and plan only; the state of a group from the group's own steps and plan.
 */
function teethOf(c: CaseRecord, view: ReturnType<typeof deriveJourney>, stages: readonly PageStage[], lang: PageLang, say: Readonly<Record<string, string>>, chosen: ReadonlySet<string>, refs: readonly FindingRef[]): { teeth: PageTeeth | undefined; sheets: Map<FindingRef, string> } {
  const tj = toothJourney(c, view, treeFor(c));
  const dentition = tj.dentition;
  const pageSteps = new Map(stages.flatMap((s) => s.steps.map((x) => [x.key, x] as const)));

  // The steps that are about exactly a group.
  const stepGroup = new Map<string, GroupId>();
  for (const stage of view.stages) {
    if (stage.state === 'empty') continue;
    for (const step of stage.steps) {
      const key = `s:${stage.id}|${step.key}`;
      const g = pageSteps.has(key) ? toothGroupOf(step.teeth, dentition) : null;
      if (g) stepGroup.set(key, groupIdOf(g));
    }
  }
  // The findings and the planned treatments that are on exactly a group of teeth.
  const itemGroup = { findings: new Map<string, GroupId>(), plan: new Map<string, GroupId>() };
  const itemEntry = { findings: new Map<string, StoryEntry>(), plan: new Map<string, StoryEntry>() };
  for (const side of ['findings', 'plan'] as const) {
    const teethOfItem = new Map<string, string[]>();
    for (const t of tj.teeth) {
      for (const e of t[side]) {
        const k = itemKey(e);
        teethOfItem.set(k, [...(teethOfItem.get(k) ?? []), t.fdi]);
        if (!itemEntry[side].has(k)) itemEntry[side].set(k, e);
      }
    }
    for (const [k, teeth] of teethOfItem) {
      const g = toothGroupOf(teeth, dentition);
      if (g) itemGroup[side].set(k, groupIdOf(g));
    }
  }
  const isGroupItem = (side: 'findings' | 'plan', e: StoryEntry): boolean => itemGroup[side].has(itemKey(e));

  const items: PageTooth[] = [];
  for (const t of tj.teeth) {
    const own = t.steps.filter((st) => !stepGroup.has(`s:${st.stageId}|${st.stepKey}`));
    const plan = t.plan.filter((e) => !isGroupItem('plan', e));
    const steps = own.flatMap((st) => {
      const shown = pageSteps.get(`s:${st.stageId}|${st.stepKey}`);
      return shown ? [{ key: shown.key, text: shown.text, status: shown.status }] : [];
    });
    if (!steps.length && !plan.length) continue;
    const seen = new Set<string>();
    const photos: PagePhoto[] = [];
    for (const st of own) {
      for (const x of st.photos) {
        if (!chosen.has(x.id) || seen.has(x.id)) continue;
        seen.add(x.id);
        photos.push({ id: x.id, role: x.role === 'during' ? 'other' : x.role });
      }
    }
    const state = toothState(own, plan.length, t.override);
    items.push({
      fdi: t.fdi,
      label: toothText(t.fdi, tj.system),
      name: toothName(t.fdi, lang),
      state: state === 'none' ? 'planned' : state,
      found: t.findings.filter((e) => !isGroupItem('findings', e)).map((e) => toothOptionLine('findings', t.fdi, e, lang, say)),
      plan: plan.map((e) => toothOptionLine('plan', t.fdi, e, lang, say)),
      steps,
      photos,
    });
  }

  const groups: PageGroup[] = [];
  for (const id of GROUP_IDS) {
    const steps: PageTooth['steps'] = [];
    const journeySteps: Array<{ status: PageStepStatus }> = [];
    const photos: PagePhoto[] = [];
    const seen = new Set<string>();
    for (const stage of view.stages) {
      if (stage.state === 'empty') continue;
      for (const step of stage.steps) {
        const key = `s:${stage.id}|${step.key}`;
        const shown = pageSteps.get(key);
        if (!shown || stepGroup.get(key) !== id) continue;
        steps.push({ key, text: shown.text, status: shown.status });
        journeySteps.push({ status: shown.status });
        for (const x of step.photos) {
          if (!chosen.has(x.id) || seen.has(x.id)) continue;
          seen.add(x.id);
          photos.push({ id: x.id, role: x.role === 'during' ? 'other' : x.role });
        }
      }
    }
    const entries = (side: 'findings' | 'plan') => [...itemGroup[side]].filter(([, g]) => g === id).map(([k]) => itemEntry[side].get(k)!);
    const planEntries = entries('plan');
    // A group that nothing is planned or stepped for says nothing about what happens to it (as a tooth with only a finding).
    if (!steps.length && !planEntries.length) continue;
    const state = toothState(journeySteps, planEntries.length);
    groups.push({
      id,
      name: groupName(id, lang, say),
      state: state === 'none' ? 'planned' : state,
      found: entries('findings').map((e) => groupOptionLine('findings', id, e, lang, say)),
      plan: planEntries.map((e) => groupOptionLine('plan', id, e, lang, say)),
      steps,
      photos,
    });
  }
  // A tooth that has something of its own and is also part of a group says so.
  const partOf = new Map(groups.map((g) => [g.id, new Set(groupTeeth(groupOfId(g.id), dentition))] as const));
  // The diagnosis photos the dentist ticked go under "What we found" of the panel they belong to; those with no panel are the general section's.
  const placed = placeInPanels(refs, items, groups, dentition);
  const listed = placed.items.map((t) => {
    const also = placed.groups.filter((g) => partOf.get(g.id)!.has(t.fdi)).map((g) => g.id);
    return also.length ? { ...t, groups: also } : t;
  });
  const teeth: PageTeeth | undefined = listed.length || placed.groups.length ? { system: tj.system, dentition, items: listed, ...(placed.groups.length ? { groups: placed.groups } : {}) } : undefined;
  return { teeth, sheets: teeth ? placed.sheets : new Map() };
}

export function patientPageContent(c: CaseRecord, sp: Specialty, wording: PageWording | null, opts: ContentOptions): PageContent {
  const { lang, say } = opts;
  const words = opts.words ?? buildAppWords(c, treeFor(c));
  const known = new Set(opts.photos.map((p) => p.id));
  const chosen = new Set(opts.photoIds.filter((id) => known.has(id)));
  // A link to a photo that is gone is skipped; the pictures put on steps are printed under their step, only when ticked.
  const view = deriveJourney(c, sp, { untitled: (n) => (lang === 'ar' ? `المرحلة ${n}` : `Stage ${n}`), photoIds: known });

  // What we found: the chips of the problem list, in the order of the columns, each once.
  const chipLines: PageLine[] = [];
  const seenFound = new Set<string>();
  sp.problem.forEach((col, i) => {
    for (const text of tagsOf(c.problem?.[slotKey(col, i)])) {
      const key = `f:${chipOf(text)}`;
      if (seenFound.has(key)) continue;
      seenFound.add(key);
      chipLines.push(lineOf(key, text, c.specialty, lang, wording, say, words));
    }
  });

  // The journey: what is done, what is now (the first planned step of the current stage) and what is next. A skipped step is simply not shown,
  // and no date of any past step is carried (the content has no field for one).
  const stages: PageStage[] = [];
  const stepFor = stepForOf(c, sp, view, lang, wording, say, words);
  for (const s of view.stages) {
    if (s.state === 'empty') continue;
    const when = stepWhen(s);
    const steps: PageStep[] = [];
    for (const [i, st] of s.steps.entries()) {
      const status: PageStepStatus | null = when[i]!;
      if (!status) continue;
      // A step is looked up in the wording of the specialty of ITS stage (an endodontic stage added to a periodontal case).
      const shown: PagePhoto[] = st.photos.filter((x) => chosen.has(x.id)).map((x) => ({ id: x.id, role: x.role === 'during' ? ('other' as const) : x.role }));
      const about = stepFor.get(`${s.id}|${st.key}`);
      steps.push({ ...lineOf(`s:${s.id}|${st.key}`, st.text, s.specialty, lang, wording, say, words), status, ...(shown.length ? { photos: shown } : {}), ...(about?.all ? { forAll: true as const } : about?.for ? { for: about.for } : {}) });
    }
    if (!steps.length) continue;
    stages.push({ id: s.id, title: stageTitle(c, s, stages.length + 1, lang, wording, say, opts.specialtyName), owner: opts.showSpecialists ? s.owner : null, state: s.state, steps });
  }
  // PROTOTYPE (flat steps): a case the dentist never grouped is ONE list of steps for the patient too (no "Initial / In progress" headings, no "stage finished" news)
  if (readProtoCalm() && !isGrouped(view) && stages.length > 0) {
    const steps = stages.flatMap((s) => s.steps);
    const state: PageStage['state'] = steps.every((x) => x.status === 'done') ? 'done' : 'current';
    stages.splice(0, stages.length, { id: stages[0]!.id, title: stages[0]!.title, owner: null, state, steps, flat: true });
  }

  // The diagnosis photos the dentist ticked (linked to a point of the diagnosis): each is under THE LINE of its point, and also in the sheet of its tooth or group when that has one.
  const refs = findingRefs(c, sp, treeFor(c), chosen);
  const placed = opts.teeth === false ? { teeth: undefined, sheets: new Map<FindingRef, string>() } : teethOf(c, view, stages, lang, say, chosen, refs);
  const teeth = placed.teeth;
  const pair = pairOf(c, sp, opts.photos);
  const roleOf = (id: string): PagePhoto['role'] => (id === pair.before ? 'before' : id === pair.after ? 'after' : 'other');
  const byLine = new Map(photosByLine(refs, placed.sheets, lang).map((g) => [g.key, g] as const));
  // A point with a ticked photo but no line (a key finding with no problem chip, a tooth-chart finding the problem list does not write) gets its line, after the chips, in the order of the diagnosis.
  // Its words are worked out from the charts NOW, so they are read the way the app's own findings are read (`sayDerived`), and shown in the page language.
  const derivedWords: AppWords = { ...words, say: words.sayDerived };
  const found: PageLine[] = [...chipLines];
  for (const g of byLine.values()) if (!found.some((l) => l.key === g.key)) found.push(lineOf(g.key, g.text, c.specialty, lang, wording, say, derivedWords));
  const everyLine: FoundLine[] = found.map((l) => (byLine.has(l.key) ? { ...l, photos: byLine.get(l.key)!.photos.map((p) => ({ ...p, role: roleOf(p.id) })) } : l));
  // A finding is not a problem: it goes to "Also noted". The kind is the dentist's flip, else the app's guess (see cycle/pointKind.ts); a line no point stands behind stays a problem.
  const kindOfLine = new Map<string, PointKind>();
  for (const p of diagnosisPoints(c, sp, treeFor(c))) {
    const key = `f:${chipOf(p.text)}`;
    if (p.kind === 'problem' || !kindOfLine.has(key)) kindOfLine.set(key, p.kind);
  }
  const foundLines = everyLine.filter((l) => kindOfLine.get(l.key) !== 'finding');
  const notedLines = everyLine.filter((l) => kindOfLine.get(l.key) === 'finding');
  // The team, with each stage titled as the patient reads it (the page's own words, the dentist's edit included). Only on request, and only with a colleague.
  const team = opts.showTeam && opts.roster?.length ? teamCredit(opts.roster, stages.map((s) => ({ id: s.id, title: s.title.text })), lang) : [];

  const all = stages.flatMap((s) => s.steps);
  const done = all.filter((x) => x.status === 'done').length;
  const total = all.length;
  const today = opts.today ?? toDateInput(Date.now());
  const visitDay = visitDate(view.nextVisit);
  const visit = visitDay && visitDay >= today ? formatVisit(visitDay, lang) : null;

  // The general group holds the ticked photos that are shown nowhere else, in the order the dentist set: a photo linked to a problem is under that problem's line and a photo of a step is under
  // its step, so nothing is shown twice in the section. (`everyPhotoAtTop`, picture B: every ticked photo, the linked ones again; the same picture again is only another `<use>`, no extra bytes.)
  const elsewhere = new Set([...foundLines.flatMap((l) => (l.photos ?? []).map((p) => p.id)), ...notedLines.flatMap((l) => (l.photos ?? []).map((p) => p.id)), ...stages.flatMap((s) => s.steps.flatMap((x) => (x.photos ?? []).map((p) => p.id)))]);
  const photos: PagePhoto[] = [...new Set(opts.photoIds)]
    .filter((id) => known.has(id) && (opts.everyPhotoAtTop || !elsewhere.has(id)))
    .map((id) => ({ id, role: roleOf(id) }));

  const doctor = formatDoctor(c.doctor || opts.doctor || '', lang);
  // The facts that bring the patient back: only when the dentist's "Patient reminders" are on. A before and an after picture count when both are on the page.
  const havePair = [...photos, ...foundLines.flatMap((l) => l.photos ?? []), ...notedLines.flatMap((l) => l.photos ?? [])];
  const nowStep = stages.flatMap((s) => s.steps.map((x) => ({ s, x }))).find((e) => e.x.status === 'now');
  const retention = opts.retention
    ? buildFacts({
        c,
        view,
        prefs: opts.retention.prefs,
        pro: opts.retention.pro === true,
        engine: opts.retention.engine !== false,
        clinic: opts.clinic.trim(),
        today,
        pair: havePair.some((p) => p.role === 'before') && havePair.some((p) => p.role === 'after'),
        todayLines: {
          lang,
          lines: nowStep ? nowStep.s.steps.filter((x) => x.status !== 'done').map((x) => x.text) : [],
          nowChip: nowStep ? (nowStep.x.key.split('|')[1] ?? nowStep.x.key) : null,
          nowText: nowStep ? nowStep.x.text : null,
        },
      })
    : null;
  return {
    v: 1,
    lang,
    clinic: { name: opts.clinic.trim(), doctor, logo: opts.logo },
    firstName: opts.showName ? firstNameOf(c.patient?.name ?? '') : null,
    photos,
    found: foundLines,
    ...(notedLines.length ? { alsoNoted: notedLines } : {}),
    stages,
    ...(teeth ? { teeth } : {}),
    ...(hasColleague(team) ? { team } : {}),
    progress: { done, total, percent: total ? Math.round((done / total) * 100) : 0 },
    milestone: milestoneOf(done, total),
    nextVisit: visit,
    whatsapp: opts.whatsapp && /\d/.test(opts.whatsapp) ? opts.whatsapp : null,
    madeWith: opts.madeWith,
    ...(retention ? { retention } : {}),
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
  const words = rest.words ?? buildAppWords(c, treeFor(c));
  const en = patientPageContent(c, sp, wording, { ...rest, words, lang: 'en', say: say.en });
  const ar = patientPageContent(c, sp, wording, { ...rest, words, lang: 'ar', say: say.ar });
  // The retention facts are one thing for both copies of the page; each language only added what the visit's lines say in its own words.
  const retention = mergeFacts(en.retention, ar.retention);
  return retention ? { en: { ...en, retention }, ar: { ...ar, retention } } : { en, ar };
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
  id: 'found' | 'alsoNoted' | 'teeth' | 'journey';
  lines: PageLine[];
}

export function previewLines(content: PageContent): PreviewGroup[] {
  const journey: PageLine[] = content.stages.flatMap((s) => [s.title, ...s.steps]);
  const groups: PreviewGroup[] = [
    { id: 'found', lines: content.found },
    { id: 'alsoNoted', lines: content.alsoNoted ?? [] },
    { id: 'teeth', lines: [...(content.teeth?.groups ?? []).flatMap((g) => [g.name, ...g.found, ...g.plan]), ...(content.teeth?.items ?? []).flatMap((t) => [...t.found, ...t.plan])] },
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

/**
 * The counts a page can say ("3 of 5 teeth done", "2 steps left"), worked out from the content (so they are not stored and not in the hash). No teeth section = zeros.
 * `teeth` counts what the chips of the section are: a tooth with something of its own is one, and a GROUP of teeth is one too (never the number of teeth in it).
 */
export { teethSummary } from './teethSummary';
;

/** The diagnosis photos of every place of the page that holds some: under the lines of "What we found", in each tooth's sheet and in each group's sheet. */
export function findingPhotosOf(content: PageContent): PagePhoto[] {
  return [...content.found.flatMap((l) => l.photos ?? []), ...(content.alsoNoted ?? []).flatMap((l) => l.photos ?? []), ...(content.teeth?.items ?? []).flatMap((t) => t.foundPhotos ?? []), ...(content.teeth?.groups ?? []).flatMap((g) => g.foundPhotos ?? [])];
}

/** The ids of the diagnosis photos the page shows (each once). */
export const findingPhotoIds = (content: PageContent): string[] => [...new Set(findingPhotosOf(content).map((p) => p.id))];

/** Every photo the page shows, the first block's, the ones under steps and the diagnosis photos of "What we found", each once, in reading order. */
export function pagePhotoIds(content: PageContent): string[] {
  return [...new Set([...content.photos.map((p) => p.id), ...content.stages.flatMap((s) => s.steps.flatMap((x) => (x.photos ?? []).map((p) => p.id))), ...findingPhotosOf(content).map((p) => p.id)])];
}

/** The same content with only the photos in `keep` (the others are left out of the first block, of every step, of every line and of every sheet's "What we found"). */
export function withPhotos(content: PageContent, keep: ReadonlySet<string>): PageContent {
  const kept = <T extends { id: string }>(list: readonly T[]): T[] => list.filter((p) => keep.has(p.id));
  /** A place's diagnosis photos without those left out; the field is removed when none is left (an untouched place stays as it was). */
  const found = <T extends { foundPhotos?: PageFindingPhoto[] }>(x: T): T => {
    if (!x.foundPhotos) return x;
    const { foundPhotos: _drop, ...rest } = x;
    void _drop;
    const left = kept(x.foundPhotos);
    return (left.length ? { ...rest, foundPhotos: left } : rest) as T;
  };
  /** A line without the photos left out; its field is removed when none is left. */
  const line = (l: FoundLine): FoundLine => {
    if (!l.photos) return l;
    const { photos: _drop, ...rest } = l;
    void _drop;
    const left = kept(l.photos);
    return left.length ? { ...rest, photos: left } : rest;
  };
  return {
    ...content,
    photos: kept(content.photos),
    found: content.found.map(line),
    ...(content.alsoNoted ? { alsoNoted: content.alsoNoted.map(line) } : {}),
    ...(content.teeth
      ? {
          teeth: {
            ...content.teeth,
            items: content.teeth.items.map((t) => found({ ...t, photos: kept(t.photos) })),
            ...(content.teeth.groups ? { groups: content.teeth.groups.map((g) => found({ ...g, photos: kept(g.photos) })) } : {}),
          },
        }
      : {}),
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

/** The keys of the lines about teeth and groups of teeth (the ones whose wording is addressed `tooth:…` and `group:…`) that a content holds. */
function toothLineKeys(content: PageContent): Set<string> {
  const keys = new Set<string>();
  for (const t of content.teeth?.items ?? []) for (const l of [...t.found, ...t.plan]) keys.add(l.key);
  for (const g of content.teeth?.groups ?? []) for (const l of [g.name, ...g.found, ...g.plan]) keys.add(l.key);
  return keys;
}

/**
 * The dentist's wording without the lines about teeth that the page no longer has: the words of a tooth that is no longer listed (it became part of a group,
 * or its treatment was taken off) or of a group that has no treatment now. Pass a content built WITH the teeth section, whatever the dentist chose for
 * showing it. Wording that is not about a tooth or a group (a step, a finding) is never touched.
 */
export function withoutOrphanToothSay(say: PageSay, content: BilingualContent): PageSay {
  const keep = (lang: PageLang) => {
    const live = toothLineKeys(content[lang]);
    return Object.fromEntries(Object.entries(say[lang]).filter(([k]) => !/^(?:tooth|group):/.test(k) || live.has(k)));
  };
  return { en: keep('en'), ar: keep('ar') };
}

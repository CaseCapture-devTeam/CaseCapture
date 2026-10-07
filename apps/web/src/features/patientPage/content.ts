import { wordingKey } from '@casecapture/shared';
import type { CaseRecord, Tag } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { deriveJourney, fromDateInput, toDateInput, type StageView } from '@/features/cases/journey';
import { slotKey } from '@/features/templates/identity';
import { presetAr } from '@/features/export/labels';
import { currentChipText } from '@/lib/chipAlias';
import { formatDoctor } from '@/lib/text';
import { pairOf, type PhotoMeta } from './photos';
import { sha256Hex } from './sha256';
import { chipTwin, labelTwin, type PageWording } from './wording';

/**
 * What the patient page SAYS, as plain data: no HTML, no picture bytes, no clock of its own. `patientPageContent` works it out from the case;
 * `template.ts` turns it into the page; `hashOfContent` tells whether anything the patient would read has changed since the last upload.
 *
 * THE WORDS OF A LINE, in this order: the dentist's own wording for that line (`say[key]`), else the plain-language twin of the chip, else the chip
 * exactly as typed. LINE KEYS (how `say` is addressed; a chip's text goes through `currentChipText` + `wordingKey` first, so it is lower-case):
 *   found        `f:<chip>`                    a chip of the problem list
 *   plan group   `pg:<row label>`              the title of a plan row ("Appliance")
 *   plan value   `p:<row label>|<chip>`        one value of a plan row
 *   stage title  `t:<stage id>`                `p:<slot>` of a phase, `x:<id>` of an added stage
 *   step         `s:<stage id>|<chip>`         one step of a stage (the same chip in two stages is two lines)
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

export interface PagePlanGroup {
  key: string;
  title: PageLine;
  lines: PageLine[];
}

export interface PagePhoto {
  id: string;
  role: 'before' | 'after' | 'other';
}

export type PageStepStatus = 'done' | 'now' | 'next';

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
  plan: PagePlanGroup[];
  stages: PageStage[];
  progress: { done: number; total: number; percent: number };
  milestone: Milestone | null;
  /** The next visit written in the page language ("Tuesday 14 October 2026"), or null. */
  nextVisit: string | null;
  /** The clinic's WhatsApp number (digits, optional +), or null: the "I have a question" button needs it. */
  whatsapp: string | null;
  madeWith: boolean;
}

export interface ContentOptions {
  lang: PageLang;
  photoIds: readonly string[];
  showName: boolean;
  /** The dentist's own wording, by line key. */
  say: Readonly<Record<string, string>>;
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

/** The dentist's own words for a line, or '' when there are none. */
const ownOf = (key: string, say: Readonly<Record<string, string>>): string => (Object.hasOwn(say, key) ? cleanSay(say[key]) : '');

/** One line: the override, else the plain twin, else the typed text. `specialtyId` is the specialty the chip belongs to (an added stage's steps belong to ITS specialty). */
function lineOf(key: string, typed: string, specialtyId: string, lang: PageLang, wording: PageWording | null, say: Readonly<Record<string, string>>): PageLine {
  const twin = chipTwin(wording, specialtyId, currentChipText(typed), lang);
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
 * A title that is not a chip (a plan row's label, a stage name): the dentist's own words, else the plain twin of the label, else the label as typed
 * (in Arabic when the app knows the name). `standIn` is what an ARABIC page shows when the label has no twin and is still in English letters (a label
 * of the dentist's own template): a neutral stand-in, null for "no title at all", or false to keep it as typed (words the dentist wrote for this very page). `lookUpTwin` false = the dentist's own typed name: no plain twin and no known-name translation either. An English page, and a label typed in Arabic, show it as typed.
 */
function titleOf(key: string, typed: string, kind: 'stage' | 'planRow', specialtyId: string, lang: PageLang, wording: PageWording | null, say: Readonly<Record<string, string>>, standIn: string | null | false, lookUpTwin = true): PageLine {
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

  // The plan: the values of each row, grouped under the row's label.
  const plan: PagePlanGroup[] = [];
  const seenGroups = new Set<string>();
  for (const row of c.plan ?? []) {
    const values = (row.values ?? []).filter((v) => typeof v === 'string' && v.trim());
    if (!values.length || !row.label?.trim()) continue;
    const gkey = `pg:${norm(row.label)}`;
    if (seenGroups.has(gkey)) continue;
    seenGroups.add(gkey);
    const seen = new Set<string>();
    const lines: PageLine[] = [];
    for (const v of values) {
      const key = `p:${norm(row.label)}|${chipOf(v)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(lineOf(key, v.trim(), c.specialty, lang, wording, say));
    }
    // A title that an Arabic reader cannot read and that has no twin is left out: the lines stand alone.
    plan.push({ key: gkey, title: titleOf(gkey, row.label.trim(), 'planRow', c.specialty, lang, wording, say, null), lines });
  }

  // The journey: what is done, what is now (the first planned step of the current stage) and what is next. A skipped step is simply not shown,
  // and no date of any past step is carried (the content has no field for one).
  const stages: PageStage[] = [];
  const onSteps = new Set<string>();
  for (const s of view.stages) {
    if (s.state === 'empty') continue;
    let nowGiven = false;
    const steps: PageStep[] = [];
    for (const st of s.steps) {
      if (st.status === 'skipped') continue;
      let status: PageStepStatus = 'done';
      if (st.status === 'planned') {
        status = s.state === 'current' && !nowGiven ? 'now' : 'next';
        if (status === 'now') nowGiven = true;
      }
      // A step is looked up in the wording of the specialty of ITS stage (an endodontic stage added to a periodontal case).
      const shown: PagePhoto[] = st.photos.filter((x) => chosen.has(x.id)).map((x) => ({ id: x.id, role: x.role === 'during' ? ('other' as const) : x.role }));
      shown.forEach((x) => onSteps.add(x.id));
      steps.push({ ...lineOf(`s:${s.id}|${st.key}`, st.text, s.specialty, lang, wording, say), status, ...(shown.length ? { photos: shown } : {}) });
    }
    if (!steps.length) continue;
    stages.push({ id: s.id, title: stageTitle(c, s, stages.length + 1, lang, wording, say, opts.specialtyName), owner: s.owner, state: s.state, steps });
  }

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
    plan,
    stages,
    progress: { done, total, percent: total ? Math.round((done / total) * 100) : 0 },
    milestone: milestoneOf(done, total),
    nextVisit: visit,
    whatsapp: opts.whatsapp && /\d/.test(opts.whatsapp) ? opts.whatsapp : null,
    madeWith: opts.madeWith,
  };
}

/**
 * The fingerprint of what the patient would read now: the content with the logo cut down to its size (a picture is not worth hashing, and a changed
 * logo still changes the size). Two builds of an unchanged case give the same hash, on any device; a tapped step, a new line or a new date changes it.
 * It holds no time of its own, which is why "nothing changed" can be told.
 */
export function hashOfContent(content: PageContent): string {
  return sha256Hex(JSON.stringify({ ...content, clinic: { ...content.clinic, logo: content.clinic.logo ? content.clinic.logo.length : 0 } }));
}

/** Every line of the page that the dentist can reword, in reading order (the dialog's "What the patient will read"). */
export interface PreviewGroup {
  id: 'found' | 'plan' | 'journey';
  lines: PageLine[];
}

export function previewLines(content: PageContent): PreviewGroup[] {
  const journey: PageLine[] = content.stages.flatMap((s) => [s.title, ...s.steps]);
  const groups: PreviewGroup[] = [
    { id: 'found', lines: content.found },
    { id: 'plan', lines: content.plan.flatMap((g) => [g.title, ...g.lines]) },
    { id: 'journey', lines: journey },
  ];
  return groups.filter((g) => g.lines.length > 0);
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

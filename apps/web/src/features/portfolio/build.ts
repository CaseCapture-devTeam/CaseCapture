import { userTimeZone } from '@/lib/dates';
import { editedOf } from '@/domain/edited';
import { isRealTime, localMonth } from '@casecapture/shared';
import { PORTFOLIO_MAX_PICTURES, PORTFOLIO_TITLE_MAX, portfolioCaseBodySchema, type PortfolioCaseBody, type PortfolioLine } from '@casecapture/shared';
import type { CaseRecord, Patient } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { contentFor } from '@/features/patientPage/build';
import { NO_SAY, type PageContent, type PageLine } from '@/features/patientPage/content';
import type { PageWording } from '@/features/patientPage/wording';
import { deriveJourney } from '@/features/cases/journey';

/**
 * WHAT A PUBLIC CASE SENDS: an ALLOW-LIST, built here and nowhere else. The body names its fields one by one (a title, the specialty, month and year, the plain-words
 * lines and the chosen pictures), so a field added to `CaseRecord` tomorrow can never travel by accident. Never read from the case: the patient (name, age, date of birth,
 * file number, phone, complaint), the notes, the doctor's text, the anonymous case id (only the sync id, a random UUID, tells the server "this case is already on the page").
 * The words come from the patient page's plain-language tables (the same ones the share link uses); a line the dentist typed himself is OFF until he switches it on, and a
 * line or title that contains the patient's name, phone or file number cannot be sent at all.
 */

const BRAND_NONE = { clinic: '', doctor: '', logo: null, whatsapp: null, madeWith: false } as const;
const MAX_LINES = 10;

/** One line the public will read, in both languages, as the device worded it. */
export interface DraftLine {
  /** Where it came from: the tables ('plain'), the dentist's own words ('typed'). Typed lines start OFF. */
  typed: boolean;
  en: string;
  ar: string;
  /** The dentist keeps this line on the public page. */
  on: boolean;
  /** The line contains the patient's name, phone or file number: it cannot be sent. */
  blocked: boolean;
}

export interface PortfolioDraft {
  /** The anonymous sync id of the case. */
  caseRef: string;
  title: string;
  specialty: string;
  /** `YYYY-MM`. */
  month: string;
  plan: DraftLine[];
  done: DraftLine[];
  /** The pictures chosen, before first and after second, then up to two others (ids of this case's photos). */
  pictureIds: string[];
}

// ---------------------------------------------------------------- the patient's identity must never travel

const LATIN = /^[\p{Script=Latin}\p{N}]+$/u;

const ASCII_DIGITS = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

/** Words of the patient's name (3 letters or more), lower case. */
function nameWords(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3);
}

/**
 * The digit strings that stand for the patient: the whole phone and file number (and the phone without its country code or leading zero), and the four-digit parts of the date
 * of birth (the year). A text that contains one of them says the patient.
 */
function numberRuns(p: Pick<Patient, 'phone' | 'fileNo' | 'dob' | 'age'>): string[] {
  const whole = [p.phone, p.fileNo].map((v) => ASCII_DIGITS(v ?? '').replace(/\D/g, '')).filter((d) => d.length >= 4);
  const national = whole.map((d) => d.replace(/^(?:20|0+)/, '')).filter((d) => d.length >= 4);
  const years = ASCII_DIGITS(p.dob ?? '').split(/\D+/).filter((d) => d.length === 4);
  return [...whole, ...national, ...years];
}

/** True when `text` says the patient's name (a whole word in Latin, anywhere inside in Arabic), phone, file number or date of birth. */
export function leaksPatient(text: string, patient: Pick<Patient, 'name' | 'phone' | 'fileNo' | 'dob' | 'age'>): boolean {
  const lower = text.toLowerCase();
  for (const w of nameWords(patient.name ?? '')) {
    if (LATIN.test(w)) {
      if (new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(lower)) return true;
    } else if (lower.includes(w)) return true;
  }
  const digits = ASCII_DIGITS(text);
  return numberRuns(patient).some((run) => digits.includes(run));
}

// ---------------------------------------------------------------- the draft

/** The month a moment falls in on the DENTIST'S calendar (their time zone, summer time included): a case finished at 00:30 on 1 November is a November case, not an October one. */
const monthOf = (ms: number): string => localMonth(isRealTime(ms) ? ms : Date.now(), userTimeZone());

/** The month of the case: when its last step was done, else when it was last exported, else when it was last changed. Never a day. */
export function caseMonth(c: CaseRecord, sp: Specialty): string {
  const view = deriveJourney(c, sp);
  let at = 0;
  for (const s of view.stages) for (const x of s.steps) if (isRealTime(x.doneAt) && x.doneAt > at) at = x.doneAt;
  // ("Last changed" is the dentist's own last edit: a page the app brought up to date later must not move a finished case to another month.)
  return monthOf(at || c.exportedAt || editedOf(c) || Date.now());
}

/** "Crown: 16" is a step made from the plan; the treatment is what comes before the teeth. */
const treatmentOf = (text: string): string => text.replace(/\s*:\s+[0-9A-Za-z]{1,3}(?:\s*,\s*[0-9A-Za-z]{1,3})*(?:\s+\(\d+\))?$/u, '').trim();

/** A short title suggested from the treatments in plain words ("Crown and whitening"). The dentist edits it. */
export function suggestTitle(done: readonly DraftLine[], fallback: string): string {
  const heads: string[] = [];
  for (const l of done) {
    const h = treatmentOf(l.en);
    if (h && !l.blocked && !heads.some((x) => x.toLowerCase() === h.toLowerCase())) heads.push(h);
    if (heads.length === 2) break;
  }
  const raw = heads.length === 0 ? fallback : heads.length === 1 ? heads[0]! : `${heads[0]} and ${heads[1]!.charAt(0).toLowerCase()}${heads[1]!.slice(1)}`;
  return raw.slice(0, PORTFOLIO_TITLE_MAX);
}

function linesOf(en: readonly PageLine[], ar: readonly PageLine[], patient: Patient): DraftLine[] {
  const out: DraftLine[] = [];
  const seen = new Set<string>();
  en.forEach((e, i) => {
    const a = ar.length === en.length ? ar[i]! : e;
    const typed = e.source === 'typed' || a.source === 'typed';
    const key = `${e.text.toLowerCase()}|${a.text.toLowerCase()}`;
    if (!e.text.trim() || seen.has(key)) return;
    seen.add(key);
    const blocked = leaksPatient(e.text, patient) || leaksPatient(a.text, patient);
    out.push({ typed, en: e.text.trim().slice(0, 220), ar: a.text.trim().slice(0, 220), blocked, on: !typed && !blocked });
  });
  return out.slice(0, MAX_LINES);
}

/** The plan in plain words (the stages of the journey) and what was done (its steps), from the patient page's own content. Needs the wording tables of the case. */
export function draftOf(c: CaseRecord, sp: Specialty, wording: PageWording | null, photos: Parameters<typeof contentFor>[4], ids: { caseRef: string; before: string; after: string }, now = Date.now()): PortfolioDraft {
  const both = contentFor(c, sp, wording, { photoIds: [], showName: false, say: NO_SAY, teeth: false }, photos, BRAND_NONE);
  const stagesOf = (p: PageContent) => p.stages.filter((s) => s.steps.length > 0);
  const en = stagesOf(both.en);
  const ar = stagesOf(both.ar);
  const aligned = en.length === ar.length;
  const plan = linesOf(en.map((s) => s.title), aligned ? ar.map((s) => s.title) : [], c.patient);
  const done = linesOf(
    en.flatMap((s) => s.steps.filter((x) => x.status === 'done')),
    aligned ? ar.flatMap((s) => s.steps.filter((x) => x.status === 'done')) : [],
    c.patient,
  );
  const month = c.updatedAt ? caseMonth(c, sp) : monthOf(now);
  // The dentist's own name for this kind of case ("Smile makeover") when there is one; else the treatments in plain words; else the specialty.
  let title = c.casetype.trim() ? c.casetype.trim().slice(0, PORTFOLIO_TITLE_MAX) : suggestTitle(done, sp.name);
  if (leaksPatient(title, c.patient)) title = sp.name.slice(0, PORTFOLIO_TITLE_MAX);
  return { caseRef: ids.caseRef, title, specialty: c.specialty, month, plan, done, pictureIds: [ids.before, ids.after] };
}

/** Why a title cannot be used, or null: too short, too long, or it says the patient. */
export function titleProblem(title: string, patient: Patient): 'short' | 'long' | 'patient' | null {
  const t = title.trim();
  if (t.length < 2) return 'short';
  if (t.length > PORTFOLIO_TITLE_MAX) return 'long';
  return leaksPatient(t, patient) ? 'patient' : null;
}

const lineOut = (l: DraftLine): PortfolioLine => ({ ...(l.en ? { en: l.en } : {}), ...(l.ar ? { ar: l.ar } : {}) });

/**
 * THE ALLOW-LIST. Everything that goes to the server for one case is made here from the draft the dentist reviewed: the case's sync id, the title, the specialty, month and
 * year, the lines that are ON (and not blocked), the roles of the pictures and the consent. Throws when the dentist's title or lines would say the patient, or when the
 * result is not what the server accepts (the schema is the same one the server checks).
 */
export function caseBodyOf(draft: PortfolioDraft, roles: readonly ('before' | 'after' | 'other')[], patient: Patient, consent: boolean): PortfolioCaseBody {
  // Nothing is built without the tick: the consent is the dentist's, per case.
  if (!consent) throw new Error('portfolio_consent_required');
  if (titleProblem(draft.title, patient) === 'patient') throw new Error('portfolio_title_names_patient');
  const keep = (lines: readonly DraftLine[]) => lines.filter((l) => l.on && !l.blocked && !leaksPatient(l.en, patient) && !leaksPatient(l.ar, patient)).map(lineOut);
  return portfolioCaseBodySchema.parse({
    caseRef: draft.caseRef,
    title: draft.title.trim(),
    specialty: draft.specialty,
    month: draft.month,
    highlights: { plan: keep(draft.plan), done: keep(draft.done) },
    consent: true as const,
    pictures: roles.slice(0, PORTFOLIO_MAX_PICTURES).map((role) => ({ role })),
  });
}

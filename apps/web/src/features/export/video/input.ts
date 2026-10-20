import { userTimeZone } from '@/lib/dates';
import { isRealTime, localDay } from '@casecapture/shared';
import { cleanWhatsAppNumber } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { photoCategoriesFor, type Specialty } from '@/features/specialties/catalog';
import { NO_SAY, type FoundLine, type PageLine } from '@/features/patientPage/content';
import { contentFor } from '@/features/patientPage/build';
import type { PageWording } from '@/features/patientPage/wording';
import type { PhotoMeta } from '@/features/patientPage/photos';
import { deriveJourney, type StepPhotoRef } from '@/features/cases/journey';
import { leaksPatient } from '@/features/portfolio/build';
import { formatDoctor } from '@/lib/text';
import { ensureContrast, mix } from '@/features/export/looks/color';
import type { BrandPalette } from '@/features/export/looks/brandPalette';
import type { MadeWith } from '@/features/export/madeWith';
import { videoReadiness } from './readiness';
import { clip } from './storyboard';
import { templateFor } from './templates';
import { toothStoriesOf } from './toothStories';
import type { PicKind, StoryChapter, StoryFinding, StoryInput, StoryPic } from './types';

/**
 * THE ONE PLACE the film's words and pictures are taken from a case. It names every field it reads; a field that is not named here cannot reach a frame. Never read:
 * the patient (name, age, date of birth, file number, phone, complaint), the notes, the doctor's free text, the case id. The words come from the patient page's
 * plain-language tables (the same ones the share link and the public portfolio use), and where a line has no plain twin the dentist's own typed words are used as he
 * typed them. EVERY line, title and type goes through `leaksPatient` first: one that says the patient's name, phone, file number or date of birth is never used (a step that
 * would have to say it is left out of the film).
 */

/** The clinic as the film shows it (the dentist's settings; a plan without branding passes empty strings and no logo). */
export interface VideoBrand {
  clinic: string;
  doctor: string;
  /** The clinic's own WhatsApp number as typed in Settings (cleaned here), or ''. */
  whatsapp: string;
  hasLogo: boolean;
  palette: BrandPalette | null;
}

const BRAND_NONE = { clinic: '', doctor: '', logo: null, whatsapp: null, madeWith: false } as const;

/** "29 Aug" in the film's language, from a moment (day and month; the year only when `withYear`). Latin digits in both languages. */
export function dayMonth(ms: number, lang: 'en' | 'ar', withYear = false): string {
  if (!isRealTime(ms)) return '';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { ...(withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }), timeZone: userTimeZone() }).format(new Date(ms));
}

function brandColors(p: BrandPalette | null): StoryInput['clinic']['colors'] {
  if (!p) return null;
  const accent = ensureContrast(p.primary.replace('#', ''), 'FFFFFF', 4.5);
  return { accent: `#${accent}`, deep: `#${mix(accent, '000000', 0.5)}` };
}

/** A photo as the film knows it: the record's id, its category and order, and (when known) its size in pixels. */
export type VideoPhotoMeta = PhotoMeta & { w?: number; h?: number; /** When the picture was added to the case (ms). */ createdAt?: number };

export interface StoryInputOptions {
  lang: 'en' | 'ar';
  brand: VideoBrand;
  /** The plain-words tables of the case (`loadPageWording`). */
  wording: PageWording | null;
  madeWith: MadeWith | null;
  sample: boolean;
  sampleMark: string;
  /** The names the app uses for a specialty in both languages. */
  specialtyName: (id: string) => { en: string; ar: string } | null;
  /** Photos the film may draw: their records (ids, categories, order, size); the pixels are never read here. */
  photos: readonly VideoPhotoMeta[];
}

/** How a photo category is told to the film. */
function picKind(kind: string): PicKind | null {
  switch (kind) {
    case 'face':
    case 'profile':
      return 'face';
    case 'intra':
      return 'intra';
    case 'opg':
    case 'ceph':
    case 'rad':
      return 'xray';
    case 'unused':
      return null;
    default:
      return 'other';
  }
}

/** An X-ray taken after the treatment (a post-op film, a final scan), told by the id of its category. */
const AFTER_CATEGORY = /^(post|final|after|result)/i;

const ROLE_RANK: Record<StepPhotoRef['role'], number> = { during: 0, after: 1, before: 2 };
/** The most general pictures and X-rays the input carries; a film shows as many as its length lets it. */
const MAX_RECORDS = 60;
const MAX_XRAYS = 12;

/** The allow-listed input of the film for a case. The case needs a before and an after photo (`videoReadiness`), or this throws `video_missing_*`. */
export function storyInputOf(c: CaseRecord, sp: Specialty, o: StoryInputOptions): StoryInput {
  const { lang } = o;
  const ready = videoReadiness(c, sp, o.photos);
  if (ready.missing) throw new Error(`video_missing_${ready.missing}`);
  const safe = (text: string): string => (text && !leaksPatient(text, c.patient) ? text.replace(/\s+/g, ' ').trim() : '');
  const tpl = templateFor(c.specialty);

  // ---- the pictures the film may show, with what each one is
  const cats = photoCategoriesFor(sp);
  const meta = new Map(o.photos.map((p) => [p.id, p]));
  const usable = new Set(ready.candidates);
  const pics: Record<string, StoryPic> = {};
  const catOf = new Map<string, string>();
  for (const id of ready.candidates) {
    const p = meta.get(id);
    if (!p) continue;
    const kind = picKind(cats.find((x) => x.id === p.category)?.kind ?? 'other') ?? 'other';
    pics[id] = { kind, w: Math.max(0, Math.round(p.w ?? 0)), h: Math.max(0, Math.round(p.h ?? 0)) };
    catOf.set(id, p.category);
  }
  const chosen = new Set([...ready.before, ...ready.after]);
  for (const id of chosen) if (!pics[id] && meta.get(id)) pics[id] = { kind: 'other', w: Math.max(0, Math.round(meta.get(id)!.w ?? 0)), h: Math.max(0, Math.round(meta.get(id)!.h ?? 0)) };

  // ---- the words: the patient page's content for this case, in this language, with the photos the film may show and nobody's name
  const both = contentFor(c, sp, o.wording, { photoIds: [...usable], showName: false, say: NO_SAY, teeth: false }, o.photos, BRAND_NONE);
  const page = both[lang];
  const wordsOf = (l: PageLine | FoundLine): { text: string; typed: boolean } => ({ text: safe(l.text), typed: l.source === 'typed' });

  const lines = [...page.found, ...(page.alsoNoted ?? [])];
  const used = new Set<string>();
  const findings: StoryFinding[] = [];
  for (const l of lines) {
    const w = wordsOf(l);
    if (!w.text) continue;
    const photoIds = (l.photos ?? []).map((p) => p.id).filter((id) => usable.has(id) && !chosen.has(id));
    for (const id of photoIds) used.add(id);
    findings.push({ text: w.text, typed: w.typed, photoIds: [...new Set(photoIds)].slice(0, 2) });
  }
  const problems = page.found.map(wordsOf).filter((w) => w.text).map((w) => w.text);
  const problem = problems.length === 0 ? '' : problems.length <= 2 ? problems.join('. ').replace(/\.\.+/g, '.') : problems[0]!;

  const stages = page.stages.filter((s) => s.steps.length > 0);
  const plan = stages
    .map((s) => {
      const title = wordsOf(s.title);
      const first = s.steps[0] ? wordsOf(s.steps[0]) : { text: '', typed: false };
      return { title: title.text, sub: first.text, typed: title.typed };
    })
    .filter((p) => p.title);

  // ---- the treatment: every stage with its done steps, their dates and their photos
  const view = deriveJourney(c, sp, { untitled: (n) => (lang === 'ar' ? `المرحلة ${n}` : `Stage ${n}`), photoIds: new Set(o.photos.map((p) => p.id)) });
  const stepLine = new Map<string, PageLine>();
  for (const s of page.stages) for (const st of s.steps) stepLine.set(st.key, st);
  const stageTitle = new Map(page.stages.map((s) => [s.id, s.title] as const));
  const created = new Map(o.photos.filter((p) => typeof p.createdAt === 'number' && p.createdAt > 0).map((p) => [p.id, p.createdAt!] as const));
  const stories = toothStoriesOf({
    c,
    sp,
    lang,
    safe,
    usable,
    view,
    stepWords: (stageId, stepKey) => {
      const line = stepLine.get(`s:${stageId}|${stepKey}`);
      return line ? wordsOf(line).text : '';
    },
    created: (id) => created.get(id),
    order: (id) => meta.get(id)?.order ?? 0,
    dateOf: (ms, withYear) => dayMonth(ms, lang, withYear),
  });
  const chapters: StoryChapter[] = [];
  const dated: number[] = [];
  for (const stage of view.stages) {
    const steps: StoryChapter['steps'] = [];
    for (const x of stage.steps) {
      if (x.status !== 'done') continue;
      if (isRealTime(x.doneAt)) dated.push(x.doneAt);
      const line = stepLine.get(`s:${stage.id}|${x.key}`);
      const w = line ? wordsOf(line) : { text: '', typed: false };
      if (!w.text) continue;
      const photoIds = x.photos
        .filter((p) => usable.has(p.id))
        .sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role])
        .map((p) => p.id);
      for (const id of photoIds) used.add(id);
      const unit = stories.unitOfStep.get(`${stage.id}|${x.key}`);
      steps.push({ name: w.text, typed: w.typed, date: isRealTime(x.doneAt) ? dayMonth(x.doneAt, lang) : '', photoIds: [...new Set(photoIds)], ...(unit ? { unit } : {}) });
    }
    if (!steps.length) continue;
    const t = stageTitle.get(stage.id);
    const title = t ? wordsOf(t) : { text: '', typed: false };
    chapters.push({ id: stage.id, title: clip(title.text, 56), typed: title.typed, steps });
  }
  const range = dated.length >= 2 && Math.min(...dated) !== Math.max(...dated) ? `${dayMonth(Math.min(...dated), lang)} ${lang === 'ar' ? 'إلى' : 'to'} ${dayMonth(Math.max(...dated), lang)}` : '';

  // ---- the first pictures of the story and the X-rays, in the order the specialty leads with
  for (const id of stories.taken) used.add(id);
  const free = ready.candidates.filter((id) => !chosen.has(id) && !used.has(id) && pics[id]);
  const byOrder = (a: string, b: string) => (meta.get(a)?.order ?? 0) - (meta.get(b)?.order ?? 0);
  const xrayInPart = tpl.before.includes('xrayBefore');
  const records: string[] = [];
  for (const kind of tpl.lead) {
    if (kind === 'xray' && xrayInPart) continue;
    const ofKind = free.filter((id) => pics[id]!.kind === kind && !records.includes(id)).sort(byOrder);
    records.push(...ofKind);
  }
  const xr = free.filter((id) => pics[id]!.kind === 'xray').sort(byOrder);
  const xrays = {
    before: xr.filter((id) => !AFTER_CATEGORY.test(catOf.get(id) ?? '')).slice(0, MAX_XRAYS),
    after: xr.filter((id) => AFTER_CATEGORY.test(catOf.get(id) ?? '')).slice(0, MAX_XRAYS),
  };

  // the day each picture was added (the year only when the pictures span years)
  const createdYears = new Set([...created.values()].filter((ms) => isRealTime(ms)).map((ms) => localDay(ms, userTimeZone()).slice(0, 4)));
  const photoDates: Record<string, string> = {};
  for (const [id, ms] of created) if (pics[id]) photoDates[id] = dayMonth(ms, lang, createdYears.size > 1);

  const spName = o.specialtyName(c.specialty);
  const speciality = (lang === 'ar' ? spName?.ar : spName?.en) || sp.name;
  const doctor = formatDoctor(c.doctor || o.brand.doctor, lang);
  return {
    lang,
    specialtyId: c.specialty,
    clinic: {
      // The clinic, the doctor and the specialty belong to the dentist, not to the patient: they are not run through the patient guard (a doctor who shares a family name with the patient is still the doctor).
      name: o.brand.clinic.trim(),
      doctor: doctor.trim(),
      speciality: speciality.trim(),
      whatsapp: cleanWhatsAppNumber(o.brand.whatsapp) || '',
      hasLogo: o.brand.hasLogo,
      colors: brandColors(o.brand.palette),
    },
    caseType: safe(clip(c.casetype ?? '', 40)),
    problem: safe(problem),
    findings,
    plan,
    chapters,
    pics,
    records: records.slice(0, MAX_RECORDS),
    xrays,
    before: ready.before,
    after: ready.after,
    range,
    teeth: stories.teeth,
    chart: stories.chart,
    photoDates,
    madeWith: o.madeWith ? o.madeWith.line : null,
    sample: o.sample,
    sampleMark: o.sampleMark,
  };
}

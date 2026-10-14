import { cleanWhatsAppNumber } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { NO_SAY } from '@/features/patientPage/content';
import { contentFor } from '@/features/patientPage/build';
import type { PageWording } from '@/features/patientPage/wording';
import type { PhotoMeta } from '@/features/patientPage/photos';
import { deriveJourney } from '@/features/cases/journey';
import { leaksPatient } from '@/features/portfolio/build';
import { formatDoctor } from '@/lib/text';
import { ensureContrast, mix } from '@/features/export/looks/color';
import type { BrandPalette } from '@/features/export/looks/brandPalette';
import type { MadeWith } from '@/features/export/madeWith';
import { videoReadiness } from './readiness';
import { clip } from './storyboard';
import type { StoryInput } from './types';

/**
 * THE ONE PLACE the film's words are taken from a case. It names every field it reads; a field that is not named here cannot reach a frame. Never read:
 * the patient (name, age, date of birth, file number, phone, complaint), the notes, the doctor's free text, the case id. The words come from the patient page's
 * plain-language tables (the same ones the share link and the public portfolio use); a line the dentist typed himself (no plain twin) is left out, and any line,
 * title or type that says the patient's name, phone, file number or date of birth is never used (`leaksPatient`).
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

/** "29 Aug" in the film's language, from a moment (day and month only, never a year). Latin digits in both languages. */
export function dayMonth(ms: number, lang: 'en' | 'ar'): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short' }).format(new Date(ms));
}

function brandColors(p: BrandPalette | null): StoryInput['clinic']['colors'] {
  if (!p) return null;
  const accent = ensureContrast(p.primary.replace('#', ''), 'FFFFFF', 4.5);
  return { accent: `#${accent}`, deep: `#${mix(accent, '000000', 0.5)}` };
}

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
  /** Photos the film may draw: their records (ids, categories, order); the pixels are never read here. */
  photos: readonly PhotoMeta[];
}

/** The allow-listed input of the film for a case. The case needs a before and an after photo (`videoReadiness`), or this throws `video_missing_*`. */
export function storyInputOf(c: CaseRecord, sp: Specialty, o: StoryInputOptions): StoryInput {
  const { lang } = o;
  const ready = videoReadiness(c, sp, o.photos);
  if (ready.missing) throw new Error(`video_missing_${ready.missing}`);
  const safe = (text: string): string => (text && !leaksPatient(text, c.patient) ? text.replace(/\s+/g, ' ').trim() : '');

  // The words: the patient page's content for this case, in this language, with no photos and nobody's name.
  const both = contentFor(c, sp, o.wording, { photoIds: [], showName: false, say: NO_SAY, teeth: false }, o.photos, BRAND_NONE);
  const page = both[lang];
  const plain = (l: { text: string; source: string }) => (l.source === 'typed' ? '' : safe(l.text));

  const found = page.found.map(plain).filter(Boolean);
  const problem = found.length === 0 ? '' : found.length <= 2 ? found.join('. ').replace(/\.\.+/g, '.') : found[0]!;
  const findings = found.slice(0, 3);

  const stages = page.stages.filter((s) => s.steps.length > 0);
  const plan = stages
    .map((s) => ({ title: plain(s.title) || safe(s.title.text), sub: s.steps[0] ? plain(s.steps[0]) : '' }))
    .filter((p) => p.title)
    .slice(0, 3);

  // The done steps with their day and month, and one of the step's own photos taken DURING it (else any of its photos).
  const view = deriveJourney(c, sp);
  const wordsOf = new Map<string, string>();
  for (const s of page.stages) for (const st of s.steps) wordsOf.set(st.key, plain(st));
  const usable = new Set(o.photos.filter((p) => p.category !== 'unused' || ready.candidates.includes(p.id)).map((p) => p.id));
  const done = view.stages
    .flatMap((s) => s.steps.filter((x) => x.status === 'done').map((x) => ({ s, x })))
    .map(({ s, x }) => {
      const mine = x.photos.filter((p) => usable.has(p.id));
      const pick = mine.find((p) => p.role === 'during') ?? mine[0];
      return { at: x.doneAt, name: wordsOf.get(`s:${s.id}|${x.key}`) ?? '', photoId: pick?.id ?? null };
    })
    .filter((x) => x.name);
  // At most three, spread over the treatment: the first, a middle one and the last.
  const spread = done.length <= 3 ? done : [done[0]!, done[Math.floor((done.length - 1) / 2)]!, done[done.length - 1]!];
  const steps = spread.map((x) => ({ date: x.at ? dayMonth(x.at, lang) : '', name: x.name, photoId: x.photoId }));
  const dated = done.map((x) => x.at).filter((x): x is number => !!x);
  const range = dated.length >= 2 && Math.min(...dated) !== Math.max(...dated) ? `${dayMonth(Math.min(...dated), lang)} ${lang === 'ar' ? 'إلى' : 'to'} ${dayMonth(Math.max(...dated), lang)}` : '';

  const spName = o.specialtyName(c.specialty);
  const speciality = (lang === 'ar' ? spName?.ar : spName?.en) || sp.name;
  const doctor = formatDoctor(c.doctor || o.brand.doctor, lang);
  return {
    lang,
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
    steps,
    before: ready.before,
    after: ready.after,
    range,
    madeWith: o.madeWith ? o.madeWith.line : null,
    sample: o.sample,
    sampleMark: o.sampleMark,
  };
}

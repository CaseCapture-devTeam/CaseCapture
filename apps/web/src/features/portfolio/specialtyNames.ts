/**
 * The names of the built-in specialties in both languages, for the PUBLIC page. It holds a small list on purpose: the public page must not load the signed-in app's
 * specialty catalogue (a test keeps this list equal to the catalogue). A specialty the dentist made up has no name here and the page simply leaves the label out.
 */
export const SPECIALTY_NAMES: Readonly<Record<string, { en: string; ar: string }>> = {
  ortho: { en: 'Orthodontics', ar: 'تقويم الأسنان' },
  aligner: { en: 'Clear Aligners', ar: 'المصففات الشفافة' },
  endo: { en: 'Endodontics', ar: 'علاج الجذور' },
  perio: { en: 'Periodontics', ar: 'أمراض اللثة' },
  prostho: { en: 'Prosthodontics', ar: 'التركيبات' },
  fullrehab: { en: 'Full-mouth Rehabilitation', ar: 'إعادة تأهيل الفم الكامل' },
  implant: { en: 'Implantology', ar: 'زراعة الأسنان' },
  surgery: { en: 'Oral Surgery', ar: 'جراحة الفم' },
  pedo: { en: 'Pedodontics', ar: 'طب أسنان الأطفال' },
  cosmetic: { en: 'Cosmetic / Smile', ar: 'التجميل وتصميم الابتسامة' },
  resto: { en: 'Restorative', ar: 'العلاج التحفظي' },
  oralmed: { en: 'Oral Medicine', ar: 'طب الفم والتشخيص' },
  tmd: { en: 'TMD / Occlusion', ar: 'المفصل الفكي والإطباق' },
  sleep: { en: 'Sleep Dentistry', ar: 'طب أسنان النوم' },
  general: { en: 'General / Other', ar: 'عام / أخرى' },
};

export function specialtyName(id: string | null | undefined, lang: 'en' | 'ar'): string | null {
  if (!id) return null;
  const n = Object.hasOwn(SPECIALTY_NAMES, id) ? SPECIALTY_NAMES[id] : undefined;
  return n ? n[lang] : null;
}

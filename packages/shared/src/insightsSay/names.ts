import { DEFAULT_SPECIALTY_ITEMS } from '../contentDefaults.js';
import { TRACK_WORDS } from './words.js';

/**
 * Names for the codes the server sends (governorates, specialties, kinds of payment), in English and Arabic. The console's translation
 * files import the governorate names from here (`profile.governorates.<code>`), so the page and the weekly e-mail say the same words.
 */

/** The 27 Egyptian governorates and "Outside Egypt", keyed by their code (see GOVERNORATES in profile.ts). */
export const GOVERNORATE_NAMES = {
  en: {
    cairo: 'Cairo',
    giza: 'Giza',
    alexandria: 'Alexandria',
    dakahlia: 'Dakahlia',
    red_sea: 'Red Sea',
    beheira: 'Beheira',
    fayoum: 'Fayoum',
    gharbia: 'Gharbia',
    ismailia: 'Ismailia',
    menofia: 'Menofia',
    minya: 'Minya',
    qaliubiya: 'Qalyubia',
    new_valley: 'New Valley',
    suez: 'Suez',
    aswan: 'Aswan',
    assiut: 'Assiut',
    beni_suef: 'Beni Suef',
    port_said: 'Port Said',
    damietta: 'Damietta',
    sharkia: 'Sharqia',
    south_sinai: 'South Sinai',
    kafr_el_sheikh: 'Kafr El Sheikh',
    matrouh: 'Matrouh',
    luxor: 'Luxor',
    qena: 'Qena',
    north_sinai: 'North Sinai',
    sohag: 'Sohag',
    other: 'Outside Egypt',
  },
  ar: {
    cairo: 'القاهرة',
    giza: 'الجيزة',
    alexandria: 'الإسكندرية',
    dakahlia: 'الدقهلية',
    red_sea: 'البحر الأحمر',
    beheira: 'البحيرة',
    fayoum: 'الفيوم',
    gharbia: 'الغربية',
    ismailia: 'الإسماعيلية',
    menofia: 'المنوفية',
    minya: 'المنيا',
    qaliubiya: 'القليوبية',
    new_valley: 'الوادي الجديد',
    suez: 'السويس',
    aswan: 'أسوان',
    assiut: 'أسيوط',
    beni_suef: 'بني سويف',
    port_said: 'بورسعيد',
    damietta: 'دمياط',
    sharkia: 'الشرقية',
    south_sinai: 'جنوب سيناء',
    kafr_el_sheikh: 'كفر الشيخ',
    matrouh: 'مطروح',
    luxor: 'الأقصر',
    qena: 'قنا',
    north_sinai: 'شمال سيناء',
    sohag: 'سوهاج',
    other: 'خارج مصر',
  },
} as const;

const asLang = (lang: string): 'en' | 'ar' => (lang === 'ar' ? 'ar' : 'en');

/** A governorate's name; a code we do not know (or an empty one) shows as it is, "—" for none. */
export function governorateName(code: string | null | undefined, lang: string): string {
  if (!code) return '—';
  const names: Record<string, string> = GOVERNORATE_NAMES[asLang(lang)];
  return names[code] ?? code;
}

/**
 * A built-in specialty's name from the built-in content (the owner's published renames are not read here: the e-mail is written on the
 * server without loading the content). An id we do not know shows as it is, "—" for none.
 */
export function specialtyName(id: string | null | undefined, lang: string): string {
  if (!id) return '—';
  const item = DEFAULT_SPECIALTY_ITEMS[id];
  if (!item) return id;
  return (asLang(lang) === 'ar' ? item.name.ar : item.name.en) || item.name.en;
}

/** "Plans" / "Top-ups" / "Packs" for the biggest kind of payment. */
export const trackName = (track: string, lang: string): string => (TRACK_WORDS[asLang(lang)] as Record<string, string>)[track] ?? track;

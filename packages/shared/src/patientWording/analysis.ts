import { wordingKey, wordingMap } from './key.js';
import type { PlainWords, WordingMap } from './types.js';

/**
 * Two small tables the patient page needs besides the 15 specialty files (`ortho.ts` and the others, one row for each PRESET chip):
 *
 *  1. `ANALYSIS_CHIPS`: the plain-words twins of the problems that a clinical tool SUGGESTS (the cephalometric and orthodontic analyses: "Proclined upper incisors", "Acute nasolabial angle"...).
 *     They are not preset chips of any specialty, so they cannot sit in a specialty file (a test keeps those files free of dead rows), but the patient must read them in his own language all the same.
 *  2. `SHORT_NAMES`: a short name for a problem (at most 40 characters), for the places that only NAME the problem: the line "for <problem>" under a step. The twin of a problem is a whole sentence
 *     ("Your lower jaw is flatter, which tends to give a shorter face"); the name is "Flat jaw angle". Orthodontic problems have one; any other problem is shortened from its twin (`shortened`).
 *
 * Same voice and rules as the specialty files (second person, simple Modern Standard Arabic, Western digits, no Latin letters in Arabic, British English).
 */

/** The plain twins of the chips the analysis tools suggest (a problem a tool names that is not a preset of the specialty's problem list). */
export const ANALYSIS_CHIPS: WordingMap = wordingMap([
  ['Maxillary prognathism', 'Your upper jaw sits further forward than usual', 'الفك العلوي أبعد إلى الأمام من المعتاد'],
  ['Proclined upper incisors', 'Your upper front teeth lean forward more than usual', 'الأسنان الأمامية العلوية مائلة إلى الأمام أكثر من المعتاد'],
  ['Retroclined upper incisors', 'Your upper front teeth lean backward more than usual', 'الأسنان الأمامية العلوية مائلة إلى الخلف أكثر من المعتاد'],
  ['Proclined lower incisors', 'Your lower front teeth lean forward more than usual', 'الأسنان الأمامية السفلية مائلة إلى الأمام أكثر من المعتاد'],
  ['Retroclined lower incisors', 'Your lower front teeth lean backward more than usual', 'الأسنان الأمامية السفلية مائلة إلى الخلف أكثر من المعتاد'],
  ['Acute nasolabial angle', 'The angle between your nose and upper lip is sharper than usual', 'الزاوية بين الأنف والشفة العليا أحدّ من المعتاد'],
  ['Obtuse nasolabial angle', 'The angle between your nose and upper lip is wider than usual', 'الزاوية بين الأنف والشفة العليا أوسع من المعتاد'],
  ['Protrusive upper lip', 'Your upper lip sits further forward than usual', 'الشفة العليا أبعد إلى الأمام من المعتاد'],
  ['Retrusive upper lip', 'Your upper lip sits further back than usual', 'الشفة العليا أبعد إلى الخلف من المعتاد'],
  ['Protrusive lower lip', 'Your lower lip sits further forward than usual', 'الشفة السفلى أبعد إلى الأمام من المعتاد'],
  ['Retrusive lower lip', 'Your lower lip sits further back than usual', 'الشفة السفلى أبعد إلى الخلف من المعتاد'],
  ['Class II molar relationship', 'Your upper back teeth sit further forward than the lower ones when you bite', 'الأضراس العلوية أبعد إلى الأمام من السفلية عند العض'],
  ['Class III molar relationship', 'Your lower back teeth sit further forward than the upper ones when you bite', 'الأضراس السفلية أبعد إلى الأمام من العلوية عند العض'],
  ['Class II canine relationship', 'Your upper eye teeth sit further forward than the lower ones when you bite', 'الأنياب العلوية أبعد إلى الأمام من السفلية عند العض'],
  ['Class III canine relationship', 'Your lower eye teeth sit further forward than the upper ones when you bite', 'الأنياب السفلية أبعد إلى الأمام من العلوية عند العض'],
  ['Posterior open bite', 'Your back teeth do not meet when you bite', 'الأسنان الخلفية لا تتلامس عند العض'],
  ['Deep curve of Spee', 'The line of your lower back teeth curves deeply, which can deepen the bite', 'خط الأسنان الخلفية السفلية منحنٍ بعمق، وقد يزيد عمق العضة'],
]);

/** The short name of a problem, by `wordingKey` of its chip. Written for the orthodontic problem list and every problem the analysis tools suggest. */
const SHORT_ROWS: ReadonlyArray<readonly [chip: string, en: string, ar: string]> = [
  // Pathology
  ['Mouth breather', 'Mouth breathing', 'التنفس من الفم'],
  ['Digit-sucking habit', 'Finger-sucking habit', 'عادة مصّ الإصبع'],
  ['Tongue thrust', 'Tongue thrust', 'دفع اللسان'],
  ['Bruxism', 'Teeth grinding', 'صرير الأسنان'],
  ['Active caries', 'Tooth decay', 'تسوس نشط'],
  ['Poor oral hygiene', 'Oral hygiene', 'نظافة الفم'],
  ['Gingivitis', 'Gum inflammation', 'التهاب اللثة'],
  // Skeletal
  ['Class I skeletal', 'Jaws well matched', 'توافق الفكين'],
  ['Class II skeletal', 'Lower jaw set back', 'تراجع الفك السفلي'],
  ['Class III skeletal', 'Lower jaw forward', 'بروز الفك السفلي'],
  ['Increased FMA', 'Steep jaw angle', 'انحدار شديد للفك السفلي'],
  ['Decreased FMA', 'Flat jaw angle', 'انحدار قليل للفك السفلي'],
  ['Maxillary deficiency', 'Small upper jaw', 'صغر الفك العلوي'],
  ['Maxillary prognathism', 'Upper jaw forward', 'بروز الفك العلوي'],
  ['Mandibular retrognathia', 'Lower jaw set back', 'تراجع الفك السفلي'],
  ['Mandibular prognathism', 'Lower jaw forward', 'بروز الفك السفلي'],
  // Dental
  ['Increased overjet', 'Front teeth sticking out', 'بروز الأسنان الأمامية'],
  ['Increased overbite', 'Deep bite', 'عضة عميقة'],
  ['Anterior open bite', 'Open bite', 'عضة مفتوحة'],
  ['Anterior crossbite', 'Front teeth crossbite', 'عضة معكوسة في الأمام'],
  ['Posterior crossbite', 'Back teeth crossbite', 'عضة معكوسة في الخلف'],
  ['Posterior open bite', 'Back teeth not meeting', 'عدم تلامس الأسنان الخلفية'],
  ['Upper crowding', 'Upper crowding', 'ازدحام الأسنان العلوية'],
  ['Lower crowding', 'Lower crowding', 'ازدحام الأسنان السفلية'],
  ['Spacing', 'Gaps between teeth', 'فراغات بين الأسنان'],
  ['Midline shift', 'Midline shift', 'انحراف منتصف الأسنان'],
  ['Impacted canine', 'Impacted eye tooth', 'ناب محبوس'],
  ['Palatally positioned laterals', 'Tilted side front teeth', 'ميلان الأسنان الأمامية الجانبية'],
  ['Proclined upper incisors', 'Upper front teeth leaning forward', 'ميل الأسنان الأمامية العلوية للأمام'],
  ['Retroclined upper incisors', 'Upper front teeth leaning back', 'ميل الأسنان الأمامية العلوية للخلف'],
  ['Proclined lower incisors', 'Lower front teeth leaning forward', 'ميل الأسنان الأمامية السفلية للأمام'],
  ['Retroclined lower incisors', 'Lower front teeth leaning back', 'ميل الأسنان الأمامية السفلية للخلف'],
  ['Class II molar relationship', 'Upper back teeth too far forward', 'تقدّم الأضراس العلوية'],
  ['Class III molar relationship', 'Lower back teeth too far forward', 'تقدّم الأضراس السفلية'],
  ['Class II canine relationship', 'Upper eye teeth too far forward', 'تقدّم الأنياب العلوية'],
  ['Class III canine relationship', 'Lower eye teeth too far forward', 'تقدّم الأنياب السفلية'],
  ['Deep curve of Spee', 'Deep curve of lower teeth', 'انحناء عميق للأسنان السفلية'],
  // Soft tissue
  ['Convex profile', 'Convex face profile', 'وجه محدّب من الجانب'],
  ['Straight profile', 'Straight face profile', 'وجه مستقيم من الجانب'],
  ['Concave profile', 'Concave face profile', 'وجه مقعّر من الجانب'],
  ['Competent lips', 'Lips close easily', 'انغلاق الشفتين بسهولة'],
  ['Incompetent lips', 'Lips do not close easily', 'صعوبة انغلاق الشفتين'],
  ['Gummy smile', 'Gummy smile', 'ابتسامة لثوية'],
  ['Lip trap', 'Lip trap', 'انحشار الشفة'],
  ['Deep mentolabial fold', 'Deep groove above the chin', 'ثنية عميقة فوق الذقن'],
  ['Acute nasolabial angle', 'Sharp angle under the nose', 'زاوية حادة تحت الأنف'],
  ['Obtuse nasolabial angle', 'Wide angle under the nose', 'زاوية واسعة تحت الأنف'],
  ['Protrusive upper lip', 'Upper lip forward', 'بروز الشفة العليا'],
  ['Retrusive upper lip', 'Upper lip set back', 'تراجع الشفة العليا'],
  ['Protrusive lower lip', 'Lower lip forward', 'بروز الشفة السفلى'],
  ['Retrusive lower lip', 'Lower lip set back', 'تراجع الشفة السفلى'],
];

export const SHORT_NAMES: Readonly<Record<string, PlainWords>> = Object.fromEntries(SHORT_ROWS.map(([chip, en, ar]) => [wordingKey(chip), { en, ar }]));

/** The short name of a problem chip in one language, or null when it has none (the caller then shortens the chip's twin: `shortened`). */
export function plainShort(chip: string, lang: 'en' | 'ar'): string | null {
  const key = wordingKey(chip);
  return Object.hasOwn(SHORT_NAMES, key) ? SHORT_NAMES[key]![lang] || null : null;
}

/** The plain twin of a chip a clinical tool suggests (see `ANALYSIS_CHIPS`), or null. */
export function plainAnalysisWords(chip: string, lang: 'en' | 'ar'): string | null {
  const key = wordingKey(chip);
  return Object.hasOwn(ANALYSIS_CHIPS, key) ? ANALYSIS_CHIPS[key]![lang] || null : null;
}

/** The longest short name `shortened` makes. */
export const SHORT_NAME_MAX = 48;

/** Where a sentence says what it is and then goes on to explain: ", which ...", "، وهذا ...", "، وقد ...". */
const EXPLAINS = /\s*(?:,\s*(?:which|so|because|often|usually|and (?:can|may|tends?)|but)\b|،\s*(?:وهذا|وقد|مما|ولذلك|وتميل|ويميل|ويؤدي|وغالب))/iu;

/**
 * A short name from a plain-words sentence, for a problem that has no short name of its own: the sentence up to where it starts to explain, then at most `SHORT_NAME_MAX` characters (cut at a
 * word, with an ellipsis). Never longer than the sentence itself.
 */
export function shortened(text: string): string {
  let out = text.trim();
  const cut = EXPLAINS.exec(out);
  if (cut && cut.index > 8) out = out.slice(0, cut.index).trim();
  if (out.length > SHORT_NAME_MAX) {
    const words = out.slice(0, SHORT_NAME_MAX).split(/\s+/u);
    if (words.length > 1) words.pop();
    out = `${words.join(' ').replace(/[,،;:\s]+$/u, '')}…`;
  }
  return out;
}

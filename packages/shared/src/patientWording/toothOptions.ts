/**
 * PATIENT WORDING for the tooth charts: one short, friendly line for every ROOT of the two built-in option trees (the first 13 findings and 21 planned items, then the ones added later),
 * in English and Arabic, shown on the patient's "Your teeth" section. A branch ("Extraction · surgical · with cyst") has no line of its own: the page
 * prints the root's friendly line and the branch's own words after it. An option the dentist made themself has no line either: the page then prints
 * its own name as the dentist typed it.
 *
 * Voice and limits are the same as the chip wording (see `index.ts` for the glossary): second person, warm and neutral, no jargon, nothing frightening,
 * no promise; English in sentence case without a full stop, simple Modern Standard Arabic with western digits and no Latin letters, at most 60
 * characters per language. The owner reviews the same words in docs/patient-wording-review.md.
 */

import type { PlainWords } from './types.js';

export type ToothOptionSide = 'findings' | 'plan';

const w = (en: string, ar: string): PlainWords => ({ en, ar });

/** What was FOUND on a tooth (the root ids of the findings tree). */
const FINDINGS: Readonly<Record<string, PlainWords>> = {
  missing: w('A missing tooth', 'سن مفقود'),
  caries: w('A cavity in the tooth', 'تسوس في السن'),
  restoration: w('A filling in the tooth', 'حشوة في السن'),
  rct: w('A tooth that already had root canal treatment', 'سن سبق علاج عصبه'),
  crown: w('A crown (cap) on the tooth', 'تلبيسة (تاج) على السن'),
  abutment: w('A tooth that holds a bridge', 'سن يحمل جسرًا ثابتًا'),
  pontic: w('A false tooth in a bridge', 'سن صناعي ضمن جسر ثابت'),
  implant: w('A dental implant (an artificial root)', 'زرعة سنية (جذر صناعي)'),
  impacted: w('A tooth that has not come through properly', 'سن لم يبرز بشكل سليم'),
  extraction: w('A tooth that is planned to be removed', 'سن مقرر خلعه'),
  mobile: w('A tooth that is a little loose', 'سن فيه بعض الارتخاء'),
  fractured: w('A tooth with a crack or a break', 'سن فيه شرخ أو كسر'),
  pulp: w('The nerve inside the tooth is inflamed', 'العصب داخل السن ملتهب'),
  periodontal: w('The gum and bone around the tooth need care', 'اللثة والعظم حول السن يحتاجان إلى عناية'),
  recession: w('The gum has moved back from the tooth', 'اللثة ابتعدت قليلًا عن السن'),
  wear: w('The surface of the tooth has worn down', 'سطح السن تآكل'),
  discoloured: w('The colour of the tooth is different', 'لون السن مختلف'),
  enamelDefect: w('The outer layer of the tooth is weaker', 'الطبقة الخارجية للسن أضعف'),
  malposition: w('The tooth is not in its best position', 'السن ليس في أفضل وضع له'),
  developmental: w('The tooth grew a little differently', 'نما السن بشكل مختلف قليلًا'),
  trauma: w('The tooth had a knock', 'السن تعرّض لضربة'),
  appliance: w('A dental appliance is fixed on the tooth', 'جهاز سني مثبّت على السن'),
  sensitive: w('The tooth is sensitive', 'السن حسّاس'),
  other: w('Something we noted on this tooth', 'ملاحظة على هذا السن'),
};

/** What is PLANNED for a tooth (the root ids of the plan tree). */
const PLAN: Readonly<Record<string, PlainWords>> = {
  extraction: w('Removing the tooth', 'خلع السن'),
  restoration: w('A filling to repair the tooth', 'حشوة لإصلاح السن'),
  rct: w('Root canal treatment to save the tooth', 'علاج العصب للحفاظ على السن'),
  retreatment: w('Repeating the root canal treatment', 'إعادة علاج العصب'),
  postCore: w('A small post to rebuild and strengthen the tooth', 'وتد صغير لإعادة بناء السن وتقويته'),
  crown: w('A crown (cap) to protect the tooth', 'تلبيسة (تاج) لحماية السن'),
  onlay: w('A custom-made filling (onlay) to repair the tooth', 'حشوة مصنّعة خصيصًا (أونلاي) لإصلاح السن'),
  veneer: w('A thin shell (veneer) on the front of the tooth', 'قشرة رقيقة (فينير) على واجهة السن'),
  bridgeAbutment: w('A tooth that will hold a bridge', 'سن سيحمل جسرًا ثابتًا'),
  bridgePontic: w('A false tooth in the bridge to fill the gap', 'سن صناعي ضمن الجسر لسد الفراغ'),
  implant: w('A dental implant (an artificial root) for the tooth', 'زرعة سنية (جذر صناعي) لهذا السن'),
  scaling: w('A deep clean under the gums', 'تنظيف عميق تحت اللثة'),
  perioSurgery: w('A gum treatment to keep the gums healthy', 'علاج للثة للحفاظ على صحتها'),
  orthoMove: w('Gently moving the tooth to a better position', 'تحريك السن بلطف إلى وضع أفضل'),
  whitening: w('Making the tooth lighter (whitening)', 'تفتيح لون السن (تبييض)'),
  sealant: w('A thin protective coating on the chewing surface', 'طبقة واقية رقيقة على سطح المضغ'),
  pulpotomy: w('Treating the inside of a baby tooth to keep it', 'علاج داخل السن اللبني للحفاظ عليه'),
  ssc: w('A strong metal cap for a baby tooth', 'تاج معدني قوي للسن اللبني'),
  spaceMaintainer: w('A small device that keeps room for the adult tooth', 'جهاز صغير يحفظ مكان السن الدائم'),
  observe: w('We will keep an eye on this tooth', 'سنتابع هذا السن'),
  rootResection: w('Removing one root, or half of the tooth, to keep the rest', 'إزالة جذر أو نصف السن للحفاظ على الباقي'),
  splint: w('Joining the tooth to its neighbours to steady it', 'ربط السن بالأسنان المجاورة لتثبيته'),
  occlusalAdjust: w('Gently smoothing the bite so it feels comfortable', 'تهذيب العضّة بلطف لتصبح مريحة'),
  denture: w('A tooth that is part of a removable denture', 'سن ضمن طقم أسنان متحرك'),
  exposure: w('A small gum procedure to uncover the tooth', 'إجراء بسيط في اللثة لكشف السن'),
  lesionSurgery: w('A small operation to treat a cyst or swelling', 'عملية صغيرة لعلاج كيس أو تورم'),
  replant: w('Putting the tooth back, or moving it to a new place', 'إعادة السن إلى مكانه أو نقله إلى مكان جديد'),
  fluoride: w('Fluoride to make the tooth stronger', 'فلورايد لتقوية السن'),
  recontour: w('Gently reshaping the tooth', 'إعادة تشكيل السن بلطف'),
  other: w('Another treatment we noted for this tooth', 'علاج آخر سُجّل لهذا السن'),
};

const TABLES: Readonly<Record<ToothOptionSide, Readonly<Record<string, PlainWords>>>> = { findings: FINDINGS, plan: PLAN };

/** The built-in root ids that have a friendly line, per side (the coverage test compares them with the built-in trees). */
export const TOOTH_OPTION_WORDING_IDS: Readonly<Record<ToothOptionSide, readonly string[]>> = { findings: Object.keys(FINDINGS), plan: Object.keys(PLAN) };

/**
 * The friendly line of a built-in ROOT option in one language, or null when the id has none (a branch, an option the dentist made, anything unknown).
 * Pass the ROOT id ("extraction"), not a branch ("extraction.surgical").
 */
export function plainToothOption(side: ToothOptionSide, rootId: string, lang: 'en' | 'ar'): string | null {
  const table = TABLES[side];
  if (!Object.hasOwn(table, rootId)) return null;
  return table[rootId]![lang] || null;
}

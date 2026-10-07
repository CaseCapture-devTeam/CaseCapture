/**
 * The BUILT-IN option trees of the two tooth charts (what the app ships with). The 13 findings and the 21 planned items are the roots,
 * exactly as they have always been; under them sit the branches the owner reviews like the wording (`docs/tooth-options-review.md`
 * lists the whole tree, rebuilt from this file by `scripts/toothOptionsDoc.mjs`).
 *
 * A branch is written as `[key, English, Arabic, children?]`. The English text is the chip's label (the first letter is capitalised) and,
 * in lower case, its short name in a path ("Extraction · surgical · with cyst"); start it with "=" to keep the capitals of the short
 * name as written ("=Hall technique"). The Arabic text is used for both. A child has no mark of its own, so it is drawn exactly like its
 * root: the pictures of cases made before the branches existed do not change.
 *
 * No imports from the app (only the roots and the shared types): the review-document script reads this file with plain `tsx`.
 */
import type { ToothOption, ToothOptionTree } from '@casecapture/shared';
import { FIRST_FINDINGS_BY_SPECIALTY, FIRST_PLAN_BY_SPECIALTY, PLAN_ITEMS, TOOTH_STATUSES } from './builtinRoots';

type Branch = readonly [key: string, en: string, ar: string, kids?: readonly Branch[]];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The name without a trailing explanation in brackets ("Initial (enamel)" → "Initial"). */
const noNote = (s: string) => s.replace(/\s*\([^)]*\)\s*$/, '').trim() || s;
const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1].toUpperCase() && s[1] !== s[1].toLowerCase() ? s : s.charAt(0).toLowerCase() + s.slice(1));

function build(parentId: string, branches: readonly Branch[]): ToothOption[] {
  return branches.map(([key, raw, ar, kids]) => {
    const keep = raw.startsWith('=');
    const en = keep ? raw.slice(1) : raw;
    const id = `${parentId}.${key}`;
    const children = kids ? build(id, kids) : undefined;
    return {
      id,
      label: { en: cap(en), ar },
      short: { en: keep ? noNote(en) : lowerFirst(noNote(en)), ar: noNote(ar) },
      ...(children?.length ? { children } : {}),
    };
  });
}

// ---------------------------------------------------------------- findings (what is in the mouth today)

const FINDING_BRANCHES: Readonly<Record<string, readonly Branch[]>> = {
  caries: [
    ['initial', 'Initial (enamel)', 'مبدئي (في المينا)'],
    ['dentine', 'Into dentine', 'وصل إلى العاج'],
    ['deep', 'Deep (near the pulp)', 'عميق (قريب من اللب)'],
    ['root', 'Root caries', 'تسوس جذري'],
    ['secondary', 'Secondary (around a filling)', 'تسوس ثانوي (حول حشوة)'],
    [
      'surface',
      'By surface',
      'حسب السطح',
      [
        ['occlusal', 'Occlusal (O)', 'إطباقي (O)'],
        ['mesial', 'Mesial (M)', 'أنسي (M)'],
        ['distal', 'Distal (D)', 'وحشي (D)'],
        ['buccal', 'Buccal (B)', 'دهليزي (B)'],
        ['lingual', 'Lingual / palatal (L)', 'لساني / حنكي (L)'],
      ],
    ],
  ],
  restoration: [
    ['amalgam', 'Amalgam', 'ملغم'],
    ['composite', 'Composite', 'كومبوزيت (بلون السن)'],
    ['gic', '=GIC (glass ionomer)', 'زجاجي أيونومر'],
    ['temporary', 'Temporary', 'مؤقتة'],
    ['defective', 'Defective / leaking', 'معيبة / متسربة'],
    ['inlayOnlay', 'Inlay / onlay', 'إنلاي / أونلاي'],
  ],
  rct: [
    ['adequate', 'Adequate filling', 'حشو جذور مناسب'],
    ['inadequate', 'Inadequate filling', 'حشو جذور غير مناسب'],
    ['periapical', 'With a periapical lesion', 'مع آفة حول الذروة'],
    ['post', 'With a post', 'مع وتد'],
  ],
  crown: [
    ['pfm', '=PFM (porcelain on metal)', 'خزف على معدن'],
    ['zirconia', 'Zirconia', 'زركون'],
    ['fullMetal', 'Full metal', 'معدن كامل'],
    ['temporary', 'Temporary', 'مؤقت'],
    ['defective', 'Defective / open margin', 'معيب / حافة مفتوحة'],
    ['veneer', 'Veneer', 'قشرة (فينير)'],
  ],
  implant: [
    ['restored', 'With a crown', 'مع تاج'],
    ['notRestored', 'Not restored yet', 'بدون تاج بعد'],
    ['periImplantitis', 'Peri-implantitis', 'التهاب حول الزرعة'],
    ['failing', 'Failing / loose', 'فاشلة / متحركة'],
  ],
  impacted: [
    ['partial', 'Partially erupted', 'بازغ جزئياً'],
    ['full', 'Fully impacted', 'مطمور بالكامل'],
    ['horizontal', 'Horizontal', 'أفقي'],
    ['mesioAngular', 'Mesio-angular', 'مائل أنسياً'],
  ],
  extraction: [
    ['simple', 'Simple', 'بسيط'],
    [
      'surgical',
      'Surgical',
      'جراحي',
      [
        ['cyst', 'With cyst', 'مع كيسة'],
        ['bone', 'With bone removal', 'مع إزالة عظم'],
      ],
    ],
    ['retainedRoot', 'Retained root', 'جذر متبقٍّ'],
  ],
  mobile: [
    ['grade1', 'Grade 1 (slight)', 'الدرجة الأولى (خفيفة)'],
    ['grade2', 'Grade 2 (moderate)', 'الدرجة الثانية (متوسطة)'],
    ['grade3', 'Grade 3 (severe)', 'الدرجة الثالثة (شديدة)'],
  ],
  fractured: [
    ['enamel', 'Enamel only', 'في المينا فقط'],
    [
      'crown',
      'Crown fracture',
      'كسر في التاج',
      [
        ['noPulp', 'Without pulp exposure', 'دون انكشاف اللب'],
        ['pulp', 'With pulp exposure', 'مع انكشاف اللب'],
      ],
    ],
    ['root', 'Root fracture', 'كسر في الجذر'],
    ['cracked', 'Cracked tooth', 'سن مشروخ'],
  ],
  missing: [
    ['congenital', 'Congenitally missing', 'مفقود خلقياً'],
    ['extracted', 'Extracted', 'مخلوع'],
    ['unerupted', 'Not erupted yet', 'لم يبزغ بعد'],
  ],
};

// ---------------------------------------------------------------- plan (what the dentist plans to do)

const BRIDGE_KINDS: readonly Branch[] = [
  ['conventional', 'Conventional', 'تقليدي'],
  ['resinBonded', 'Resin-bonded', 'لاصق (راتنجي)'],
  ['implant', 'On an implant', 'على زرعة'],
];

const PLAN_BRANCHES: Readonly<Record<string, readonly Branch[]>> = {
  extraction: [
    ['simple', 'Simple', 'بسيط'],
    [
      'surgical',
      'Surgical',
      'جراحي',
      [
        ['cyst', 'With cyst removal', 'مع إزالة كيسة'],
        ['bone', 'With bone removal', 'مع إزالة عظم'],
        ['sectioning', 'With sectioning', 'مع تقسيم السن'],
      ],
    ],
    ['socket', 'With socket preservation', 'مع حفظ الحُفرة'],
    ['rootTip', 'Root tip', 'طرف الجذر'],
  ],
  restoration: [
    ['composite', 'Composite', 'كومبوزيت (بلون السن)'],
    ['amalgam', 'Amalgam', 'ملغم'],
    ['gic', '=GIC (glass ionomer)', 'زجاجي أيونومر'],
    ['temporary', 'Temporary', 'مؤقتة'],
    [
      'class',
      'By class',
      'حسب الصنف',
      [
        ['i', 'Class I', 'الصنف الأول'],
        ['ii', 'Class II', 'الصنف الثاني'],
        ['iii', 'Class III', 'الصنف الثالث'],
        ['iv', 'Class IV', 'الصنف الرابع'],
        ['v', 'Class V', 'الصنف الخامس'],
      ],
    ],
    ['coreBuildUp', 'Core build-up', 'بناء نواة'],
  ],
  rct: [
    ['singleVisit', 'Single visit', 'جلسة واحدة'],
    ['multiVisit', 'Multiple visits', 'عدة جلسات'],
    ['apexification', 'Apexification', 'إغلاق الذروة'],
    ['pulpCap', 'Pulp cap', 'تغطية اللب'],
  ],
  retreatment: [
    ['nonSurgical', 'Non-surgical', 'غير جراحية'],
    ['apicoectomy', 'Apicoectomy', 'قطع ذروة الجذر'],
  ],
  postCore: [
    ['fibre', 'Fibre post', 'وتد ليفي'],
    ['cast', 'Cast post', 'وتد مصبوب'],
  ],
  crown: [
    ['zirconia', 'Zirconia', 'زركون'],
    ['pfm', '=PFM (porcelain on metal)', 'خزف على معدن'],
    ['emax', '=IPS e.max (glass ceramic)', 'إي ماكس (خزف زجاجي)'],
    ['fullMetal', 'Full metal', 'معدن كامل'],
    ['temporary', 'Temporary', 'مؤقت'],
    ['implantSupported', 'On an implant', 'على زرعة'],
  ],
  veneer: [
    ['ceramic', 'Ceramic', 'خزفي'],
    ['composite', 'Composite', 'كومبوزيت'],
    ['noPrep', 'No-prep', 'بدون تحضير'],
  ],
  bridgeAbutment: BRIDGE_KINDS,
  bridgePontic: BRIDGE_KINDS,
  implant: [
    ['immediate', 'Immediate placement', 'زرع فوري'],
    ['delayed', 'Delayed placement', 'زرع مؤجل'],
    ['boneGraft', 'With bone graft', 'مع ترقيع عظمي'],
    [
      'sinusLift',
      'With sinus lift',
      'مع رفع الجيب',
      [
        ['lateral', 'Lateral window', 'نافذة جانبية'],
        ['crestal', 'Crestal approach', 'من قمة العرف'],
      ],
    ],
    ['gbr', '=GBR (guided bone regeneration)', 'تجديد العظم الموجَّه'],
    ['immediateLoading', 'Immediate loading', 'تحميل فوري'],
  ],
  scaling: [
    ['supra', 'Supragingival', 'فوق اللثة'],
    ['rootPlaning', 'Root planing', 'تسوية الجذور'],
    ['laser', 'Laser', 'ليزر'],
  ],
  perioSurgery: [
    ['flap', 'Flap surgery', 'جراحة شريحة'],
    ['graft', 'Gum graft', 'طُعم لثوي'],
    ['crownLengthening', 'Crown lengthening', 'إطالة التاج'],
    ['regenerative', 'Regenerative', 'علاج تجديدي'],
  ],
  orthoMove: [
    ['intrusion', 'Intrusion', 'غرس السن'],
    ['extrusion', 'Extrusion', 'سحب السن للخارج'],
    ['uprighting', 'Uprighting', 'تعديل الميلان'],
    ['derotation', 'De-rotation', 'تدوير السن'],
    ['ipr', '=IPR (slenderising)', 'تحجيم بين السنّي'],
    ['tad', '=TAD (mini-screw)', 'مسمار تثبيت مؤقت'],
  ],
  whitening: [
    ['inOffice', 'In the clinic', 'في العيادة'],
    ['home', 'At home', 'في المنزل'],
    ['internal', 'Internal (non-vital)', 'داخلي (سن ميت)'],
  ],
  pulpotomy: [
    ['mta', '=MTA', 'MTA'],
    ['formocresol', 'Formocresol', 'الفورموكريزول'],
    ['pulpectomy', 'Pulpectomy', 'استئصال اللب'],
  ],
  ssc: [
    ['hall', '=Hall technique', 'تقنية هول'],
    ['conventional', 'Conventional', 'تقليدي'],
    ['zirconia', 'Zirconia', 'زركون'],
  ],
  spaceMaintainer: [
    ['bandLoop', 'Band and loop', 'حلقة وعروة'],
    ['lingualArch', 'Lingual arch', 'قوس لساني'],
    ['nance', '=Nance appliance', 'جهاز نانس'],
    ['distalShoe', 'Distal shoe', 'حذاء وحشي'],
  ],
  observe: [
    ['threeMonths', 'Review in 3 months', 'مراجعة بعد 3 أشهر'],
    ['sixMonths', 'Review in 6 months', 'مراجعة بعد 6 أشهر'],
    ['fluoride', 'With fluoride', 'مع الفلورايد'],
  ],
};

// ---------------------------------------------------------------- the tree

const findings: ToothOption[] = TOOTH_STATUSES.map((d) => {
  const children = FINDING_BRANCHES[d.id] ? build(d.id, FINDING_BRANCHES[d.id]) : undefined;
  return {
    id: d.id,
    label: { ...d.label },
    short: { ...d.short },
    mark: { shape: d.id, color: d.color },
    ...(children ? { children } : {}),
  };
});

const plan: ToothOption[] = PLAN_ITEMS.map((d) => {
  const children = PLAN_BRANCHES[d.id] ? build(d.id, PLAN_BRANCHES[d.id]) : undefined;
  return {
    id: d.id,
    label: { ...d.label },
    short: { ...d.short },
    mark: { shape: d.id },
    ...(children ? { children } : {}),
  };
});

const specialties = [...new Set([...Object.keys(FIRST_PLAN_BY_SPECIALTY), ...Object.keys(FIRST_FINDINGS_BY_SPECIALTY)])];

/** What the app ships with. A saved case never depends on it being unchanged: it only adds names, never removes or renames a root. */
export const BUILTIN_TREE: ToothOptionTree = {
  v: 1,
  findings,
  plan,
  firstBySpecialty: Object.fromEntries(
    specialties.map((sp) => [
      sp,
      {
        ...(FIRST_FINDINGS_BY_SPECIALTY[sp] ? { findings: [...FIRST_FINDINGS_BY_SPECIALTY[sp]] } : {}),
        ...(FIRST_PLAN_BY_SPECIALTY[sp] ? { plan: [...FIRST_PLAN_BY_SPECIALTY[sp]] } : {}),
      },
    ]),
  ),
};

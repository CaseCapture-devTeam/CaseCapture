/**
 * The BUILT-IN option trees of the two tooth charts (what the app ships with). The first 13 findings and 21 planned items are the roots
 * exactly as they have always been (later releases add roots before "other", never change these); under them sit the branches the owner reviews like the wording (`docs/tooth-options-review.md`
 * lists the whole tree, rebuilt from this file by `scripts/toothOptionsDoc.mjs`).
 *
 * A branch is written as `[key, English, Arabic, children?]`. The English text is the chip's label (the first letter is capitalised) and,
 * in lower case, its short name in a path ("Extraction · surgical · with cyst"); start it with "=" to keep the capitals of the short
 * name as written ("=Hall technique"). The Arabic text is used for both. A child has no mark of its own, so it is drawn exactly like its
 * root: the pictures of cases made before the branches existed do not change.
 *
 * No imports from the app (only the roots and the shared types): the review-document script reads this file with plain `tsx`.
 */
import type { FindingShape, PlanShape, ToothOption, ToothOptionTree } from '@casecapture/shared';
import { FIRST_FINDINGS_BY_SPECIALTY, FIRST_PLAN_BY_SPECIALTY, PLAN_ITEMS, TOOTH_STATUSES } from './builtinRoots';

type Branch = readonly [key: string, en: string, ar: string, kids?: readonly Branch[]];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The name without a trailing explanation in brackets ("Initial (enamel)" → "Initial"). */
const noNote = (s: string) => s.replace(/\s*\([^)]*\)\s*$/, '').trim() || s;
const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1].toUpperCase() && s[1] !== s[1].toLowerCase() ? s : s.charAt(0).toLowerCase() + s.slice(1));

/** A short name written by hand where the one made from the label would be longer than a path can carry (24 letters). */
type Shorts = Readonly<Record<string, { en?: string; ar?: string }>>;

/** What a dentist calls an option when it stands alone in a problem chip or a row (see `plain` of `ToothOption`), by option id: `[English, Arabic]`. */
type Plains = Readonly<Record<string, readonly [en: string, ar: string]>>;

function build(parentId: string, branches: readonly Branch[], shorts: Shorts = {}, plains: Plains = {}): ToothOption[] {
  return branches.map(([key, raw, ar, kids]) => {
    const keep = raw.startsWith('=');
    const en = keep ? raw.slice(1) : raw;
    const id = `${parentId}.${key}`;
    const children = kids ? build(id, kids, shorts, plains) : undefined;
    const own = shorts[id];
    const plain = plains[id];
    return {
      id,
      label: { en: cap(en), ar },
      short: { en: own?.en ?? (keep ? noNote(en) : lowerFirst(noNote(en))), ar: own?.ar ?? noNote(ar) },
      ...(plain ? { plain: { en: plain[0], ar: plain[1] } } : {}),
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
        ['cervical', 'Cervical (V)', 'عنقي (V)'],
        ['incisal', 'Incisal (I)', 'قاطعي (I)'],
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
    ['partial', 'Partially erupted', 'بازغ جزئيا'],
    ['full', 'Fully impacted', 'مطمور بالكامل'],
    ['horizontal', 'Horizontal', 'أفقي'],
    ['mesioAngular', 'Mesio-angular', 'مائل أنسيا'],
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
    ['retainedRoot', 'Retained root', 'جذر متبق'],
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
    ['congenital', 'Congenitally missing', 'مفقود خلقيا'],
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
    ['socket', 'With socket preservation', 'مع حفظ الحفرة'],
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
    ['gbr', '=GBR (guided bone regeneration)', 'تجديد العظم الموجه'],
    ['immediateLoading', 'Immediate loading', 'تحميل فوري'],
  ],
  scaling: [
    ['supra', 'Supragingival', 'فوق اللثة'],
    ['rootPlaning', 'Root planing', 'تسوية الجذور'],
    ['laser', 'Laser', 'ليزر'],
  ],
  perioSurgery: [
    ['flap', 'Flap surgery', 'جراحة شريحة'],
    ['graft', 'Gum graft', 'طعم لثوي'],
    ['crownLengthening', 'Crown lengthening', 'إطالة التاج'],
    ['regenerative', 'Regenerative', 'علاج تجديدي'],
  ],
  orthoMove: [
    ['intrusion', 'Intrusion', 'غرس السن'],
    ['extrusion', 'Extrusion', 'سحب السن للخارج'],
    ['uprighting', 'Uprighting', 'تعديل الميلان'],
    ['derotation', 'De-rotation', 'تدوير السن'],
    ['ipr', '=IPR (slenderising)', 'تحجيم بين السني'],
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

// ---------------------------------------------------------------- added later: more branches under the first roots, and the branches of the new roots

const BRIDGE_FOUND: readonly Branch[] = [
  ['conventional', 'Conventional', 'تقليدي'],
  ['resinBonded', 'Resin-bonded', 'لاصق (راتنجي)'],
  ['implant', 'On an implant', 'على زرعة'],
  ['defective', 'Defective', 'معيب'],
];

/** Findings: branches ADDED after the first release. For a root that already had branches they follow the old ones; a new root has only these. */
const FINDING_EXTRA: Readonly<Record<string, readonly Branch[]>> = {
  // --- more under the first roots
  caries: [
    ['arrested', 'Arrested', 'متوقف'],
    ['rampant', 'Rampant', 'منتشر'],
  ],
  restoration: [
    ['lost', 'Lost / fractured', 'مفقودة / مكسورة'],
    ['overhang', 'Overhanging margin', 'حافة زائدة'],
    ['sealant', 'Fissure sealant', 'ساد شقوق'],
    ['ceramic', 'Ceramic', 'خزفية'],
  ],
  rct: [
    ['missedCanal', 'Missed canal', 'قناة غير معالجة'],
    ['separated', 'Separated instrument', 'أداة مكسورة'],
    ['perforation', 'Perforation', 'انثقاب'],
    ['pulpotomy', 'Pulpotomy (primary tooth)', 'بتر لب (سن لبني)'],
  ],
  crown: [
    ['emax', '=IPS e.max (glass ceramic)', 'إي ماكس (خزف زجاجي)'],
    ['ssc', 'Stainless steel', 'فولاذي'],
    ['implantSupported', 'On an implant', 'على زرعة'],
  ],
  abutment: BRIDGE_FOUND,
  pontic: BRIDGE_FOUND,
  implant: [['mucositis', 'Peri-implant mucositis', 'التهاب الغشاء حول الزرعة']],
  impacted: [
    ['vertical', 'Vertical', 'عمودي'],
    ['distoAngular', 'Disto-angular', 'مائل وحشيا'],
    ['pericoronitis', 'With pericoronitis', 'مع التهاب حول التاج'],
  ],
  fractured: [
    ['cusp', 'Cusp fracture', 'كسر حدبة'],
    ['verticalRoot', 'Vertical root fracture', 'كسر جذر عمودي'],
  ],
  missing: [
    ['denture', 'Replaced by a removable denture', 'معوض بطقم متحرك'],
    ['spaceClosed', 'Space closed', 'المسافة مغلقة'],
  ],
  // --- the new roots
  pulp: [
    ['reversible', 'Reversible pulpitis', 'التهاب لب عكوس'],
    ['irreversible', 'Irreversible pulpitis', 'التهاب لب غير عكوس'],
    ['necrosis', 'Pulp necrosis', 'تموت اللب'],
    ['apicalPeriodontitis', 'Apical periodontitis', 'التهاب حول الذروة'],
    ['acuteAbscess', 'Acute abscess', 'خراج حاد'],
    ['sinusTract', 'Chronic abscess / sinus tract', 'خراج مزمن / ناسور'],
    ['internalResorption', 'Internal resorption', 'امتصاص داخلي'],
    ['externalResorption', 'External resorption', 'امتصاص خارجي'],
    ['openApex', 'Open apex', 'ذروة مفتوحة'],
    ['calcified', 'Calcified canal', 'قناة متكلسة'],
  ],
  periodontal: [
    ['pocket45', 'Pocket 4–5 mm', 'جيب 4–5 مم'],
    ['pocket6', 'Pocket 6 mm or more', 'جيب 6 مم أو أكثر'],
    ['horizontal', 'Horizontal bone loss', 'فقد عظمي أفقي'],
    ['vertical', 'Vertical bone defect', 'عيب عظمي عمودي'],
    [
      'furcation',
      'Furcation involvement',
      'إصابة مفترق الجذور',
      [
        ['grade1', 'Grade 1', 'الدرجة الأولى'],
        ['grade2', 'Grade 2', 'الدرجة الثانية'],
        ['grade3', 'Grade 3', 'الدرجة الثالثة'],
      ],
    ],
    ['abscess', 'Periodontal abscess', 'خراج لثوي'],
    ['calculus', 'Calculus', 'جير'],
  ],
  recession: [
    ['class1', 'Class 1 (mild)', 'الصنف الأول (خفيف)'],
    ['class2', 'Class 2 (moderate)', 'الصنف الثاني (متوسط)'],
    ['class3', 'Class 3 (severe)', 'الصنف الثالث (شديد)'],
  ],
  wear: [
    ['attrition', 'Attrition (grinding)', 'سحل (من الصرير)'],
    ['abrasion', 'Abrasion (brushing)', 'انسحال (من التفريش)'],
    ['erosion', 'Erosion (acid)', 'تآكل حمضي'],
    ['abfraction', 'Abfraction (neck lesion)', 'آفة عنقية'],
  ],
  discoloured: [
    ['stain', 'Surface stain', 'تصبغ سطحي'],
    ['fluorosis', 'Fluorosis', 'تفلور'],
    ['tetracycline', 'Tetracycline', 'تتراسيكلين'],
    ['nonVital', 'Dark non-vital tooth', 'سن داكن غير حي'],
    ['whiteSpot', 'White spot', 'بقعة بيضاء'],
  ],
  enamelDefect: [
    ['hypoplasia', 'Hypoplasia', 'نقص تنسج'],
    ['mih', '=MIH (molar-incisor hypomineralisation)', 'نقص تمعدن الأرحاء والقواطع (MIH)'],
    ['amelogenesis', 'Amelogenesis imperfecta', 'تكون المينا الناقص'],
  ],
  malposition: [
    ['rotated', 'Rotated', 'ملتف'],
    ['tipped', 'Tipped', 'مائل'],
    ['drifted', 'Drifted', 'منزاح'],
    ['overErupted', 'Over-erupted', 'بازغ زائد'],
    ['infraOccluded', 'Infra-occluded / ankylosed', 'منخفض الإطباق / ملتصق'],
    ['ectopic', 'Ectopic', 'خارج مكانه'],
    ['crossbite', 'In crossbite', 'في عضة معكوسة'],
    ['crowded', 'Crowded', 'مزدحم'],
    ['diastema', 'Diastema / spacing', 'فراغ بين الأسنان'],
  ],
  developmental: [
    ['retainedPrimary', 'Retained primary tooth', 'سن لبني متبق'],
    ['supernumerary', 'Supernumerary', 'سن زائد'],
    ['pegShaped', 'Peg-shaped / small', 'وتدي / صغير'],
    ['fused', 'Fused / geminated', 'ملتحم / توأمي'],
  ],
  trauma: [
    ['concussion', 'Concussion', 'ارتجاج'],
    ['subluxation', 'Subluxation', 'تقلقل'],
    ['lateral', 'Lateral luxation', 'انزياح جانبي'],
    ['intrusion', 'Intrusion', 'انغراس'],
    ['extrusion', 'Extrusion', 'بروز'],
    ['avulsion', 'Avulsion', 'انقلاع'],
    ['replanted', 'Replanted', 'معاد زرعه'],
  ],
  appliance: [
    ['bracket', 'Bracket / band', 'حاصرة / طوق'],
    ['retainer', 'Fixed retainer', 'مثبت ثابت'],
    ['spaceMaintainer', 'Space maintainer', 'حافظ مسافة'],
    ['splint', 'Splint', 'جبيرة'],
    ['clasp', 'Denture clasp', 'مشبك طقم'],
  ],
};

/** Plan: branches ADDED after the first release (same rule as above). */
const PLAN_EXTRA: Readonly<Record<string, readonly Branch[]>> = {
  // --- more under the first roots
  extraction: [
    ['coronectomy', 'Coronectomy', 'قطع التاج وترك الجذور'],
    ['alveoloplasty', 'With alveoloplasty', 'مع تسوية العظم السنخي'],
  ],
  restoration: [
    ['bonding', 'Direct bonding / edge build-up', 'بناء تجميلي مباشر'],
    ['diastema', 'Diastema closure', 'إغلاق فراغ'],
    ['replace', 'Replace old filling', 'استبدال حشوة قديمة'],
    ['repair', 'Repair filling', 'إصلاح حشوة'],
  ],
  rct: [
    ['emergency', 'Emergency access', 'فتح إسعافي'],
    ['regenerative', 'Regenerative', 'علاج تجديدي'],
    ['indirectCap', 'Indirect pulp cap', 'تغطية لب غير مباشرة'],
  ],
  retreatment: [
    ['postRemoval', 'Post removal', 'إزالة وتد'],
    ['retrieval', 'Instrument retrieval', 'استخراج أداة مكسورة'],
    ['perforationRepair', 'Perforation repair', 'إصلاح انثقاب'],
  ],
  crown: [
    ['endocrown', 'Endocrown', 'إندوكراون'],
    ['gold', 'Gold', 'ذهب'],
    ['strip', 'Strip crown (composite)', 'تاج شريطي (كومبوزيت)'],
    ['recement', 'Re-cement', 'إعادة تثبيت'],
  ],
  onlay: [
    ['inlay', 'Inlay', 'إنلاي'],
    ['onlay', 'Onlay', 'أونلاي'],
    ['overlay', 'Overlay', 'أوفرلاي'],
  ],
  bridgeAbutment: [['cantilever', 'Cantilever', 'كابولي']],
  bridgePontic: [['cantilever', 'Cantilever', 'كابولي']],
  implant: [
    ['secondStage', 'Second stage (uncovering)', 'المرحلة الثانية (كشف الزرعة)'],
    ['removal', 'Implant removal', 'إزالة زرعة'],
    ['periTreatment', 'Peri-implantitis treatment', 'علاج التهاب حول الزرعة'],
    ['softTissue', 'Soft-tissue graft', 'طعم نسيج رخو'],
    ['attachment', 'Overdenture attachment', 'وصلة طقم فوق الزرعات'],
  ],
  scaling: [
    ['subgingival', 'Subgingival', 'تحت اللثة'],
    ['maintenance', 'Maintenance visit', 'جلسة متابعة لثوية'],
  ],
  perioSurgery: [
    ['gingivectomy', 'Gingivectomy / contouring', 'قطع أو تجميل اللثة'],
    ['rootCoverage', 'Root coverage', 'تغطية الجذر'],
    ['pocketReduction', 'Pocket reduction', 'تقليل الجيوب'],
    ['frenectomy', 'Frenectomy', 'قطع اللجام'],
  ],
  orthoMove: [
    ['spaceClosure', 'Space closure', 'إغلاق مسافة'],
    ['spaceOpening', 'Space opening', 'فتح مسافة'],
    ['distalisation', 'Distalisation', 'إرجاع للخلف'],
    ['torque', 'Torque', 'تورك'],
    ['bracket', 'Bracket / band', 'حاصرة / طوق'],
    ['attachment', 'Aligner attachment', 'ملحق للمصفف'],
  ],
  sealant: [
    ['resin', 'Resin', 'راتنجي'],
    ['gic', '=GIC (glass ionomer)', 'زجاجي أيونومر'],
    ['prr', '=PRR (preventive resin restoration)', 'حشوة راتنجية وقائية'],
  ],
  spaceMaintainer: [['removable', 'Removable', 'متحرك']],
  // --- the new roots
  rootResection: [
    ['hemisection', 'Hemisection', 'شطر السن'],
    ['amputation', 'Root amputation', 'بتر جذر'],
    ['bicuspidisation', 'Bicuspidisation', 'فصل إلى ضاحكين'],
  ],
  splint: [
    ['periodontal', 'Periodontal splint', 'جبيرة لثوية'],
    ['trauma', 'Trauma splint', 'جبيرة رضية'],
    ['retainer', 'Fixed orthodontic retainer', 'مثبت تقويمي ثابت'],
  ],
  occlusalAdjust: [
    ['selective', 'Selective grinding', 'سحل انتقائي'],
    ['highSpot', 'High-spot removal', 'إزالة نقطة عالية'],
  ],
  denture: [
    ['acrylic', 'Acrylic partial', 'جزئي أكريلي'],
    ['cast', 'Cast partial (metal)', 'جزئي معدني'],
    ['flexible', 'Flexible partial', 'جزئي مرن'],
    ['complete', 'Complete denture', 'طقم كامل'],
    ['overdenture', 'Overdenture', 'طقم فوق جذور أو زرعات'],
    ['immediate', 'Immediate denture', 'طقم فوري'],
    ['clasp', 'Clasp / rest on this tooth', 'مشبك / مرتكز على هذا السن'],
  ],
  exposure: [
    ['bonding', 'Exposure and bonding (traction)', 'كشف ولصق (شد تقويمي)'],
    ['operculectomy', 'Operculectomy', 'استئصال الغطاء اللثوي'],
  ],
  lesionSurgery: [
    ['enucleation', 'Enucleation', 'استئصال كامل'],
    ['marsupialisation', 'Marsupialisation', 'تجييب الكيس'],
    ['biopsy', 'Biopsy', 'خزعة'],
    ['curettage', 'Apical curettage', 'تجريف ذروي'],
    ['drainage', 'Incision and drainage', 'شق وتصريف'],
  ],
  replant: [
    ['replantation', 'Replantation', 'إعادة زرع'],
    ['autotransplant', 'Autotransplantation', 'نقل سن ذاتي'],
  ],
  fluoride: [
    ['varnish', 'Fluoride varnish', 'ورنيش الفلورايد'],
    ['sdf', '=SDF (silver diamine fluoride)', 'فلوريد ثنائي أمين الفضة (SDF)'],
    ['remineralising', 'Remineralising', 'إعادة تمعدن'],
    ['infiltration', 'Resin infiltration', 'ارتشاح راتنجي'],
    ['desensitising', 'Desensitising', 'إزالة الحساسية'],
  ],
  recontour: [
    ['enameloplasty', 'Enameloplasty', 'تشكيل المينا'],
    ['microabrasion', 'Microabrasion', 'سحل مجهري'],
  ],
};

const FINDING_SHORTS: Shorts = {
  'missing.denture': { en: 'denture' },
  'pulp.sinusTract': { en: 'sinus tract' },
  'enamelDefect.mih': { ar: 'نقص التمعدن' },
  'malposition.infraOccluded': { en: 'infra-occluded' },
};
/**
 * Findings whose path reads oddly beside the main option's word ("Pocket · calculus", "Discoloured · surface stain"): what a dentist says first. An option that is not listed reads as its
 * path, or, when it already carries a word of its main option ("Root caries", "Missed canal", "Horizontal bone loss"), as its own name (see `plainLabels` in the shared package).
 */
const FINDING_PLAINS: Plains = {
  'missing.congenital': ['Congenitally missing', 'مفقود خلقيا'],
  'missing.unerupted': ['Not erupted yet', 'لم يبزغ بعد'],
  'missing.denture': ['Missing, has a denture', 'مفقود ومعوض بطقم'],
  'missing.spaceClosed': ['Missing, space closed', 'مفقود والمسافة مغلقة'],
  'caries.surface.occlusal': ['Caries · occlusal', 'تسوس · إطباقي'],
  'caries.surface.mesial': ['Caries · mesial', 'تسوس · أنسي'],
  'caries.surface.distal': ['Caries · distal', 'تسوس · وحشي'],
  'caries.surface.buccal': ['Caries · buccal', 'تسوس · دهليزي'],
  'caries.surface.lingual': ['Caries · lingual / palatal', 'تسوس · لساني / حنكي'],
  'caries.surface.cervical': ['Caries · cervical', 'تسوس · عنقي'],
  'caries.surface.incisal': ['Caries · incisal', 'تسوس · قاطعي'],
  'restoration.amalgam': ['Amalgam filling', 'حشوة ملغم'],
  'restoration.composite': ['Composite filling', 'حشوة كومبوزيت'],
  'restoration.gic': ['GIC filling', 'حشوة زجاجي أيونومر'],
  'restoration.temporary': ['Temporary filling', 'حشوة مؤقتة'],
  'restoration.defective': ['Defective filling', 'حشوة معيبة'],
  'restoration.lost': ['Lost / fractured filling', 'حشوة مفقودة / مكسورة'],
  'restoration.overhang': ['Overhanging filling', 'حشوة بحافة زائدة'],
  'restoration.sealant': ['Fissure sealant', 'ساد شقوق'],
  'restoration.ceramic': ['Ceramic restoration', 'ترميم خزفي'],
  'rct.pulpotomy': ['Pulpotomy', 'بتر لب'],
  'crown.ssc': ['Stainless steel crown', 'تاج فولاذي'],
  'implant.periImplantitis': ['Peri-implantitis', 'التهاب حول الزرعة'],
  'implant.mucositis': ['Peri-implant mucositis', 'التهاب الغشاء حول الزرعة'],
  'impacted.full': ['Fully impacted', 'مطمور بالكامل'],
  'impacted.pericoronitis': ['Pericoronitis', 'التهاب حول التاج'],
  'extraction.retainedRoot': ['Retained root', 'جذر متبق'],
  'fractured.crown': ['Crown fracture', 'كسر في التاج'],
  'fractured.crown.noPulp': ['Crown fracture, pulp not exposed', 'كسر في التاج دون انكشاف اللب'],
  'fractured.crown.pulp': ['Crown fracture, pulp exposed', 'كسر في التاج مع انكشاف اللب'],
  'fractured.root': ['Root fracture', 'كسر في الجذر'],
  'fractured.cracked': ['Cracked tooth', 'سن مشروخ'],
  'fractured.cusp': ['Cusp fracture', 'كسر حدبة'],
  'fractured.verticalRoot': ['Vertical root fracture', 'كسر جذر عمودي'],
  'pulp.reversible': ['Reversible pulpitis', 'التهاب لب عكوس'],
  'pulp.irreversible': ['Irreversible pulpitis', 'التهاب لب غير عكوس'],
  'pulp.necrosis': ['Pulp necrosis', 'تموت اللب'],
  'pulp.apicalPeriodontitis': ['Apical periodontitis', 'التهاب حول الذروة'],
  'pulp.acuteAbscess': ['Acute abscess', 'خراج حاد'],
  'pulp.sinusTract': ['Chronic abscess', 'خراج مزمن'],
  'pulp.internalResorption': ['Internal resorption', 'امتصاص داخلي'],
  'pulp.externalResorption': ['External resorption', 'امتصاص خارجي'],
  'pulp.openApex': ['Open apex', 'ذروة مفتوحة'],
  'pulp.calcified': ['Calcified canal', 'قناة متكلسة'],
  'periodontal.pocket45': ['Pocket 4–5 mm', 'جيب 4–5 مم'],
  'periodontal.pocket6': ['Pocket 6 mm or more', 'جيب 6 مم أو أكثر'],
  'periodontal.horizontal': ['Horizontal bone loss', 'فقد عظمي أفقي'],
  'periodontal.vertical': ['Vertical bone defect', 'عيب عظمي عمودي'],
  'periodontal.furcation': ['Furcation involvement', 'إصابة مفترق الجذور'],
  'periodontal.furcation.grade1': ['Furcation · grade 1', 'مفترق الجذور · الدرجة الأولى'],
  'periodontal.furcation.grade2': ['Furcation · grade 2', 'مفترق الجذور · الدرجة الثانية'],
  'periodontal.furcation.grade3': ['Furcation · grade 3', 'مفترق الجذور · الدرجة الثالثة'],
  'periodontal.abscess': ['Gum abscess', 'خراج لثوي'],
  'periodontal.calculus': ['Calculus', 'جير'],
  'discoloured.stain': ['Stains', 'تصبغات'],
  'discoloured.fluorosis': ['Fluorosis', 'تفلور'],
  'discoloured.tetracycline': ['Tetracycline stain', 'تصبغ التتراسيكلين'],
  'discoloured.nonVital': ['Dark tooth', 'سن داكن'],
  'discoloured.whiteSpot': ['White spot', 'بقعة بيضاء'],
  'enamelDefect.hypoplasia': ['Enamel hypoplasia', 'نقص تنسج المينا'],
  'enamelDefect.mih': ['MIH', 'نقص التمعدن (MIH)'],
  'enamelDefect.amelogenesis': ['Amelogenesis imperfecta', 'تكون المينا الناقص'],
  'malposition.rotated': ['Rotated tooth', 'سن ملتف'],
  'malposition.tipped': ['Tipped tooth', 'سن مائل'],
  'malposition.drifted': ['Drifted tooth', 'سن منزاح'],
  'malposition.overErupted': ['Over-erupted tooth', 'سن بازغ زائد'],
  'malposition.infraOccluded': ['Infra-occluded tooth', 'سن منخفض الإطباق'],
  'malposition.ectopic': ['Ectopic tooth', 'سن خارج مكانه'],
  'malposition.crossbite': ['Crossbite', 'عضة معكوسة'],
  'malposition.crowded': ['Crowding', 'ازدحام'],
  'malposition.diastema': ['Diastema', 'فراغ بين الأسنان'],
  'developmental.retainedPrimary': ['Retained primary tooth', 'سن لبني متبق'],
  'developmental.supernumerary': ['Extra tooth', 'سن زائد'],
  'developmental.pegShaped': ['Peg-shaped tooth', 'سن وتدي'],
  'developmental.fused': ['Fused teeth', 'أسنان ملتحمة'],
};

const PLAN_SHORTS: Shorts = {
  'restoration.bonding': { en: 'direct bonding' },
  'exposure.bonding': { en: 'bonding and traction', ar: 'لصق وشد تقويمي' },
  'implant.periTreatment': { en: 'treat peri-implantitis' },
  'perioSurgery.gingivectomy': { en: 'gingivectomy' },
  'splint.retainer': { en: 'fixed retainer' },
  'denture.clasp': { en: 'clasp / rest', ar: 'مشبك / مرتكز' },
};

const branchesOf =(base: Readonly<Record<string, readonly Branch[]>>, extra: Readonly<Record<string, readonly Branch[]>>, id: string): readonly Branch[] | undefined => {
  const all = [...(base[id] ?? []), ...(extra[id] ?? [])];
  return all.length ? all : undefined;
};

// ---------------------------------------------------------------- the tree

const findings: ToothOption[] = TOOTH_STATUSES.map((d) => {
  const kids = branchesOf(FINDING_BRANCHES, FINDING_EXTRA, d.id);
  const children = kids ? build(d.id, kids, FINDING_SHORTS, FINDING_PLAINS) : undefined;
  return {
    id: d.id,
    label: { ...d.label },
    short: { ...d.short },
    // the first 13 roots draw the shape named like them; a later root carries a generic mark of its own
    mark: d.mark ? { ...d.mark } : { shape: d.id as FindingShape, color: d.color },
    ...(children ? { children } : {}),
  };
});

const plan: ToothOption[] = PLAN_ITEMS.map((d) => {
  const kids = branchesOf(PLAN_BRANCHES, PLAN_EXTRA, d.id);
  const children = kids ? build(d.id, kids, PLAN_SHORTS) : undefined;
  return {
    id: d.id,
    label: { ...d.label },
    short: { ...d.short },
    mark: d.mark ? { ...d.mark } : { shape: d.id as PlanShape },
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

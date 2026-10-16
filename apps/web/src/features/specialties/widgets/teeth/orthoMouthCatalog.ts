/**
 * The ORTHODONTIC whole-mouth catalogue: every treatment a dentist can choose for a problem that is not on a tooth (Plan > Other problems > Choose a treatment), in 13 groups (and a 14th that
 * only the clear-aligner specialty shows). ONE typed file of data; `mouthItems.ts` turns it into the picker's tree and `cases/cycle/problemTreatments.ts` holds the rules that suggest items for
 * a problem (they name items by the short `id` below). The owner reviews and edits the words in `docs/ortho-catalogue-review.md`.
 *
 * An item is a name in English and in Arabic (natural dental Arabic, the English abbreviation kept in brackets), a mark (a letter badge for an abbreviation, otherwise a plain shape that
 * the group's colour fills) and the PLAN ROW it writes into (`row`) with the words the plan line gets (`value`, default the English name). The six rows are those of the Orthodontics plan:
 * Appliance, Extractions, Anchorage, Special procedure, Additional dental TTT, Retention. A value that an old preset already has keeps that spelling, so old cases and learned habits still match.
 */
import type { MarkColorId, MarkShape } from '@casecapture/shared';

export type PlanRowName = 'Appliance' | 'Extractions' | 'Anchorage' | 'Special procedure' | 'Additional dental TTT' | 'Retention';

export interface OrthoItem {
  /** One word, unique in the whole catalogue (the rules name items by it). */
  id: string;
  en: string;
  ar: string;
  /** The words of the plan line, when they are not the English name. */
  value?: string;
  /** Another plan row than the group's. */
  row?: PlanRowName;
  /** Letters for an abbreviation (1 to 3). */
  badge?: string;
  shape?: MarkShape;
}

export interface OrthoGroup {
  /** The root id in the picker ("mAppliance"). */
  id: string;
  en: string;
  ar: string;
  row: PlanRowName;
  color: MarkColorId;
  /** Only the clear-aligner specialty lists this group. */
  alignerOnly?: boolean;
  items: readonly OrthoItem[];
}

const it = (id: string, en: string, ar: string, extra: Partial<Omit<OrthoItem, 'id' | 'en' | 'ar'>> = {}): OrthoItem => ({ id, en, ar, ...extra });

export const ORTHO_GROUPS: readonly OrthoGroup[] = [
  {
    id: 'mAligner', en: 'Aligner mechanics', ar: 'ميكانيكا المصففات', row: 'Special procedure', color: 'sky', alignerOnly: true,
    items: [
      it('attachments', 'Attachments', 'مثبّتات المصففات (Attachments)'),
      it('refinement', 'Refinement aligners', 'مصففات التحسين (Refinement)'),
      it('precisionCuts', 'Precision cuts / elastics', 'قطع دقيقة / مطاط'),
    ],
  },
  {
    id: 'mAppliance', en: 'Appliance system', ar: 'نظام الجهاز', row: 'Appliance', color: 'cyan',
    items: [
      it('mbt', 'Conventional brackets (MBT)', 'حاصرات تقليدية (MBT)', { value: 'MBT', badge: 'MBT' }),
      it('roth', 'Roth', 'روث (Roth)', { value: 'Roth' }),
      it('selfLigating', 'Self-ligating', 'حاصرات ذاتية الربط', { value: 'Self-ligating' }),
      it('damon', 'Damon', 'داعون (Damon)', { value: 'Damon' }),
      it('ceramic', 'Ceramic brackets', 'حاصرات خزفية'),
      it('lingual', 'Lingual brackets', 'حاصرات لسانية', { value: 'Lingual' }),
      it('aligners', 'Clear aligners', 'مصففات شفافة', { value: 'Clear aligners' }),
      it('hybrid', 'Hybrid (aligners + fixed)', 'نظام هجين (مصففات + تقويم ثابت)'),
      it('partial', 'Partial fixed (2×4)', 'تقويم ثابت جزئي (2×4)', { badge: '2x4' }),
      it('activePlate', 'Removable active plate', 'صفيحة متحركة فعّالة'),
    ],
  },
  {
    id: 'mExtraction', en: 'Extraction pattern', ar: 'نمط الخلع', row: 'Extractions', color: 'red',
    items: [
      it('none', 'Non-extraction', 'بدون خلع', { value: 'Non-extraction', shape: 'ring' }),
      it('fours', '4 premolars (4s)', 'أربعة ضواحك (الرابعات 4s)', { value: 'UR4 / UL4 / LR4 / LL4', badge: '4s' }),
      it('upper4Lower5', 'Upper 4s + lower 5s', 'الرابعات العلوية + الخامسات السفلية', { badge: '45' }),
      it('fives', 'Upper 5s + lower 5s', 'الخامسات العلوية + الخامسات السفلية', { badge: '5s' }),
      it('upper4', 'Upper 4s only', 'الرابعات العلوية فقط', { value: 'Upper 4s only', badge: 'U4' }),
      it('upper5', 'Upper 5s only', 'الخامسات العلوية فقط', { value: 'UR5 / UL5', badge: 'U5' }),
      it('lowerIncisor', 'Lower incisor', 'قاطع سفلي', { badge: 'LI' }),
      it('lowerPm', 'Lower premolars only', 'الضواحك السفلية فقط', { badge: 'L4' }),
      it('secondMolars', 'Second molars', 'الأرحاء الثانية', { badge: '7s' }),
      it('asymmetric', 'Asymmetric extraction', 'خلع غير متماثل', { shape: 'diamond' }),
      it('firstMolars', 'First molars (poor prognosis)', 'الأرحاء الأولى (إنذار سيئ)', { badge: '6s' }),
      it('serial', 'Serial extraction', 'الخلع التتابعي', { shape: 'star' }),
      it('therapeutic', 'Therapeutic extraction', 'خلع علاجي', { value: 'Therapeutic extraction', shape: 'extraction' }),
    ],
  },
  {
    id: 'mSpace', en: 'Space gaining', ar: 'كسب المسافة', row: 'Special procedure', color: 'sky',
    items: [
      it('ipr', 'Interproximal reduction (IPR)', 'تقليل الملامسات بين السنية (IPR)', { badge: 'IPR' }),
      it('archExpansion', 'Dental arch expansion', 'توسيع القوس السنّي', { shape: 'bar' }),
      it('distalTad', 'Molar distalization (TAD)', 'دفع الأرحاء للخلف (ميني سكرو TAD)', { badge: 'DT' }),
      it('distalAppliance', 'Molar distalization (appliance)', 'دفع الأرحاء للخلف (بجهاز)', { badge: 'DA' }),
      it('proclination', 'Incisor proclination', 'إمالة القواطع للأمام', { shape: 'triangle' }),
      it('regain', 'Space regaining', 'استعادة المسافة', { shape: 'ring' }),
      it('leeway', 'Leeway space preservation (lingual arch)', 'الحفاظ على فراغ الليوواي (قوس لساني)', { badge: 'LA' }),
    ],
  },
  {
    id: 'mAnchorage', en: 'Anchorage', ar: 'الارتكاز', row: 'Anchorage', color: 'violet',
    items: [
      it('minimum', 'Minimum', 'ارتكاز أدنى', { value: 'Minimum', shape: 'dot' }),
      it('moderate', 'Moderate', 'ارتكاز متوسط', { value: 'Moderate', shape: 'diamond' }),
      it('maximum', 'Maximum', 'ارتكاز أقصى', { value: 'Maximum', shape: 'star' }),
      it('tad', 'Miniscrews (TADs)', 'ميني سكرو (TADs)', { value: 'TAD / miniscrew', badge: 'TAD' }),
      it('izTad', 'Infrazygomatic TADs', 'ميني سكرو أسفل عظم الوجنة (IZC)', { badge: 'IZ' }),
      it('palatalTad', 'Palatal TADs', 'ميني سكرو حنكي', { badge: 'PT' }),
      it('tpa', 'Transpalatal arch (TPA)', 'قوس حنكي عرضي (TPA)', { value: 'TPA reinforced', badge: 'TPA' }),
      it('nance', 'Nance button', 'زر نانس (Nance)', { badge: 'NB' }),
      it('lha', 'Lingual holding arch', 'قوس لساني ماسك', { badge: 'LHA' }),
      it('headgear', 'Headgear', 'هيد جير (جهاز خارج الفم)', { value: 'Headgear', badge: 'HG' }),
    ],
  },
  {
    id: 'mExpansion', en: 'Expansion (transverse)', ar: 'التوسيع العرضي', row: 'Special procedure', color: 'green',
    items: [
      it('rme', 'Rapid maxillary expansion (RME)', 'توسيع الفك العلوي السريع (RME)', { value: 'Rapid Maxillary Expansion', badge: 'RME' }),
      it('marpe', 'Miniscrew-assisted expansion (MARPE)', 'توسيع بمساعدة الميني سكرو (MARPE)', { badge: 'MP' }),
      it('sarpe', 'Surgically assisted expansion (SARPE)', 'توسيع بمساعدة جراحية (SARPE)', { badge: 'SP' }),
      it('quadHelix', 'Quad Helix', 'كواد هيليكس (Quad Helix)', { value: 'Quad Helix', badge: 'QH' }),
      it('wArch', 'W-arch', 'قوس W', { badge: 'W' }),
      it('plate', 'Expansion plate', 'صفيحة توسيع', { shape: 'square' }),
      it('crossElastics', 'Cross elastics', 'مطاط متقاطع', { shape: 'hatch' }),
    ],
  },
  {
    id: 'mGrowth', en: 'Growth modification', ar: 'تعديل النمو', row: 'Special procedure', color: 'amber',
    items: [
      it('twinBlock', 'Twin Block', 'توين بلوك (Twin Block)', { badge: 'TB' }),
      it('herbst', 'Herbst', 'جهاز هيربست (Herbst)', { badge: 'HB' }),
      it('forsus', 'Fixed functional (Forsus)', 'جهاز وظيفي ثابت (Forsus)', { badge: 'FS' }),
      it('activator', 'Activator / Bionator', 'أكتيفيتر / بايوناتور', { badge: 'AB' }),
      it('frankel2', 'Frankel FR-II', 'فرانكل الثاني (FR-II)', { badge: 'F2' }),
      it('cervical', 'Cervical headgear', 'هيد جير عنقي', { badge: 'CH' }),
      it('highPull', 'High-pull headgear', 'هيد جير علوي (High-pull)', { badge: 'HP' }),
      it('faceMask', 'Face mask (reverse pull) + RME', 'قناع الوجه (شدّ عكسي) + توسيع سريع (RME)', { badge: 'FM' }),
      it('reverseTb', 'Reverse Twin Block', 'توين بلوك عكسي', { badge: 'RT' }),
      it('frankel3', 'Frankel FR-III', 'فرانكل الثالث (FR-III)', { badge: 'F3' }),
      it('bamp', 'Bone-anchored protraction (BAMP)', 'شدّ للأمام مثبّت بالعظم (BAMP)', { badge: 'BAM' }),
      it('chinCup', 'Chin cup', 'غطاء الذقن (Chin cup)', { badge: 'CC' }),
      it('lipBumper', 'Lip bumper', 'ممتص الشفة (Lip bumper)', { value: 'Lip bumper', badge: 'LB' }),
    ],
  },
  {
    id: 'mVertical', en: 'Vertical control', ar: 'التحكم الرأسي', row: 'Special procedure', color: 'coral',
    items: [
      it('turbos', 'Anterior bite turbos', 'رافعات عضة أمامية', { shape: 'triangle' }),
      it('bitePlate', 'Removable bite plate', 'صفيحة عضة متحركة', { shape: 'square' }),
      it('incisorIntrusion', 'Incisor intrusion (TAD / utility arch)', 'إدخال القواطع (ميني سكرو / قوس يوتيليتي)', { badge: 'II' }),
      it('reverseCurve', 'Reverse curve archwire', 'سلك بانحناء عكسي', { shape: 'ring' }),
      it('postExtrusion', 'Posterior extrusion', 'إخراج الأسنان الخلفية', { shape: 'diamond' }),
      it('molarIntrusion', 'Molar intrusion (TADs)', 'إدخال الأرحاء (ميني سكرو TADs)', { badge: 'MI' }),
      it('biteBlocks', 'Posterior bite blocks', 'رافعات عضة خلفية', { shape: 'bar' }),
      it('verticalElastics', 'Vertical elastics', 'مطاط رأسي', { shape: 'hatch' }),
    ],
  },
  {
    id: 'mMechanics', en: 'Elastics & mechanics', ar: 'المطاط والميكانيكا', row: 'Special procedure', color: 'steel',
    items: [
      it('class2', 'Class II elastics', 'مطاط الصنف الثاني', { badge: 'II' }),
      it('class3', 'Class III elastics', 'مطاط الصنف الثالث', { badge: 'III' }),
      it('midline', 'Midline elastics', 'مطاط الخط الوسطي', { shape: 'bar' }),
      it('box', 'Box elastics', 'مطاط صندوقي', { shape: 'square' }),
      it('triangle', 'Triangle elastics', 'مطاط مثلثي', { shape: 'triangle' }),
      it('closureSliding', 'Space closure (sliding)', 'غلق المسافات (بالانزلاق)', { shape: 'dot' }),
      it('closureLoops', 'Space closure (loops)', 'غلق المسافات (بالعراوي)', { shape: 'ring' }),
      it('enMasse', 'En-masse retraction', 'سحب القواطع كتلةً واحدة (En-masse)', { badge: 'EM' }),
      it('torque', 'Torque correction', 'تصحيح ميلان الجذور (Torque)', { badge: 'TQ' }),
      it('rootParallel', 'Root paralleling', 'توازي الجذور', { shape: 'hatch' }),
    ],
  },
  {
    id: 'mHabits', en: 'Habits & function', ar: 'العادات والوظيفة', row: 'Special procedure', color: 'slate',
    items: [
      it('crib', 'Tongue crib / spurs', 'حاجز اللسان / أشواك', { shape: 'hatch' }),
      it('thumb', 'Thumb-sucking appliance', 'جهاز منع مصّ الإصبع', { shape: 'ring' }),
      it('bead', 'Habit reminder (bead)', 'مذكّر بالعادة (خرزة)', { shape: 'dot' }),
      it('myo', 'Myofunctional therapy', 'العلاج الوظيفي العضلي', { badge: 'MF' }),
      it('ent', 'ENT referral (airway)', 'تحويل لأنف وأذن وحنجرة (المجرى الهوائي)', { row: 'Additional dental TTT', badge: 'ENT' }),
      it('lipEx', 'Lip exercises', 'تمارين الشفتين', { shape: 'bar' }),
      it('speech', 'Speech therapy referral', 'تحويل لعلاج النطق', { row: 'Additional dental TTT', badge: 'ST' }),
    ],
  },
  {
    id: 'mImpacted', en: 'Impacted / missing teeth', ar: 'الأسنان المطمورة / المفقودة', row: 'Special procedure', color: 'grey',
    items: [
      it('exposureClosed', 'Surgical exposure + traction (closed)', 'كشف جراحي + شدّ (مغلق)', { badge: 'SE' }),
      it('exposureOpen', 'Open exposure', 'كشف مفتوح', { badge: 'OE' }),
      it('extractPrimary', 'Extract retained primary tooth', 'خلع السن اللبني المتبقي', { shape: 'extraction' }),
      it('openSpace', 'Open space for eruption', 'فتح مسافة للبزوغ', { shape: 'ring' }),
      it('canineSub', 'Canine substitution', 'استبدال الناب (Canine substitution)', { shape: 'diamond' }),
      it('implantSpace', 'Open space for implant', 'فتح مسافة لزراعة سن', { shape: 'square' }),
      it('autotransplant', 'Autotransplantation', 'زراعة السن ذاتياً (Autotransplantation)', { shape: 'star' }),
    ],
  },
  {
    id: 'mSurgery', en: 'Surgery & team', ar: 'الجراحة والفريق', row: 'Special procedure', color: 'ink',
    items: [
      it('orthognathic', 'Orthognathic surgery referral', 'تحويل لجراحة الفكين', { value: 'Orthognathic referral', row: 'Additional dental TTT', badge: 'OG' }),
      it('leFort', 'Le Fort I', 'لوفور 1 (Le Fort I)', { badge: 'LF' }),
      it('bssoAdv', 'BSSO advancement', 'تقديم الفك السفلي (BSSO)', { badge: 'BA' }),
      it('bssoSet', 'BSSO setback', 'تأخير الفك السفلي (BSSO)', { badge: 'BS' }),
      it('bimax', 'Bimaxillary surgery', 'جراحة الفكين معاً', { badge: 'BM' }),
      it('genio', 'Genioplasty', 'جراحة الذقن (Genioplasty)', { badge: 'GN' }),
      it('decompensation', 'Pre-surgical decompensation', 'إزالة التعويض قبل الجراحة', { shape: 'triangle' }),
      it('accelerated', 'Accelerated orthodontics (piezocision / MOP)', 'تسريع الحركة التقويمية (Piezocision / MOP)', { badge: 'AO' }),
      it('frenectomy', 'Frenectomy', 'قطع اللجام (Frenectomy)', { shape: 'bar' }),
      it('gingivectomy', 'Gingivectomy / crown lengthening', 'استئصال اللثة / إطالة التاج', { badge: 'GC' }),
      it('restorative', 'Restorative referral', 'تحويل للعلاج التحفظي', { value: 'Restorative referral', row: 'Additional dental TTT', badge: 'RR' }),
      it('perio', 'Perio referral', 'تحويل لعلاج اللثة', { value: 'Perio referral', row: 'Additional dental TTT', badge: 'PR' }),
    ],
  },
  {
    id: 'mFinishing', en: 'Finishing & detailing', ar: 'التشطيب والتفاصيل', row: 'Special procedure', color: 'cyan',
    items: [
      it('detailing', 'Detailing bends', 'ثنيات التفاصيل', { shape: 'bar' }),
      it('settling', 'Settling elastics', 'مطاط الاستقرار', { shape: 'hatch' }),
      it('boltonIpr', 'Bolton IPR', 'تقليل الملامسات لتصحيح بولتون (Bolton)', { badge: 'BI' }),
      it('composite', 'Composite build-ups', 'ترميمات كمبوزيت', { value: 'Composite build-up', row: 'Additional dental TTT', badge: 'CB' }),
      it('debond', 'Debond', 'فك الحاصرات (Debond)', { shape: 'dot' }),
    ],
  },
  {
    id: 'mRetention', en: 'Retention', ar: 'التثبيت', row: 'Retention', color: 'slate',
    items: [
      it('hawley', 'Hawley retainer', 'مثبّت هاولي (Hawley)', { value: 'Hawley retainer', shape: 'square' }),
      it('essix', 'Essix (vacuum-formed)', 'مثبّت شفاف (Essix)', { value: 'Essix / vacuum-formed', shape: 'hatch' }),
      it('bondedUpper', 'Fixed bonded retainer (upper)', 'مثبّت ثابت ملصوق (علوي)', { value: 'Fixed bonded retainer', badge: 'FU' }),
      it('bondedLower', 'Fixed bonded retainer (lower)', 'مثبّت ثابت ملصوق (سفلي)', { value: 'Fixed bonded retainer (lower)', badge: 'FL' }),
      it('fiberotomy', 'Fiberotomy (CSF)', 'قطع الألياف اللثوية (CSF)', { badge: 'CSF' }),
      it('positioner', 'Positioner', 'بوزيشنر (Positioner)', { shape: 'diamond' }),
      it('nightWear', 'Long-term night wear', 'ارتداء ليلي طويل الأمد', { shape: 'ring' }),
    ],
  },
];

/** Where the clear-aligner specialty puts things first: its own group, then the appliance group (clear aligners first), then space gaining (IPR first), then the rest. */
export const ALIGNER_FIRST_GROUPS: readonly string[] = ['mAligner', 'mAppliance', 'mSpace'];
export const ALIGNER_FIRST_ITEMS: Readonly<Record<string, readonly string[]>> = { mAppliance: ['aligners'], mSpace: ['ipr'] };

/** An item found by its short id: the group it sits in and the plan-row words it writes. */
export interface OrthoTarget {
  group: OrthoGroup;
  item: OrthoItem;
  /** The picker id ("mAppliance.mbt"). */
  pickerId: string;
  row: PlanRowName;
  value: string;
}

const byId = new Map<string, OrthoTarget>();
for (const group of ORTHO_GROUPS) {
  for (const item of group.items) {
    byId.set(item.id, { group, item, pickerId: `${group.id}.${item.id}`, row: item.row ?? group.row, value: item.value ?? item.en });
  }
}

/** The item with this short id (undefined for an id the catalogue does not have). */
export const orthoItem = (id: string): OrthoTarget | undefined => byId.get(id);

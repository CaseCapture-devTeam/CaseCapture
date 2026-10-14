/**
 * Layout hints for the tools whose fields are built by helpers (so the hint cannot sit on the field's own line): which neighbours read as one
 * pair, and what their short captions are. LAYOUT ONLY: nothing here is a key, a norm or a word of the clinical content, and a field that
 * already carries a hint of its own keeps it. Applied to the form's schema just before it is drawn (`withLayoutHints`), so every specialty's
 * template sees the same pairs. The orthodontic analysis, the cephalometric analysis and the medical risk record their hints on the fields.
 *
 * Per tool, what is paired, and why nothing is where nothing fits, is listed in docs/round-24-checklist.md (the rollout table).
 */
import { both, type Field, type FieldLayout, type WidgetSchema } from './schema';

const pair = (id: string, caption: [string, string], extra: Partial<FieldLayout> = {}): FieldLayout => ({ pair: id, caption: both(caption[0], caption[1]), ...extra });
const titled = (id: string, caption: [string, string], title: [string, string], extra: Partial<FieldLayout> = {}): FieldLayout => ({ ...pair(id, caption, extra), title: both(title[0], title[1]) });

/** tool id → field key → hint. A key inside a repeat group is found there too. */
export const LAYOUT_HINTS: Readonly<Record<string, Readonly<Record<string, FieldLayout>>>> = {
  // right / left of the patient: never mirrored
  tmdExam: {
    lateralR: titled('lateral', ['Right', 'اليمين'], ['Lateral movement', 'الحركة الجانبية'], { side: true }),
    lateralL: pair('lateral', ['Left', 'اليسار'], { side: true }),
    soundR: titled('sounds', ['Right', 'اليمين'], ['Joint sounds', 'أصوات المفصل'], { side: true }),
    soundL: pair('sounds', ['Left', 'اليسار'], { side: true }),
  },
  smileDesign: {
    incisorW: titled('incisor', ['Width', 'العرض'], ['Central incisor, in mm', 'القاطع المركزي بالمم']),
    incisorL: pair('incisor', ['Length', 'الطول']),
  },
  prosthoDiagnosis: {
    ridgeUpper: titled('ridge', ['Upper', 'العلوي'], ['Residual ridge class (Cawood & Howell)', 'صنف الحافة المتبقية (Cawood & Howell)']),
    ridgeLower: pair('ridge', ['Lower', 'السفلي']),
    seibertUpper: titled('seibert', ['Upper', 'العلوي'], ['Ridge defect at a missing tooth (Seibert)', 'عيب الحافة عند سن مفقود (Seibert)']),
    seibertLower: pair('seibert', ['Lower', 'السفلي']),
  },
  sleepScreen: {
    height: titled('body', ['Height', 'الطول'], ['Height and weight', 'الطول والوزن']),
    weight: pair('body', ['Weight', 'الوزن']),
  },
  pedoRisk: {
    dp: titled('primary', ['Decayed (d)', 'متسوس (d)'], ['Primary teeth', 'الأسنان اللبنية']),
    mp: pair('primary', ['Missing (m)', 'مفقود (m)']),
    fp: pair('primary', ['Filled (f)', 'محشو (f)']),
    dt: titled('permanent', ['Decayed (D)', 'متسوس (D)'], ['Permanent teeth', 'الأسنان الدائمة']),
    mt: pair('permanent', ['Missing (M)', 'مفقود (M)']),
    ft: pair('permanent', ['Filled (F)', 'محشو (F)']),
    chronoAge: titled('age', ['Chronological', 'الزمني'], ['Age, in years', 'العمر بالسنوات']),
    dentalAge: pair('age', ['Dental', 'السني']),
  },
  alignerPlan: {
    upperAligners: titled('aligners', ['Upper', 'العلوي'], ['Number of aligners', 'عدد المصففات']),
    lowerAligners: pair('aligners', ['Lower', 'السفلي']),
  },
  implantSite: {
    boneWidth: titled('bone', ['Width', 'العرض'], ['Bone, in mm', 'العظم بالمم']),
    boneHeight: pair('bone', ['Height', 'الارتفاع']),
    mdSpace: titled('space', ['Mesio-distal', 'أنسي أقصي'], ['Space, in mm', 'المسافة بالمم']),
    restSpace: pair('space', ['Inter-occlusal', 'بين الإطباقين']),
    diameter: titled('size', ['Diameter', 'القطر'], ['Planned implant, in mm', 'الزرعة المخططة بالمم']),
    length: pair('size', ['Length', 'الطول']),
  },
  implantSurgery: {
    diameter: titled('size', ['Diameter', 'القطر'], ['Implant, in mm', 'الزرعة بالمم']),
    length: pair('size', ['Length', 'الطول']),
  },
  abutmentEval: {
    crownLength: titled('cr', ['Crown', 'التاج'], ['Crown and root, in mm', 'التاج والجذر بالمم']),
    rootLength: pair('cr', ['Root', 'الجذر']),
  },
  lesion: {
    sizeLong: titled('size', ['Longest', 'الأطول'], ['Size, in mm', 'الحجم بالمم']),
    sizeShort: pair('size', ['Shortest', 'الأقصر']),
  },
  oralLesion: {
    sizeMm: titled('size', ['Largest', 'الأكبر'], ['Size, in mm', 'الحجم بالمم']),
    sizeMm2: pair('size', ['Second', 'الثاني']),
  },
  caseComplexity: {
    anbTyped: titled('typed', ['ANB', 'ANB'], ['Typed values', 'قيم مكتوبة']),
    snmpTyped: pair('typed', ['SN–MP', 'SN–MP']),
    impaTyped: pair('typed', ['IMPA', 'IMPA']),
    openBitePts: titled('counted', ['Open bite', 'العضة المفتوحة'], ['Points you count', 'نقاط تحسبها']),
    crossbitePts: pair('counted', ['Crossbite', 'العضة المتقاطعة']),
    otherPts: pair('counted', ['Other', 'أخرى']),
  },
  canals: {
    percussion: titled('tests', ['Percussion', 'القرع'], ['Pain on testing', 'الألم عند الفحص']),
    palpation: pair('tests', ['Palpation', 'الجس']),
    biteTest: pair('tests', ['Biting', 'العض']),
  },
};

/** The schema with the layout hints of its tool added to the fields that have none. The same object when the tool has none. */
export function withLayoutHints(schema: WidgetSchema): WidgetSchema {
  const hints = LAYOUT_HINTS[schema.id];
  if (!hints) return schema;
  const walk = (fields: readonly Field[]): readonly Field[] =>
    fields.map((f) => {
      const next = f.kind === 'repeat' ? { ...f, fields: walk(f.fields) } : f;
      const h = hints[f.key];
      return h && !f.layout ? ({ ...next, layout: h } as Field) : next;
    });
  return { ...schema, sections: schema.sections.map((s) => ({ ...s, fields: walk(s.fields) })) };
}

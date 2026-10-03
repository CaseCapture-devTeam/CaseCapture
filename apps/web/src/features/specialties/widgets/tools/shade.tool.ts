/**
 * Shade guide (`shade`): VITA classical and 3D-MASTER tab names, per-tooth shade, stump shade, translucency and bleaching history.
 * No numeric norms. Where a published instrument is not freely reusable its text is NOT reproduced.
 */
import { both, type SelectField, type TextField, type ToothPickerField, type WidgetSchema } from '../schema';
import { describeSections, plan } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';


/* ============================================================ shade guide */

export const SHADE_TABS = {
  classical: ['A1', 'A2', 'A3', 'A3.5', 'A4', 'B1', 'B2', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4', 'D2', 'D3', 'D4'],
  master3d: ['0M1', '0M2', '0M3', '1M1', '1M2', '2L1.5', '2L2.5', '2M1', '2M2', '2M3', '2R1.5', '2R2.5', '3L1.5', '3L2.5', '3M1', '3M2', '3M3', '3R1.5', '3R2.5', '4L1.5', '4L2.5', '4M1', '4M2', '4M3', '4R1.5', '4R2.5', '5M1', '5M2', '5M3'],
  bleach: ['BL1', 'BL2', 'BL3', 'BL4'],
  stump: ['ND1', 'ND2', 'ND3', 'ND4', 'ND5', 'ND6', 'ND7', 'ND8', 'ND9'],
} as const;
const ALL_SHADES = [...SHADE_TABS.classical, ...SHADE_TABS.master3d, ...SHADE_TABS.bleach, ...SHADE_TABS.stump];

/** "a2", " A 2 " → "A2"; a name that is not a standard tab → undefined (the dentist may still write it). */
export function canonicalShade(text: string): string | undefined {
  const k = text.replace(/\s+/g, '').toUpperCase();
  return ALL_SHADES.find((s) => s.toUpperCase() === k);
}

const SHADE_SOURCE = 'VITA Zahnfabrik shade guides (VITA classical A1–D4, VITA SYSTEM 3D-MASTER, bleached shades); Ivoclar Natural Die material for stump shades';

const SHADE_TEETH: ToothPickerField = { kind: 'toothPicker', key: 'teeth', many: true, label: both('Teeth this shade is for', 'الأسنان التي ينطبق عليها اللون'), source: 'FDI two-digit notation' };
const SHADE_SYSTEM: SelectField = {
  kind: 'select',
  key: 'system',
  abbr: 'Guide',
  label: both('Shade guide', 'دليل الألوان'),
  source: SHADE_SOURCE,
  options: [
    { value: 'classical', label: both('VITA classical (A1–D4)', 'VITA الكلاسيكي (A1–D4)') },
    { value: 'master3d', label: both('VITA 3D-MASTER', 'VITA 3D-MASTER') },
    { value: 'other', label: both('Other guide', 'دليل آخر') },
  ],
};
const SHADE_TARGET: TextField = {
  kind: 'text',
  key: 'target',
  abbr: 'Target',
  label: both('Target shade (overall)', 'اللون المستهدف (عام)'),
  maxLength: 12,
  suggestions: [...SHADE_TABS.classical, ...SHADE_TABS.master3d, ...SHADE_TABS.bleach],
  source: SHADE_SOURCE,
  docRules: ['A recognised tab name (any letter case) suggests the same name for the Shade row of the plan; any other text is kept as typed and suggests nothing.'],
  suggest: (text) => {
    const tab = canonicalShade(text);
    return tab ? [plan('Shade', tab)] : [];
  },
};
const SHADE_TOOTH_SHADE: TextField = { kind: 'text', key: 'shade', abbr: 'Shade', label: both('Shade', 'اللون'), maxLength: 12, suggestions: [...SHADE_TABS.classical, ...SHADE_TABS.master3d, ...SHADE_TABS.bleach], source: SHADE_SOURCE };
const SHADE_STUMP: TextField = { kind: 'text', key: 'stump', abbr: 'Stump', label: both('Stump (die) shade', 'لون الدعامة'), maxLength: 12, suggestions: [...SHADE_TABS.stump], source: SHADE_SOURCE };
const SHADE_TRANSLUCENCY: SelectField = {
  kind: 'select',
  key: 'translucency',
  abbr: 'Translucency',
  label: both('Translucency', 'الشفافية'),
  source: 'Standard record item',
  options: [
    { value: 'low', label: both('Low (opaque)', 'منخفضة (معتم)') },
    { value: 'medium', label: both('Medium', 'متوسطة') },
    { value: 'high', label: both('High (incisal translucency)', 'عالية (شفافية قاطعة)') },
  ],
};
const SHADE_CHARACTER: TextField = { kind: 'text', key: 'characterisation', abbr: 'Characterisation', label: both('Characterisation (white spots, cracks, mamelons…)', 'التمييزات (بقع بيضاء، شقوق، حدبات…)'), maxLength: 120, source: 'Standard record item' };
const BLEACH_HISTORY: SelectField = {
  kind: 'select',
  key: 'bleaching',
  abbr: 'Bleaching',
  label: both('Bleaching history', 'سوابق التبييض'),
  source: 'Standard record item',
  options: [
    { value: 'none', label: both('None', 'لا يوجد') },
    { value: 'office', label: both('In-office', 'في العيادة') },
    { value: 'home', label: both('At home', 'منزلي') },
    { value: 'both', label: both('Both', 'كلاهما') },
  ],
};
const BLEACH_NOTES: TextField = { kind: 'text', key: 'bleachingNotes', abbr: 'Bleaching notes', label: both('Bleaching notes (when, product, result)', 'ملاحظات التبييض (متى، المنتج، النتيجة)'), maxLength: 120, source: 'Standard record item' };

export const SHADE_SCHEMA: WidgetSchema = {
  id: 'shade',
  version: 1,
  title: both('Shade guide', 'دليل درجات اللون'),
  slideTitle: both('Shade selection', 'اختيار اللون'),
  standard: both('VITA classical and 3D-MASTER tab names; no numeric norms', 'أسماء ألوان VITA الكلاسيكي و3D-MASTER؛ دون معايير رقمية'),
  sections: [
    { id: 'guide', title: both('Guide and target', 'الدليل واللون المستهدف'), fields: [SHADE_SYSTEM, SHADE_TARGET] },
    {
      id: 'teeth',
      title: both('Shade per tooth', 'اللون لكل سن'),
      fields: [
        {
          kind: 'repeat',
          key: 'records',
          label: both('Shades', 'الألوان'),
          itemLabel: both('Shade', 'لون'),
          max: 16,
          heading: (g, i) => {
            const shade = typeof g.shade === 'string' ? g.shade : '';
            const teeth = Array.isArray(g.teeth) ? (g.teeth as string[]).join(', ') : '';
            return both(`Shade ${i + 1}${shade ? ` — ${shade}` : ''}${teeth ? ` (${teeth})` : ''}`, `اللون ${i + 1}${shade ? ` — ${shade}` : ''}${teeth ? ` (${teeth})` : ''}`);
          },
          fields: [SHADE_TEETH, SHADE_TOOTH_SHADE, SHADE_STUMP, SHADE_TRANSLUCENCY, SHADE_CHARACTER],
        },
      ],
    },
    { id: 'bleaching', title: both('Bleaching', 'التبييض'), fields: [BLEACH_HISTORY, BLEACH_NOTES] },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: SHADE_SCHEMA,
  norms: {
    title: 'Shade guide (`shade`)',
    order: 60,
    rows: [
      ...describeSections('shade', SHADE_SCHEMA.sections),

    ],
    confirm: [
      { item: 'Shade names', question: 'Standard VITA classical and 3D-MASTER tab names are suggested while typing; any other text is kept as typed. Agree?' },
    ],
  },
});

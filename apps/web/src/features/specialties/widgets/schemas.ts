/** The declared widgets that run on the schema engine. Their numbers and wording live in `norms*.ts`. */
import { both, type WidgetSchema } from './schema';
import { CEPH_SECTIONS, CEPH_STANDARD, ORTHO_SECTIONS } from './norms';
import { IMPLANT_ITEM, IMPLANT_SITE_FIELDS, IMPLANT_TITLE, implantHeading, implantReview } from './norms.implant';
import { MEDICAL_SCHEMA, PEDO_SCHEMA, SHADE_SCHEMA, SLEEP_SCHEMA, SMILE_SCHEMA, TMD_SCHEMA } from './norms.more';
import { CANAL_FIELDS, CANAL_ITEM, CANAL_TOOTH_ITEM, TOOTH_FIELDS, canalHeading, canalItemHeading, canalQuickAdd, canalReview } from './norms.endo';

export const CEPH_SCHEMA: WidgetSchema = {
  id: 'ceph',
  version: 1,
  title: both('Cephalometric analysis', 'التحليل السيفالومتري'),
  slideTitle: both('Cephalometric analysis', 'التحليل السيفالومتري'),
  standard: CEPH_STANDARD,
  sections: CEPH_SECTIONS,
};

export const ORTHO_SCHEMA: WidgetSchema = {
  id: 'orthoAnalysis',
  version: 1,
  title: both('Orthodontic analysis', 'تحليل التقويم'),
  slideTitle: both('Orthodontic analysis', 'تحليل التقويم'),
  sections: ORTHO_SECTIONS,
};

/** A list of planned sites, one group each (see `norms.implant.ts`). */
export const IMPLANT_SCHEMA: WidgetSchema = {
  id: 'implantSite',
  version: 1,
  title: both('Implant site', 'موضع الزرعة'),
  slideTitle: both('Implant site plan', 'خطة مواضع الزرعات'),
  standard: both('Misch bone divisions and density, ITI timing and loading consensus, and the safety margins named in each entry', 'تصنيف Misch لحجم العظم وكثافته، وإجماع ITI للتوقيت والتحميل، وهوامش الأمان المذكورة في كل بند'),
  sections: [
    {
      id: 'sites',
      title: IMPLANT_TITLE,
      fields: [
        { kind: 'repeat', key: 'sites', label: IMPLANT_TITLE, itemLabel: IMPLANT_ITEM, max: 16, heading: implantHeading, review: (g) => implantReview(g), fields: IMPLANT_SITE_FIELDS },
      ],
    },
  ],
};

/** A list of teeth, each with a list of canals (see `norms.endo.ts`). */
export const CANALS_SCHEMA: WidgetSchema = {
  id: 'canals',
  version: 1,
  title: both('Root canals', 'قنوات الجذور'),
  slideTitle: both('Root canal treatment record', 'سجل علاج قنوات الجذور'),
  standard: both('AAE diagnostic terminology; canal names follow Vertucci and the usual teaching', 'مصطلحات AAE التشخيصية؛ وأسماء القنوات حسب Vertucci والتدريس المعتاد'),
  sections: [
    {
      id: 'teeth',
      title: both('Treated teeth', 'الأسنان المعالجة'),
      fields: [
        {
          kind: 'repeat',
          key: 'teeth',
          label: both('Treated teeth', 'الأسنان المعالجة'),
          itemLabel: CANAL_TOOTH_ITEM,
          max: 16,
          heading: canalHeading,
          review: (g) => canalReview(g),
          fields: [
            ...TOOTH_FIELDS,
            {
              kind: 'repeat',
              key: 'canals',
              label: both('Canals', 'القنوات'),
              itemLabel: CANAL_ITEM,
              max: 8,
              heading: canalItemHeading,
              quickAdd: canalQuickAdd,
              fields: CANAL_FIELDS,
            },
          ],
        },
      ],
    },
  ],
};

export const WIDGET_SCHEMAS: Record<string, WidgetSchema> = {
  ceph: CEPH_SCHEMA,
  orthoAnalysis: ORTHO_SCHEMA,
  implantSite: IMPLANT_SCHEMA,
  canals: CANALS_SCHEMA,
  shade: SHADE_SCHEMA,
  medicalRisk: MEDICAL_SCHEMA,
  pedoRisk: PEDO_SCHEMA,
  smileDesign: SMILE_SCHEMA,
  tmdExam: TMD_SCHEMA,
  sleepScreen: SLEEP_SCHEMA,
};

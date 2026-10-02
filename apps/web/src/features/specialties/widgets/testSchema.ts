/** A small schema that uses every field kind, for the widget tests. Never imported by app code. */
import { both, type WidgetSchema } from './schema';

export const TOY: WidgetSchema = {
  id: 'toy',
  version: 1,
  title: both('Toy', 'لعبة'),
  slideTitle: both('Toy', 'لعبة'),
  sections: [
    {
      id: 'a',
      title: both('A', 'أ'),
      fields: [
        {
          kind: 'number', key: 'sna', label: both('SNA', 'SNA'), unit: '°', min: 50, max: 110,
          norm: { mean: 82, sd: 2 },
          bands: [
            { at: 'high', label: both('Prognathic', 'بارز'), suggest: [{ target: 'problem', hint: 'Skeletal', text: 'Maxillary prognathism' }] },
            { at: 'low', label: both('Retrognathic', 'متراجع'), suggest: [{ target: 'problem', hint: 'Skeletal', text: 'Maxillary deficiency', specialties: ['ortho'] }] },
          ],
        },
        { kind: 'number', key: 'snb', label: both('SNB', 'SNB'), unit: '°', min: 50, max: 110, norm: { mean: 80, sd: 2 } },
        {
          kind: 'computed', key: 'anb', label: both('ANB', 'ANB'), unit: '°', min: -15, max: 20, headline: true,
          from: ['sna', 'snb'], compute: (v) => (v.sna !== undefined && v.snb !== undefined ? v.sna - v.snb : undefined),
          norm: { mean: 2, sd: 2 },
          bands: [
            { at: 'high', label: both('Class II', 'Class II'), suggest: [{ target: 'problem', hint: 'Skeletal', text: 'Class II skeletal' }, { target: 'findings', text: 'Class II' }] },
            { at: 'low', label: both('Class III', 'Class III') },
            { at: 'normal', label: both('Class I', 'Class I') },
          ],
        },
        { kind: 'number', key: 'oj', label: both('Overjet', 'البروز'), unit: 'mm', min: -10, max: 20, norm: { low: 1, high: 3 }, bands: [{ when: { gt: 6 }, label: both('Marked', 'واضح'), tone: 'flag' }] },
        { kind: 'number', key: 'free', label: both('Free', 'حر'), min: 0, max: 10 },
      ],
    },
    {
      id: 'b',
      title: both('B', 'ب'),
      fields: [
        {
          kind: 'select', key: 'molar', label: both('Molar', 'الرحى'),
          options: [
            { value: 'I', label: both('Class I', 'Class I'), tone: 'normal' },
            { value: 'II', label: both('Class II', 'Class II'), tone: 'flag', suggest: [{ target: 'problem', hint: 'Skeletal', text: 'Class II skeletal' }] },
          ],
        },
        {
          kind: 'select', key: 'habits', label: both('Habits', 'العادات'), multi: true,
          options: [{ value: 'digit', label: both('Digit', 'إصبع') }, { value: 'tongue', label: both('Tongue', 'لسان') }],
        },
        {
          kind: 'score', key: 'risk', label: both('Risk', 'خطر'),
          items: [{ key: 'snore', label: both('Snoring', 'شخير') }, { key: 'tired', label: both('Tired', 'تعب') }, { key: 'bp', label: both('Pressure', 'ضغط'), weight: 2 }],
          bands: [{ when: { lt: 2 }, label: both('Low risk', 'منخفض'), tone: 'normal' }, { when: { gte: 2 }, label: both('High risk', 'مرتفع'), tone: 'flag' }],
        },
        { kind: 'toothPicker', key: 'xb', label: both('Crossbite', 'عضة'), many: true },
        { kind: 'text', key: 'note', label: both('Note', 'ملاحظة'), maxLength: 10 },
      ],
    },
  ],
};

/** A schema with a repeat (sites), a read-only computed field, a nested repeat (canals) and a review hook. Never imported by app code. */
export const TOY_REPEAT: WidgetSchema = {
  id: 'toyRepeat',
  version: 1,
  title: both('Toy sites', 'مواضع'),
  slideTitle: both('Toy sites', 'مواضع'),
  sections: [
    {
      id: 'sites',
      title: both('Sites', 'المواضع'),
      fields: [
        { kind: 'text', key: 'plan', label: both('Plan', 'خطة') },
        {
          kind: 'repeat',
          key: 'sites',
          label: both('Sites', 'المواضع'),
          itemLabel: both('Site', 'موضع'),
          max: 4,
          heading: (g, i) => both(`Site ${i + 1}${Array.isArray(g.tooth) && g.tooth[0] ? ` — ${g.tooth[0]}` : ''}`, `موضع ${i + 1}`),
          quickAdd: (parent) => (parent.plan === 'molar' ? [{ label: 'Molar', values: { tooth: ['16'] } }] : [{ label: 'Premolar', values: { tooth: ['14'] } }]),
          review: (g) => [
            ...(g.width === undefined && g.diameter !== undefined ? [{ key: 'nowidth', tone: 'info' as const, text: both('Width not recorded: confirm', 'العرض غير مسجل') }] : []),
            ...(typeof g.width === 'number' && g.width < 3 ? [{ key: 'tiny', tone: 'flag' as const, text: both('Ridge under 3 mm', 'أقل من 3 مم'), suggest: [{ target: 'findings' as const, text: 'Thin ridge' }] }] : []),
          ],
          fields: [
            { kind: 'toothPicker', key: 'tooth', label: both('Tooth', 'السن') },
            {
              kind: 'number', key: 'width', label: both('Bone width', 'عرض العظم'), unit: 'mm', min: 1, max: 20,
              bands: [{ when: { lt: 6 }, label: both('Narrow ridge', 'ضيق'), tone: 'flag', suggest: [{ target: 'problem', hint: 'Bone', text: 'Insufficient bone width' }] }],
            },
            { kind: 'number', key: 'diameter', label: both('Diameter', 'القطر'), unit: 'mm', min: 2, max: 8 },
            {
              kind: 'computed', key: 'margin', label: both('Bone left per side', 'العظم المتبقي'), unit: 'mm', min: -10, max: 10, readOnly: true, from: ['width', 'diameter'],
              compute: (v) => (v.width !== undefined && v.diameter !== undefined ? (v.width - v.diameter) / 2 : undefined),
              bands: [{ when: { lt: 1 }, label: both('Under 1 mm', 'أقل من 1'), tone: 'flag', suggest: [{ target: 'plan', hint: 'Augmentation', text: 'GBR' }] }],
            },
            {
              kind: 'repeat', key: 'canals', label: both('Canals', 'القنوات'), itemLabel: both('Canal', 'قناة'), max: 6,
              quickAdd: (parent) => (Array.isArray(parent.tooth) && parent.tooth[0] === '16' ? [{ label: 'MB1', values: { name: 'MB1' } }, { label: 'MB2', values: { name: 'MB2' } }] : []),
              heading: (g, i) => both(typeof g.name === 'string' ? `Canal ${g.name}` : `Canal ${i + 1}`, `قناة ${i + 1}`),
              fields: [
                { kind: 'text', key: 'name', label: both('Name', 'الاسم'), maxLength: 6, suggestions: ['MB1', 'MB2'] },
                { kind: 'number', key: 'wl', label: both('Working length', 'طول العمل'), unit: 'mm', min: 5, max: 35, norm: { low: 10, high: 30 } },
              ],
            },
          ],
        },
      ],
    },
  ],
};

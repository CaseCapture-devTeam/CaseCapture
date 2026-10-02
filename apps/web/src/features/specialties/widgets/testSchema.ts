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

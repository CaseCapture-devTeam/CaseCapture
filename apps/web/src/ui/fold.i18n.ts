/** Words of the shared folds (`ui/fold.tsx`), English and Arabic, merged into the app's translations as `fold.*`. */

const en = {
  state: { todo: 'Not started', partly: 'In progress', done: 'Done', optional: 'Optional' },
  left_one: '{{count}} left',
  left_other: '{{count}} left',
  count: '{{done}} of {{total}}',
  progress: '{{done}} of {{total}} done',
  stepOf: 'Step {{n}} of {{total}}, {{state}}.',
  next: 'Next: {{name}}',
};

const ar = {
  state: { todo: 'لم تبدأ', partly: 'قيد العمل', done: 'تمّت', optional: 'اختياري' },
  left_zero: 'لا شيء متبقٍّ',
  left_one: 'متبقٍّ واحد',
  left_two: 'متبقّيان',
  left_few: '{{count}} متبقّية',
  left_many: '{{count}} متبقّيًا',
  left_other: '{{count}} متبقّيًا',
  count: '{{done}} من {{total}}',
  progress: 'اكتمل {{done}} من {{total}}',
  stepOf: 'الخطوة {{n}} من {{total}}، {{state}}.',
  next: 'التالي: {{name}}',
};

export const foldI18n = { en, ar };

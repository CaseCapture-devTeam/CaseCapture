import { toothOptionsEditorI18n } from '@/features/toothOptions/i18n';

/** Texts of the option picker shared by both tooth charts (English and Arabic), merged into the app's translations as `toothOptions.*`. */

const en = {
  back: 'Back',
  backTo: 'Back to the list',
  justThis: 'Just {{name}}',
  subHint: 'Choose a kind',
  breadcrumb: 'Options for {{name}}',
  levelHint: 'Choose the kind of {{name}}.',
  orphan: 'Not in your list any more',
  orphanAria: '{{name}} (no longer offered)',
  /** The two editors of the options (the console tab and My templates). */
  editor: toothOptionsEditorI18n.en,
};

const ar = {
  back: 'رجوع',
  backTo: 'رجوع إلى القائمة',
  justThis: '{{name}} فقط',
  subHint: 'اختر النوع',
  breadcrumb: 'خيارات {{name}}',
  levelHint: 'اختر نوع {{name}}.',
  orphan: 'لم يعد في قائمتك',
  orphanAria: '{{name}} (لم يعد متاحاً)',
  editor: toothOptionsEditorI18n.ar,
};

export const toothOptionsI18n = { en, ar };

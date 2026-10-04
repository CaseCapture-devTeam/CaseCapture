/** Texts of the compact photo tile and the photo actions panel on phones (English and Arabic), merged into the app's translations as `photoTile.*`. */

const en = {
  tileLabel: '{{name}}. Opens photo options.',
  tileLabelMarks: '{{name}} ({{marks}}). Opens photo options.',
  sheetDescription: 'Choose what to do with this photo.',
};

const ar: typeof en = {
  tileLabel: '{{name}}. يفتح خيارات الصورة.',
  tileLabelMarks: '{{name}} ({{marks}}). يفتح خيارات الصورة.',
  sheetDescription: 'اختر ما تريد فعله بهذه الصورة.',
};

export const photoTileI18n = { en, ar };

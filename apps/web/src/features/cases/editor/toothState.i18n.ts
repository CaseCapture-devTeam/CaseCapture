/** Texts of the "finished / not finished" control of a tooth (English and Arabic), merged into the app's translations as `toothState.*`. */

const en = {
  markFinished: 'Mark finished',
  notFinished: 'Not finished yet',
  followSteps: 'Follow the steps',
  setByYou: 'Set by you',
};

const ar: typeof en = {
  markFinished: 'تحديد كمكتمل',
  notFinished: 'لم يكتمل بعد',
  followSteps: 'حسب الخطوات',
  setByYou: 'حدّدته أنت',
};

export const toothStateI18n = { en, ar };

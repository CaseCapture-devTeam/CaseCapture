/**
 * The words about what a patient page costs (`patientPage.cost.*`): the line above "Create the patient's page", the refusals, and the one sentence after the
 * page exists. A patient page costs one case, once per case; the first pages of every dentist are free. English and Arabic; merged by `i18n.ts`.
 */

const en = {
  /** The first N pages are free: `total` = N, `count` = how many are left after this one. */
  freeOne: 'Your first patient page is free',
  freeMore: 'Your first {{total}} patient pages are free · {{count}} left after this one',
  freeLast: 'Your first {{total}} patient pages are free · this is the last free one',
  plan: 'Uses 1 credit from your plan ({{count}} left)',
  planLast: 'Uses 1 credit from your plan (the last one)',
  planUnlimited: 'Included in your plan',
  trial: 'Uses 1 of your free trial credits ({{count}} left)',
  trialLast: 'Uses 1 of your free trial credits (the last one)',
  bonus: 'Uses 1 extra credit from your pack ({{count}} left)',
  bonusLast: 'Uses 1 extra credit from your pack (the last one)',
  wallet: 'Uses 1 credit ({{price}})',
  once: 'You pay once for this patient. Updating the page later is free.',
  onceFree: 'Updating the page later is free too.',
  updatesFree: 'Updates are free.',
  paidAgain: 'This patient’s page is already paid for, so making it again is free.',
  needsConnection: 'You are offline. Connect to the internet for a moment to make this page.',
  offlineBlock: 'Connect to the internet for a moment to make this page. Nothing was charged.',
  errorBlock: 'We couldn’t confirm your case just now. Nothing was charged. Please try again in a moment.',
  blockedTrial: 'You have used all your free trial credits. Recharge to make this patient page.',
  blockedLimit: 'You have no credits left. Recharge to make this patient page.',
};

const ar = {
  freeOne: 'أول صفحة مريض لك مجانية',
  freeMore: 'أول {{total}} صفحات مريض لك مجانية · تبقى لك {{count}} بعد هذه',
  freeLast: 'أول {{total}} صفحات مريض لك مجانية · هذه آخر صفحة مجانية',
  plan: 'تستهلك رصيدا واحدا من باقتك (تبقى {{count}})',
  planLast: 'تستهلك رصيدا واحدا من باقتك (آخر رصيد)',
  planUnlimited: 'مشمولة في باقتك',
  trial: 'تستهلك رصيدا واحدا من رصيد التجربة المجانية (تبقى {{count}})',
  trialLast: 'تستهلك رصيدا واحدا من رصيد التجربة المجانية (آخر رصيد)',
  bonus: 'تستهلك رصيدا إضافيا واحدا من حزمتك (تبقى {{count}})',
  bonusLast: 'تستهلك رصيدا إضافيا واحدا من حزمتك (آخر رصيد)',
  wallet: 'تستهلك رصيدا واحدا ({{price}})',
  once: 'تدفع مرة واحدة لهذا المريض. تحديث الصفحة لاحقا مجاني.',
  onceFree: 'تحديث الصفحة لاحقا مجاني أيضا.',
  updatesFree: 'التحديثات مجانية.',
  paidAgain: 'صفحة هذا المريض مدفوعة بالفعل، لذا إنشاؤها من جديد مجاني.',
  needsConnection: 'أنت غير متصل بالإنترنت. اتصل لحظة لإنشاء هذه الصفحة.',
  offlineBlock: 'اتصل بالإنترنت لحظة لإنشاء هذه الصفحة. لم يخصم شيء.',
  errorBlock: 'تعذر تأكيد حالتك الآن. لم يخصم شيء. حاول مرة أخرى بعد قليل.',
  blockedTrial: 'استخدمت كل رصيد التجربة المجانية. اشحن رصيدك لإنشاء صفحة المريض هذه.',
  blockedLimit: 'لم يتبق لديك رصيد. اشحن رصيدك لإنشاء صفحة المريض هذه.',
};

export const patientPageCostWords = { en, ar };

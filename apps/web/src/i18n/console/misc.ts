import { GOVERNORATE_NAMES } from '@casecapture/shared';

/** Dentist-facing additions that come with the Owner Console: practice questions, legal pages, owner switches. */

const profileEn = {
  onboardTitle: 'Tell us about your practice',
  onboardBody: 'Four quick, optional questions. They help us improve CaseCapture for dentists like you. Nothing here is about your patients.',
  cardTitle: 'About your practice',
  cardSubtitle: 'Optional. Helps us understand where dentists work and what they treat.',
  governorate: 'Governorate',
  city: 'City or area',
  cityHint: 'For example Nasr City',
  specialty: 'Main specialty',
  clinicType: 'Where do you work?',
  choose: 'Choose…',
  marketing: 'Send me tips and offers by email',
  marketingHint: 'Only occasional emails. You can turn this off any time here.',
  notNow: 'Not now',
  saved: 'Thank you, saved',
  saveFailed: 'Couldn’t save right now. Check your connection and try again.',
  needsInternet: 'Connect to the internet to save',
  governorates: GOVERNORATE_NAMES.en,
  clinicTypes: { private: 'Private clinic', center: 'Dental center', hospital: 'Hospital', university: 'University', other: 'Other' },
};

const profileAr = {
  onboardTitle: 'حدّثنا عن ممارستك',
  onboardBody: 'أربعة أسئلة سريعة واختيارية. تساعدنا على تحسين كيس كابتشر لأطباء مثلك. لا شيء هنا يخص مرضاك.',
  cardTitle: 'عن ممارستك',
  cardSubtitle: 'اختياري. يساعدنا على فهم أماكن عمل الأطباء وما يعالجونه.',
  governorate: 'المحافظة',
  city: 'المدينة أو المنطقة',
  cityHint: 'مثل مدينة نصر',
  specialty: 'التخصص الرئيسي',
  clinicType: 'أين تعمل؟',
  choose: 'اختر…',
  marketing: 'أرسلوا لي نصائح وعروضًا بالبريد الإلكتروني',
  marketingHint: 'رسائل قليلة ومتباعدة. يمكنك إيقاف ذلك هنا في أي وقت.',
  notNow: 'ليس الآن',
  saved: 'شكرًا لك، تم الحفظ',
  saveFailed: 'تعذّر الحفظ الآن. تحقق من اتصالك وحاول مرة أخرى.',
  needsInternet: 'اتصل بالإنترنت للحفظ',
  governorates: GOVERNORATE_NAMES.ar,
  clinicTypes: { private: 'عيادة خاصة', center: 'مركز أسنان', hospital: 'مستشفى', university: 'جامعة', other: 'أخرى' },
};

const legalEn = {
  terms: 'Terms of use',
  privacy: 'Privacy policy',
  termsShort: 'Terms of use',
  privacyShort: 'Privacy policy',
  version: 'Version {{version}}',
  back: 'Back to CaseCapture',
  loadFailed: 'We couldn’t load this page. Check your connection and try again.',
  empty: 'This page has not been written yet.',
};
const legalAr = {
  terms: 'شروط الاستخدام',
  privacy: 'سياسة الخصوصية',
  termsShort: 'شروط الاستخدام',
  privacyShort: 'سياسة الخصوصية',
  version: 'الإصدار {{version}}',
  back: 'العودة إلى كيس كابتشر',
  loadFailed: 'تعذّر تحميل هذه الصفحة. تحقق من اتصالك وحاول مرة أخرى.',
  empty: 'لم تُكتب هذه الصفحة بعد.',
};

const appConfigEn = {
  maintenanceDefault: 'We are doing some maintenance. Your cases are safe on this device.',
  featureOff: 'Switched off for now by the CaseCapture team.',
  helpTitle: 'Help & contact',
  helpSubtitle: 'Need a hand? Reach the CaseCapture team.',
  whatsapp: 'Chat on WhatsApp',
  whatsappText: 'Hello CaseCapture team, I need some help.',
  noContact: 'Support contact details are not available right now.',
};
const appConfigAr = {
  maintenanceDefault: 'نجري بعض أعمال الصيانة. حالاتك آمنة على هذا الجهاز.',
  featureOff: 'أوقفها فريق كيس كابتشر مؤقتًا.',
  helpTitle: 'المساعدة والتواصل',
  helpSubtitle: 'تحتاج إلى مساعدة؟ تواصل مع فريق كيس كابتشر.',
  whatsapp: 'محادثة على واتساب',
  whatsappText: 'مرحبًا فريق كيس كابتشر، أحتاج إلى مساعدة.',
  noContact: 'بيانات التواصل مع الدعم غير متاحة حاليًا.',
};

export const profile = { en: profileEn, ar: profileAr };
export const legal = { en: legalEn, ar: legalAr };
export const appConfig = { en: appConfigEn, ar: appConfigAr };

/** New strings for screens that already exist (merged into `auth` and `account`). */
export const authExtra = {
  en: {
    register: {
      agreePrefix: 'I agree to the',
      agreeAnd: 'and the',
      agreeRequired: 'Please agree to continue.',
      closedTitle: 'Registration is closed',
      closedBody: 'We are not accepting new accounts right now. Get in touch and we will help you.',
      contactWhatsapp: 'Contact us on WhatsApp',
      contactEmail: 'Contact us by email',
    },
    errors: { registration_closed: 'Registration is closed right now. Please contact support.' },
  },
  ar: {
    register: {
      agreePrefix: 'أوافق على',
      agreeAnd: 'و',
      agreeRequired: 'يرجى الموافقة للمتابعة.',
      closedTitle: 'التسجيل مغلق',
      closedBody: 'لا نقبل حسابات جديدة حاليًا. تواصل معنا وسنساعدك.',
      contactWhatsapp: 'تواصل معنا على واتساب',
      contactEmail: 'تواصل معنا عبر البريد',
    },
    errors: { registration_closed: 'التسجيل مغلق حاليًا. يرجى التواصل مع الدعم.' },
  },
};
export const accountExtra = {
  en: {
    syncPausedTitle: 'Syncing is paused until you verify your email',
    syncPausedBody: 'Your cases are safe and keep working on this device. Confirm your email address to start syncing again.',
    syncPausedCheck: 'I verified it',
  },
  ar: {
    syncPausedTitle: 'المزامنة متوقفة حتى تؤكد بريدك الإلكتروني',
    syncPausedBody: 'حالاتك آمنة وتواصل العمل على هذا الجهاز. أكّد عنوان بريدك لتبدأ المزامنة من جديد.',
    syncPausedCheck: 'لقد أكّدته',
  },
};

/** "Change my e-mail" (Settings → Account), the page the confirmation link opens, and the "Did you mean gmail.com?" hint at sign-up. */
export const emailChange = {
  en: {
    change: 'Change',
    changeLabel: 'Change my email',
    title: 'Change your email',
    intro: 'We will send a confirmation link to the new address. Your email changes only when you open that link.',
    newEmail: 'New email address',
    password: 'Your password',
    passwordHint: 'We ask for it to make sure it is you.',
    send: 'Send confirmation',
    sending: 'Sending…',
    sentTitle: 'Check your new inbox',
    sent: 'We sent a link to <b>{{email}}</b>. Your email changes when you open it.',
    sentOld: 'Until then, <b>{{old}}</b> keeps working to log in. The link works for 24 hours.',
    sentSpam: 'Not there? Look in the spam folder.',
    didYouMean: 'Did you mean <b>{{email}}</b>?',
    didYouMeanApply: 'Use {{email}}',
    errors: {
      wrong_password: 'That password is not correct.',
      email_unchanged: 'That is already your email.',
    },
    confirm: {
      title: 'Confirm your new email',
      working: 'Confirming your new email…',
      okTitle: 'Your email is changed',
      ok: 'Your email is now <b>{{email}}</b>. Use it to log in from now on.',
      failTitle: 'We could not confirm this link',
      fail: 'This link is invalid, already used, or expired. You can ask for a new one in Settings.',
      takenTitle: 'That email is already used',
      taken: 'Another account already uses this email address, so nothing was changed. You can try another address in Settings.',
      continue: 'Continue',
      toLogin: 'Go to log in',
    },
  },
  ar: {
    change: 'تغيير',
    changeLabel: 'تغيير بريدي الإلكتروني',
    title: 'تغيير بريدك الإلكتروني',
    intro: 'سنرسل رابط تأكيد إلى العنوان الجديد. لن يتغير بريدك إلا عند فتح هذا الرابط.',
    newEmail: 'البريد الإلكتروني الجديد',
    password: 'كلمة المرور',
    passwordHint: 'نطلبها للتأكد أنك أنت.',
    send: 'إرسال رابط التأكيد',
    sending: 'جارٍ الإرسال…',
    sentTitle: 'تفقّد بريدك الجديد',
    sent: 'أرسلنا رابطًا إلى <b>{{email}}</b>. يتغير بريدك عند فتحه.',
    sentOld: 'حتى ذلك الحين يظل <b>{{old}}</b> يعمل لتسجيل الدخول. الرابط صالح لمدة 24 ساعة.',
    sentSpam: 'لم يصل؟ ابحث في مجلد الرسائل غير المرغوب فيها.',
    didYouMean: 'هل تقصد <b>{{email}}</b>؟',
    didYouMeanApply: 'استخدم {{email}}',
    errors: {
      wrong_password: 'كلمة المرور غير صحيحة.',
      email_unchanged: 'هذا هو بريدك الحالي بالفعل.',
    },
    confirm: {
      title: 'تأكيد بريدك الجديد',
      working: 'جارٍ تأكيد بريدك الجديد…',
      okTitle: 'تم تغيير بريدك',
      ok: 'بريدك الآن هو <b>{{email}}</b>. استخدمه لتسجيل الدخول من الآن.',
      failTitle: 'تعذّر تأكيد هذا الرابط',
      fail: 'هذا الرابط غير صالح أو سبق استخدامه أو انتهت صلاحيته. يمكنك طلب رابط جديد من الإعدادات.',
      takenTitle: 'هذا البريد مستخدم بالفعل',
      taken: 'يستخدم حساب آخر هذا البريد الإلكتروني، لذلك لم يتغير شيء. يمكنك تجربة عنوان آخر من الإعدادات.',
      continue: 'متابعة',
      toLogin: 'الذهاب إلى تسجيل الدخول',
    },
  },
};

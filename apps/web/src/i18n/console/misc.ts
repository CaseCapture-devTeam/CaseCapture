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

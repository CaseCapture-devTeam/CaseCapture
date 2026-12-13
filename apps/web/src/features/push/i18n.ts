/** Texts of the phone notifications (English and Arabic), merged into the app's translations as `push.*`. The words of the notifications themselves are in public/push-sw.js. */

const en = {
  failed: 'Could not turn on notifications. Please try again.',
  failedOff: 'Could not turn off notifications. Please try again.',
  notReady: 'CaseCapture is still getting ready on this phone. Try again in a minute.',
  privacy: 'A notification never contains patient details.',
  card: {
    title: 'Get notified on this phone',
    body: 'When your team, our support or your account has news, your phone tells you, even when CaseCapture is closed.',
    turnOn: 'Turn on notifications',
    notNow: 'Not now',
    done: 'Notifications are on for this phone',
    installTitle: 'On an iPhone, add CaseCapture to your Home Screen first',
    installBody: 'Apple only lets an app on the Home Screen send notifications. Add it, open it from there, then turn notifications on.',
    installCta: 'Show me how',
  },
  settings: {
    label: 'Notifications on this phone',
    working: 'One moment…',
    unsupported: 'This browser cannot show notifications.',
    needsInstall: 'On an iPhone or iPad, add CaseCapture to your Home Screen first. Then open it from there and switch this on.',
    blocked: "Notifications are blocked for CaseCapture in this browser. Allow them in the browser's site settings, then switch this on.",
    on: 'This phone tells you when your team, our support or your account has news, even when CaseCapture is closed.',
    off: 'Switch this on to hear from your team, our support and your account, even when CaseCapture is closed.',
  },
  sound: {
    label: 'Sound for notifications',
    hint: 'Plays a short sound when CaseCapture is open. When it is closed, your phone uses its own notification sound.',
  },
};

const ar = {
  failed: 'تعذر تشغيل الإشعارات. حاول مرة أخرى.',
  failedOff: 'تعذر إيقاف الإشعارات. حاول مرة أخرى.',
  notReady: 'ما زال CaseCapture يجهز نفسه على هذا الهاتف. حاول مرة أخرى بعد دقيقة.',
  privacy: 'لا يحتوي الإشعار أبدا على أي بيانات عن المريض.',
  card: {
    title: 'احصل على الإشعارات على هذا الهاتف',
    body: 'عندما يكون هناك جديد من فريقك أو من الدعم لدينا أو في حسابك، سيخبرك هاتفك حتى لو كان CaseCapture مغلقا.',
    turnOn: 'تشغيل الإشعارات',
    notNow: 'ليس الآن',
    done: 'الإشعارات تعمل على هذا الهاتف',
    installTitle: 'على الآيفون، أضف CaseCapture إلى الشاشة الرئيسية أولا',
    installBody: 'تسمح Apple بإرسال الإشعارات فقط للتطبيقات المضافة إلى الشاشة الرئيسية. أضفه، وافتحه من هناك، ثم شغل الإشعارات.',
    installCta: 'أرني الطريقة',
  },
  settings: {
    label: 'الإشعارات على هذا الهاتف',
    working: 'لحظة من فضلك…',
    unsupported: 'هذا المتصفح لا يدعم عرض الإشعارات.',
    needsInstall: 'على الآيفون أو الآيباد، أضف CaseCapture إلى الشاشة الرئيسية أولا، ثم افتحه من هناك وشغل هذا الخيار.',
    blocked: 'الإشعارات محظورة لـ CaseCapture في هذا المتصفح. اسمح بها من إعدادات الموقع في المتصفح، ثم شغل هذا الخيار.',
    on: 'سيخبرك هذا الهاتف عندما يكون هناك جديد من فريقك أو من الدعم لدينا أو في حسابك، حتى لو كان CaseCapture مغلقا.',
    off: 'شغل هذا الخيار لتصلك أخبار فريقك والدعم وحسابك حتى عندما يكون CaseCapture مغلقا.',
  },
  sound: {
    label: 'صوت للإشعارات',
    hint: 'يشغل صوتا قصيرا عندما يكون CaseCapture مفتوحا. وعندما يكون مغلقا يستخدم هاتفك صوت الإشعارات الخاص به.',
  },
};

export const pushI18n = { en, ar };

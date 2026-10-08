/** Texts of the phone notifications (English and Arabic), merged into the app's translations as `push.*`. The words of the notifications themselves are in public/push-sw.js. */

const en = {
  failed: 'Could not turn on notifications. Please try again.',
  failedOff: 'Could not turn off notifications. Please try again.',
  notReady: 'CaseCapture is still getting ready on this phone. Try again in a minute.',
  privacy: 'A notification only says who did something on a shared case. It never contains patient details.',
  card: {
    title: 'Get notified on this phone',
    body: 'When a colleague comments, mentions you, or it is your turn, your phone tells you, even when CaseCapture is closed.',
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
    on: 'This phone tells you when a colleague comments, mentions you, or it is your turn.',
    off: 'Switch this on to hear about shared cases even when CaseCapture is closed.',
  },
};

const ar = {
  failed: 'تعذّر تشغيل الإشعارات. حاول مرة أخرى.',
  failedOff: 'تعذّر إيقاف الإشعارات. حاول مرة أخرى.',
  notReady: 'ما زال CaseCapture يجهّز نفسه على هذا الهاتف. حاول مرة أخرى بعد دقيقة.',
  privacy: 'يخبرك الإشعار فقط بمن قام بإجراء على حالة مشتركة، ولا يحتوي أبدًا على أي بيانات عن المريض.',
  card: {
    title: 'احصل على الإشعارات على هذا الهاتف',
    body: 'عندما يعلّق زميل أو يشير إليك أو يحين دورك، سيخبرك هاتفك حتى لو كان CaseCapture مغلقًا.',
    turnOn: 'تشغيل الإشعارات',
    notNow: 'ليس الآن',
    done: 'الإشعارات تعمل على هذا الهاتف',
    installTitle: 'على الآيفون، أضف CaseCapture إلى الشاشة الرئيسية أولًا',
    installBody: 'تسمح Apple بإرسال الإشعارات فقط للتطبيقات المضافة إلى الشاشة الرئيسية. أضفه، وافتحه من هناك، ثم شغّل الإشعارات.',
    installCta: 'أرني الطريقة',
  },
  settings: {
    label: 'الإشعارات على هذا الهاتف',
    working: 'لحظة من فضلك…',
    unsupported: 'هذا المتصفح لا يدعم عرض الإشعارات.',
    needsInstall: 'على الآيفون أو الآيباد، أضف CaseCapture إلى الشاشة الرئيسية أولًا، ثم افتحه من هناك وشغّل هذا الخيار.',
    blocked: 'الإشعارات محظورة لـ CaseCapture في هذا المتصفح. اسمح بها من إعدادات الموقع في المتصفح، ثم شغّل هذا الخيار.',
    on: 'سيخبرك هذا الهاتف عندما يعلّق زميل أو يشير إليك أو يحين دورك.',
    off: 'شغّل هذا الخيار لتعرف ما يجري في الحالات المشتركة حتى عندما يكون CaseCapture مغلقًا.',
  },
};

export const pushI18n = { en, ar };

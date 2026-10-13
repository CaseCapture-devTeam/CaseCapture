/** Texts of the live line (English and Arabic), merged into the app's translations as `live.*`: the sync panel's small line and the Sync details rows. */

const en = {
  // The small line in the sync panel, under "Last synced".
  panel: {
    open: 'Live: connected',
    retry: 'Live: reconnecting…',
    off: 'Live: off',
  },
  // The "Live line" block of the Sync details screen.
  title: 'Live line',
  hint: 'The always-open line that tells this device the moment something changes on your other devices.',
  state: 'State',
  states: {
    open: 'Connected',
    connecting: 'Connecting…',
    retry: 'Reconnecting…',
    off: 'Off',
  },
  since: 'In this state since',
  lastMessage: 'Last message from the server',
  tries: 'Tries since it last connected',
  lastClose: 'Last close code',
  never: 'Never',
  none: 'None yet',
  // The instant mirror: small changes travel straight between your devices through this line, locked with your account key.
  mirror: {
    label: 'Instant mirror',
    on: 'On',
    noKey: 'Off: this device has no account key',
    lineClosed: 'Off: live line closed',
    oldServer: 'Off: our server does not carry it yet',
    noDrive: 'Off: Google Drive is not connected on this device',
  },
};

const ar = {
  panel: {
    open: 'مباشر: متصل',
    retry: 'مباشر: جارٍ إعادة الاتصال…',
    off: 'مباشر: متوقف',
  },
  title: 'الخط المباشر',
  hint: 'الخط المفتوح دائمًا الذي يخبر هذا الجهاز لحظة حدوث أي تغيير على أجهزتك الأخرى.',
  state: 'الحالة',
  states: {
    open: 'متصل',
    connecting: 'جارٍ الاتصال…',
    retry: 'جارٍ إعادة الاتصال…',
    off: 'متوقف',
  },
  since: 'في هذه الحالة منذ',
  lastMessage: 'آخر رسالة من الخادم',
  tries: 'المحاولات منذ آخر اتصال',
  lastClose: 'آخر رمز إغلاق',
  never: 'أبدًا',
  none: 'لا يوجد بعد',
  mirror: {
    label: 'المرآة الفورية',
    on: 'تعمل',
    noKey: 'متوقفة: هذا الجهاز لا يملك مفتاح الحساب',
    lineClosed: 'متوقفة: الخط المباشر مغلق',
    oldServer: 'متوقفة: خادمنا لا يدعمها بعد',
    noDrive: 'متوقفة: جوجل درايف غير متصل على هذا الجهاز',
  },
};

export const liveI18n = { en, ar };

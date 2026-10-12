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
};

export const liveI18n = { en, ar };

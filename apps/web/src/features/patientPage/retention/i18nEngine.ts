/**
 * The dentist's words for the patient engine's free cases (merged into the app's translations as `patientEngine.*`): the small "Free: 2 of 3 cases" meter, the calm locked card (what Pro would do, the dentist's own
 * missed numbers, Upgrade), the chips at the head of Patient feedback, the portfolio badge progress and the slim Home row. Plain, benefit-led words for a dentist.
 */

/** Arabic has six plural forms; the app writes all six (the same pattern as `feedback.summary.based`). */
const arPlural = (name: string, f: { zero: string; one: string; two: string; few: string; many: string; other: string }): Record<string, string> =>
  Object.fromEntries((['zero', 'one', 'two', 'few', 'many', 'other'] as const).map((k) => [`${name}_${k}`, f[k]]));

const en = {
  meter: {
    free: 'Free: {{used}} of {{free}} cases',
    aria: '{{used}} of {{free}} free cases used',
    none: 'No free cases',
    pro: 'Pro',
    proAria: 'Pro: no limit on cases',
  },
  lock: {
    title: 'Your {{free}} free cases are used',
    titleZero: 'This is part of Pro',
    body: 'Reminders, check-ins after surgery, patient phone notifications and review buttons work on your first {{free}} cases. Pro keeps them working on every case.',
    bodyZero: 'Reminders, check-ins after surgery, patient phone notifications and review buttons are part of Pro.',
    gain: 'Pro reminds late patients for you, checks in after surgery and invites the patients who finish to review you on Google and Facebook.',
    silent_one: '{{count}} patient has been silent for {{weeks}}+ weeks: Pro would remind them for you.',
    silent_other: '{{count}} patients have been silent for {{weeks}}+ weeks: Pro would remind them for you.',
    finished_one: '{{count}} patient finished this month: Pro would invite them to review you.',
    finished_other: '{{count}} patients finished this month: Pro would invite them to review you.',
    always: 'Patients can always rate their visits. Only the extras are limited.',
    upgrade: 'Upgrade to Pro',
  },
  left_one: '{{count}} free case left',
  left_other: '{{count}} free cases left',
  leftNone: 'No free case left',
  chips: {
    group: 'Set up patient feedback',
    reminders: 'Patient reminders',
    remindersOn: 'On',
    remindersOff: 'Off',
    reviews: 'Review links',
    reviewsSet: 'Set',
    reviewsNotSet: 'Not set',
    reviewsPro: 'Pro',
    portfolio: 'Portfolio rating',
    portfolioOn: 'On',
    portfolioOff: 'Off',
    portfolioNeeds: 'Needs {{need}} ratings',
    portfolioPro: 'Pro',
    portfolioClosed: 'Opens at {{need}} cases',
  },
  badge: {
    title: 'Your portfolio rating badge',
    progress: '{{count}} of {{need}} patients have rated you',
    ready: 'Ready: {{count}} patients have rated you. Switch it on in your Public portfolio.',
    showing: 'Showing on your public page: {{count}} patients.',
    locked: 'Your free cases cover {{free}} patients and the badge needs {{need}}. With Pro it counts every patient.',
    open: 'Open Public portfolio',
  },
  caseLine: {
    used: 'This page uses one of your {{free}} free cases for reminders, check-ins and review buttons.',
    open: 'This page can use reminders, check-ins and review buttons. Free cases left: {{left}} of {{free}}.',
  },
  settings: {
    title: 'Free cases',
    free: 'Reminders, check-ins, patient phone notifications and review buttons are free on your first {{free}} cases. After that they are part of Pro.',
    pro: 'You are on Pro: they work on every case.',
  },
  details: {
    restricted_one: 'These details cover your free case. Pro covers every case.',
    restricted_other: 'These details cover your {{count}} free cases. Pro covers every case.',
    startFree: 'Your first {{free}} cases get these details free. Make a patient page with Patient reminders on to start.',
  },
  row: {
    title: 'Patient feedback',
    open: 'Open Patient feedback',
    empty: 'No ratings yet',
    emptyHint: 'Patients rate each visit on their page.',
    needsLook_one: '{{count}} needs a look',
    needsLook_other: '{{count}} need a look',
    allWell: 'All well',
    trend: 'Average rating by month, last 6 months',
    from_one: 'from {{count}} rating',
    from_other: 'from {{count}} ratings',
  },
};

const ar = {
  meter: {
    free: 'مجاني: {{used}} من {{free}} حالات',
    aria: 'استُخدمت {{used}} من {{free}} حالات مجانية',
    none: 'بلا حالات مجانية',
    pro: 'برو',
    proAria: 'برو: بلا حدّ للحالات',
  },
  lock: {
    title: 'انتهت حالاتك المجانية ({{free}})',
    titleZero: 'هذا جزء من برو',
    body: 'التذكيرات ومتابعة ما بعد الجراحة وإشعارات هاتف المريض وأزرار التقييم تعمل على أول {{free}} حالات لديك. برو يُبقيها تعمل على كل الحالات.',
    bodyZero: 'التذكيرات ومتابعة ما بعد الجراحة وإشعارات هاتف المريض وأزرار التقييم جزء من برو.',
    gain: 'برو يذكّر المرضى المتأخرين نيابةً عنك، ويطمئن عليهم بعد الجراحة، ويدعو من أنهوا علاجهم إلى تقييمك على جوجل وفيسبوك.',
    ...arPlural('silent', {
      zero: 'لا مرضى صامتون: برو سيذكّر من يتأخر نيابةً عنك.',
      one: 'مريض واحد صامت منذ {{weeks}}+ أسابيع: برو كان سيذكّره نيابةً عنك.',
      two: 'مريضان صامتان منذ {{weeks}}+ أسابيع: برو كان سيذكّرهما نيابةً عنك.',
      few: '{{count}} مرضى صامتون منذ {{weeks}}+ أسابيع: برو كان سيذكّرهم نيابةً عنك.',
      many: '{{count}} مريضًا صامتًا منذ {{weeks}}+ أسابيع: برو كان سيذكّرهم نيابةً عنك.',
      other: '{{count}} مريض صامتون منذ {{weeks}}+ أسابيع: برو كان سيذكّرهم نيابةً عنك.',
    }),
    ...arPlural('finished', {
      zero: 'لم يُنهِ مريض علاجه هذا الشهر.',
      one: 'أنهى مريض واحد علاجه هذا الشهر: برو كان سيدعوه إلى تقييمك.',
      two: 'أنهى مريضان علاجهما هذا الشهر: برو كان سيدعوهما إلى تقييمك.',
      few: 'أنهى {{count}} مرضى علاجهم هذا الشهر: برو كان سيدعوهم إلى تقييمك.',
      many: 'أنهى {{count}} مريضًا علاجهم هذا الشهر: برو كان سيدعوهم إلى تقييمك.',
      other: 'أنهى {{count}} مريض علاجهم هذا الشهر: برو كان سيدعوهم إلى تقييمك.',
    }),
    always: 'يستطيع المرضى دائمًا تقييم زياراتهم. المحدود هو الإضافات فقط.',
    upgrade: 'الترقية إلى برو',
  },
  leftNone: 'لا حالة مجانية متبقية',
  ...arPlural('left', { zero: 'لا حالة مجانية متبقية', one: 'حالة مجانية واحدة متبقية', two: 'حالتان مجانيتان متبقيتان', few: '{{count}} حالات مجانية متبقية', many: '{{count}} حالة مجانية متبقية', other: '{{count}} حالة مجانية متبقية' }),
  chips: {
    group: 'إعداد آراء المرضى',
    reminders: 'تذكيرات المرضى',
    remindersOn: 'مفعّلة',
    remindersOff: 'متوقفة',
    reviews: 'روابط التقييم',
    reviewsSet: 'مضبوطة',
    reviewsNotSet: 'غير مضبوطة',
    reviewsPro: 'برو',
    portfolio: 'تقييم المعرض',
    portfolioOn: 'مفعّل',
    portfolioOff: 'متوقف',
    portfolioNeeds: 'يحتاج {{need}} تقييمات',
    portfolioPro: 'برو',
    portfolioClosed: 'يُفتح عند {{need}} حالات',
  },
  badge: {
    title: 'شارة تقييم معرضك',
    progress: 'قيّمك {{count}} من {{need}} مرضى',
    ready: 'جاهزة: قيّمك {{count}} مرضى. فعّلها من معرض أعمالك العام.',
    showing: 'تظهر على صفحتك العامة: {{count}} مرضى.',
    locked: 'حالاتك المجانية تغطي {{free}} مرضى والشارة تحتاج {{need}}. مع برو يُحسب كل المرضى.',
    open: 'افتح معرض الأعمال العام',
  },
  caseLine: {
    used: 'هذه الصفحة تستخدم واحدة من حالاتك المجانية ({{free}}) للتذكيرات والمتابعة وأزرار التقييم.',
    open: 'تستطيع هذه الصفحة استخدام التذكيرات والمتابعة وأزرار التقييم. الحالات المجانية المتبقية: {{left}} من {{free}}.',
  },
  settings: {
    title: 'الحالات المجانية',
    free: 'التذكيرات ومتابعة ما بعد الجراحة وإشعارات هاتف المريض وأزرار التقييم مجانية على أول {{free}} حالات لديك. بعد ذلك تصبح جزءًا من برو.',
    pro: 'أنت على برو: تعمل على كل الحالات.',
  },
  details: {
    ...arPlural('restricted', {
      zero: 'هذه التفاصيل لا تغطي حالات بعد. برو يغطي كل الحالات.',
      one: 'هذه التفاصيل تغطي حالتك المجانية. برو يغطي كل الحالات.',
      two: 'هذه التفاصيل تغطي حالتيك المجانيتين. برو يغطي كل الحالات.',
      few: 'هذه التفاصيل تغطي حالاتك المجانية ({{count}}). برو يغطي كل الحالات.',
      many: 'هذه التفاصيل تغطي حالاتك المجانية ({{count}}). برو يغطي كل الحالات.',
      other: 'هذه التفاصيل تغطي حالاتك المجانية ({{count}}). برو يغطي كل الحالات.',
    }),
    startFree: 'أول {{free}} حالات لديك تحصل على هذه التفاصيل مجانًا. أنشئ صفحة مريض مع تفعيل تذكيرات المرضى لتبدأ.',
  },
  row: {
    title: 'آراء المرضى',
    open: 'افتح آراء المرضى',
    empty: 'لا تقييمات بعد',
    emptyHint: 'يقيّم المرضى كل زيارة على صفحتهم.',
    ...arPlural('needsLook', { zero: 'لا أحد يحتاج نظرة', one: 'واحد يحتاج نظرة', two: 'اثنان يحتاجان نظرة', few: '{{count}} يحتاجون نظرة', many: '{{count}} يحتاجون نظرة', other: '{{count}} يحتاجون نظرة' }),
    allWell: 'كل شيء بخير',
    trend: 'متوسط التقييم شهريًا، آخر 6 أشهر',
    ...arPlural('from', { zero: 'من {{count}} تقييم', one: 'من تقييم واحد', two: 'من تقييمين', few: 'من {{count}} تقييمات', many: 'من {{count}} تقييمًا', other: 'من {{count}} تقييم' }),
  },
};

export const patientEngineI18n = { en, ar };

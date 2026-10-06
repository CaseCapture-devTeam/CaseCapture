/**
 * Every word of the Insights conclusions and the scoreboard, in English and Arabic. They used to live in the console's translation files; they are
 * here so the server writes the SAME sentences in the weekly e-mail. The console's translation files import these objects, so the keys
 * `console.insights.say.*` and `console.insights.score.*` still exist with identical strings. `{{name}}` marks a value the code fills in.
 */

/** The sentences under "What the numbers say" (titles, bodies, the three tone words). */
const sayEn = {
  title: 'What the numbers say',
  subtitle: 'Written by the page from the numbers above, every time it loads. Red = fix this, green = keep doing it, blue = an idea to grow.',
  empty: 'Not enough activity yet to say anything useful. The conclusions appear as dentists sign up and export.',
  tone: { fix: 'Fix this', keep: 'Keep doing this', grow: 'Idea to grow' },
  leak_case: {
    title: '{{lost}} of {{from}} new dentists never made a case',
    body: 'Only {{percent}} of the dentists who signed up went on to make a first case. Signing up works; the first step inside the app does not. Try a short welcome message that helps them start their first case.',
  },
  leak_export: {
    title: '{{lost}} of {{from}} dentists who made a case never exported one',
    body: 'Only {{percent}} of the dentists who made a case went on to export one. Exporting is what the app is for, so this is where they get stuck or lose interest. Try a message that shows them how to export.',
  },
  leak_pay: {
    title: '{{lost}} of {{from}} dentists who exported a case never paid',
    body: 'Only {{percent}} of the dentists who exported a case went on to pay. They like the app, but the step into a plan does not convince them yet. Try a message the day their free cases run out.',
  },
  quiet: {
    title: 'Quiet for two weeks: {{n}} of your dentists',
    body: 'They made a case before, but have not opened the app for two weeks. A short, friendly message is the cheapest way to bring them back.',
  },
  trialEnded: {
    title: 'Used every free case, never paid: {{n}} of your dentists',
    body: 'They tried the whole app for free. This is the best moment to offer a plan or credits.',
  },
  planEnds: {
    title: 'Plans ending this week: {{n}}',
    body: 'Their plan runs out soon and no renewal is waiting. A reminder now keeps them from dropping off.',
  },
  moneyDown: {
    title: 'Money is down {{percent}} on last month',
    body: '{{thisMonth}} so far this month, against {{lastMonth}} last month. The month is not over yet, so check again later; if it stays low, look at who is about to run out of plan or credits.',
  },
  week4Low: {
    title: 'Only {{percent}} are still using it after 4 weeks',
    body: '{{active}} of the {{size}} dentists who joined at least 4 weeks ago were still using the app in their fourth week. Try a message in their second or third week that shows them something they have not tried yet.',
  },
  sharingWorks: {
    title: 'New dentists from shared case links: {{n}}',
    body: 'More shared links means more dentists: remind dentists to share after they export.',
    percent: 'That is {{percentOfNew}} of the new dentists.',
    perLink: 'Each opened link was seen by about {{perLink}} people.',
    oneIn: '1 in {{oneIn}} visitors signed up.',
  },
  moneyUp: {
    title: 'Money is up {{percent}} on last month',
    body: '{{thisMonth}} so far this month, against {{lastMonth}} last month. {{topTrack}} are the biggest part: {{topShare}} of it. Keep doing what you did last month.',
  },
  moneyFirst: {
    title: 'Money came in this month: {{thisMonth}}',
    body: 'Nothing was paid last month. {{topTrack}} are the biggest part: {{topShare}} of it. Keep doing what you are doing.',
  },
  week4Good: {
    title: '{{percent}} are still using it after 4 weeks',
    body: '{{active}} of the {{size}} dentists who joined at least 4 weeks ago were still using the app in their fourth week. Dentists who get started tend to stay, so protect what you do in the first weeks.',
  },
  wordOfMouth: {
    title: '{{percent}} of new dentists came through other people',
    body: 'They arrived through a shared case link, a file made with CaseCapture or another dentist’s invite. Your dentists are spreading the app for you. Make sharing and inviting even easier to find.',
  },
  sharingUnopened: {
    title: 'Case links were shared, but nobody has opened them yet',
    body: 'Links are the free way new dentists find you. Remind dentists to send the link to a colleague.',
  },
  sharingNone: {
    title: 'Nobody has shared a case link yet',
    body: 'Sharing is the free way new dentists find you. A short message asking your dentists to share a case with a colleague is a good start.',
  },
  bestSpecialty: {
    title: '{{specialty}} is your most active specialty',
    body: 'It makes {{shareOfExports}} of the exports with only {{shareOfDentists}} of the dentists, and its dentists export more each than the other main specialties. Groups and courses for {{specialty}} are a good place to look for more dentists like them.',
  },
  geography: {
    title: '{{percent}} of dentists are in {{first}} and {{second}}',
    body: 'Counted among the dentists who said where they work. Other governorates have room to grow: try asking one dentist there to spread the word.',
  },
  bestTime: {
    title: 'Dentists are busiest on {{weekday}}, {{hours}} (Cairo time)',
    body: 'That is when most cases are made and exported. A message sent shortly before is more likely to be seen while they are in the app.',
  },
};

const sayAr = {
  title: 'ماذا تقول الأرقام',
  subtitle: 'تكتبها الصفحة بنفسها من الأرقام أعلاه في كل مرة تُحمَّل فيها. الأحمر = أصلِح هذا، والأخضر = استمر فيه، والأزرق = فكرة للنمو.',
  empty: 'لا يوجد نشاط كافٍ بعد لقول شيء مفيد. تظهر الخلاصات مع تسجيل الأطباء وتصديرهم.',
  tone: { fix: 'أصلِح هذا', keep: 'استمر في هذا', grow: 'فكرة للنمو' },
  leak_case: {
    title: 'لم ينشئ {{lost}} من أصل {{from}} من الأطباء الجدد أي حالة',
    body: 'أنشأ حالة أولى {{percent}} فقط ممن سجّلوا. التسجيل ينجح، لكن الخطوة الأولى داخل التطبيق لا تنجح. جرّب رسالة ترحيب قصيرة تساعدهم على بدء أول حالة.',
  },
  leak_export: {
    title: 'لم يصدّر {{lost}} من أصل {{from}} من الأطباء الذين أنشأوا حالة أي ملف',
    body: 'صدّر ملفًا {{percent}} فقط ممن أنشأوا حالة. التصدير هو غاية التطبيق، وهنا يتعثّرون أو يفقدون الاهتمام. جرّب رسالة تشرح لهم كيف يصدّرون.',
  },
  leak_pay: {
    title: 'لم يدفع {{lost}} من أصل {{from}} من الأطباء الذين صدّروا حالة',
    body: 'دفع {{percent}} فقط ممن صدّروا حالة. يعجبهم التطبيق لكن الانتقال إلى باقة لا يقنعهم بعد. جرّب رسالة في اليوم الذي تنتهي فيه حالاتهم المجانية.',
  },
  quiet: {
    title: 'غائبون منذ أسبوعين: {{n}} من أطبائك',
    body: 'أنشأوا حالة من قبل لكنهم لم يفتحوا التطبيق منذ أسبوعين. رسالة قصيرة وودودة هي أرخص طريقة لإعادتهم.',
  },
  trialEnded: {
    title: 'استخدموا كل الحالات المجانية ولم يدفعوا: {{n}} من أطبائك',
    body: 'جرّبوا التطبيق كاملًا مجانًا. هذا أنسب وقت لعرض باقة أو رصيد.',
  },
  planEnds: {
    title: 'باقات تنتهي هذا الأسبوع: {{n}}',
    body: 'تنتهي باقاتهم قريبًا ولا يوجد تجديد بانتظارهم. تذكير الآن يمنعهم من الانقطاع.',
  },
  moneyDown: {
    title: 'المال أقل بنسبة {{percent}} عن الشهر الماضي',
    body: '{{thisMonth}} حتى الآن هذا الشهر، مقابل {{lastMonth}} الشهر الماضي. الشهر لم ينتهِ بعد، فراجعها لاحقًا؛ وإن بقيت منخفضة فانظر من توشك باقته أو رصيده على النفاد.',
  },
  week4Low: {
    title: '{{percent}} فقط ما زالوا يستخدمونه بعد 4 أسابيع',
    body: 'كان {{active}} من أصل {{size}} من الأطباء الذين سجّلوا منذ 4 أسابيع على الأقل ما زالوا يستخدمون التطبيق في أسبوعهم الرابع. جرّب رسالة في أسبوعهم الثاني أو الثالث تُريهم شيئًا لم يجرّبوه بعد.',
  },
  sharingWorks: {
    title: 'أطباء جدد جاؤوا من روابط المشاركة: {{n}}',
    body: 'كلما زادت الروابط المشاركة زاد عدد الأطباء: ذكّر الأطباء بالمشاركة بعد كل تصدير.',
    percent: 'وهذا {{percentOfNew}} من الأطباء الجدد.',
    perLink: 'شاهد كل رابط فُتح نحو {{perLink}} شخص.',
    oneIn: 'وسجّل واحد من كل {{oneIn}} زائر.',
  },
  moneyUp: {
    title: 'المال أعلى بنسبة {{percent}} عن الشهر الماضي',
    body: '{{thisMonth}} حتى الآن هذا الشهر، مقابل {{lastMonth}} الشهر الماضي. {{topTrack}} هي الجزء الأكبر منها: {{topShare}}. استمر على ما فعلته الشهر الماضي.',
  },
  moneyFirst: {
    title: 'دخل مال هذا الشهر: {{thisMonth}}',
    body: 'لم يُدفع شيء الشهر الماضي. {{topTrack}} هي الجزء الأكبر منه: {{topShare}}. استمر على ما تفعله.',
  },
  week4Good: {
    title: '{{percent}} ما زالوا يستخدمونه بعد 4 أسابيع',
    body: 'كان {{active}} من أصل {{size}} من الأطباء الذين سجّلوا منذ 4 أسابيع على الأقل ما زالوا يستخدمون التطبيق في أسبوعهم الرابع. من يبدأ يبقى في الغالب، فحافظ على ما تفعله في الأسابيع الأولى.',
  },
  wordOfMouth: {
    title: '{{percent}} من الأطباء الجدد جاؤوا عن طريق آخرين',
    body: 'جاؤوا من رابط حالة مشاركة أو ملف صُنع بكيس كابتشر أو دعوة من طبيب آخر. أطباؤك ينشرون التطبيق نيابةً عنك. اجعل المشاركة والدعوة أسهل في الوصول.',
  },
  sharingUnopened: {
    title: 'شُورِكت روابط حالات لكن لم يفتحها أحد بعد',
    body: 'الروابط هي الطريقة المجانية التي يجدك بها الأطباء الجدد. ذكّر الأطباء بإرسال الرابط إلى زميل.',
  },
  sharingNone: {
    title: 'لم يشارك أحد رابط حالة بعد',
    body: 'المشاركة هي الطريقة المجانية التي يجدك بها الأطباء الجدد. رسالة قصيرة تطلب من أطبائك مشاركة حالة مع زميل بداية جيدة.',
  },
  bestSpecialty: {
    title: '{{specialty}} هو أنشط تخصص عندك',
    body: 'يصدّر أطباؤه {{shareOfExports}} من الملفات وهم {{shareOfDentists}} فقط من الأطباء، ويصدّر كل منهم أكثر من التخصصات الرئيسية الأخرى. المجموعات والدورات الخاصة بـ{{specialty}} مكان جيد للبحث عن أطباء مثلهم.',
  },
  geography: {
    title: '{{percent}} من الأطباء في {{first}} و{{second}}',
    body: 'محسوبة بين الأطباء الذين ذكروا أين يعملون. في المحافظات الأخرى مجال للنمو: جرّب أن تطلب من طبيب هناك نشر الخبر.',
  },
  bestTime: {
    title: 'يبلغ الأطباء ذروة نشاطهم يوم {{weekday}}، {{hours}} (بتوقيت القاهرة)',
    body: 'في هذا الوقت تُنشأ وتُصدَّر معظم الحالات. الرسالة التي تُرسل قبله بقليل أرجح أن تُقرأ وهم داخل التطبيق.',
  },
};

/** The scoreboard: tile names, status words, "x of y new dentists". */
const scoreEn = {
  title: 'Scoreboard',
  info: 'What does “{{label}}” mean?',
  status: { good: 'Good', watch: 'Watch', act: 'Needs action' },
  ofNew_one: '{{n}} of {{total}} new dentist',
  ofNew_other: '{{n}} of {{total}} new dentists',
  tile: {
    newDentists: {
      label: 'New dentists',
      sub: 'signed up in the last {{range}}',
      meaning: 'Dentists who created an account in this period. Everything below starts here.',
    },
    activeDentists: {
      label: 'Active dentists',
      sub: 'used the app in the last {{range}}',
      meaning: 'Dentists who signed in or used the app at least once in this period, new or old.',
    },
    firstCase: {
      label: 'Made a first case',
      meaning: 'Of the dentists who signed up in this period, how many made at least one case. It shows whether people really try the app after signing up.',
    },
    paid: {
      label: 'Went on to pay',
      meaning: 'Of the dentists who signed up in this period, how many have paid anything so far.',
    },
    exports: {
      label: 'Cases exported',
      sub: 'in the last {{range}}',
      meaning: 'Cases that dentists turned into a file or a page in this period. This is the app doing its main job.',
    },
    money: {
      label: 'Money this month',
      sub: 'approved payments',
      meaning: 'All approved payments in the current calendar month (plans, top-ups and packs), whatever time range is chosen above. It is compared with the whole of last month, so early in the month it looks low.',
    },
    week4: {
      label: 'Still using it after 4 weeks',
      sub: '{{active}} of {{size}} who joined at least 4 weeks ago',
      subNone: 'needs dentists who joined at least 4 weeks ago',
      meaning: 'Of the dentists who joined at least 4 weeks ago, how many were still using the app in their fourth week. It shows who stays.',
    },
    sharing: {
      label: 'Brought in by sharing',
      sub: '{{percent}} of new dentists came from a shared case',
      meaning: 'New dentists who first opened a shared case link and then signed up. This is free growth: the more dentists share, the more it grows.',
    },
  },
};

const scoreAr = {
  title: 'لوحة النتائج',
  info: 'ماذا يعني «{{label}}»؟',
  status: { good: 'جيد', watch: 'راقب', act: 'يحتاج إجراء' },
  ofNew: '{{n}} من أصل {{total}} من الأطباء الجدد',
  tile: {
    newDentists: {
      label: 'أطباء جدد',
      sub: 'سجّلوا خلال آخر {{range}}',
      meaning: 'الأطباء الذين أنشأوا حسابًا في هذه الفترة. كل ما بعده يبدأ من هنا.',
    },
    activeDentists: {
      label: 'أطباء نشطون',
      sub: 'استخدموا التطبيق خلال آخر {{range}}',
      meaning: 'الأطباء الذين سجّلوا الدخول أو استخدموا التطبيق مرة واحدة على الأقل في هذه الفترة، جددًا كانوا أم قدامى.',
    },
    firstCase: {
      label: 'أنشأوا أول حالة',
      meaning: 'من الأطباء الذين سجّلوا في هذه الفترة، كم منهم أنشأ حالة واحدة على الأقل. يوضّح هل يجرّب الناس التطبيق فعلًا بعد التسجيل.',
    },
    paid: {
      label: 'انتقلوا إلى الدفع',
      meaning: 'من الأطباء الذين سجّلوا في هذه الفترة، كم منهم دفع أي مبلغ حتى الآن.',
    },
    exports: {
      label: 'حالات صُدّرت',
      sub: 'خلال آخر {{range}}',
      meaning: 'الحالات التي حوّلها الأطباء إلى ملف أو صفحة في هذه الفترة. هذا هو العمل الأساسي للتطبيق.',
    },
    money: {
      label: 'المال هذا الشهر',
      sub: 'مدفوعات مقبولة',
      meaning: 'كل المدفوعات المقبولة في الشهر الحالي (الباقات وشحن الرصيد والحزم)، مهما كانت الفترة المختارة أعلاه. تُقارن بالشهر الماضي كاملًا، لذلك تبدو منخفضة في أول الشهر.',
    },
    week4: {
      label: 'ما زالوا يستخدمونه بعد 4 أسابيع',
      sub: '{{active}} من {{size}} سجّلوا منذ 4 أسابيع على الأقل',
      subNone: 'يحتاج إلى أطباء سجّلوا منذ 4 أسابيع على الأقل',
      meaning: 'من الأطباء الذين سجّلوا منذ 4 أسابيع على الأقل، كم منهم كان ما زال يستخدم التطبيق في أسبوعه الرابع. يوضّح من يبقى.',
    },
    sharing: {
      label: 'جاؤوا عن طريق المشاركة',
      sub: '{{percent}} من الأطباء الجدد جاؤوا من حالة مشاركة',
      meaning: 'أطباء جدد فتحوا رابط حالة مشاركة أولًا ثم سجّلوا. هذا نمو مجاني: كلما شارك الأطباء أكثر زاد.',
    },
  },
};

/** The sentences, per language. Keys: `title`, `subtitle`, `empty`, `tone.<tone>`, and `<conclusion id>.title` / `.body` (`sharingWorks` also has `percent`, `perLink`, `oneIn`). */
export const SAY_WORDS = { en: sayEn, ar: sayAr };

/** The scoreboard words, per language. The English "x of y new dentists" has plural forms (`ofNew_one` / `ofNew_other`); Arabic has one form. */
export const SCORE_WORDS = { en: scoreEn, ar: scoreAr };

/** "Plans", "Top-ups", "Packs": the biggest part of the money, named inside the money sentences. */
export const TRACK_WORDS = {
  en: { plan: 'Plans', topup: 'Top-ups', pack: 'Packs' },
  ar: { plan: 'الباقات', topup: 'شحن الرصيد', pack: 'الحزم' },
} as const;

/** The change badge when the period before had nothing to compare with. */
export const CHANGE_NEW_WORD = { en: 'New', ar: 'جديد' } as const;

/** "30 days": English has two forms, Arabic six (chosen with the language's own plural rule). `{{n}}` is the localised number. */
export const RANGE_WORDS = {
  en: { one: '{{n}} day', other: '{{n}} days' },
  ar: { zero: '{{n}} يوم', one: 'يوم واحد', two: 'يومان', few: '{{n}} أيام', many: '{{n}} يومًا', other: '{{n}} يوم' },
} as const;

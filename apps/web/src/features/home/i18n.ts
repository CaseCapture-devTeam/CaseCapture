/** Texts of the public home page (English and Arabic), merged into the app's translations as `home.*`. */

const en = {
  docTitle: 'CaseCapture · Dental case presentations from your photos and notes',
  metaDescription:
    'CaseCapture turns dental case photos and clinical notes into a PowerPoint, a PDF, a web page and a private progress page for your patient, tailored to your specialty. It works offline, in English and Arabic.',
  skip: 'Skip to the content',
  logIn: 'Log in',
  startFree: 'Start free',
  createAccount: 'Create account',
  themeLabel: 'Theme',
  header: { label: 'Main' },

  hero: {
    title: 'Your case photos, ready to present.',
    body: 'Add photos and notes once. CaseCapture builds the PowerPoint, the PDF, a web page and a private progress page for your patient, laid out for your specialty.',
    seeHow: 'See how it works',
    trustLabel: 'Good to know',
    offline: 'Works offline',
    languages: 'English and Arabic',
    devices: 'Phone, tablet and PC',
  },

  // The picture beside the headline: a made-up sample case drawn with the app's own tooth chart.
  sample: {
    alt: 'A sample case in CaseCapture: a tooth chart with findings and treatment plan, a list of three treatment steps with one done and one in progress, and a progress bar.',
    chart: 'Sample tooth chart: caries on 16, root canal treated 26, missing 36, a filling on 46. Planned: filling on 16, crown on 26, implant on 36.',
    cycle: ['Diagnose', 'Plan', 'Track'],
    plan: 'Treatment plan',
    steps: [
      { name: 'Filling', tooth: 'Tooth 16', state: 'done' },
      { name: 'Crown', tooth: 'Tooth 26', state: 'now' },
      { name: 'Implant', tooth: 'Tooth 36', state: 'next' },
    ],
    done: 'Done',
    now: 'In progress',
    next: 'Planned',
    progress: '1 of 3 steps done',
  },

  how: {
    title: 'How it works',
    intro: 'Three steps from photos to a finished case.',
    steps: [
      { title: 'Capture', body: 'Drop in your photos and notes. They sort themselves into the right categories, and name and age are read from the X-ray.' },
      { title: 'Decide', body: 'Colour the tooth chart and choose a treatment for each problem. CaseCapture writes your key findings, your problem list and the treatment steps.' },
      { title: 'Share', body: 'Export with your name and logo, or send your patient a private progress page on WhatsApp.' },
    ],
    stepN: 'Step {{n}}',
    more: 'Watch the full walkthrough',
  },

  outputs: {
    title: 'One case, four ways to show it',
    intro: 'Choose the formats you want. Each one follows your specialty and carries your own branding.',
    items: [
      { title: 'PowerPoint', body: 'A clean deck for the big screen, a lecture or a meeting.' },
      { title: 'PDF', body: 'A report to print, hand over or attach to a referral.' },
      { title: 'Web page', body: 'An interactive page you send as a link. It is encrypted and stops working by itself.' },
      { title: 'Patient page', body: 'A private page for your patient: where the treatment stands and what comes next. Send the link on WhatsApp.' },
    ],
  },

  specialties: {
    title: 'Made for your specialty',
    intro: '{{count}} specialties are built in. Each has its own photo checklist, tooth chart options, problem list and treatment plan, so you start from your own field, not a blank page.',
    other: 'Something else? A flexible template fits any case, and you can make templates of your own.',
    listLabel: 'Specialties',
  },

  privacy: {
    title: 'Your patients’ data stays yours',
    intro: 'CaseCapture is built so that we cannot read your patients’ photos or notes.',
    points: [
      { title: 'On your device and your own Drive', body: 'Names, photos and clinical notes live on your device and, if you connect it, in your own Google Drive. They never reach our server in a form we can read.' },
      { title: 'Encrypted when you share', body: 'A shared link keeps an encrypted copy that we cannot read. The key is only in the link, and the copy goes when the link dies or you remove it.' },
      { title: 'Team cases, end to end', body: 'Cases you work on with colleagues are end-to-end encrypted. Only the people you invite can open them.' },
      { title: 'What we do keep', body: 'Your account, your subscription and payments, and anonymous usage counts. Nothing about your patients.' },
    ],
    policy: 'Read the privacy policy',
  },

  team: {
    title: 'Better together',
    body: 'Share a case with colleagues and work on it as a team, without sending files back and forth.',
    points: [
      { title: 'One chart, one plan', body: 'Everyone sees the same tooth chart and the same treatment plan.' },
      { title: 'The right specialist for each stage', body: 'Hand a stage to the colleague who does it.' },
      { title: 'A notification on your turn', body: 'Your phone tells you when a case is waiting for you.' },
    ],
    secure: 'End-to-end encrypted',
  },

  cta: {
    title: 'Start with your next case',
    body: 'Try it free on a real case. After your free trial cases, pay per case with credits, or choose a plan.',
  },

  footer: {
    label: 'Footer',
    privacy: 'Privacy',
    terms: 'Terms',
    rights: '© CaseCapture',
  },
};

const ar: typeof en = {
  docTitle: 'كيس كابتشر · عروض حالات الأسنان من صورك وملاحظاتك',
  metaDescription:
    'يحوّل كيس كابتشر صور حالات الأسنان والملاحظات السريرية إلى عرض PowerPoint وملف PDF وصفحة ويب وصفحة متابعة خاصة بالمريض، بتصميم يناسب تخصصك. يعمل بدون إنترنت، بالعربية والإنجليزية.',
  skip: 'انتقل إلى المحتوى',
  logIn: 'تسجيل الدخول',
  startFree: 'ابدأ مجانًا',
  createAccount: 'إنشاء حساب',
  themeLabel: 'المظهر',
  header: { label: 'الرئيسية' },

  hero: {
    title: 'صور حالاتك، جاهزة للعرض.',
    body: 'أضف الصور والملاحظات مرة واحدة، ويبني لك كيس كابتشر عرض PowerPoint وملف PDF وصفحة ويب وصفحة متابعة خاصة بمريضك، بتصميم يناسب تخصصك.',
    seeHow: 'شاهد كيف يعمل',
    trustLabel: 'مما يجدر معرفته',
    offline: 'يعمل بدون إنترنت',
    languages: 'بالعربية والإنجليزية',
    devices: 'على الهاتف واللوحي والكمبيوتر',
  },

  sample: {
    alt: 'حالة تجريبية في كيس كابتشر: مخطط أسنان عليه الموجودات وخطة العلاج، وقائمة من ثلاث خطوات علاج إحداها منتهية وأخرى جارية، وشريط تقدّم.',
    chart: 'مخطط أسنان تجريبي: تسوس في 16، سن 26 معالج لبيًا، السن 36 مفقود، حشوة في 46. المخطط له: حشوة في 16، تاج في 26، زرعة في 36.',
    cycle: ['التشخيص', 'الخطة', 'المتابعة'],
    plan: 'خطة العلاج',
    steps: [
      { name: 'حشوة', tooth: 'السن 16', state: 'done' },
      { name: 'تاج', tooth: 'السن 26', state: 'now' },
      { name: 'زرعة', tooth: 'السن 36', state: 'next' },
    ],
    done: 'تمّت',
    now: 'جارية',
    next: 'مخطط لها',
    progress: 'خطوة واحدة من 3 منتهية',
  },

  how: {
    title: 'كيف يعمل',
    intro: 'ثلاث خطوات من الصور إلى حالة مكتملة.',
    steps: [
      { title: 'التقط', body: 'أضف صورك وملاحظاتك. تُرتَّب وحدها في الفئات الصحيحة، ويُقرأ الاسم والعمر من صورة الأشعة.' },
      { title: 'قرّر', body: 'لوّن مخطط الأسنان واختر علاجًا لكل مشكلة، ويكتب لك كيس كابتشر أهم الموجودات وقائمة المشاكل وخطوات العلاج.' },
      { title: 'شارك', body: 'صدّر الملف باسمك وشعارك، أو أرسل لمريضك صفحة متابعة خاصة عبر واتساب.' },
    ],
    stepN: 'الخطوة {{n}}',
    more: 'شاهد الشرح الكامل',
  },

  outputs: {
    title: 'حالة واحدة، أربع طرق لعرضها',
    intro: 'اختر الصيغ التي تريدها. تتبع كل صيغة تخصصك وتحمل علامتك الخاصة.',
    items: [
      { title: 'PowerPoint', body: 'عرض أنيق للشاشة الكبيرة أو للمحاضرة أو للاجتماع.' },
      { title: 'PDF', body: 'تقرير للطباعة أو للتسليم أو لإرفاقه مع تحويل.' },
      { title: 'صفحة ويب', body: 'صفحة تفاعلية ترسلها برابط. هي مشفّرة وتتوقف عن العمل من تلقاء نفسها.' },
      { title: 'صفحة المريض', body: 'صفحة خاصة بمريضك: أين وصل العلاج وما الخطوة التالية. أرسل الرابط عبر واتساب.' },
    ],
  },

  specialties: {
    title: 'مصمَّم لتخصصك',
    intro: '{{count}} تخصصًا جاهزة. لكل تخصص قائمة صور خاصة به وخيارات مخطط الأسنان وقائمة المشاكل وخطة العلاج، فتبدأ من مجالك لا من صفحة فارغة.',
    other: 'تخصص آخر؟ قالب مرن يناسب أي حالة، ويمكنك أيضًا صنع قوالبك الخاصة.',
    listLabel: 'التخصصات',
  },

  privacy: {
    title: 'بيانات مرضاك تبقى لك',
    intro: 'بُني كيس كابتشر بحيث لا نستطيع قراءة صور مرضاك ولا ملاحظاتهم.',
    points: [
      { title: 'على جهازك وفي Drive الخاص بك', body: 'الأسماء والصور والملاحظات السريرية تبقى على جهازك، وفي حسابك على Google Drive إن ربطته. ولا تصل إلى خادمنا بصيغة نستطيع قراءتها.' },
      { title: 'مشفّرة عند المشاركة', body: 'الرابط المشارَك يحفظ نسخة مشفّرة لا نستطيع قراءتها. المفتاح موجود في الرابط فقط، وتُحذف النسخة عندما ينتهي الرابط أو تزيله أنت.' },
      { title: 'حالات الفريق بتشفير كامل', body: 'الحالات التي تعمل عليها مع زملائك مشفّرة من طرف إلى طرف. ولا يفتحها إلا من تدعوهم.' },
      { title: 'ما نحتفظ به فعلًا', body: 'حسابك واشتراكك ومدفوعاتك وأعداد استخدام مجهولة الهوية. ولا شيء عن مرضاك.' },
    ],
    policy: 'اقرأ سياسة الخصوصية',
  },

  team: {
    title: 'معًا أفضل',
    body: 'شارك حالة مع زملائك واعملوا عليها كفريق، دون تبادل الملفات ذهابًا وإيابًا.',
    points: [
      { title: 'مخطط واحد وخطة واحدة', body: 'يرى الجميع مخطط الأسنان نفسه وخطة العلاج نفسها.' },
      { title: 'المختص المناسب لكل مرحلة', body: 'أسند المرحلة إلى الزميل الذي ينفّذها.' },
      { title: 'إشعار عندما يحين دورك', body: 'ينبّهك هاتفك عندما تنتظرك حالة.' },
    ],
    secure: 'مشفّر من طرف إلى طرف',
  },

  cta: {
    title: 'ابدأ بحالتك القادمة',
    body: 'جرّبه مجانًا على حالة حقيقية. وبعد حالات التجربة المجانية، ادفع عن كل حالة برصيد، أو اختر باقة.',
  },

  footer: {
    label: 'تذييل الصفحة',
    privacy: 'الخصوصية',
    terms: 'الشروط',
    rights: '© كيس كابتشر',
  },
};

export const homeI18n = { en, ar };

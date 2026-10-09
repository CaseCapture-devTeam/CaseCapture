/**
 * Words of the quick tour of a shared team case (English and Arabic), merged into the app's translations as `teamTour.*`.
 * Names are inserted as given: the caller passes them already titled ("Dr Nour" / "د. نور", see `features/team/names.ts`).
 */

const en = {
  badge: 'Quick tour · 30 seconds',
  welcome: {
    titleColleague: 'Welcome to the case, {{name}}',
    titleLead: 'Your case is now shared',
    introColleague: '{{lead}} added you to this case. Here is how this page works.',
    introLead: 'Here is how to work with your team on this page.',
    pointsLabel: 'What you can do on this page',
    reopen: 'You can open this again from “How this page works”.',
    show: 'Show me on the page',
    skip: 'Skip',
  },
  // The points of the welcome pop-up: one short title and one sentence each.
  point: {
    see: { title: 'See the whole case', body: 'The photos are always at the top. The records, the plan and the steps are in the three chapters under them.' },
    stage: { title: 'Your stage is marked', body: 'Tick each step of {{stages}} when you finish it.', bodyNone: 'Tick each step of your stage when you finish it.' },
    photo: { title: 'Add your photos', body: 'Use Add photo in your stage. They go into {{lead}}’s case.' },
    comment: { title: 'Comment or suggest', body: 'Comment on any stage, or suggest a change with a reason. {{lead}} decides.' },
    progress: { title: 'Follow the progress', body: 'The Track chapter shows what is done and what comes next.' },
    activity: { title: 'See what happened', body: 'The Activity tab lists who did what.' },
    invite: { title: 'Invite your team', body: 'Use Manage sharing to add a dentist by name and choose which stages they may edit.' },
    decide: { title: 'Decide on suggestions', body: 'Suggestions wait for you on the Overview tab: accept or decline.' },
    together: { title: 'Work together on the stages', body: 'Colleagues tick their steps and add photos; you see it at once.' },
    follow: { title: 'Follow everything', body: 'The Activity tab lists who did what and when.' },
  },
  // The pointing-at-the-page steps.
  step: {
    photoBar: { title: 'The photos are always here', body: 'Tap a picture to enlarge it, or All to see them grouped.' },
    tabs: { title: 'Three chapters, one after the other', body: '1 Diagnose is what was found. 2 Plan is what will be done. 3 Track is how it is going. The numbers show where the case stands. Tap one to open it.' },
    myStage: { title: 'This is your next step', body: 'Tap Mark done when you finish it, or open your stage to see all its steps.' },
    addPhoto: { title: 'Add your photos here', body: 'They go into {{lead}}’s case.' },
    comments: { title: 'Comment on a stage', body: 'Ask a question or leave a note for the team.' },
    suggest: { title: 'Suggest a change', body: 'Say why you suggest it. {{lead}} decides.' },
    charts: { title: 'Add to the tooth charts', body: 'You can add findings and planned treatments on the charts. {{lead}} approves them.' },
    activity: { title: 'See who did what', body: 'Every tick, photo and comment is listed here, with the time.' },
    help: { title: 'Open this tour again here', body: 'Tap “How this page works” whenever you need a reminder.' },
    manage: { title: 'Invite your team here', body: 'Add a dentist by name and choose which stages they may edit.' },
    waiting: { title: 'Suggestions wait here', body: 'Accept or decline each one. You always decide.' },
    leadTrack: { title: 'Each stage shows who may edit it', body: 'Colleagues tick their steps and add photos; you see it at once.' },
  },
  nav: {
    region: 'Page tour',
    count: '{{n}} of {{total}}',
    announce: 'Step {{n}} of {{total}}: {{title}}. {{body}}',
    back: 'Back',
    next: 'Next',
    done: 'Done',
    close: 'Close the tour',
  },
  helpButton: 'How this page works',
};

const ar: typeof en = {
  badge: 'جولة سريعة · 30 ثانية',
  welcome: {
    titleColleague: 'مرحبًا بك في الحالة، {{name}}',
    titleLead: 'تمّت مشاركة حالتك',
    introColleague: 'أضافك {{lead}} إلى هذه الحالة. إليك كيف تعمل هذه الصفحة.',
    introLead: 'إليك كيف تعمل مع فريقك على هذه الصفحة.',
    pointsLabel: 'ما يمكنك فعله في هذه الصفحة',
    reopen: 'يمكنك فتح هذه الجولة مرة أخرى من «كيف تعمل هذه الصفحة».',
    show: 'أرني على الصفحة',
    skip: 'تخطَّ',
  },
  point: {
    see: { title: 'شاهد الحالة كاملة', body: 'الصور دائمًا في الأعلى. والسجلات والخطة والخطوات في المراحل الثلاث تحتها.' },
    stage: { title: 'مرحلتك مُعلَّمة', body: 'ضع علامة على كل خطوة من {{stages}} عند الانتهاء منها.', bodyNone: 'ضع علامة على كل خطوة من مرحلتك عند الانتهاء منها.' },
    photo: { title: 'أضف صورك', body: 'استخدم «إضافة صورة» في مرحلتك، وستدخل الصور إلى حالة {{lead}}.' },
    comment: { title: 'علّق أو اقترح', body: 'علّق على أي مرحلة، أو اقترح تعديلًا مع ذكر السبب. و{{lead}} هو من يقرّر.' },
    progress: { title: 'تابع التقدّم', body: 'تعرض مرحلة المتابعة ما تمّ وما هو التالي.' },
    activity: { title: 'اطّلع على ما جرى', body: 'يعرض تبويب النشاط من فعل ماذا.' },
    invite: { title: 'ادعُ فريقك', body: 'استخدم «إدارة المشاركة» لإضافة طبيب بالاسم وتحديد المراحل التي يستطيع تعديلها.' },
    decide: { title: 'اتخذ القرار في الاقتراحات', body: 'تنتظرك الاقتراحات في تبويب نظرة عامة: اقبلها أو ارفضها.' },
    together: { title: 'اعملوا معًا على المراحل', body: 'يؤشّر زملاؤك خطواتهم ويضيفون الصور، وترى ذلك فورًا.' },
    follow: { title: 'تابع كل شيء', body: 'يعرض تبويب النشاط من فعل ماذا ومتى.' },
  },
  step: {
    photoBar: { title: 'الصور دائمًا هنا', body: 'اضغط على صورة لتكبيرها، أو «الكل» لعرضها مجمّعة.' },
    tabs: { title: 'ثلاث مراحل، واحدة بعد الأخرى', body: '١ التشخيص هو ما تم اكتشافه. ٢ الخطة هي ما سيتم عمله. ٣ المتابعة هي كيف يسير العلاج. تُظهر الأرقام أين وصلت الحالة. اضغط أي مرحلة لفتحها.' },
    myStage: { title: 'هذه خطوتك التالية', body: 'اضغط «تم الإنجاز» عند الانتهاء منها، أو افتح مرحلتك لترى كل خطواتها.' },
    addPhoto: { title: 'أضف صورك من هنا', body: 'ستدخل الصور إلى حالة {{lead}}.' },
    comments: { title: 'علّق على المرحلة', body: 'اسأل سؤالًا أو اترك ملاحظة للفريق.' },
    suggest: { title: 'اقترح تعديلًا', body: 'اذكر سبب اقتراحك، و{{lead}} هو من يقرّر.' },
    charts: { title: 'أضف إلى مخططات الأسنان', body: 'يمكنك إضافة نتائج الفحص والعلاجات المخطَّطة على المخططات، و{{lead}} هو من يوافق عليها.' },
    activity: { title: 'اعرف من فعل ماذا', body: 'كل علامة وصورة وتعليق مسجَّل هنا مع وقته.' },
    help: { title: 'افتح هذه الجولة مرة أخرى من هنا', body: 'اضغط «كيف تعمل هذه الصفحة» متى احتجت إلى تذكير.' },
    manage: { title: 'ادعُ فريقك من هنا', body: 'أضف طبيبًا بالاسم وحدّد المراحل التي يستطيع تعديلها.' },
    waiting: { title: 'الاقتراحات تنتظرك هنا', body: 'اقبل كل اقتراح أو ارفضه. القرار دائمًا لك.' },
    leadTrack: { title: 'كل مرحلة تُظهر من يستطيع تعديلها', body: 'يؤشّر زملاؤك خطواتهم ويضيفون الصور، وترى ذلك فورًا.' },
  },
  nav: {
    region: 'جولة في الصفحة',
    count: '{{n}} من {{total}}',
    announce: 'الخطوة {{n}} من {{total}}: {{title}}. {{body}}',
    back: 'السابق',
    next: 'التالي',
    done: 'تم',
    close: 'إغلاق الجولة',
  },
  helpButton: 'كيف تعمل هذه الصفحة',
};

export const teamTourI18n = { en, ar };

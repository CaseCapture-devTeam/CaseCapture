import { VOCABULARY } from '@casecapture/shared';

const V = VOCABULARY;

/** Texts of the sample case (English and Arabic), merged into the app's translations as `sample.*`. */

const en = {
  /** The little mark on the sample's card in the Library, and on its pictures' corner (the pictures carry their own word, see art/). */
  chip: 'Sample',
  card: {
    chip: 'Sample case',
    facts: 'Slides · PDF · web page',
    title: 'See a finished case in 2 minutes',
    body: 'A made-up patient, already filled in. Look at the slides, the PDF and the web page it makes, then try your own.',
    open: 'Open the sample case',
    opening: 'Getting the sample ready…',
    own: 'Start my own case',
    hide: 'Hide this card',
    pickTitle: 'Pick your specialty',
    pickHint: 'The sample is a whole case in the specialty you choose.',
    failed: 'We could not get the sample ready. Please try again.',
    before: 'Before',
    after: 'After',
  },
  banner: {
    title: 'Sample case · made-up patient',
    makeMine: 'Make my own',
    photos: 'Tap Export to see the files CaseCapture makes',
    patient: 'The patient is made up. Change anything you like',
    diagnose: 'The tooth chart and records wrote this list for you',
    plan: `Each ${V.treatment.en.toLowerCase()} you choose writes its plan line and ${V.step.en.toLowerCase()}`,
    track: `Tick a ${V.step.en.toLowerCase()} when it is done: progress shows in the files`,
    steps: `Tick a ${V.step.en.toLowerCase()} when it is done: progress shows in the files`,
    notes: 'Notes are optional: add them when you want them in the files',
    clinical: 'Fill the records; the diagnosis follows from them',
    findings: `Key ${V.findings.en.toLowerCase()} come from your records`,
    problem: `The ${V.findings.en.toLowerCase()} list comes from your records`,
    justify: 'Give a reason for each plan line',
    export: 'Choose the files to make, then tap Generate',
    exportDone: 'These are the files your own cases will make',
  },
  /** One plain line, wherever a sample cannot be shared. */
  noShare: 'This is a sample. Make your own case to share it.',
  noInvite: 'This is a sample. Make your own case to invite a colleague.',
  noPage: 'This is a sample. Make your own case to make a patient page.',
  menu: {
    reset: 'Reset the sample',
    resetTitle: 'Reset the sample?',
    resetBody: 'What you changed in it is lost. The sample goes back as it was.',
    resetYes: 'Reset',
    resetDone: 'The sample is back as it was',
    resetFailed: 'We could not reset the sample. Please try again.',
  },
  newCase: {
    link: 'See a sample case first',
    pickTitle: 'Open a sample case',
    pickBody: 'Pick a specialty. You get a whole made-up case to look at and change.',
  },
  exportNote: 'Sample files: every page says SAMPLE and they use no case from your balance.',
  /** The mark printed on every page of a sample's files. */
  mark: 'SAMPLE · made-up patient',
  markShort: 'SAMPLE',
  /** The words of the two usage events, as the console shows them. */
  events: { open: 'Sample case opened', export: 'Sample case exported' },
};

const ar = {
  chip: 'مثال',
  card: {
    chip: 'حالة نموذجية',
    facts: 'شرائح · PDF · صفحة ويب',
    title: 'شاهد حالة مكتملة في دقيقتين',
    body: 'مريض افتراضي وبياناته معبّأة. اطّلع على الشرائح وملف PDF وصفحة الويب التي ينتجها التطبيق، ثم جرّب حالتك.',
    open: 'افتح الحالة النموذجية',
    opening: 'نجهّز الحالة النموذجية…',
    own: 'ابدأ حالتي',
    hide: 'إخفاء هذه البطاقة',
    pickTitle: 'اختر تخصصك',
    pickHint: 'الحالة النموذجية حالة كاملة في التخصص الذي تختاره.',
    failed: 'تعذّر تجهيز الحالة النموذجية. حاول مرة أخرى.',
    before: 'قبل',
    after: 'بعد',
  },
  banner: {
    title: 'حالة نموذجية · مريض افتراضي',
    makeMine: 'ابدأ حالتي',
    photos: 'اضغط تصدير لترى الملفات التي ينتجها كيس كابتشر',
    patient: 'المريض افتراضي. غيّر ما تشاء',
    diagnose: 'مخطط الأسنان والسجلات كتبت لك هذه القائمة',
    plan: `كل ${V.treatment.ar} تختاره يكتب سطر الخطة و${V.step.ar}ه`,
    track: `ضع علامة على ${V.step.ar} عند إنجازها: يظهر التقدّم في الملفات`,
    steps: `ضع علامة على ${V.step.ar} عند إنجازها: يظهر التقدّم في الملفات`,
    notes: 'الملاحظات اختيارية: أضفها متى أردت ظهورها في الملفات',
    clinical: 'املأ السجلات وسيأتي التشخيص منها',
    findings: `أهم ${V.findings.ar} تأتي من سجلاتك`,
    problem: `قائمة ${V.findings.ar} تأتي من سجلاتك`,
    justify: 'اكتب سببًا لكل سطر في الخطة',
    export: 'اختر الملفات المطلوبة ثم اضغط إنشاء',
    exportDone: 'هذه هي الملفات التي ستنتجها حالاتك',
  },
  noShare: 'هذه حالة نموذجية. أنشئ حالتك لتتمكن من مشاركتها.',
  noInvite: 'هذه حالة نموذجية. أنشئ حالتك لتدعو زميلًا.',
  noPage: 'هذه حالة نموذجية. أنشئ حالتك لإنشاء صفحة للمريض.',
  menu: {
    reset: 'إعادة تعيين الحالة النموذجية',
    resetTitle: 'إعادة تعيين الحالة النموذجية؟',
    resetBody: 'ستضيع التعديلات التي أجريتها عليها وتعود الحالة كما كانت.',
    resetYes: 'إعادة التعيين',
    resetDone: 'عادت الحالة النموذجية كما كانت',
    resetFailed: 'تعذّرت إعادة التعيين. حاول مرة أخرى.',
  },
  newCase: {
    link: 'شاهد حالة نموذجية أولًا',
    pickTitle: 'افتح حالة نموذجية',
    pickBody: 'اختر تخصصًا. ستحصل على حالة كاملة افتراضية تتصفحها وتعدّلها.',
  },
  exportNote: 'ملفات نموذجية: تحمل كل صفحة كلمة «نموذج» ولا تخصم أي حالة من رصيدك.',
  mark: 'SAMPLE · نموذج',
  markShort: 'SAMPLE',
  events: { open: 'فتح حالة نموذجية', export: 'تصدير حالة نموذجية' },
};

export const sampleI18n = { en, ar };

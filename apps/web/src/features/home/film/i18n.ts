/**
 * The words of the home page film (English and Arabic). They are added to the app's translations as `home.film.*` when the film's file loads (not from the
 * main entry), so the first load of every other page does not carry them.
 */
import i18n from '@/i18n';

const en = {
  region: 'CaseCapture in {{seconds}} seconds',
  intro: 'A short film: how a case goes from photos to a finished presentation.',
  // The caption of each beat: big, one sentence, in the order of the film.
  captions: {
    result: 'Your finished case, ready in minutes.',
    photos: 'Drop in your photos. They sort themselves.',
    findings: 'Tap the teeth. Your findings write themselves.',
    plan: 'Choose a treatment. The plan and the steps follow.',
    files: 'Slides, PDF and a web page, with your name on them.',
    patient: 'Your patient follows the treatment on their phone.',
    end: 'Made in minutes. Your first cases are free.',
  },
  // The short name of each beat (the progress segments, for screen readers and the tooltip).
  labels: { result: 'Result', photos: 'Photos', findings: 'Findings', plan: 'Plan', files: 'Files', patient: 'Patient', end: 'Start' },
  step: 'Step {{n}} of {{total}}',
  play: 'Play the film',
  pause: 'Pause the film',
  replay: 'Play again',
  next: 'Next',
  back: 'Back',
  chapters: 'Chapters of the film',
  chapterOf: '{{n}}. {{label}}',
  stillHint: 'Step through the film with Next and Back.',
  sampleNote: 'A drawn sample case, not a real patient',
  // The specialty row under the film.
  pickTitle: 'See it for your specialty',
  pickHint: 'Pick yours and the film plays again with its own sample.',
  pickLabel: 'Specialties',
  more: 'More…',
  fewer: 'Fewer',
  // The short names of the five specialties shown first (the rest use the catalogue's names).
  chips: { ortho: 'Orthodontics', implant: 'Implants', cosmetic: 'Cosmetic', endo: 'Endodontics', prostho: 'Prosthodontics' },
  loading: 'Loading the sample…',
  // The words drawn inside the scenes.
  scene: {
    photos: 'Photos',
    sorted: '{{count}} photos sorted',
    findings: 'Findings',
    keyFindings: 'Key findings',
    chartLabel: 'The tooth chart of the sample case, with its findings.',
    problems: 'Problem list',
    plan: 'Treatment plan',
    steps: 'Steps',
    stepsDone: '{{done}} of {{total}} steps done',
    powerpoint: 'PowerPoint',
    pdf: 'PDF',
    web: 'Web page',
    patient: 'Patient page',
    whatsapp: 'WhatsApp',
    bubble: 'Hello {{name}}, here is where your treatment stands:',
    bubbleLink: 'casecapture.pro/p/…',
    patientFeatures: ['Your progress', 'Your mouth, tooth by tooth', 'Your next visit'],
    done: 'Done',
    now: 'In progress',
    next: 'Planned',
  },
  end: {
    title: 'Made in minutes.',
    body: 'Your first cases are free.',
    cta: 'Start free',
    again: 'Watch again',
  },
};

const ar: typeof en = {
  region: 'كيس كابتشر في {{seconds}} ثانية',
  intro: 'فيلم قصير: كيف تتحول الحالة من صور إلى عرض جاهز.',
  captions: {
    result: 'حالتك جاهزة للعرض في دقائق.',
    photos: 'ضع صورك، وتُرتَّب وحدها.',
    findings: 'المس الأسنان، وتُكتب موجوداتك وحدها.',
    plan: 'اختر العلاج، وتأتي الخطة والخطوات معه.',
    files: 'عرض وPDF وصفحة ويب، باسمك وشعارك.',
    patient: 'مريضك يتابع علاجه من هاتفه.',
    end: 'جاهزة في دقائق. حالاتك الأولى مجانية.',
  },
  labels: { result: 'النتيجة', photos: 'الصور', findings: 'الموجودات', plan: 'الخطة', files: 'الملفات', patient: 'المريض', end: 'ابدأ' },
  step: 'الخطوة {{n}} من {{total}}',
  play: 'شغّل الفيلم',
  pause: 'أوقف الفيلم مؤقتًا',
  replay: 'شاهد مرة أخرى',
  next: 'التالي',
  back: 'السابق',
  chapters: 'فصول الفيلم',
  chapterOf: '{{n}}. {{label}}',
  stillHint: 'تنقّل في الفيلم بزرّي التالي والسابق.',
  sampleNote: 'حالة تجريبية مرسومة، وليست مريضًا حقيقيًا',
  pickTitle: 'شاهده لتخصصك',
  pickHint: 'اختر تخصصك ويُعاد تشغيل الفيلم بحالته التجريبية.',
  pickLabel: 'التخصصات',
  more: 'المزيد…',
  fewer: 'أقل',
  chips: { ortho: 'التقويم', implant: 'الزراعة', cosmetic: 'التجميل', endo: 'علاج الجذور', prostho: 'التركيبات' },
  loading: 'جارٍ تحميل الحالة التجريبية…',
  scene: {
    photos: 'الصور',
    sorted: 'رُتّبت {{count}} صور',
    findings: 'الموجودات',
    keyFindings: 'أهم الموجودات',
    chartLabel: 'مخطط أسنان الحالة التجريبية وعليه موجوداتها.',
    problems: 'قائمة المشاكل',
    plan: 'خطة العلاج',
    steps: 'الخطوات',
    stepsDone: '{{done}} من {{total}} خطوات منتهية',
    powerpoint: 'PowerPoint',
    pdf: 'PDF',
    web: 'صفحة ويب',
    patient: 'صفحة المريض',
    whatsapp: 'واتساب',
    bubble: 'مرحبًا {{name}}، هذه حالة علاجك الآن:',
    bubbleLink: 'casecapture.pro/p/…',
    patientFeatures: ['تقدّمك', 'فمك سنًّا سنًّا', 'زيارتك القادمة'],
    done: 'تمّت',
    now: 'جارية',
    next: 'مخطط لها',
  },
  end: {
    title: 'جاهزة في دقائق.',
    body: 'حالاتك الأولى مجانية.',
    cta: 'ابدأ مجانًا',
    again: 'شاهد مرة أخرى',
  },
};

let added = false;
/** Put the film's words into the app's translations (once). Safe to call from several places. */
export function registerFilmWords(): void {
  if (added) return;
  added = true;
  i18n.addResourceBundle('en', 'translation', { home: { film: en } }, true, true);
  i18n.addResourceBundle('ar', 'translation', { home: { film: ar } }, true, true);
}

export const FILM_WORDS = { en, ar };

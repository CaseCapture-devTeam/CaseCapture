import type { GroupId } from '@/features/specialties/widgets/teeth/toothGroups';
import type { Milestone, PageLang, PageToothState } from './content';

/**
 * The FIXED words of the patient page itself (not the dentist's lines, not the app): English and Arabic, warm and simple. They are plain text
 * here, not i18next keys, because the page is built into a standalone document that has no app around it. Arabic: simple Modern Standard,
 * noun phrases rather than gendered verbs, Western digits. The app's own words for the dialog live in `i18n.ts`.
 */

export interface PageWords {
  docTitle: string;
  title: string;
  intro: string;
  hello: (name: string) => string;
  situation: string;
  before: string;
  during: string;
  after: string;
  found: string;
  /** The small heading of the findings that are not problems, under the problems of "What we found". */
  alsoNoted: string;
  progress: string;
  /** "3 of 8 steps done": the whole sentence (what the ring says to a screen reader). */
  stepsDone: (done: number, total: number) => string;
  /** "3 of 8": the big count in the middle of the ring; the small caption goes under it. */
  ringCount: (done: number, total: number) => string;
  ringCaption: string;
  milestone: Record<Milestone, string>;
  /** The small pill of the progress card: "Next visit: Tuesday 14 October 2026". */
  visitPill: (date: string) => string;
  /** The title of the timeline. */
  timeline: string;
  stage: {
    done: string;
    current: string;
    todo: string;
    /** "3 steps". */
    count: (n: number) => string;
  };
  /** `for`: "for A deep cavity" under a step (the problems, already in the page's words); `forAll`: the step is for the whole treatment; `and` joins two problems. */
  step: { done: string; now: string; next: string; for: (problems: string) => string; forAll: string; and: string };
  /** The stage's owner: "with Dr. Sara". */
  with: (owner: string) => string;
  /** The "Your treatment team" section: its title, the words after a name, and the line that lists a dentist's stages ("Stages: A, B"). */
  team: { title: string; lead: string; colleague: string; stages: (list: string) => string };
  nextVisit: string;
  ask: string;
  askHint: string;
  /** The message the "I have a question" button starts: short, and nothing about the patient. */
  askText: string;
  private: string;
  madeWith: string;
  /** Words only a screen reader hears. */
  photoGroup: string;
  /** "2 photos": how many pictures a closed stage or a finding holds (read after the picture strip is seen). */
  photoCount: (n: number) => string;
  /** The "Your mouth" section. */
  teeth: {
    title: string;
    /** Tells what the coloured teeth are, and what to do. */
    hint: string;
    /** Only a screen reader hears it: what the three buttons above the picture do. */
    views: string;
    /** The three buttons above the picture. */
    view: { start: string; today: string; plan: string };
    /** One sentence under the picture, for the view that is showing. */
    cap: { start: string; today: string; plan: string };
    /** The marks of the legend that are not a state of a tooth. */
    legend: { start: string; end: string };
    state: Record<PageToothState, string>;
    /** The patient's right and left, printed in the two top corners of the picture. */
    right: string;
    left: string;
    /** The line above the row of tooth chips under the picture. */
    chips: string;
    /** The two blocks of counts under the picture ("Done so far", "Still to do") and the words of their rows. */
    sum: { done: string; todo: string; teethDone: string; stepsDone: string; teethTodo: string; stepsLeft: string };
    /** "Next: Crown": the step that is happening now. */
    next: (step: string) => string;
    /** One encouraging line, by how far the journey has come. */
    cheer: Record<Milestone, string>;
    /** "Tooth 16 · upper right first molar": the heading of a tooth's story. `name` is the tooth's name in this language. */
    heading: (label: string, name: string) => string;
    /** The accessible name of a tooth in the picture: "Tooth 16, upper right first molar: done". */
    aria: (label: string, name: string, state: string) => string;
    /** The accessible name of a tooth badge under a step: "Tooth 16". */
    badge: (label: string) => string;
    /** The button that holds a long row of badges: "12 teeth". */
    more: (n: number) => string;
    found: string;
    plan: string;
    /** The headings of the two lists of steps in a tooth's story, and its Close button. */
    sheet: { done: string; todo: string; close: string };
    /** The English tooth name starts with a capital: it is lower-cased inside a sentence. */
    lowerName: boolean;
    /**
     * Teeth treated as a GROUP (all the teeth, one arch, one quarter) are ONE entry, never tooth by tooth. `name` is what the patient reads for each group;
     * the dentist's own words for the group (`group:<id>`) win over it.
     */
    group: {
      name: Record<GroupId, string>;
      /** Tells what the coloured teeth and bands are, and what to do (used instead of `hint` when a group is on the page). */
      hint: string;
      /** "3 treatments": what a group chip says when the group holds more than one treatment. */
      treatments: (n: number) => string;
      /** The accessible name of a group in the picture and of its chip: "Your upper teeth, Night guard: Still to do". `what` may be empty. */
      aria: (name: string, what: string, state: string) => string;
      /** The heading of the plan list in a group's story. */
      plan: string;
      /** The line in a tooth's story that links to the group it is also part of: "Also part of: Your upper teeth". */
      also: string;
      /** The two rows of the counts when the page has a group (a group is one area, not a number of teeth). */
      areasDone: string;
      areasTodo: string;
    };
  };
}

const en: PageWords = {
  docTitle: 'Your treatment journey',
  title: 'Your treatment journey',
  intro: 'Here is where you are, what we found and what comes next.',
  hello: (name) => `Hello ${name}`,
  situation: 'Your situation',
  before: 'Before',
  during: 'During treatment',
  after: 'After',
  found: 'What we found',
  alsoNoted: 'Also noted',
  progress: 'Your progress',
  stepsDone: (done, total) => `${done} of ${total} ${total === 1 ? 'step' : 'steps'} done`,
  ringCount: (done, total) => `${done} of ${total}`,
  ringCaption: 'Steps done',
  milestone: {
    ready: 'Your plan is ready. The first step starts your journey.',
    started: 'A good start. Every visit moves you one step forward.',
    half: 'Halfway there. Thank you for keeping your visits.',
    almost: 'Almost there. Only a few steps are left.',
    complete: 'All the steps of your plan are done. Thank you for your trust.',
  },
  visitPill: (date) => `Next visit: ${date}`,
  timeline: 'Step by step',
  stage: { done: 'Done', current: 'Now', todo: 'Next', count: (n) => `${n} ${n === 1 ? 'step' : 'steps'}` },
  step: { done: 'Done', now: 'Now', next: 'Next', for: (problems) => `for ${problems}`, forAll: 'for your whole treatment', and: ' and ' },
  with: (owner) => `with ${owner}`,
  team: { title: 'Your treatment team', lead: 'Your dentist', colleague: 'Specialist', stages: (list) => `Stages: ${list}` },
  nextVisit: 'Your next visit',
  ask: 'I have a question',
  askHint: 'Tap to message the clinic on WhatsApp.',
  askText: 'Hello, I have a question about my treatment.',
  private: 'This page is private: only people with this link can open it.',
  madeWith: 'Made with CaseCapture',
  photoGroup: 'Photos',
  photoCount: (n) => `${n} ${n === 1 ? 'photo' : 'photos'}`,
  teeth: {
    title: 'Your mouth',
    hint: 'Tap a coloured tooth to read its story.',
    views: 'Choose what the picture shows',
    view: { start: 'At the start', today: 'Today', plan: 'The plan' },
    cap: {
      start: 'These are the teeth your treatment is about.',
      today: 'This is where each tooth stands today.',
      plan: 'This is the picture when every step is done.',
    },
    legend: { start: 'Part of your treatment', end: 'Treatment finished' },
    state: { done: 'Done', now: 'In progress', planned: 'Still to do' },
    right: 'Your right',
    left: 'Your left',
    chips: 'Teeth in your treatment',
    sum: { done: 'Done so far', todo: 'Still to do', teethDone: 'Teeth finished', stepsDone: 'Steps done', teethTodo: 'Teeth still to treat', stepsLeft: 'Steps left' },
    next: (step) => `Next: ${step}`,
    cheer: {
      ready: 'Your first visit starts it all.',
      started: 'Each visit you keep brings the end closer.',
      half: 'Each visit you keep brings the end closer.',
      almost: 'Only a little is left. Please keep your next visits.',
      complete: 'Nothing is left to do. Regular check-ups help you look after your teeth.',
    },
    heading: (label, name) => `Tooth ${label} · ${name}`,
    aria: (label, name, state) => `Tooth ${label}, ${name}: ${state}`,
    badge: (label) => `Tooth ${label}`,
    more: (n) => `${n} teeth`,
    found: 'What we found',
    plan: 'The plan for this tooth',
    sheet: { done: 'Done so far', todo: 'Still to do', close: 'Close' },
    lowerName: true,
    group: {
      name: { whole: 'All your teeth', upper: 'Your upper teeth', lower: 'Your lower teeth', UR: 'Your upper right teeth', UL: 'Your upper left teeth', LR: 'Your lower right teeth', LL: 'Your lower left teeth' },
      hint: 'Tap a coloured tooth, or a coloured band around the teeth, to read its story.',
      treatments: (n) => `${n} treatments`,
      aria: (name, what, state) => `${name}${what ? `, ${what}` : ''}: ${state}`,
      plan: 'The plan for these teeth',
      also: 'Also part of:',
      areasDone: 'Areas finished',
      areasTodo: 'Areas still to treat',
    },
  },
};

const ar: PageWords = {
  docTitle: 'رحلة علاجك',
  title: 'رحلة علاجك',
  intro: 'هنا تجد أين وصلت، وما وجدناه، وما الذي يأتي بعد ذلك.',
  hello: (name) => `أهلًا ${name}`,
  situation: 'حالتك',
  before: 'قبل',
  during: 'أثناء العلاج',
  after: 'بعد',
  found: 'ما وجدناه',
  alsoNoted: 'ملاحظات أخرى',
  progress: 'تقدّمك',
  // The count is written after the label, so no noun has to agree with the number.
  stepsDone: (done, total) => `الخطوات المنجزة: ${done} من ${total}`,
  ringCount: (done, total) => `${done} من ${total}`,
  ringCaption: 'الخطوات المنجزة',
  milestone: {
    ready: 'خطتك جاهزة، والخطوة الأولى هي بداية رحلتك.',
    started: 'بداية طيبة. كل زيارة تقرّبك خطوة.',
    half: 'وصلنا إلى منتصف الطريق. شكرًا لالتزامك بمواعيدك.',
    almost: 'اقتربنا من النهاية، وبقيت خطوات قليلة.',
    complete: 'اكتملت كل خطوات خطتك. شكرًا لثقتك.',
  },
  visitPill: (date) => `الزيارة القادمة: ${date}`,
  timeline: 'خطوة بخطوة',
  // Label first, then the number, like the count of the progress.
  stage: { done: 'اكتملت', current: 'الآن', todo: 'لاحقًا', count: (n) => `الخطوات: ${n}` },
  step: { done: 'تمّت', now: 'الآن', next: 'التالية', for: (problems) => `لعلاج ${problems}`, forAll: 'لكامل علاجك', and: ' و' },
  with: (owner) => `مع ${owner}`,
  // Noun phrases, no gendered verb: the list of stages follows the label.
  team: { title: 'فريق علاجك', lead: 'طبيبك', colleague: 'أخصائي', stages: (list) => `المراحل: ${list}` },
  nextVisit: 'موعد زيارتك القادمة',
  ask: 'عندي سؤال',
  askHint: 'اضغط لمراسلة العيادة على واتساب.',
  askText: 'السلام عليكم، عندي سؤال عن علاجي.',
  private: 'هذه الصفحة خاصة: لا يفتحها إلا من لديه هذا الرابط.',
  madeWith: 'صُنع بواسطة CaseCapture',
  photoGroup: 'الصور',
  // Label first, then the number, like the count of the steps.
  photoCount: (n) => `الصور: ${n}`,
  teeth: {
    title: 'فمك',
    hint: 'اضغط على أي سنّ ملوَّن لقراءة قصته.',
    views: 'اختر ما تعرضه الصورة',
    view: { start: 'في البداية', today: 'اليوم', plan: 'الخطة' },
    cap: {
      start: 'هذه هي الأسنان التي يشملها علاجك.',
      today: 'هذا ما وصل إليه كل سنّ اليوم.',
      plan: 'هكذا تصبح الصورة عند إتمام كل الخطوات.',
    },
    legend: { start: 'ضمن علاجك', end: 'اكتمل علاجه' },
    state: { done: 'تمّ', now: 'قيد التنفيذ', planned: 'لم يُنجز بعد' },
    right: 'يمينك',
    left: 'يسارك',
    chips: 'الأسنان في علاجك',
    sum: { done: 'ما تمّ حتى الآن', todo: 'ما بقي', teethDone: 'أسنان اكتمل علاجها', stepsDone: 'خطوات منجزة', teethTodo: 'أسنان بقي علاجها', stepsLeft: 'خطوات متبقية' },
    next: (step) => `التالي: ${step}`,
    cheer: {
      ready: 'زيارتك الأولى هي البداية.',
      started: 'كل موعد تحضره يقرّب النهاية.',
      half: 'كل موعد تحضره يقرّب النهاية.',
      almost: 'لم يبقَ إلا القليل. احرص على مواعيدك القادمة.',
      complete: 'لم يبقَ شيء. الفحوص الدورية تساعدك على العناية بأسنانك.',
    },
    heading: (label, name) => `السن ${label} · ${name}`,
    aria: (label, name, state) => `السن ${label}، ${name}: ${state}`,
    badge: (label) => `السن ${label}`,
    more: (n) => `الأسنان: ${n}`,
    found: 'ما وجدناه',
    plan: 'خطة هذا السن',
    sheet: { done: 'ما تمّ', todo: 'ما بقي', close: 'إغلاق' },
    lowerName: false,
    group: {
      name: { whole: 'كل أسنانك', upper: 'أسنانك العلوية', lower: 'أسنانك السفلية', UR: 'أسنانك العلوية اليمنى', UL: 'أسنانك العلوية اليسرى', LR: 'أسنانك السفلية اليمنى', LL: 'أسنانك السفلية اليسرى' },
      hint: 'اضغط على أي سنّ ملوَّن، أو على الشريط الملوَّن حول الأسنان، لقراءة قصته.',
      treatments: (n) => `العلاجات: ${n}`,
      aria: (name, what, state) => `${name}${what ? `، ${what}` : ''}: ${state}`,
      plan: 'خطة هذه الأسنان',
      also: 'يدخل أيضًا ضمن:',
      areasDone: 'مناطق اكتمل علاجها',
      areasTodo: 'مناطق بقي علاجها',
    },
  },
};

export const pageWords = (lang: PageLang): PageWords => (lang === 'ar' ? ar : en);

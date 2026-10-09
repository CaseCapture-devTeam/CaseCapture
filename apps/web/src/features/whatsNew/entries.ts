/**
 * The "What's new" list: one dated line for EVERY improvement a dentist can notice. Big features also get a scene in the "How it works" story (`scene`).
 *
 * Add ONE line at the top for every change a dentist can notice. Plain words, what it does for them, at most about 110 characters, no technical terms, no patient data.
 *
 * - Newest first: add a line at the TOP of `WHATS_NEW_ENTRIES`. The dentist's "seen" note is the id of the newest line they opened the list with, so new lines at the top
 *   are exactly the ones marked "New". Never reuse or rename an id.
 * - `month` is the month the change went live ("2026-10"); the sheet groups the lines under it.
 * - `teamsOnly` lines are only shown to a dentist whose Team cases switch is on.
 * - `scene` is the "How it works" scene (its 1-based number in logic.ts) that shows the feature: the line then gets a "Watch" link (only for a dentist who has that scene).
 * A test (entries.test.ts) checks all of this.
 */

export interface WhatsNewEntry {
  /** Stable and unique, kebab-case. */
  id: string;
  /** The month it went live, 'YYYY-MM'. */
  month: string;
  en: string;
  ar: string;
  /** Only for a dentist whose Team cases switch is on. */
  teamsOnly?: true;
  /** The story scene that shows this feature. */
  scene?: number;
}

/** About 110 characters is the aim; the test allows a little more for Arabic. */
export const ENTRY_MAX_CHARS = 120;

export const WHATS_NEW_ENTRIES: readonly WhatsNewEntry[] = [
  {
    id: 'team-page-chapters',
    month: '2026-10',
    en: 'The team page keeps the photos in view and follows your case: Diagnose, Plan and Track in order.',
    ar: 'تبقى الصور ظاهرة في صفحة الفريق، وتتبع ترتيب حالتك: التشخيص ثم الخطة ثم المتابعة.',
    teamsOnly: true,
  },
  {
    id: 'track-drag-steps',
    month: '2026-10',
    en: 'Track: hold a step and drag it to change the order, the same way as in Plan.',
    ar: 'المتابعة: اضغط مطولًا على الخطوة واسحبها لتغيير ترتيبها، كما في الخطة تمامًا.',
  },
  {
    id: 'team-page-from-menu',
    month: '2026-10',
    en: 'Open the team page of a case, or share it with colleagues, from its three-dots menu in the list and in the case.',
    ar: 'افتح صفحة فريق الحالة أو شاركها مع الزملاء من قائمة النقاط الثلاث في قائمة الحالات وداخل الحالة.',
    teamsOnly: true,
  },
  {
    id: 'choose-treatment-opens-popup',
    month: '2026-10',
    en: 'Choose a treatment opens the treatment pop-up on the teeth of the problem. Tap the teeth badge to change a plan.',
    ar: 'زر «اختر علاجاً» يفتح نافذة العلاج على أسنان المشكلة، ولمس شارة الأسنان يتيح تغيير الخطة.',
  },
  {
    id: 'full-mouth-by-name',
    month: '2026-10',
    en: 'A full mouth, an arch or a quarter is written by its name (“Full mouth”), not tooth by tooth.',
    ar: 'يُكتب الفم كاملًا أو الفك أو الربع باسمه («الفم كامل») بدل ذكر الأسنان واحدًا واحدًا.',
  },
  {
    id: 'in-progress-real',
    month: '2026-10',
    en: 'A tooth shows as in progress only after one of its steps is ticked, not just because its step is next.',
    ar: 'يظهر السن «قيد العمل» فقط بعد إنجاز إحدى خطواته، لا لمجرد أن خطوته هي التالية.',
  },
  {
    id: 'track-full-control',
    month: '2026-10',
    en: 'Track: add a step by typing, and edit, move or remove any step from its menu. Stage controls are back too.',
    ar: 'المتابعة: أضف خطوة بالكتابة، وعدّل أي خطوة أو انقلها أو احذفها من قائمتها. وعادت أدوات المراحل أيضًا.',
  },
  {
    id: 'steps-per-tooth-group',
    month: '2026-10',
    en: 'The same treatment on different teeth now makes separate steps, named with their teeth, for separate visits.',
    ar: 'العلاج نفسه على أسنان مختلفة يصبح الآن خطوات منفصلة تحمل أرقام أسنانها، لتنفذها في زيارات منفصلة.',
  },
  {
    id: 'team-charts',
    month: '2026-10',
    en: 'Colleagues you allow can add findings and treatments on the tooth charts of a shared case; you approve or refuse each.',
    ar: 'يستطيع الزملاء الذين تسمح لهم إضافة نتائج وعلاجات على مخططات أسنان الحالة المشتركة، وأنت توافق أو ترفض كل إضافة.',
    teamsOnly: true,
  },
  {
    id: 'tooth-own-items',
    month: '2026-10',
    en: 'Add your own finding or treatment inside the tooth pop-up: name it, pick its icon and colour.',
    ar: 'أضف نتيجة أو علاجاً من عندك داخل نافذة السن: سمّه واختر أيقونته ولونه.',
  },
  {
    id: 'tooth-other-note',
    month: '2026-10',
    en: 'Choosing Other on a tooth now opens the note field right there, ready for typing.',
    ar: 'عند اختيار «أخرى» لسن، يظهر حقل الملاحظة مباشرة تحته وجاهزاً للكتابة.',
  },
  {
    id: 'patient-page-languages',
    month: '2026-10',
    en: 'Your patient can switch the page between English and Arabic; you no longer choose the language.',
    ar: 'يستطيع مريضك تبديل الصفحة بين العربية والإنجليزية بنفسه، ولم تعد تختار لغتها أنت.',
  },
  {
    id: 'notify-everyone',
    month: '2026-10',
    en: 'Notifications on your phone for support replies, payments, your plan and rewards, with a sound.',
    ar: 'إشعارات على هاتفك لردود الدعم والمدفوعات وباقتك والمكافآت، مع صوت.',
  },
  {
    id: 'cycle-chapters',
    month: '2026-10',
    en: 'One connected flow: Diagnose, Plan, Track. What you record writes your key findings and problem list for you.',
    ar: 'مسار واحد متصل: التشخيص ثم الخطة ثم المتابعة. ما تسجّله يكتب لك أهم النتائج وقائمة المشكلات.',
    scene: 3,
  },
  {
    id: 'notify-logo',
    month: '2026-10',
    en: 'Phone notifications show the CaseCapture logo larger and clearer.',
    ar: 'إشعارات الهاتف تعرض شعار CaseCapture بحجم أكبر وأوضح.',
    teamsOnly: true,
  },
  {
    id: 'plan-no-finish',
    month: '2026-10',
    en: 'While you plan, a tooth is never marked finished by a slip: it finishes when its journey steps are ticked.',
    ar: 'أثناء التخطيط لا يُعلَّم السن كمكتمل بالخطأ: يكتمل عندما تُنجز خطواته في رحلة العلاج.',
  },
  {
    id: 'pictures-self-repair',
    month: '2026-10',
    en: 'If a device cannot open your pictures, CaseCapture notices, protects your work and brings them back.',
    ar: 'إذا تعذّر على جهاز فتح صورك، يلاحظ CaseCapture ذلك ويحمي عملك ويعيدها.',
  },
  {
    id: 'tooth-popup-steady',
    month: '2026-10',
    en: 'The tooth pop-up no longer moves under your finger, and it opens as a roomy sheet on tablets.',
    ar: 'نافذة السن لم تعد تتحرك تحت إصبعك، وتُفتح على التابلت كورقة واسعة.',
  },
  {
    id: 'notify-phone',
    month: '2026-10',
    en: 'Notifications on your phone for shared cases, even when CaseCapture is closed.',
    ar: 'إشعارات على هاتفك للحالات المشتركة، حتى لو كان CaseCapture مغلقًا.',
    teamsOnly: true,
    scene: 26,
  },
  {
    id: 'tooth-smart',
    month: '2026-10',
    en: 'Tap a tooth for suggestions that fit it. It remembers what you use most; search or browse by specialty.',
    ar: 'اضغط على سن لتحصل على اقتراحات تناسبه. يتذكّر ما تستخدمه أكثر، ويمكنك البحث أو التصفّح حسب التخصص.',
    scene: 23,
  },
  {
    id: 'photo-pen-zoom',
    month: '2026-10',
    en: 'In the web page, a photo opens with the pen ready; two fingers zoom on phones and tablets.',
    ar: 'في صفحة الويب تُفتح الصورة والقلم جاهز، ويكبّرها إصبعان على الهاتف والتابلت.',
    scene: 25,
  },
  {
    id: 'team-network',
    month: '2026-10',
    en: 'Shared cases: “your turn” alerts, mention or suggest a colleague, invite by e-mail, and a Treatment team slide.',
    ar: 'الحالات المشتركة: تنبيه «جاء دورك»، والإشارة إلى زميل أو اقتراحه، والدعوة بالبريد الإلكتروني، وشريحة فريق العلاج.',
    teamsOnly: true,
  },
  {
    id: 'progress-mouth',
    month: '2026-10',
    en: 'Progress in the mouth: finished teeth get a tick as the journey steps are done.',
    ar: 'التقدّم داخل الفم: يحصل كل سن منتهٍ على علامة صح كلما أُنجزت خطوات الرحلة.',
    scene: 24,
  },
  {
    id: 'team-tabs-tour',
    month: '2026-10',
    en: 'The team page is tidier (Overview, Journey, Records, Photos, Activity) and has a quick tour.',
    ar: 'صفحة الفريق أكثر ترتيبًا (نظرة عامة، الرحلة، السجلات، الصور، النشاط) وفيها جولة سريعة.',
    teamsOnly: true,
  },
  {
    id: 'how-it-works-parts',
    month: '2026-10',
    en: '“How it works” now plays in three short parts.',
    ar: '«كيف يعمل» صار يُعرض في ثلاثة أجزاء قصيرة.',
  },
  {
    id: 'chart-more-options',
    month: '2026-10',
    en: 'More findings and treatments in both tooth charts, grouped by specialty.',
    ar: 'مزيد من الحالات والعلاجات في مخططَي الأسنان، مجمّعة حسب التخصص.',
  },
  {
    id: 'mouth-chart',
    month: '2026-10',
    en: 'Both tooth charts are now the mouth seen from above; tap a tooth to choose.',
    ar: 'مخططا الأسنان صارا يعرضان الفم من الأعلى؛ اضغط على سن لتختار.',
  },
  {
    id: 'journey-plan-steps',
    month: '2026-10',
    en: 'Treatment journey: steps suggested from your plan go to the right stage, and the page no longer jumps.',
    ar: 'رحلة العلاج: الخطوات المقترحة من خطتك تذهب إلى المرحلة الصحيحة، ولم تعد الصفحة تقفز.',
  },
];

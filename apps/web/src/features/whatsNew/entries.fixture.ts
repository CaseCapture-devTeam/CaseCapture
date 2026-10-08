/**
 * A FROZEN copy of the list as it was first seeded, for the screen tests only (the sheet, the chip, the How it works door). The real list (entries.ts) gets a new
 * line at the top with every change; tests that render the list mock './entries' with this file so they never break when a line is added. The rules every real
 * line must follow are checked on the real list in entries.test.ts. Never imported by the app.
 */
import type { WhatsNewEntry } from './entries';

export const ENTRY_MAX_CHARS = 120;

export const WHATS_NEW_ENTRIES: readonly WhatsNewEntry[] = [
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

import { VOCABULARY } from '@casecapture/shared';

const V = VOCABULARY;

const en = {
  title: 'Treatment plan chart',
  openChart: 'Open the planning chart',
  hideChart: 'Hide the chart',
  collapsedHint: 'Plan what to do on each tooth.',
  dentition: 'Dentition',
  dentitions: { permanent: 'Permanent', primary: 'Primary', mixed: 'Mixed' },
  toothAria: 'Tooth {{n}}',
  toothAriaWith: 'Tooth {{n}}: planned {{list}}',
  toothAriaFinding: 'Tooth {{n}}, today: {{found}}',
  toothAriaBoth: 'Tooth {{n}}, today: {{found}}; planned {{list}}',
  more: 'More treatments',
  fewer: 'Fewer treatments',
  note: 'Note',
  notePh: 'Short note, e.g. wait for healing',
  clearTooth: 'Clear this tooth',
  clearTeeth: 'Clear these teeth',
  summary: 'Planned treatment',
  empty: 'Tap teeth to plan a treatment.',
  clearChart: 'Clear chart',
  clearConfirmTitle: 'Clear the whole planning chart?',
  clearConfirmBody: 'Every planned treatment is removed from the chart. The chips already in the plan stay. You can still undo it.',
  copyExtraction: 'Copy teeth marked “Extraction planned”: {{teeth}}',
  newRow: `${V.treatment.en} · new row “{{row}}”`,
  clinicalBadge: `Shown in the ${V.treatment.en} step`,
  loading: 'Loading the planning chart…',
  smart: { searchPh: 'Search a treatment…', title: 'Suggested for this tooth', titleMany: 'Suggested for these teeth' },
};

// Arabic has six plural forms: the extra `_zero`, `_two`, `_few`, `_many` keys are allowed on top of the English keys.
const ar: typeof en & Record<string, unknown> = {
  title: 'مخطط خطة العلاج',
  openChart: 'افتح مخطط التخطيط',
  hideChart: 'أخفِ المخطط',
  collapsedHint: 'خطّط ما ستفعله لكل سن.',
  dentition: 'مرحلة الأسنان',
  dentitions: { permanent: 'دائمة', primary: 'لبنية', mixed: 'مختلطة' },
  toothAria: 'السن {{n}}',
  toothAriaWith: 'السن {{n}}: المخطط {{list}}',
  toothAriaFinding: 'السن {{n}}، اليوم: {{found}}',
  toothAriaBoth: 'السن {{n}}، اليوم: {{found}}؛ المخطط {{list}}',
  more: 'علاجات أخرى',
  fewer: 'علاجات أقل',
  note: 'ملاحظة',
  notePh: 'ملاحظة قصيرة، مثلاً: انتظار الالتئام',
  clearTooth: 'مسح هذا السن',
  clearTeeth: 'مسح هذه الأسنان',
  summary: 'العلاج المخطط',
  empty: 'اضغط على الأسنان لتخطيط العلاج.',
  clearChart: 'مسح المخطط',
  clearConfirmTitle: 'مسح مخطط التخطيط بالكامل؟',
  clearConfirmBody: 'تُزال كل العلاجات المخططة من المخطط. تبقى العناصر المضافة سابقاً إلى الخطة. يمكنك التراجع.',
  copyExtraction: 'انسخ الأسنان المعلّمة «خلع مخطط»: {{teeth}}',
  newRow: `${V.treatment.ar} · صف جديد «{{row}}»`,
  clinicalBadge: `يظهر في ${V.step.ar} ${V.treatment.ar}`,
  loading: 'جارٍ تحميل مخطط التخطيط…',
  smart: { searchPh: 'ابحث عن علاج…', title: 'مقترح لهذا السن', titleMany: 'مقترح لهذه الأسنان' },
};

export const toothPlanI18n = { en, ar };

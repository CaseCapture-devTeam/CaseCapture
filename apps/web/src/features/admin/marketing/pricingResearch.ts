/**
 * What dentists already pay for things around them: the research behind the Egypt prices. Kept as plain typed data so it is easy to update:
 * change a number, a source or a date here and the Prices tab follows. Amounts are Egyptian pounds (whole EGP) as read on the source page.
 * Nothing here is a CaseCapture price.
 */

export const RESEARCH_CHECKED = { en: 'October 2026', ar: 'أكتوبر 2026' } as const;

/** The dollar rate used for the converted prices (National Bank of Egypt). */
export const RESEARCH_RATE = { egpPerUsd: 52.4, source: 'https://banker.news/155847', date: '2026-10-12', dateText: { en: '12 Oct 2026', ar: '12 أكتوبر 2026' }, bank: { en: 'National Bank of Egypt', ar: 'البنك الأهلي المصري' } } as const;

/** `everyday` = subscriptions and visits that fit one scale; `professional` = business tools and services (a much bigger scale). */
export type ResearchGroup = 'everyday' | 'professional';
/** What the price is for. */
export type ResearchUnit = 'month' | 'visit' | 'report' | 'case';

export interface ResearchItem {
  id: string;
  group: ResearchGroup;
  label: { en: string; ar: string };
  /** The lowest EGP price (or the only one). */
  low: number;
  /** The highest EGP price when the source shows several plans. */
  high?: number;
  /** "from" prices ("15,700 and up"). */
  open?: boolean;
  unit: ResearchUnit;
  /** A short line under the name (what the range is). */
  note?: { en: string; ar: string };
  source: { url: string; name: string };
}

export const RESEARCH: readonly ResearchItem[] = [
  {
    id: 'canva',
    group: 'everyday',
    label: { en: 'Canva Pro (resold)', ar: 'كانفا برو (إعادة بيع)' },
    low: 50,
    unit: 'month',
    note: { en: 'Local resellers, about 50 EGP', ar: 'عند البائعين المحليين، نحو 50 جنيهًا' },
    source: { url: 'https://tech.amwaly.com/blog/192095', name: 'tech.amwaly.com' },
  },
  {
    id: 'spotify',
    group: 'everyday',
    label: { en: 'Spotify Premium', ar: 'سبوتيفاي بريميوم' },
    low: 79,
    unit: 'month',
    note: { en: 'Students pay 39', ar: 'الطلاب يدفعون 39' },
    source: { url: 'https://www.spotify.com/eg-en/premium/', name: 'spotify.com' },
  },
  {
    id: 'netflix',
    group: 'everyday',
    label: { en: 'Netflix', ar: 'نتفليكس' },
    low: 110,
    high: 270,
    unit: 'month',
    note: { en: 'Three plans: 110, 190, 270', ar: 'ثلاث باقات: 110 و190 و270' },
    source: { url: 'https://help.netflix.com/en/node/24926/EG', name: 'help.netflix.com' },
  },
  {
    id: 'checkup',
    group: 'everyday',
    label: { en: 'A dental check-up in Cairo', ar: 'كشف أسنان في القاهرة' },
    low: 200,
    high: 300,
    unit: 'visit',
    note: { en: 'About 300 in Cairo, about 200 in the provinces', ar: 'نحو 300 في القاهرة ونحو 200 في المحافظات' },
    source: { url: 'https://www.vezeeta.com/en/doctor/dentistry/cairo', name: 'vezeeta.com' },
  },
  {
    id: 'diagnocat',
    group: 'everyday',
    label: { en: 'Diagnocat (X-ray reading)', ar: 'دياجنوكات (قراءة الأشعة)' },
    low: 300,
    unit: 'report',
    note: { en: 'About 300 for each report', ar: 'نحو 300 عن كل تقرير' },
    source: { url: 'https://diagnocat.com/en/subscribe', name: 'diagnocat.com' },
  },
  {
    id: 'webceph',
    group: 'everyday',
    label: { en: 'WebCeph (orthodontic analysis)', ar: 'ويب سيف (تحليل تقويم الأسنان)' },
    low: 523,
    high: 1047,
    unit: 'month',
    note: { en: 'Three plans: 523, 785, 1,047', ar: 'ثلاث باقات: 523 و785 و1,047' },
    source: { url: 'https://webceph.com/en/pricing/', name: 'webceph.com' },
  },
  {
    id: 'chatgpt',
    group: 'everyday',
    label: { en: 'ChatGPT Plus', ar: 'شات جي بي تي بلس' },
    low: 1048,
    unit: 'month',
    note: { en: 'About 20 USD', ar: 'نحو 20 دولارًا' },
    source: { url: 'https://openai.com/chatgpt/pricing/', name: 'openai.com' },
  },
  {
    id: 'wafeq',
    group: 'professional',
    label: { en: 'Wafeq (accounting software)', ar: 'وافق (برنامج محاسبة)' },
    low: 966,
    high: 2490,
    unit: 'month',
    note: { en: 'From 966 to 2,490 a month', ar: 'من 966 إلى 2,490 شهريًا' },
    source: { url: 'https://wafeq.com/en-eg/pricing', name: 'wafeq.com' },
  },
  {
    id: 'agency',
    group: 'professional',
    label: { en: 'A social-media agency', ar: 'وكالة تسويق على السوشيال ميديا' },
    low: 5000,
    high: 15000,
    unit: 'month',
    note: { en: 'What a clinic is quoted: 5,000 to 15,000', ar: 'ما يُطلب من العيادة: من 5,000 إلى 15,000' },
    source: { url: 'https://www.sortlist.com/social-media/egypt-eg', name: 'sortlist.com' },
  },
  {
    id: 'dsd',
    group: 'professional',
    label: { en: 'Smile-design planning (DSD)', ar: 'تخطيط تصميم الابتسامة (DSD)' },
    low: 15700,
    open: true,
    unit: 'case',
    note: { en: 'For each case, from 15,700', ar: 'عن كل حالة، من 15,700' },
    source: { url: 'https://digitalsmiledesign.com/', name: 'digitalsmiledesign.com' },
  },
];

export const researchOf = (group: ResearchGroup): ResearchItem[] => RESEARCH.filter((r) => r.group === group);

/** What most dentists still do not tell us: asked of the first 10 to 20 beta dentists. */
export const RESEARCH_UNKNOWNS = ['income', 'diploma', 'cases'] as const;

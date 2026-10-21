import type { PublicPortfolioResponse } from '@casecapture/shared';

/**
 * The sample page of "See what it looks like": made-up cases and drawn pictures (no photograph of anybody). Nothing here is sent anywhere or stored.
 */

const svg = (teeth: string, gums: string): string => {
  const markup =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#e9c9bf"/>` +
    `<path d="M40 150 Q200 40 360 150 Q200 270 40 150Z" fill="${gums}"/>` +
    [0, 1, 2, 3, 4, 5].map((i) => `<rect x="${92 + i * 40}" y="${116 + Math.abs(2.5 - i) * 6}" width="34" height="${54 - Math.abs(2.5 - i) * 4}" rx="10" fill="${teeth}"/>`).join('') +
    `</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(markup)}`;
};

const BEFORE = svg('#d9c58a', '#b85c64');
const AFTER = svg('#fbfbf6', '#d9757f');

/** The picture address of a sample picture key (`before-…` or `after-…`). */
export const samplePic = (key: string): string => (key.startsWith('after') ? AFTER : BEFORE);

const line = (en: string, ar: string) => ({ en, ar });

export const SAMPLE_PORTFOLIO: PublicPortfolioResponse = {
  handle: 'sample',
  name: 'Dr. Sara Hassan',
  clinic: 'Smile Dental Clinic',
  city: 'Cairo, Egypt',
  specialty: 'cosmetic',
  whatsapp: null,
  indexable: false,
  rating: null,
  testimonials: [],
  cases: [
    {
      id: 'sample-1',
      title: 'Smile makeover',
      specialty: 'cosmetic',
      month: '2026-10',
      plan: [line('Whiten the front teeth', 'تبييض الأسنان الأمامية'), line('Reshape two chipped teeth', 'تجميل سنّين مكسورين')],
      done: [line('Two whitening visits', 'جلستا تبييض'), line('Two tooth-coloured fillings', 'حشوتان بلون السن')],
      pictures: [
        { key: 'before-1', role: 'before' },
        { key: 'after-1', role: 'after' },
      ],
    },
    {
      id: 'sample-2',
      title: 'Whitening in two visits',
      specialty: 'cosmetic',
      month: '2026-09',
      plan: [line('Whiten the teeth', 'تبييض الأسنان')],
      done: [line('Cleaning', 'تنظيف'), line('Whitening, two visits', 'تبييض على زيارتين')],
      pictures: [
        { key: 'before-2', role: 'before' },
        { key: 'after-2', role: 'after' },
      ],
    },
  ],
};

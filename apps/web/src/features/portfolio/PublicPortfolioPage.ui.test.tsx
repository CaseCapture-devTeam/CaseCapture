import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicPortfolioResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), report: vi.fn() }));
vi.mock('./publicApi', async (orig) => ({ ...(await orig<typeof import('./publicApi')>()), fetchPublicPortfolio: mocks.fetch, reportPortfolio: mocks.report }));

import PublicPortfolioPage from './PublicPortfolioPage';
import { CompareSlider } from './CompareSlider';

vi.setConfig({ testTimeout: 20000 });

const DATA: PublicPortfolioResponse = {
  handle: 'dr-sara',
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
      id: 'c1',
      title: 'Smile makeover',
      specialty: 'cosmetic',
      month: '2026-10',
      plan: [{ en: 'Whiten the front teeth', ar: 'تبييض الأسنان الأمامية' }],
      done: [{ en: 'Two whitening visits', ar: 'جلستا تبييض' }],
      pictures: [
        { key: 'a'.repeat(48), role: 'before' },
        { key: 'b'.repeat(48), role: 'after' },
        { key: 'c'.repeat(48), role: 'other' },
      ],
    },
  ],
};

let root: Root | null = null;
let host: HTMLElement | null = null;
const settle = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

async function render(path = '/dr/dr-sara') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/dr/:handle" element={<PublicPortfolioPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}
const text = () => document.body.textContent ?? '';
const robots = () => document.head.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null;
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await settle();
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  mocks.fetch.mockReset();
  mocks.fetch.mockResolvedValue(DATA);
  mocks.report.mockReset();
  mocks.report.mockResolvedValue(true);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  document.body.innerHTML = '';
});

describe('the public portfolio page', () => {
  it('shows the dentist, the finished cases, the consent line and the sign-up invitation', async () => {
    await render();
    expect(mocks.fetch).toHaveBeenCalledWith('dr-sara');
    expect(text()).toContain('Dr. Sara Hassan');
    expect(text()).toContain('Smile Dental Clinic');
    expect(text()).toContain('Cairo, Egypt');
    expect(text()).toContain('1 finished case');
    expect(text()).toContain('Highlights of finished cases, shown with the patients’ consent. No names.');
    expect(text()).toContain('Smile makeover');
    expect(host!.querySelector('[data-testid="portfolio-whatsapp"]')).toBeNull();
    const signup = [...host!.querySelectorAll('a')].filter((a) => a.getAttribute('href') === '/register?src=portfolio');
    expect(signup.length).toBe(2);
    expect(document.title).toBe('Dr. Sara Hassan · CaseCapture');
  });

  it('shows no rating and no comment unless the dentist switched them on and there is something to show', async () => {
    await render();
    expect(host!.querySelector('[data-testid="portfolio-rating"]')).toBeNull();
    expect(host!.querySelector('[data-testid="portfolio-testimonials"]')).toBeNull();
    expect(text()).not.toContain('What patients say');
  });

  it('shows the overall rating as "4.8★ from 37 patients" (one patient reads singular) and the comments patients allowed, with a month and a year and no name', async () => {
    mocks.fetch.mockResolvedValue({
      ...DATA,
      rating: { average: 4.8, count: 37 },
      testimonials: [
        { id: 't1', text: 'Gentle and kind. I was not afraid at all.', month: '2026-10' },
        { id: 't2', text: 'مرتاحة جدًا مع الدكتورة', month: '2026-09' },
      ],
    });
    await render();
    expect(host!.querySelector('[data-testid="portfolio-rating"]')!.textContent).toBe('4.8★ from 37 patients');
    const quotes = [...host!.querySelectorAll('[data-testid="portfolio-testimonial"]')];
    expect(quotes).toHaveLength(2);
    expect(quotes[0]!.textContent).toContain('Gentle and kind. I was not afraid at all.');
    expect(quotes[0]!.textContent).toContain('A patient · Oct 2026');
    expect(quotes[1]!.querySelector('p')!.getAttribute('dir')).toBe('auto');
    expect(text()).toContain('What patients say');
    mocks.fetch.mockResolvedValue({ ...DATA, rating: { average: 5, count: 1 } });
    await act(async () => root!.unmount());
    root = null;
    host!.remove();
    await render();
    expect(host!.querySelector('[data-testid="portfolio-rating"]')!.textContent).toBe('5.0★ from 1 patient');
  });

  it('is written in Arabic when the page is read in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mocks.fetch.mockResolvedValue({ ...DATA, rating: { average: 4.8, count: 37 }, testimonials: [{ id: 't1', text: 'كلمات المريض', month: '2026-10' }] });
    await render();
    expect(host!.querySelector('[data-testid="portfolio-rating"]')!.textContent).toBe('4.8★ من 37 مريض');
    expect(text()).toContain('ماذا يقول المرضى');
    expect(text()).toContain('كلمات المريض');
    await i18n.changeLanguage('en');
  });

  it('says noindex until the owner allows search engines', async () => {
    await render();
    expect(robots()).toBe('noindex');
    await act(async () => root!.unmount());
    root = null;
    host!.remove();
    expect(robots()).toBeNull();
    mocks.fetch.mockResolvedValue({ ...DATA, indexable: true });
    await render();
    expect(robots()).toBeNull();
  });

  it('shows the WhatsApp button only when the dentist switched it on', async () => {
    mocks.fetch.mockResolvedValue({ ...DATA, whatsapp: '+201001234567' });
    await render();
    const a = host!.querySelector('[data-testid="portfolio-whatsapp"]') as HTMLAnchorElement;
    expect(a.href).toBe('https://wa.me/201001234567');
    expect(a.rel).toContain('noopener');
  });

  it('opens a case in a sheet (no page jump) with the plan, what was done and the other pictures', async () => {
    await render();
    const scroll = window.scrollY;
    await click([...host!.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Open Smile makeover'));
    const sheet = document.querySelector('[data-testid="portfolio-case-sheet"]')!;
    expect(sheet.textContent).toContain('Whiten the front teeth');
    expect(sheet.textContent).toContain('Two whitening visits');
    expect(sheet.querySelectorAll('img').length).toBe(3);
    expect(window.scrollY).toBe(scroll);
  });

  it('says "not available" for one 404, and offers a retry when offline', async () => {
    mocks.fetch.mockResolvedValue('gone');
    await render();
    expect(text()).toContain('This page is not available');
    expect(robots()).toBe('noindex');
    await act(async () => root!.unmount());
    host!.remove();
    root = null;
    mocks.fetch.mockRejectedValueOnce(new Error('offline'));
    await render();
    expect(text()).toContain('You seem to be offline');
    mocks.fetch.mockResolvedValue(DATA);
    await click([...host!.querySelectorAll('button')].find((b) => b.textContent === 'Try again'));
    expect(text()).toContain('Dr. Sara Hassan');
  });

  it('reads in Arabic, right to left, with the lines of the case in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await render();
    expect(text()).toContain('أبرز الحالات المنتهية، تُعرض بموافقة المرضى. بلا أسماء.');
    expect(text()).toContain('حالة منتهية واحدة');
    expect(text()).toContain('التجميل وتصميم الابتسامة');
    await click([...host!.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.startsWith('فتح')));
    expect(document.querySelector('[data-testid="portfolio-case-sheet"]')!.textContent).toContain('جلستا تبييض');
  });

  it('a report is a reason from four, no free text, then a thank-you', async () => {
    await render();
    await click(host!.querySelector('[data-testid="portfolio-report-link"]'));
    const send = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Send report') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(document.querySelectorAll('input[type="radio"]').length).toBe(4);
    expect(document.querySelector('textarea')).toBeNull();
    await click(document.querySelectorAll('input[type="radio"]')[1]);
    await click(send);
    expect(mocks.report).toHaveBeenCalledWith('dr-sara', 'shows_a_person');
    expect(document.body.textContent).toContain('Thank you. We will look at it.');
  });
});

describe('the before / after slider', () => {
  const mount = async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<CompareSlider before="/b.jpg" after="/a.jpg" beforeLabel="Before" afterLabel="After" label="Compare before and after" />));
    return host.querySelector('[role="slider"]') as HTMLElement;
  };
  const key = (el: HTMLElement, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));

  it('is a labelled slider that the arrow keys, Home and End move, 0 to 100', async () => {
    const s = await mount();
    expect(s.getAttribute('aria-label')).toBe('Compare before and after');
    expect(s.getAttribute('aria-valuenow')).toBe('50');
    await key(s, 'ArrowRight');
    expect(s.getAttribute('aria-valuenow')).toBe('55');
    await key(s, 'ArrowLeft');
    await key(s, 'ArrowLeft');
    expect(s.getAttribute('aria-valuenow')).toBe('45');
    await key(s, 'Home');
    expect(s.getAttribute('aria-valuenow')).toBe('0');
    await key(s, 'ArrowLeft');
    expect(s.getAttribute('aria-valuenow')).toBe('0');
    await key(s, 'End');
    expect(s.getAttribute('aria-valuenow')).toBe('100');
    await key(s, 'ArrowRight');
    expect(s.getAttribute('aria-valuenow')).toBe('100');
    expect(s.tabIndex).toBe(0);
  });

  it('moves the divider with a pointer drag and lets the page scroll up and down', async () => {
    await mount();
    const box = host!.querySelector('[data-compare]') as HTMLElement;
    expect(box.style.touchAction).toBe('pan-y');
    box.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 150, right: 200, bottom: 150, x: 0, y: 0, toJSON: () => ({}) });
    const ev = (type: string, x: number) => act(async () => void box.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientX: x, pointerId: 1 })));
    await ev('pointerdown', 50);
    await ev('pointermove', 150);
    await ev('pointerup', 150);
    expect(host!.querySelector('[role="slider"]')!.getAttribute('aria-valuenow')).toBe('75');
    await ev('pointermove', 10);
    expect(host!.querySelector('[role="slider"]')!.getAttribute('aria-valuenow')).toBe('75');
  });
});

import { localDay } from '@casecapture/shared';
import { userTimeZone } from '@/lib/dates';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyUsageCounters, type AdminMeResponse, type HostingPrices } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';

const summary = vi.fn();
const dentists = vi.fn();
const dentist = vi.fn();
const prices = vi.fn();
const savePrices = vi.fn();
const sorter = vi.fn();
vi.mock('../api', () => ({
  adminApi: {
    me: vi.fn(),
    usage: {
      summary: (...a: unknown[]) => summary(...a),
      dentists: (...a: unknown[]) => dentists(...a),
      dentist: (...a: unknown[]) => dentist(...a),
      prices: (...a: unknown[]) => prices(...a),
      savePrices: (...a: unknown[]) => savePrices(...a),
      sorter: (...a: unknown[]) => sorter(...a),
    },
  },
}));
const downloadBlob = vi.fn();
vi.mock('../content/download', () => ({ downloadBlob: (...a: unknown[]) => downloadBlob(...a) }));

import { useAdmin } from '../access';
import { makeDentistDetail, makeDentists, makePrices, makeSummary } from '../usage/fixture';
import { sayText } from '../usage/SaySection';
import { USAGE_SAY_IDS, type UsageConclusion } from '../usage/usageSay';
import Usage from './Usage';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  for (const m of [summary, dentists, dentist, prices, savePrices, downloadBlob, sorter]) m.mockReset();
  sorter.mockResolvedValue({ examples: { face: 40, intra: 25, ceph: 7 }, total: 72, dentists: 5, last7Days: { total: 30, corrected: 12 }, model: { version: 3, builtAt: Date.UTC(2026, 9, 18), kindsReady: ['face', 'intra'], prototypes: 16 }, accuracy: { heldOut: 20, answered: 16, correct: 15 } });
  summary.mockResolvedValue(makeSummary());
  dentists.mockResolvedValue(makeDentists());
  prices.mockResolvedValue(makePrices());
  dentist.mockResolvedValue(makeDentistDetail());
  await i18n.changeLanguage('en');
  setWide(true);
  useAdmin.setState({ status: 'ready', me: { permissions: ['team.manage', 'settings.view'] } as unknown as AdminMeResponse });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  window.matchMedia = realMatchMedia;
  useAdmin.getState().reset();
});

function setWide(wide: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: wide && query.includes('min-width: 768px'),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

const tick = () => act(async () => new Promise((r) => setTimeout(r, 0)));
async function show(initial = '/admin/usage') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[initial]}><Usage /></MemoryRouter>));
  await tick();
  await tick();
}
const click = (el: Element | null | undefined) => act(async () => (el as HTMLElement).click());
const button = (label: string, within: ParentNode = document) => [...within.querySelectorAll('button')].find((b) => b.textContent?.includes(label) || b.getAttribute('aria-label')?.includes(label)) as HTMLButtonElement | undefined;
const flat = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s/g, ' ');
const tile = (id: string) => host!.querySelector(`[data-tile="${id}"]`) as HTMLElement;
const conclusion = (id: string) => host!.querySelector(`[data-conclusion="${id}"]`) as HTMLElement | null;
const bodyRows = () => host!.querySelectorAll('#usage-dentists tbody tr');
/** The dialog's closing animation has run and it is gone from the page. */
const closed = async () => {
  for (let i = 0; i < 20 && document.querySelector('[role="dialog"]'); i++) await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
};
const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('Usage & hosting page (English)', () => {
  it('shows a loading state first, with the range switch usable', async () => {
    summary.mockReturnValue(new Promise(() => undefined));
    await show();
    expect(host!.querySelector('[aria-busy]')).not.toBeNull();
    expect(host!.querySelector('h1')?.textContent).toBe('Usage & hosting');
    expect(host!.querySelectorAll('[role="radio"]')).toHaveLength(3);
  });

  it('shows the four tiles with the hand-computed numbers', async () => {
    await show();
    expect(host!.querySelectorAll('[data-tile]')).toHaveLength(4);
    expect(flat(tile('cost'))).toContain('Server cost this month');
    expect(flat(tile('cost'))).toContain('$19.13'); // 5 + 14.10 + 0.03
    expect(flat(tile('cost'))).toContain('240 active dentists');
    expect(flat(tile('cost'))).toContain('+100%'); // 14.10 against 7.05 a month before
    expect(flat(tile('perDentist'))).toContain('$0.080'); // 19.13 / 240
    expect(flat(tile('biggest'))).toContain('Templates'); // the library: 4.05 of 14.10
    expect(flat(tile('biggest'))).toContain('29%');
    expect(flat(tile('files'))).toContain('2 GB');
    expect(flat(tile('files'))).toContain('Shared-case files 90%');
  });

  it('shows the formula behind the cost on the i toggle', async () => {
    await show();
    const toggle = tile('cost').querySelector('button[aria-expanded]') as HTMLButtonElement;
    const panel = host!.querySelector(`#${CSS.escape(toggle.getAttribute('aria-controls')!)}`) as HTMLElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);
    const text = flat(panel);
    expect(text).toContain('10 million × $0.30 per million');
    expect(text).toContain('$3.00');
    expect(text).toContain('2 GB × $0.015 per GB');
    expect(text).toContain('Total a month');
    expect(text).toContain('$19.13');
  });

  it('writes the seven conclusions, fixes first', async () => {
    await show();
    const items = [...host!.querySelectorAll('[data-conclusion]')].map((li) => li.getAttribute('data-conclusion'));
    expect(items).toEqual(['heavy-feature-live', 'few-dentists', 'kv-writes-library', 'heavy-dentists', 'files-share', 'pricing-safe', 'hosting-stay']);
    expect(flat(conclusion('heavy-feature-live'))).toContain('Live check makes 62% of all requests.');
    expect(flat(conclusion('few-dentists'))).toContain('3 dentists make 47% of the cost.');
    expect(flat(conclusion('pricing-safe'))).toContain('One active dentist costs $0.080 a month: pricing is safe.');
    expect(flat(conclusion('hosting-stay'))).toContain('Stay on Cloudflare for now.');
    expect(host!.textContent).not.toContain('{{');
  });

  it('shows the three kinds of hosting with the monthly figures from the price list, and tags the recommended one', async () => {
    await show();
    const cards = [...host!.querySelectorAll('[data-hosting]')];
    expect(cards.map((c) => c.getAttribute('data-hosting'))).toEqual(['cloudflare', 'server', 'managed']);
    const [cloud, server, managed] = cards.map(flat);
    expect(cloud).toContain('Stay on Cloudflare');
    expect(cloud).toContain('Now (240 dentists)');
    expect(cloud).toContain('$19.13');
    expect(cloud).toContain('At 1,000 dentists');
    expect(cloud).toContain('$63.88'); // 5 + 14.13 / 240 x 1000 = 5 + 58.875
    expect(cloud).toContain('$299'); // at 5,000: 5 + 294.375
    expect(server).toContain('€10');
    expect(server).toContain('32 TB of traffic a month included');
    expect(managed).toContain('$25');
    expect(cards[0]!.getAttribute('data-recommended')).toBe('true');
    expect(cards[1]!.hasAttribute('data-recommended')).toBe(false);
    expect(cloud).toContain('Recommended now');
    expect(host!.textContent).toContain('Prices you can edit · last checked 10 Oct 2026');
    for (const c of cards) expect(c.textContent!.length).toBeGreaterThan(200); // each has its included line and one sentence of risk
  });

  it('says plainly when the prices were never checked', async () => {
    prices.mockResolvedValue(makePrices({ checkedAt: null }));
    await show();
    expect(host!.textContent).toContain('built-in estimates, nobody has checked them yet');
  });

  it('draws where the load comes from, with a screen-reader table, and switches to cost', async () => {
    await show();
    const figure = [...host!.querySelectorAll('figure')].find((f) => f.textContent?.includes('Requests by kind of work'))!;
    const rows = [...figure.querySelectorAll('table tbody tr')].map((tr) => flat(tr));
    expect(rows[0]).toContain('Live check');
    expect(rows[0]).toContain('6,200,000');
    expect(rows[0]).toContain('(62%)');
    expect(rows).toHaveLength(6);
    await click(button('Cost', host!.querySelector('#usage-dentists')!.previousElementSibling!));
    const cost = [...host!.querySelectorAll('figure')].find((f) => f.textContent?.includes('Cost a month by kind of work'))!;
    expect(flat(cost.querySelector('table tbody tr'))).toContain('Templates');
    expect(flat(cost.querySelector('table tbody tr'))).toContain('$4.05');
  });

  it('lists the top 10 dentists by cost, "Show all" lists everyone and offers the Excel file', async () => {
    await show();
    expect(bodyRows()).toHaveLength(10);
    const first = flat(bodyRows()[0]);
    expect(first).toContain('Dr Ahmed Samir');
    expect(first).toContain('Orthodontics');
    expect(first).toContain('2,000,000');
    expect(first).toContain('33× typical'); // 2,000,000 / 60,000 = 33 times the typical dentist
    expect(first).toContain('310 MB');
    expect(first).toContain('$2.82');
    expect(host!.textContent).toContain('Top 10 of 240 · sorted by cost');
    expect(button('Download as Excel')).toBeUndefined();
    await click(button('Show all'));
    expect(bodyRows()).toHaveLength(12);
    expect(host!.textContent).toContain('The 12 busiest of 240');
    await click(button('Download as Excel'));
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string];
    expect(name).toMatch(/^casecapture-usage-dentists-\d{4}-\d{2}-\d{2}\.csv$/);
    const bytes = await new Promise<Uint8Array>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
      r.readAsArrayBuffer(blob);
    });
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // the byte-order mark Excel needs to read Arabic
    const text = new TextDecoder('utf-8').decode(bytes); // the decoder drops the byte-order mark itself
    expect(text.split('\r\n')[0]).toContain('Dentist,Specialty,Governorate,Requests,Rows read,Files (GB),Cost (USD a month),Last seen (UTC day)');
    expect(text.split('\r\n')).toHaveLength(14); // header + 12 + the final line break
  });

  it('sorts the table when a header is pressed', async () => {
    await show();
    await click(button('Last seen', host!.querySelector('#usage-dentists')!));
    const dates = [...bodyRows()].map((r) => flat(r.querySelectorAll('td')[7]));
    expect(dates[0]).toBe('12 Oct');
    await click(button('Last seen', host!.querySelector('#usage-dentists')!));
    expect(flat(bodyRows()[0].querySelectorAll('td')[7])).toBe('5 Oct');
  });

  it('a conclusion narrows the table to the dentists it talks about, and Show everyone brings the rest back', async () => {
    await show();
    await click(button('Show these dentists', conclusion('few-dentists')!));
    expect(bodyRows()).toHaveLength(3);
    expect(host!.textContent).toContain('Showing the dentists behind “most of the cost”.');
    expect(button('Show all')).toBeUndefined();
    await click(button('Show everyone'));
    expect(bodyRows()).toHaveLength(10);
  });

  it('opens one dentist\'s details with a chart a day by kind of work and the files held', async () => {
    await show();
    await click(button('Open the details of Dr Ahmed Samir'));
    await tick();
    expect(dentist).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000001', 30);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Dr Ahmed Samir');
    expect(dialog.textContent).toContain('Requests a day by kind of work');
    const tables = [...dialog.querySelectorAll('table')];
    expect(tables).toHaveLength(2);
    expect(flat(tables[0]!.querySelector('thead'))).toContain('Live check');
    expect(flat(tables[0]!.querySelector('thead'))).toContain('Other work');
    expect(flat(tables[1]!.querySelector('tbody tr'))).toContain('200 MB');
  });

  it('shows an error inside the dentist\'s details with Try again', async () => {
    dentist.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(makeDentistDetail());
    await show();
    await click(button('Open the details of Dr Ahmed Samir'));
    await tick();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[role="alert"]')).not.toBeNull();
    await click(button('Try again', dialog));
    await tick();
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
    expect(dialog.querySelectorAll('table')).toHaveLength(2);
  });

  it('the range switch asks again with 7 days', async () => {
    await show();
    expect(summary).toHaveBeenLastCalledWith(30);
    await click(button('7 days'));
    await tick();
    expect(summary).toHaveBeenLastCalledWith(7);
    expect(dentists).toHaveBeenLastCalledWith(7);
  });

  it('reads the range from the address (?range=90)', async () => {
    await show('/admin/usage?range=90');
    expect(summary).toHaveBeenCalledWith(90);
  });

  it('a phone gets one card per dentist', async () => {
    setWide(false);
    await show();
    expect(host!.querySelectorAll('#usage-dentists tbody')).toHaveLength(0);
    expect(host!.querySelectorAll('#usage-dentists ul > li')).toHaveLength(10);
  });
});

describe('Usage & hosting page: the Photo sorter card', () => {
  it('shows how much the shared sorter has learned and how well it does on unseen examples', async () => {
    await show();
    const card = host!.querySelector('[data-sorter-card]')!;
    expect(card.textContent).toContain('72');
    expect(card.textContent).toContain('Version 3');
    expect(host!.querySelector('[data-sorter-accuracy]')!.textContent).toContain('answered 80%');
    expect(host!.querySelector('[data-sorter-accuracy]')!.textContent).toContain('right 94%');
    expect(host!.querySelector('[data-sorter-kinds]')!.textContent).toContain('Face 40');
  });

  it('says there is no model or accuracy yet when nothing was built', async () => {
    sorter.mockResolvedValue({ examples: {}, total: 0, dentists: 0, last7Days: { total: 0, corrected: 0 }, model: { version: 0, builtAt: 0, kindsReady: [], prototypes: 0 }, accuracy: null });
    await show();
    expect(host!.textContent).toContain('Not built yet');
    expect(host!.querySelector('[data-sorter-accuracy]')!.textContent).toContain('No accuracy yet');
  });
});

describe('Usage & hosting page: other states', () => {
  it('shows an error with Try again, and recovers', async () => {
    summary.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(makeSummary());
    await show();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
    expect(host!.textContent).toContain('Couldn’t load this page');
    await click(button('Try again'));
    await tick();
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(host!.querySelectorAll('[data-tile]')).toHaveLength(4);
  });

  it('shows "no access" on a 403', async () => {
    summary.mockRejectedValue(new ApiError(403, 'forbidden', 'no'));
    await show();
    expect(host!.textContent).toContain('You don’t have access to this');
  });

  it('says nothing was counted yet, instead of zero cost tiles', async () => {
    summary.mockResolvedValue(makeSummary({ totals: emptyUsageCounters() }));
    await show();
    expect(host!.textContent).toContain('Nothing counted yet');
    expect(host!.querySelectorAll('[data-tile]')).toHaveLength(0);
  });

  it('keeps the page when only the dentists table fails, with Try again inside it', async () => {
    dentists.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(makeDentists());
    await show();
    expect(host!.querySelectorAll('[data-tile]')).toHaveLength(4);
    expect(conclusion('few-dentists')).toBeNull(); // needs the table
    const section = host!.querySelector('#usage-dentists')!;
    expect(section.querySelector('[role="alert"]')).not.toBeNull();
    await click(button('Try again', section));
    await tick();
    expect(bodyRows()).toHaveLength(10);
    expect(conclusion('few-dentists')).not.toBeNull();
  });

  it('says so when no dentist used the server', async () => {
    dentists.mockResolvedValue({ ...makeDentists(), dentists: [], total: 0 });
    await show();
    expect(host!.querySelector('#usage-dentists')!.textContent).toContain('No dentist used the server in this period');
  });

  it('warns that only some days were counted when the meter is young', async () => {
    summary.mockResolvedValue(makeSummary({ meterCost: { flushes: 1, d1Writes: 1, rowsWritten: 1, rowsStored: 1, firstDay: '2026-10-05' } }));
    await show();
    expect(host!.textContent).toContain('Counting since 5 Oct 2026');
    expect(host!.textContent).toContain('Only 8 days counted so far');
  });

  it('has one quiet line about the AI that reads payment screenshots: the reads of this month and cost (English and Arabic)', async () => {
    summary.mockResolvedValue(makeSummary({ aiReader: { reads: 120, costMicroUsd: 410_000 } }));
    await show();
    expect(host!.querySelector('[data-ai-reader]')!.textContent).toBe('Screenshots read by the AI this month: 120 · about $0.41');
    act(() => root?.unmount());
    host?.remove();
    await i18n.changeLanguage('ar');
    summary.mockResolvedValue(makeSummary({ aiReader: { reads: 0, costMicroUsd: 0 } }));
    await show();
    expect(host!.querySelector('[data-ai-reader]')!.textContent).toContain('لقطات قرأها الذكاء الاصطناعي هذا الشهر');
  });
});

describe('how long the included storage lasts (line under the files tile)', () => {
  const runwayLine = () => tile('files').querySelector('[data-runway]')?.textContent;

  it('says "not enough days yet" until the server has 7 days of history', async () => {
    summary.mockResolvedValue(makeSummary({ storageRunway: { months: null, reason: 'few_days' } }));
    await show();
    expect(runwayLine()).toBe('Included storage: Not enough days yet');
  });
  it('says "not growing"', async () => {
    summary.mockResolvedValue(makeSummary({ storageRunway: { months: null, reason: 'not_growing' } }));
    await show();
    expect(runwayLine()).toBe('Included storage: Not growing');
  });
  it('says how many months it ends in (one and many)', async () => {
    summary.mockResolvedValue(makeSummary({ storageRunway: { months: 8, bytesPerDay: 1 } }));
    await show();
    expect(runwayLine()).toBe('Included storage: Ends in about 8 months');
    act(() => root?.unmount());
    host?.remove();
    summary.mockResolvedValue(makeSummary({ storageRunway: { months: 1, bytesPerDay: 1 } }));
    await show();
    expect(runwayLine()).toBe('Included storage: Ends in about 1 month');
  });
  it('says "more than 10 years" over 120 months, and "already used up" at 0', async () => {
    summary.mockResolvedValue(makeSummary({ storageRunway: { months: 121, bytesPerDay: 1 } }));
    await show();
    expect(runwayLine()).toBe('Included storage: More than 10 years');
    act(() => root?.unmount());
    host?.remove();
    summary.mockResolvedValue(makeSummary({ storageRunway: { months: 0, bytesPerDay: 1 } }));
    await show();
    expect(runwayLine()).toBe('Included storage: Already used up');
  });
  it('is written in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    summary.mockResolvedValue(makeSummary({ storageRunway: { months: 8, bytesPerDay: 1 } }));
    await show();
    expect(runwayLine()).toContain('المساحة المشمولة');
    expect(runwayLine()).toContain('تنتهي خلال نحو');
  });
  it('feeds the growth to "What the numbers say": the file-store line gets its end date', async () => {
    summary.mockResolvedValue(makeSummary({ storageRunway: { months: 5, bytesPerDay: 1_600_000_000 / 30 } }));
    await show();
    expect(conclusion('files-ends')).not.toBeNull();
  });
});

describe('the price list', () => {
  const open = async () => {
    await show();
    await click(button('Edit prices'));
    await tick();
    return document.querySelector('[role="dialog"]') as HTMLElement;
  };
  const field = (dialog: HTMLElement, id: string) => dialog.querySelector(`#usage-price-${CSS.escape(id)}`) as HTMLInputElement;

  it('has a box and a unit for every price', async () => {
    const dialog = await open();
    expect(dialog.querySelectorAll('input')).toHaveLength(10);
    expect(field(dialog, 'cloudflare.requestsPerM').value).toBe('0.3');
    expect(dialog.textContent).toContain('USD per million');
    expect(dialog.textContent).toContain('EUR a month');
    expect(dialog.textContent).toContain('TB a month');
  });

  it('refuses a price that is not a number and sends nothing', async () => {
    const dialog = await open();
    await type(field(dialog, 'cloudflare.requestsPerM'), 'abc');
    await type(field(dialog, 'managed.monthlyUsd'), '-4');
    await click(button('Save prices', dialog));
    expect(savePrices).not.toHaveBeenCalled();
    expect(dialog.querySelectorAll('[aria-invalid="true"]')).toHaveLength(2);
    expect(dialog.textContent).toContain('Fix the marked prices first.');
    expect(dialog.textContent).toContain('Enter a number from 0 to 1,000,000, up to 4 decimals.');
    await type(field(dialog, 'cloudflare.requestsPerM'), '0.35');
    expect(dialog.querySelectorAll('[aria-invalid="true"]')).toHaveLength(1);
  });

  it('saves the whole list stamped as checked today, closes, and the cards use the new price', async () => {
    savePrices.mockImplementation(async (p: HostingPrices) => p);
    const dialog = await open();
    await type(field(dialog, 'server.monthlyEur'), '12.5');
    await type(field(dialog, 'cloudflare.requestsPerM'), '٠٫٣٥');
    await click(button('Save prices', dialog));
    await tick();
    expect(savePrices).toHaveBeenCalledTimes(1);
    const sent = savePrices.mock.calls[0]![0] as HostingPrices;
    expect(sent.checkedAt).toBe(localDay(Date.now(), userTimeZone())); // the day on the owner's own calendar, as the dialog stamps it
    expect(sent.server).toEqual({ monthlyEur: 12.5, includedTb: 32 });
    expect(sent.cloudflare.requestsPerM).toBe(0.35);
    expect(sent.cloudflare.baseUsd).toBe(5);
    await closed();
    expect(flat(host!.querySelector('[data-hosting="server"]'))).toContain('€12.50');
  });

  it('keeps the dialog open and says so when the server refuses', async () => {
    savePrices.mockRejectedValue(new ApiError(500, 'internal', 'no'));
    const dialog = await open();
    await click(button('Save prices', dialog));
    await tick();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(dialog.querySelector('[role="alert"]')!.textContent).toContain('The prices were not saved.');
  });
});

describe('Usage & hosting page (Arabic)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });
  it('writes the page in Arabic: tiles, conclusions, the three cards, the chart table and the dentists table', async () => {
    await show();
    expect(host!.querySelector('h1')?.textContent).toBe('الاستخدام والاستضافة');
    expect(flat(tile('cost'))).toContain('تكلفة الخادم هذا الشهر');
    expect(flat(tile('cost'))).toContain('٢٤٠ طبيبًا نشطًا');
    const plain = (el: Element | null) => flat(el).replace(/؜/g, ''); // the mark Arabic puts after a percent sign
    expect(plain(conclusion('heavy-feature-live'))).toContain('«الفحص المباشر» يصنع ٦٢٪ من كل الطلبات.');
    expect(plain(conclusion('few-dentists'))).toContain('٣ أطباء يصنعون ٤٧٪ من التكلفة.');
    const cards = [...host!.querySelectorAll('[data-hosting]')].map(flat);
    expect(cards[0]).toContain('البقاء على Cloudflare');
    expect(cards[0]).toContain('الآن (٢٤٠ طبيبًا)');
    expect(cards[1]).toContain('خادم مستأجر');
    expect(cards[2]).toContain('خدمة قاعدة بيانات مُدارة');
    const figure = [...host!.querySelectorAll('figure')].find((f) => f.textContent?.includes('الطلبات حسب نوع العمل'))!;
    expect(flat(figure.querySelector('table tbody tr'))).toContain('الفحص المباشر');
    expect(bodyRows()).toHaveLength(10);
    expect(flat(bodyRows()[0])).toContain('Dr Ahmed Samir');
    expect(flat(bodyRows()[0])).toContain('٢٬٠٠٠٬٠٠٠');
    expect(host!.textContent).not.toContain('{{');
    expect(host!.textContent).not.toMatch(/console\.usage/);
  });

  it('has a sentence in both languages for every id the engine can write, in every plural form it needs', async () => {
    for (const lang of ['en', 'ar']) {
      await i18n.changeLanguage(lang);
      for (const id of USAGE_SAY_IDS) {
        for (const count of [1, 2, 3, 11, 25]) {
          const c: UsageConclusion = {
            id,
            tone: 'fix',
            params: { count, percent: 47, feature: 'live', hosting: 'server', gb: 2.5, freeGb: 10, months: count, usd: 0.08, price: 8, cloudflareUsd: 19.13, times: 20 },
            action: { kind: 'none' },
          };
          const { title, body } = sayText(c, i18n.t.bind(i18n), lang);
          for (const text of [title, body]) {
            expect(text, `${lang} ${id} ${count}`).not.toMatch(/\{\{|console\.usage/);
            expect(text.length).toBeGreaterThan(8);
          }
        }
      }
    }
  });

  it('opens the price list in Arabic', async () => {
    await show();
    await click(button('عدّل الأسعار'));
    await tick();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('تعديل الأسعار');
    expect(dialog.textContent).toContain('دولار لكل مليون');
  });
});

describe('the Developer (usage.view, not team.manage)', () => {
  it('reads the whole page and the price list, but has no way to edit the prices', async () => {
    useAdmin.setState({ status: 'ready', me: { permissions: ['usage.view', 'issues.view'] } as unknown as AdminMeResponse });
    await show();
    expect(host!.textContent).toContain('The same usage on three kinds of hosting');
    expect(button('Edit prices')).toBeUndefined();
    expect(document.body.textContent).not.toContain('Edit prices');
  });

  it('and in Arabic', async () => {
    await i18n.changeLanguage('ar');
    useAdmin.setState({ status: 'ready', me: { permissions: ['usage.view'] } as unknown as AdminMeResponse });
    await show();
    expect(button('عدّل الأسعار')).toBeUndefined();
  });
});

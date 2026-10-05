import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminUserFeaturesResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const features = vi.fn();
vi.mock('../../api', () => ({ adminApi: { users: { features: (...args: unknown[]) => features(...args) } } }));

import { UserFeatures } from './UserFeatures';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  features.mockReset();
  await i18n.changeLanguage('en');
  window.matchMedia = ((query: string) => ({ matches: query.includes('min-width: 768px'), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
});

const HOUR = 3_600_000;
const data = (over: Partial<AdminUserFeaturesResponse> = {}): AdminUserFeaturesResponse => ({
  items: [
    { feature: 'share_link', uses: 7, lastAt: Date.now() - 3 * 24 * HOUR },
    { feature: 'ocr', uses: 1, lastAt: Date.now() - 2 * HOUR },
  ],
  shareStats: { links: 7, opens: 5, visits: 9, signups: 1 },
  ...over,
});

async function show(id = 'u-1') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><UserFeatures userId={id} /></MemoryRouter>));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

describe('"Features used" on a dentist\'s page', () => {
  it('shows a loading state first, and asks for this dentist\'s features once on open', async () => {
    features.mockReturnValue(new Promise(() => undefined));
    await show('abc');
    expect(host!.querySelector('[aria-busy]')).not.toBeNull();
    expect(host!.querySelector('h2')?.textContent).toBe('Features used');
    expect(features).toHaveBeenCalledTimes(1);
    expect(features).toHaveBeenCalledWith('abc');
  });

  it('lists each feature with its uses and when it was last used, and the share-link line', async () => {
    features.mockResolvedValue(data());
    await show();
    const rows = [...host!.querySelectorAll('table:not(.sr-only) tbody tr')].map((r) => r.textContent!);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Share link created');
    expect(rows[0]).toContain('7 uses');
    expect(rows[0]).toContain('3 days ago');
    expect(rows[1]).toContain('Read text from a photo (OCR)');
    expect(rows[1]).toContain('1 use');
    expect(rows[1]).not.toContain('1 uses');
    expect(rows[1]).toContain('2 hours ago');
    expect(host!.querySelector('[data-testid="user-share-stats"]')!.textContent).toBe('Share links: 7 links · 5 opened · 9 visits · 1 sign-up');
  });

  it('says so when nothing was used yet (and still shows the share-link line)', async () => {
    features.mockResolvedValue(data({ items: [], shareStats: { links: 0, opens: 0, visits: 0, signups: 0 } }));
    await show();
    expect(host!.textContent).toContain('No features used yet');
    expect(host!.querySelector('table:not(.sr-only) tbody tr')).toBeNull();
    expect(host!.querySelector('[data-testid="user-share-stats"]')!.textContent).toBe('Share links: 0 links · 0 opened · 0 visits · 0 sign-ups');
  });

  it('shows an error with Try again, and recovers', async () => {
    features.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(data());
    await show();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
    const retry = [...host!.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again')) as HTMLButtonElement;
    await act(async () => retry.click());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(host!.textContent).toContain('Share link created');
    expect(features).toHaveBeenCalledTimes(2);
  });

  it('is Arabic with the right plural forms and no leftover keys', async () => {
    await i18n.changeLanguage('ar');
    features.mockResolvedValue(data({ shareStats: { links: 2, opens: 1, visits: 3, signups: 11 } }));
    await show();
    expect(host!.querySelector('h2')?.textContent).toBe('المزايا المستخدمة');
    const line = host!.querySelector('[data-testid="user-share-stats"]')!.textContent!;
    expect(line).toContain('رابطان'); // 2
    expect(line).toContain('فُتح رابط واحد'); // 1
    expect(line).toContain('٣ زيارات'); // 3
    expect(line).toContain('١١ تسجيلًا'); // 11
    expect(host!.textContent).not.toMatch(/console\./);
  });
});

// @vitest-environment jsdom
import { Suspense, useState } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { widgetEditor } from './editors';
import { ensureTools } from './registry';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

/** A host like the editor's cards: it asks for the form on every render and re-renders whenever the tool's data changes. */
function Host({ id }: { id: string }) {
  const [value, setValue] = useState<unknown>(undefined);
  const Editor = widgetEditor(id);
  if (!Editor) return null;
  return (
    <Suspense fallback={<p data-loading>loading</p>}>
      <button type="button" data-poke onClick={() => setValue({ formatVersion: 1, teeth: {} })}>
        poke
      </button>
      <Editor value={value} onChange={setValue} specialty="general" />
    </Suspense>
  );
}

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('widgetEditor', () => {
  it('hands out the same component before and after its code has loaded', async () => {
    await ensureTools(['teethPlan']);
    const first = widgetEditor('teethPlan');
    expect(first).toBeDefined();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Host id="teethPlan" />);
    });
    // wait for the on-demand form to arrive
    for (let i = 0; i < 1000 && !host.querySelector('[data-tooth-plan]'); i++) await act(async () => new Promise((r) => setTimeout(r, 20)));
    const chart = host.querySelector('[data-tooth-plan]');
    expect(chart).not.toBeNull();
    expect(widgetEditor('teethPlan')).toBe(first);

    // a tooth is tapped: its pop-up opens (a sheet here: the test screen is narrow)
    await act(async () => {
      host!.querySelector('[data-fdi="16"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    const panel = document.querySelector('[data-chart-panel]');
    expect(panel?.closest('[role="dialog"]')?.textContent).toContain('Tooth 16');

    // the first change after loading must keep the very same form on screen (not a rebuilt one), and the open pop-up with it
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('[data-poke]')!.click();
    });
    expect(host.querySelector('[data-tooth-plan]')).toBe(chart);
    expect(document.querySelector('[data-chart-panel]')).toBe(panel);
    expect(document.querySelector('[data-chart-panel]')?.closest('[role="dialog"]')?.textContent).toContain('Tooth 16');
    expect(host.querySelector('[data-fdi="16"]')?.getAttribute('aria-pressed')).toBe('true');
  }, 30_000);
});

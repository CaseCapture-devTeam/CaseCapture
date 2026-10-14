import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { ErrorBoundary, UPDATING_GIVE_UP_MS } from './ErrorBoundary';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.restoreAllMocks();
});

function Boom({ explode }: { explode: boolean }): React.ReactElement {
  if (explode) throw new Error('kaboom in the card');
  return <p>all fine</p>;
}

function mount(ui: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(ui));
}

describe('ErrorBoundary', () => {
  it('shows the friendly recovery screen instead of a dead page', () => {
    mount(
      <ErrorBoundary>
        <Boom explode />
      </ErrorBoundary>,
    );
    expect(host!.textContent).toContain('Something went wrong');
    expect(host!.textContent).toContain('Your cases are safe on this device');
    const labels = Array.from(host!.querySelectorAll('button')).map((b) => b.textContent);
    expect(labels).toEqual(expect.arrayContaining(['Reload', 'Back to cases']));
    expect(host!.querySelector('[role="alert"]')).toBeTruthy();
    expect(host!.textContent).toContain('kaboom in the card');
    expect(console.error).toHaveBeenCalled();
  });

  it('speaks Arabic when the app is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mount(
      <ErrorBoundary>
        <Boom explode />
      </ErrorBoundary>,
    );
    expect(host!.textContent).toContain('حدث خطأ ما');
    await i18n.changeLanguage('en');
  });

  it('renders the children normally when nothing is wrong, and tries again when resetKey changes', () => {
    mount(
      <ErrorBoundary resetKey="a">
        <Boom explode={false} />
      </ErrorBoundary>,
    );
    expect(host!.textContent).toContain('all fine');

    act(() =>
      root!.render(
        <ErrorBoundary resetKey="a">
          <Boom explode />
        </ErrorBoundary>,
      ),
    );
    expect(host!.textContent).toContain('Something went wrong');

    act(() =>
      root!.render(
        <ErrorBoundary resetKey="b">
          <Boom explode={false} />
        </ErrorBoundary>,
      ),
    );
    expect(host!.textContent).toContain('all fine');
  });
});

describe('ErrorBoundary: an old page that lost a part of the app after an update', () => {
  const OldPage = (): React.ReactElement => {
    throw new TypeError('Failed to fetch dynamically imported module: https://app.example/assets/Editor-old.js');
  };

  it('shows "Getting the latest version…", not an error, and starts the update', async () => {
    vi.useFakeTimers();
    mount(
      <ErrorBoundary>
        <OldPage />
      </ErrorBoundary>,
    );
    expect(host!.textContent).toContain('Getting the latest version');
    expect(host!.textContent).not.toContain('Something went wrong');
    expect(host!.textContent).not.toContain('Failed to fetch');
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(host!.querySelector('[role="status"]')).toBeTruthy();
    vi.useRealTimers();
  });

  it('after 20 seconds without a way to update, the plain screen with Reload takes over', async () => {
    vi.useFakeTimers();
    mount(
      <ErrorBoundary>
        <OldPage />
      </ErrorBoundary>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(UPDATING_GIVE_UP_MS + 100);
    });
    expect(host!.textContent).toContain('Something went wrong');
    expect(Array.from(host!.querySelectorAll('button')).map((b) => b.textContent)).toContain('Reload');
    vi.useRealTimers();
  });
});

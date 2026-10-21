import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { FeedbackRoute } from './FeedbackRoute';

/** Patient feedback is about what patients said on their pages: it does not exist while the owner has the patient page switched off. */

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ licence: null });
  useAppConfig.setState({ config: null, loaded: false });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  useAppConfig.setState({ config: null, loaded: false });
  useSession.setState({ licence: null });
});

const mount = () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={['/feedback']}>
        <Routes>
          <Route path="/feedback" element={<FeedbackRoute><div>the feedback page</div></FeedbackRoute>} />
          <Route path="/" element={<div>home page</div>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
};
const answer = (patientPage: boolean) => act(async () => useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, patientPage } } as never, loaded: true }));

describe('the Patient feedback route', () => {
  it('opens the page while the patient page is on (and by default, before the owner switches are known)', () => {
    mount();
    expect(host!.textContent).toBe('the feedback page');
  });

  it('goes back to Home once the owner switches are known and the patient page is off', async () => {
    mount();
    await answer(false);
    expect(host!.textContent).toBe('home page');
  });

  it('stays on the page when the owner has the patient page on', async () => {
    mount();
    await answer(true);
    expect(host!.textContent).toBe('the feedback page');
  });
});

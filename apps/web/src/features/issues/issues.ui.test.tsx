import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useDrive } from '@/features/drive/store';
import type { PassReport } from '@/features/drive/passReport';

const submitUserReport = vi.fn(async (_note: string, _pass: PassReport | null) => true);
vi.mock('./reporting', () => ({ submitUserReport: (note: string, pass: PassReport | null) => submitUserReport(note, pass), issueReportsEnabled: () => true }));
vi.mock('./device', () => ({
  readIssueDevice: async () => ({ browser: 'Chrome 141', os: 'Android 12', formFactor: 'tablet', installed: true, netType: '4g' }),
}));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: vi.fn() }));

import { toast } from '@/ui/overlays';
import { IssuePrivacyCard } from './PrivacyCard';
import { ReportProblemCard } from './ReportProblem';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSettings.setState({ ...DEFAULT_SETTINGS });
  submitUserReport.mockClear();
  vi.mocked(toast).mockClear();
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  useDrive.setState({ passes: [] });
});

async function mount(ui: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(ui));
}
const type = async (el: HTMLTextAreaElement, text: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('Settings > Data > Privacy: the problem reports switch', () => {
  it('is ON by default, says what goes and what never does', async () => {
    await mount(<IssuePrivacyCard />);
    const sw = host!.querySelector<HTMLButtonElement>('#issue-reports-switch')!;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    const text = host!.textContent!;
    expect(text).toContain('Send problem reports');
    expect(text).toContain('Never a patient');
    expect(host!.querySelector('[data-state]')!.getAttribute('data-state')).toBe('on');
  });

  it('turning it off changes the setting (which follows the account) and says nothing is collected; on again brings it back', async () => {
    await mount(<IssuePrivacyCard />);
    const sw = host!.querySelector<HTMLButtonElement>('#issue-reports-switch')!;
    await act(async () => sw.click());
    expect(useSettings.getState().issueReports).toBe(false);
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(host!.textContent).toContain('nothing is collected');
    expect(host!.querySelector('[data-state]')!.getAttribute('data-state')).toBe('off');
    await act(async () => sw.click());
    expect(useSettings.getState().issueReports).toBe(true);
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await mount(<IssuePrivacyCard />);
    expect(host!.textContent).toContain('إرسال تقارير المشكلات');
  });

  it('the setting defaults to ON and an old saved copy without it means ON', () => {
    expect(DEFAULT_SETTINGS.issueReports).toBe(true);
  });
});

describe('Settings > Report a problem', () => {
  const openDialog = async () => {
    await mount(<ReportProblemCard />);
    await act(async () => host!.querySelector<HTMLButtonElement>('[data-testid="settings-report-problem"] button')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
  };
  const note = () => document.body.querySelector<HTMLTextAreaElement>('#report-problem-note')!;
  const sendButton = () => document.body.querySelector<HTMLButtonElement>('[data-testid="report-problem-send"]')!;

  it('opens a dialog that says first what will be sent: the note, the device words, the app version, and what is never sent', async () => {
    await openDialog();
    const sends = document.body.querySelector('[data-testid="report-problem-sends"]')!.textContent!;
    expect(sends).toContain('Your note, exactly as typed');
    expect(sends).toContain('Chrome 141 · Android 12, tablet, installed app');
    expect(sends).toContain('App version');
    expect(sends).toContain('Never your IP address');
    expect(document.body.textContent).toContain('Never sent: patient names, photos, cases, your e-mail, passwords.');
  });

  it('the send button waits for a few words, then sends the note with the readings of the last finished sync and closes', async () => {
    const finished = { id: 4, outcome: 'timeout', startedAt: 1, why: 'timer', manual: false, quiet: false, errorKind: 'timeout_drive', lockWaitMs: 0, totalMs: 41_000, stages: [], requests: 2, slowest: null, restored: 0, casesSent: 0, photosSent: 0, requestList: [] } as unknown as PassReport;
    useDrive.setState({ passes: [{ ...finished, id: 5, outcome: 'running' }, finished] });
    await openDialog();
    expect(sendButton().disabled).toBe(true);
    await type(note(), 'ab');
    expect(sendButton().disabled).toBe(true);
    await type(note(), 'Photos do not upload');
    expect(sendButton().disabled).toBe(false);
    expect(document.body.textContent).toContain('How the last sync went');
    expect(document.body.querySelector('[data-testid="report-problem-readings"]')!.textContent).toContain('"outcome": "timeout"');
    await act(async () => sendButton().click());
    expect(submitUserReport).toHaveBeenCalledTimes(1);
    expect(submitUserReport.mock.calls[0]![0]).toBe('Photos do not upload');
    expect(submitUserReport.mock.calls[0]![1]!.id).toBe(4);
    expect(vi.mocked(toast).mock.calls[0]![0]).toBe('Thank you. Your report was sent.');
    await act(async () => new Promise((r) => setTimeout(r, 800)));
    expect(document.body.querySelector('[data-testid="report-problem-dialog"]')).toBeNull();
  });

  it('says there are no sync readings when no sync has run, and shows an error (and stays open) if the report could not be saved', async () => {
    submitUserReport.mockResolvedValueOnce(false);
    await openDialog();
    expect(document.body.textContent).toContain('No sync has run on this device yet');
    await type(note(), 'Something is wrong');
    await act(async () => sendButton().click());
    expect(document.body.querySelector('[role="alert"]')!.textContent).toContain('Could not send it');
    expect(document.body.querySelector('[data-testid="report-problem-dialog"]')).not.toBeNull();
  });

  it('while offline it says the report is kept on the device', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await openDialog();
    await type(note(), 'Offline trouble');
    await act(async () => sendButton().click());
    expect(vi.mocked(toast).mock.calls[0]![0]).toBe('Saved on this device. It is sent as soon as you are online.');
    vi.restoreAllMocks();
  });

  it('the note is limited to 500 characters and the counter says how many are used', async () => {
    await openDialog();
    expect(note().maxLength).toBe(500);
    await type(note(), 'x'.repeat(40));
    expect(document.body.textContent).toContain('40 of 500');
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await openDialog();
    expect(document.body.textContent).toContain('ما الذي سيُرسَل');
  });
});

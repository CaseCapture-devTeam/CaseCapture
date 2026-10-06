import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDrive } from '@/features/drive/store';
import type { DriveCaller, DriveReply, DriveRequest } from './driveCall';
import { createDriveCaller } from './driveCall';
import { flush, harness, resetTeamTest, setLanguage, setTeams } from './testKit';
import { GoogleShareTest } from './GoogleShareTest';

const h = harness();
const FOLDER = 'FOLDERID0123456789';
const PERM = 'anyoneWithLink01';
const ok = (json: unknown = {}): DriveReply => ({ status: 200, ok: true, reason: null, json });
const bad = (status: number, reason: string): DriveReply => ({ status, ok: false, reason, json: null });

/** A fake Drive helper that answers by rule and counts every call. */
function fake(rules: [(r: DriveRequest) => boolean, DriveReply][] = []) {
  const calls: DriveRequest[] = [];
  const caller: DriveCaller = {
    async call(req) {
      calls.push(req);
      return rules.find(([m]) => m(req))?.[1] ?? ok({ id: FOLDER, files: [{ id: 'FILEID01234567', name: 'case.json' }, { id: 'JOURNAL0123456', name: 'journal' }], test: true, role: 'reader' });
    },
  };
  return { caller, calls };
}
const url = (part: string) => (r: DriveRequest) => r.url.includes(part);
const step = (n: number) => h.q(`[data-step-n="${n}"]`)!;
const run = (n: number, label = 'Run') => h.click([...step(n).querySelectorAll('button')].find((b) => b.textContent?.trim() === label));
const buttonOf = (n: number, label = 'Run') => [...step(n).querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
const result = (n: number) => step(n).querySelector('[data-outcome]');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  setTeams(true);
  useDrive.setState({ status: 'idle', email: 'owner@example.com' });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  useDrive.setState({ status: 'off', email: null });
  await setLanguage('en');
});

describe('the Google sharing test page', () => {
  it('shows the six steps in order, each with a Run button, and says which account is connected', async () => {
    await h.mount(<GoogleShareTest caller={fake().caller} />);
    expect(h.q('h1')!.textContent).toBe('Team sharing test');
    expect(h.body()).toContain('Connected as owner@example.com');
    expect(h.all('[data-step-n]').map((s) => s.querySelector('h2')!.textContent)).toEqual([
      'Make a test folder',
      'Share it by link (read only)',
      'Read it as another account',
      'Read it with no account at all',
      'Let a colleague write',
      'Clean up',
    ]);
    expect(h.all('[data-step-n] button').map((b) => b.textContent)).toEqual(['Run', 'Run', 'Run', 'Run', 'Make it editable (first account)', 'Upload as the other account', 'Run']);
    expect(h.btn('Settings')!.getAttribute('href')).toBe('/settings/data');
  });

  it('does nothing by itself: no Drive call until a Run button is tapped', async () => {
    const d = fake();
    await h.mount(<GoogleShareTest caller={d.caller} />);
    await flush(100);
    expect(d.calls).toHaveLength(0);
    expect(h.all('[data-outcome]')).toHaveLength(0);
  });

  it('step 1 makes the folder, shows a pass line per call with the HTTP status, and shows the folder id', async () => {
    const d = fake();
    await h.mount(<GoogleShareTest caller={d.caller} />);
    await run(1);
    await flush();
    expect(d.calls).toHaveLength(3);
    expect(result(1)!.getAttribute('data-outcome')).toBe('pass');
    expect(result(1)!.textContent).toContain('Passed');
    expect([...step(1).querySelectorAll('li[data-call]')].map((l) => l.textContent)).toEqual(['Make the folderHTTP 200', 'Make the journal subfolderHTTP 200', 'Make case.jsonHTTP 200']);
    expect(step(1).querySelector('code')!.textContent).toBe(FOLDER);
    expect((h.q('#team-test-folder') as HTMLInputElement).value).toBe(FOLDER);
  });

  it('step 1 can fail, with the raw HTTP status and Google\'s reason', async () => {
    await h.mount(<GoogleShareTest caller={fake([[() => true, bad(403, 'insufficientFilePermissions')]]).caller} />);
    await run(1);
    await flush();
    expect(result(1)!.getAttribute('data-outcome')).toBe('fail');
    expect(result(1)!.textContent).toContain('Failed');
    expect(result(1)!.textContent).toContain('HTTP 403 · insufficientFilePermissions');
    expect(step(1).querySelector('code')).toBeNull();
  });

  it('step 2 waits for a folder, then sets "anyone with the link" as a reader and shows the role', async () => {
    const d = fake([[url('/permissions'), ok({ id: PERM, role: 'reader', type: 'anyone' })]]);
    await h.mount(<GoogleShareTest caller={d.caller} />);
    expect(buttonOf(2).disabled).toBe(true);
    await h.type(h.q('#team-test-folder'), FOLDER);
    expect(buttonOf(2).disabled).toBe(false);
    await run(2);
    await flush();
    expect(result(2)!.getAttribute('data-outcome')).toBe('pass');
    expect(step(2).textContent).toContain('The link now gives: reader');
    expect(d.calls[0]).toMatchObject({ method: 'POST', json: { type: 'anyone', role: 'reader' } });
  });

  it('step 3 passes when the other account can open, list and download, and fails with the status when it cannot', async () => {
    await h.mount(<GoogleShareTest caller={fake().caller} />);
    await h.type(h.q('#team-test-folder'), FOLDER);
    await run(3);
    await flush();
    expect(result(3)!.getAttribute('data-outcome')).toBe('pass');
    expect([...step(3).querySelectorAll('li[data-call]')].map((l) => l.getAttribute('data-call'))).toEqual(['get', 'list', 'download']);
    await h.unmount();

    await h.mount(<GoogleShareTest caller={fake([[() => true, bad(404, 'notFound')]]).caller} />);
    await h.type(h.q('#team-test-folder'), FOLDER);
    await run(3);
    await flush();
    expect(result(3)!.getAttribute('data-outcome')).toBe('fail');
    expect(result(3)!.textContent).toContain('Open the folder');
    expect(result(3)!.textContent).toContain('HTTP 404 · notFound');
  });

  it('step 3 explains how to run it as another account', async () => {
    await h.mount(<GoogleShareTest caller={fake().caller} />);
    expect(step(3).textContent).toContain('sign in to CaseCapture with a second account');
    expect(step(3).textContent).toContain('paste the folder id');
  });

  it('step 4 is skipped: no API key, and no call is made', async () => {
    const d = fake();
    await h.mount(<GoogleShareTest caller={d.caller} />);
    await run(4);
    await flush();
    expect(result(4)!.getAttribute('data-outcome')).toBe('skipped');
    expect(result(4)!.textContent).toContain('Skipped');
    expect(result(4)!.textContent).toContain('Needs an API key');
    expect(d.calls).toHaveLength(0);
  });

  it('step 5: the first account makes the link an editor (needs the permission from step 2), the other account uploads its journal file', async () => {
    const d = fake([
      [url('/permissions/'), ok({ id: PERM, role: 'writer' })],
      [url('/permissions'), ok({ id: PERM, role: 'reader' })],
      [url('q='), ok({ files: [{ id: 'JOURNAL0123456', name: 'journal' }] })],
      [url('uploadType'), ok({ id: 'NEWFILE0123456' })],
    ]);
    await h.mount(<GoogleShareTest caller={d.caller} />);
    expect(buttonOf(5, 'Make it editable (first account)').disabled).toBe(true);
    expect(buttonOf(5, 'Upload as the other account').disabled).toBe(true);
    await h.type(h.q('#team-test-folder'), FOLDER);
    await run(2);
    await flush();
    expect(buttonOf(5, 'Make it editable (first account)').disabled).toBe(false);
    await run(5, 'Make it editable (first account)');
    await flush();
    await run(5, 'Upload as the other account');
    await flush();
    const outcomes = [...step(5).querySelectorAll('[data-outcome]')].map((o) => o.getAttribute('data-outcome'));
    expect(outcomes).toEqual(['pass', 'pass']);
    expect(d.calls.some((c) => c.method === 'PATCH' && (c.json as { role?: string })?.role === 'writer')).toBe(true);
    expect(d.calls.at(-1)!.url).toContain('uploadType=multipart');
  });

  it('step 5 shows a failed write with its status', async () => {
    const d = fake([
      [url('q='), ok({ files: [{ id: 'JOURNAL0123456', name: 'journal' }] })],
      [url('uploadType'), bad(403, 'insufficientFilePermissions')],
    ]);
    await h.mount(<GoogleShareTest caller={d.caller} />);
    await h.type(h.q('#team-test-folder'), FOLDER);
    await run(5, 'Upload as the other account');
    await flush();
    expect(step(5).querySelector('[data-outcome]')!.getAttribute('data-outcome')).toBe('fail');
    expect(step(5).textContent).toContain('Upload the journal file');
    expect(step(5).textContent).toContain('HTTP 403 · insufficientFilePermissions');
  });

  it('step 6 switches the link off and bins the folder', async () => {
    const d = fake();
    await h.mount(<GoogleShareTest caller={d.caller} />);
    await h.type(h.q('#team-test-folder'), FOLDER);
    await run(6);
    await flush();
    expect(result(6)!.getAttribute('data-outcome')).toBe('pass');
    expect(d.calls.at(-1)).toMatchObject({ method: 'PATCH', json: { trashed: true } });
  });

  it('runs one step at a time: the other Run buttons are off while one is working', async () => {
    let release: (r: DriveReply) => void = () => undefined;
    const slow: DriveCaller = { call: () => new Promise((res) => (release = res)) };
    await h.mount(<GoogleShareTest caller={slow} />);
    await h.type(h.q('#team-test-folder'), FOLDER);
    await run(2);
    expect(buttonOf(3).disabled).toBe(true);
    expect(buttonOf(6).disabled).toBe(true);
    release(ok({ id: PERM, role: 'reader' }));
    await flush();
    expect(buttonOf(3).disabled).toBe(false);
  });

  it('a folder id with odd characters is never sent', async () => {
    const d = fake();
    await h.mount(<GoogleShareTest caller={d.caller} />);
    await h.type(h.q('#team-test-folder'), "x' or '1'='1");
    expect(buttonOf(2).disabled).toBe(true);
    expect(buttonOf(3).disabled).toBe(true);
    expect(buttonOf(6).disabled).toBe(true);
    expect(d.calls).toHaveLength(0);
  });
});

describe('not connected, offline, and secrets', () => {
  it('tells the owner to connect Google Drive first and keeps every Run off', async () => {
    useDrive.setState({ status: 'disconnected', email: null });
    const d = fake();
    await h.mount(<GoogleShareTest caller={d.caller} />);
    expect(h.q('[role="alert"]')!.textContent).toContain('Connect Google Drive first.');
    expect(h.all('[data-step-n] button').every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    expect(d.calls).toHaveLength(0);
  });

  it('says so when the device is offline, and shows the "no answer" line when a call cannot reach Google', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await h.mount(<GoogleShareTest caller={fake([[() => true, { status: 0, ok: false, reason: 'offline', json: null }]]).caller} />);
    expect(h.body()).toContain('You are offline. Connect to the internet to run the steps.');
    await run(1);
    await flush();
    expect(result(1)!.textContent).toContain('Failed');
    expect(result(1)!.textContent).toContain('no answer (offline)');
  });

  it('shows "Google Drive is not connected" when the sign-in is gone mid-test', async () => {
    await h.mount(<GoogleShareTest caller={fake([[() => true, { status: 0, ok: false, reason: 'not_connected', json: null }]]).caller} />);
    await run(1);
    await flush();
    expect(result(1)!.textContent).toContain('Google Drive is not connected');
  });

  it('never puts a token anywhere on the page, even with the real Drive helper', async () => {
    const TOKEN = 'ya29.SECRET-TOKEN-VALUE';
    const fetch = vi.fn(async () => new Response(JSON.stringify({ error: { errors: [{ reason: 'forbidden' }] } }), { status: 403 }));
    const real = createDriveCaller({ getToken: async () => TOKEN, fetch: fetch as never, online: () => true });
    await h.mount(<GoogleShareTest caller={real} />);
    await run(1);
    await flush();
    expect(fetch).toHaveBeenCalled();
    expect((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ Authorization: `Bearer ${TOKEN}` });
    expect(document.body.innerHTML).not.toContain('SECRET');
    expect(document.body.innerHTML).not.toContain('Bearer');
    expect(result(1)!.textContent).toContain('HTTP 403 · forbidden');
  });

  it('reads in Arabic, right to left, and keeps the status line left to right', async () => {
    await setLanguage('ar');
    await h.mount(<GoogleShareTest caller={fake([[() => true, bad(403, 'forbidden')]]).caller} />);
    expect(document.documentElement.dir).toBe('rtl');
    expect(h.q('h1')!.textContent).toBe('اختبار مشاركة الفريق');
    await run(1, 'تشغيل');
    await flush();
    expect(result(1)!.textContent).toContain('فشل');
    expect(step(1).querySelector('li[data-call] [dir="ltr"]')!.textContent).toBe('HTTP 403 · forbidden');
    expect(h.btn('الإعدادات')!.querySelector('svg')!.getAttribute('class')).toContain('rtl:rotate-180');
  });
});

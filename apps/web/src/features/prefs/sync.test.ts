import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrefsAnswer } from '@casecapture/shared';
import { closeUserDb, db, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import i18n, { setLang } from '@/i18n';
import { ApiError } from '@/features/auth/api';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  putLogo: vi.fn(),
  getLogo: vi.fn(),
  deleteLogo: vi.fn(),
}));
vi.mock('./api', () => ({ prefsApi: api }));

import { BEFORE_KEY, FIRST_PULL_CAP_MS, FOREGROUND_MIN_MS, META_KEY, PUSH_DEBOUNCE_MS, notePrefChange, prefsRunningFor, startPrefs, stopPrefs } from './sync';

const answer = (prefs: Record<string, { value: unknown; at: number }> = {}, logo: PrefsAnswer['logo'] = null): PrefsAnswer => ({ prefs: prefs as PrefsAnswer['prefs'], logo, library: null, serverTime: Date.now() });

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `prefs-sync-${++n}`;
  await openUserDb(userId);
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
  localStorage.clear();
  void i18n.changeLanguage('en');
  api.get.mockReset().mockResolvedValue(answer());
  api.put.mockReset().mockImplementation(async (changes: { key: string; value: unknown }[]) => answer(Object.fromEntries(changes.map((c) => [c.key, { value: c.value, at: 5000 }]))));
  api.putLogo.mockReset();
  api.getLogo.mockReset();
  api.deleteLogo.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});
afterEach(async () => {
  stopPrefs();
  vi.useRealTimers();
  closeUserDb();
  await deleteUserDb(userId);
});

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const patch = (p: Partial<typeof DEFAULT_SETTINGS>) => useSettings.getState().patch(p);

describe('the first look at the server', () => {
  it('a fresh device takes the account\'s values and sends nothing back (no echo, no defaults uploaded)', async () => {
    api.get.mockResolvedValue(answer({ doctor: { value: 'Dr Mona', at: 500 }, defaultFormats: { value: ['pdf'], at: 500 }, onboarded: { value: true, at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState()).toMatchObject({ doctor: 'Dr Mona', defaultFormats: ['pdf'], onboarded: true });
    await tick();
    expect(api.put).not.toHaveBeenCalled();
    // The values were saved on the device, too.
    expect(((await db.kv.get('settings'))?.value as { doctor: string }).doctor).toBe('Dr Mona');
    // Nothing the dentist chose was replaced, so no copy of old settings is needed.
    expect(await kvGet<unknown>(BEFORE_KEY, null)).toBeNull();
  });

  it('a device with DIFFERENT old settings: the account wins, and the old ones are kept in mirror.before (once)', async () => {
    patch({ doctor: 'Dr Old Phone', clinic: 'Old Clinic' });
    api.get.mockResolvedValue(answer({ doctor: { value: 'Dr PC', at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().doctor).toBe('Dr PC');
    // The clinic the account lacks is seeded from this device.
    expect(useSettings.getState().clinic).toBe('Old Clinic');
    expect(api.put).toHaveBeenCalledTimes(1);
    expect(api.put.mock.calls[0]![0].map((c: { key: string }) => c.key)).toEqual(['clinic']);
    const before = (await kvGet<unknown>(BEFORE_KEY, null)) as { settings: { doctor: string; clinic: string } };
    expect(before.settings).toMatchObject({ doctor: 'Dr Old Phone', clinic: 'Old Clinic' });

    // A second adoption never overwrites the copy.
    stopPrefs();
    api.get.mockResolvedValue(answer({ doctor: { value: 'Dr PC 2', at: 900 } }));
    patch({ doctor: 'Dr Newer Local' });
    await startPrefs(userId);
    const again = (await kvGet<unknown>(BEFORE_KEY, null)) as { settings: { doctor: string } };
    expect(again.settings.doctor).toBe('Dr Old Phone');
  });

  it('seeds an empty account with what the dentist chose here', async () => {
    patch({ doctor: 'Dr Seed', defaultFormats: ['pdf', 'html'] });
    await startPrefs(userId);
    expect(api.put).toHaveBeenCalledTimes(1);
    const sent = api.put.mock.calls[0]![0] as { key: string; value: unknown }[];
    expect(sent).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'doctor', value: 'Dr Seed' }), expect.objectContaining({ key: 'defaultFormats', value: ['pdf', 'html'] })]));
    expect(sent.find((c) => c.key === 'onboarded')).toBeUndefined();
  });

  it('never rejects: a server error, an invalid answer and a signed-out device all just leave things as they are', async () => {
    api.get.mockRejectedValue(new ApiError(0, 'offline'));
    await expect(startPrefs(userId)).resolves.toBeUndefined();
    api.get.mockRejectedValue(new Error('prefs_answer_invalid'));
    await expect(startPrefs(userId)).resolves.toBeUndefined();
    expect(useSettings.getState().doctor).toBe('');
  });

  it('waits at most about 4 seconds, then goes on in the background and still applies the answer when it arrives', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let release!: (a: PrefsAnswer) => void;
    api.get.mockReturnValue(new Promise<PrefsAnswer>((r) => (release = r)));
    let done = false;
    void startPrefs(userId).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(FIRST_PULL_CAP_MS - 100);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
    release(answer({ doctor: { value: 'Late', at: 1 } }));
    await vi.advanceTimersByTimeAsync(50);
    await vi.waitFor(() => expect(useSettings.getState().doctor).toBe('Late'));
  });

  it('does not look at the server while offline, and says so by staying quiet', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await startPrefs(userId);
    expect(api.get).not.toHaveBeenCalled();
  });
});

describe('changes made on this device', () => {
  it('are sent about 1.5 seconds after the last one, in ONE request, with their age', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    patch({ doctor: 'Dr N' });
    await vi.advanceTimersByTimeAsync(800);
    patch({ doctor: 'Dr Nada' });
    patch({ clinic: 'Smile' });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS - 100);
    expect(api.put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    const sent = api.put.mock.calls[0]![0] as { key: string; value: unknown; agoMs: number }[];
    expect(sent.map((c) => [c.key, c.value])).toEqual([
      ['doctor', 'Dr Nada'],
      ['clinic', 'Smile'],
    ]);
    expect(sent.every((c) => c.agoMs >= 0 && c.agoMs < 5000)).toBe(true);
    // Confirmed: nothing stays marked.
    await vi.waitFor(async () => {
      const meta = (await kvGet<unknown>(META_KEY, null)) as { keys: Record<string, { dirtySince?: number }> };
      expect(meta.keys.doctor?.dirtySince).toBeUndefined();
    });
  });

  it('a change that lost against a newer one from another device is replaced by the winner (without sending it back)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    api.put.mockResolvedValueOnce(answer({ doctor: { value: 'Dr Winner', at: 9000 } }));
    patch({ doctor: 'Dr Slow' });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(useSettings.getState().doctor).toBe('Dr Winner'));
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 2);
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  it('while offline the change stays marked on the device, and goes out when the internet is back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    patch({ doctor: 'Dr Offline' });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    expect(api.put).not.toHaveBeenCalled();
    const meta = (await kvGet<unknown>(META_KEY, null)) as { keys: Record<string, { dirtySince?: number }> };
    expect(meta.keys.doctor?.dirtySince).toBeTypeOf('number');

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect((api.put.mock.calls[0]![0] as { key: string }[])[0]!.key).toBe('doctor');
  });

  it('a change that could not be sent (server error) is kept and sent at the next chance, even after the app was restarted', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    api.put.mockRejectedValueOnce(new ApiError(503, 'unavailable'));
    patch({ clinic: 'Retry me' });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    stopPrefs();
    await startPrefs(userId);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
    expect((api.put.mock.calls[1]![0] as { key: string; value: unknown }[])[0]).toMatchObject({ key: 'clinic', value: 'Retry me' });
  });

  it('settings the app loads or resets by itself are never sent (load() and a library reload mark nothing)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    await kvSet('settings', { ...DEFAULT_SETTINGS, doctor: 'From the Drive library', clinic: 'Library clinic' });
    await useSettings.getState().load();
    expect(useSettings.getState().doctor).toBe('From the Drive library');
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 3);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('nothing is sent for a setting that is not shared (theme-like keys, the "default applied" flag)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    patch({ driveExportsDefaultApplied: false });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 2);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('saving the same value again is not a change', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    patch({ doctor: '' });
    patch({ defaultFormats: ['pptx'] });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 2);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('tooth numbering: noted by the chart, saved on the device, adopted from the account', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    await kvSet('pref.toothNumbering', 'Palmer');
    notePrefChange('toothNumbering');
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'toothNumbering', value: 'Palmer' })]);

    stopPrefs();
    api.get.mockResolvedValue(answer({ toothNumbering: { value: 'Universal', at: 99999 } }));
    await startPrefs(userId);
    expect(await kvGet('pref.toothNumbering', null)).toBe('Universal');
  });

  it('notePrefChange does nothing when the engine is not running', () => {
    expect(prefsRunningFor()).toBeNull();
    expect(() => notePrefChange('toothNumbering')).not.toThrow();
  });
});

describe('the language', () => {
  it('a switch made by the dentist is sent (stamped), a language that came from the account is not sent back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    api.get.mockResolvedValue(answer({ lang: { value: 'ar', at: 400 } }));
    await startPrefs(userId);
    // The account says Arabic: adopted, no stamp, nothing sent.
    expect(i18n.language).toBe('ar');
    expect(localStorage.getItem('cc.langAt')).toBeNull();
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 2);
    expect(api.put).not.toHaveBeenCalled();

    setLang('en');
    expect(Number(localStorage.getItem('cc.langAt'))).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'lang', value: 'en' })]);
  });

  it('a choice made on the login screen competes by time with the account (sent with its age)', async () => {
    setLang('ar');
    api.get.mockResolvedValue(answer({ lang: { value: 'en', at: 400 } }));
    await startPrefs(userId);
    expect(api.put).toHaveBeenCalledTimes(1);
    const [change] = api.put.mock.calls[0]![0] as { key: string; value: string; agoMs: number }[];
    expect(change).toMatchObject({ key: 'lang', value: 'ar' });
    expect(change!.agoMs).toBeGreaterThanOrEqual(0);
  });
});

describe('coming back to the front', () => {
  it('looks at the server at most every 2 minutes; a change still waiting is sent either way', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await startPrefs(userId);
    expect(api.get).toHaveBeenCalledTimes(1);
    const show = () => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    show();
    await vi.advanceTimersByTimeAsync(50);
    expect(api.get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(FOREGROUND_MIN_MS + 10);
    show();
    await vi.waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    window.dispatchEvent(new Event('pageshow'));
    await vi.advanceTimersByTimeAsync(50);
    expect(api.get).toHaveBeenCalledTimes(2);
  });
});

describe('stopping', () => {
  it('stops listening, restores the settings store and forgets the dentist', async () => {
    const original = useSettings.getState().patch;
    await startPrefs(userId);
    expect(prefsRunningFor()).toBe(userId);
    expect(useSettings.getState().patch).not.toBe(original);
    stopPrefs();
    expect(prefsRunningFor()).toBeNull();
    expect(useSettings.getState().patch).toBe(original);
    api.put.mockClear();
    patch({ doctor: 'After sign-out' });
    await tick(60);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('starting twice does not wrap twice (one change is one request)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    await startPrefs(userId);
    api.put.mockClear();
    patch({ doctor: 'Once' });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
  });
});

describe('the clinic logo', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo=';
  const sha = 'c'.repeat(64);

  it('a logo the account has is downloaded onto a new device', async () => {
    api.get.mockResolvedValue(answer({}, { sha256: sha, size: 8, at: 1 }));
    api.getLogo.mockResolvedValue(new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }));
    await startPrefs(userId);
    expect(useSettings.getState().logoDataUrl).toMatch(/^data:image\/png/);
    const meta = (await kvGet<unknown>(META_KEY, null)) as { logoSha: string };
    expect(meta.logoSha).toBe(sha);
    expect(api.putLogo).not.toHaveBeenCalled();
  });

  it('a logo chosen on this device is uploaded once, and the server\'s fingerprint is remembered', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    api.putLogo.mockResolvedValue({ sha256: sha, size: 8, at: 1 });
    patch({ logoDataUrl: PNG });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.putLogo).toHaveBeenCalledTimes(1));
    expect(api.put).not.toHaveBeenCalled();
  });

  it('removing the logo here removes it on the account', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    patch({ logoDataUrl: PNG });
    api.get.mockResolvedValue(answer({}, { sha256: sha, size: 8, at: 1 }));
    api.getLogo.mockResolvedValue(new Blob([Uint8Array.from([1])], { type: 'image/png' }));
    await startPrefs(userId);
    patch({ logoDataUrl: null });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.deleteLogo).toHaveBeenCalledTimes(1));
  });

  it('a logo removed on another device is removed here', async () => {
    await kvSet(META_KEY, { keys: {}, logoSha: sha });
    patch({ logoDataUrl: PNG });
    api.get.mockResolvedValue(answer());
    await startPrefs(userId);
    expect(useSettings.getState().logoDataUrl).toBeNull();
  });
});

describe('driveExportFormats travels like the other Drive switch', () => {
  it('a choice made here is sent to the account (debounced), as a list in the app order', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    patch({ driveExportFormats: ['pdf', 'html'] });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'driveExportFormats', value: ['pdf', 'html'] })]);
  });

  it('unticking the last kind (switch off and all three back) is sent as two changes in one call', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    patch({ driveExportFormats: ['pdf'] });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    patch({ driveSaveExports: false, driveExportFormats: ['pptx', 'pdf', 'html'] });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
    expect(api.put.mock.calls[1]![0].map((c: { key: string }) => c.key).sort()).toEqual(['driveExportFormats', 'driveSaveExports']);
  });

  it('a fresh device takes the account choice and sends nothing back', async () => {
    api.get.mockResolvedValue(answer({ driveExportFormats: { value: ['html'], at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().driveExportFormats).toEqual(['html']);
    await tick();
    expect(api.put).not.toHaveBeenCalled();
    expect(((await db.kv.get('settings'))?.value as { driveExportFormats: string[] }).driveExportFormats).toEqual(['html']);
  });

  it('a device with the default choice and an account that never heard of the key: nothing is sent, all three stay', async () => {
    await startPrefs(userId);
    await tick();
    expect(api.put).not.toHaveBeenCalled();
    expect(useSettings.getState().driveExportFormats).toEqual(['pptx', 'pdf', 'html']);
  });

  it('a later choice on another device is adopted on the next look', async () => {
    api.get.mockResolvedValue(answer({ driveExportFormats: { value: ['pdf'], at: 500 } }));
    await startPrefs(userId);
    stopPrefs();
    api.get.mockResolvedValue(answer({ driveExportFormats: { value: ['pptx', 'html'], at: 900 } }));
    await startPrefs(userId);
    expect(useSettings.getState().driveExportFormats).toEqual(['pptx', 'html']);
  });

  it('a value from the network that is not a valid list is ignored', async () => {
    api.get.mockResolvedValue(answer({ driveExportFormats: { value: ['docx'], at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().driveExportFormats).toEqual(['pptx', 'pdf', 'html']);
  });
});

describe('findable ("Colleagues can find me by name") is retired', () => {
  it('an answer that still carries it (an older server) is ignored: nothing is adopted and nothing is sent back', async () => {
    api.get.mockResolvedValue(answer({ findable: { value: false, at: 500 } } as never));
    await startPrefs(userId);
    await tick();
    expect('findable' in useSettings.getState()).toBe(false);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('a copy saved on this device before the switch was removed loads without it, keeps the rest, and never sends it', async () => {
    await kvSet('settings', { findable: false, doctor: 'Dr Sara' });
    await useSettings.getState().load();
    expect('findable' in useSettings.getState()).toBe(false);
    expect(useSettings.getState().doctor).toBe('Dr Sara');
    await startPrefs(userId);
    await tick();
    // The doctor name seeds the (empty) account; the retired choice is not part of what is sent.
    expect(api.put.mock.calls.flatMap((c) => c[0] as { key: string }[]).map((c) => c.key)).toEqual(['doctor']);
  });
});

describe('showMadeWith travels like the other switches', () => {
  it('a choice made here is sent to the account (debounced)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    patch({ showMadeWith: false });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'showMadeWith', value: false })]);
  });

  it('a fresh device takes the account choice and sends nothing back', async () => {
    api.get.mockResolvedValue(answer({ showMadeWith: { value: false, at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().showMadeWith).toBe(false);
    await tick();
    expect(api.put).not.toHaveBeenCalled();
    expect(((await db.kv.get('settings'))?.value as { showMadeWith: boolean }).showMadeWith).toBe(false);
  });

  it('a device with the default and an account that never heard of the key: nothing is sent, the line stays on', async () => {
    await startPrefs(userId);
    await tick();
    expect(api.put).not.toHaveBeenCalled();
    expect(useSettings.getState().showMadeWith).toBe(true);
  });

  it('a value from the network that is not true / false is ignored', async () => {
    api.get.mockResolvedValue(answer({ showMadeWith: { value: 'no', at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().showMadeWith).toBe(true);
  });
});

describe('teamEmails (E-mail me about shared cases) travels like the other switches', () => {
  it('a choice made here is sent to the account (debounced)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    patch({ teamEmails: false });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'teamEmails', value: false })]);
  });

  it('a fresh device takes the account choice and sends nothing back', async () => {
    api.get.mockResolvedValue(answer({ teamEmails: { value: false, at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().teamEmails).toBe(false);
    await tick();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('the default is on, and a value from the network that is not true / false is ignored', async () => {
    api.get.mockResolvedValue(answer({ teamEmails: { value: 'no', at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().teamEmails).toBe(true);
  });
});

describe('notifySound (Sound for notifications) travels like the other switches', () => {
  it('a choice made here is sent to the account (debounced)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    patch({ notifySound: false });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'notifySound', value: false })]);
  });

  it('a fresh device takes the account choice and sends nothing back', async () => {
    api.get.mockResolvedValue(answer({ notifySound: { value: false, at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().notifySound).toBe(false);
    await tick();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('the default is on, and a value from the network that is not true / false is ignored', async () => {
    api.get.mockResolvedValue(answer({ notifySound: { value: 'no', at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().notifySound).toBe(true);
  });
});

describe('clinicWhatsApp travels like the other settings', () => {
  it('a number typed here is sent to the account (debounced)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    patch({ clinicWhatsApp: '0100 123 4567' });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    // the account gets the cleaned number
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'clinicWhatsApp', value: '+201001234567' })]);
  });

  it('a fresh device takes the account number and sends nothing back', async () => {
    api.get.mockResolvedValue(answer({ clinicWhatsApp: { value: '+201001234567', at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().clinicWhatsApp).toBe('+201001234567');
    await tick();
    expect(api.put).not.toHaveBeenCalled();
    expect(((await db.kv.get('settings'))?.value as { clinicWhatsApp: string }).clinicWhatsApp).toBe('+201001234567');
  });

  it('a device with no number and an account that never heard of the key: nothing is sent', async () => {
    await startPrefs(userId);
    await tick();
    expect(api.put).not.toHaveBeenCalled();
    expect(useSettings.getState().clinicWhatsApp).toBe('');
  });

  it('a value from the network that is not a number is ignored', async () => {
    api.get.mockResolvedValue(answer({ clinicWhatsApp: { value: 'call me', at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().clinicWhatsApp).toBe('');
  });
});

describe('patientReminders (Patient reminders) travels like the other choices', () => {
  const chosen = { ...DEFAULT_SETTINGS.patientReminders, time: 'evening' as const, on: false };

  it('a choice made here is sent to the account (debounced)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    patch({ patientReminders: chosen });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 50);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'patientReminders', value: chosen })]);
  });

  it('a fresh device takes the account choice and sends nothing back', async () => {
    api.get.mockResolvedValue(answer({ patientReminders: { value: chosen, at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().patientReminders).toEqual(chosen);
    await tick();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('a value from the network that does not fit is ignored, and a damaged saved copy falls back field by field', async () => {
    api.get.mockResolvedValue(answer({ patientReminders: { value: { ...chosen, review: 'http://not-https.example' }, at: 500 } }));
    await startPrefs(userId);
    expect(useSettings.getState().patientReminders).toEqual(DEFAULT_SETTINGS.patientReminders);
    await db.kv.put({ key: 'settings', value: { patientReminders: { on: false, time: 'night', rhythm: { ortho: { every: 99, after: 7, on: false } }, msgs: { late: false }, review: 5 } } });
    await useSettings.getState().load();
    const r = useSettings.getState().patientReminders;
    expect(r.on).toBe(false);
    expect(r.time).toBe('afternoon');
    expect(r.rhythm.ortho).toEqual({ every: 4, after: 7, on: false });
    expect(r.msgs).toEqual({ ...DEFAULT_SETTINGS.patientReminders.msgs, late: false });
    expect(r.review).toBe('');
  });
});

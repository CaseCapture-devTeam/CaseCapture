import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import type { CustomTemplate } from '@/storage/db';
import i18n, { LANG_AT_KEY, setLang } from '@/i18n';
import { FakeBroadcastChannel } from '@/test/fakeBroadcast';
import { setPrefChangeHandler } from '@/features/prefs/changes';
import { DEFAULT_SETTINGS, THEME_AT_KEY, settingsSaved, themeChosenAt, useSettings, useSpecialties, useTheme, type AppSettings } from './stores';
import { ACCOUNT_CHANNEL, startCrossTab, type AccountMessage } from './crossTab';
import { followOtherTabs } from './followTabs';

let userId: string;
let n = 0;
let stop: (() => void) | null = null;
beforeEach(async () => {
  userId = `live-tabs-${++n}`;
  FakeBroadcastChannel.reset();
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
  await openUserDb(userId);
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
  localStorage.clear();
  document.documentElement.classList.remove('dark');
  useTheme.setState({ mode: 'system' });
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  stop?.();
  stop = null;
  setPrefChangeHandler(null);
  vi.unstubAllGlobals();
  closeUserDb();
  await deleteUserDb(userId);
});

const flush = (ms = 30) => new Promise((r) => setTimeout(r, ms));
function otherTab() {
  const ch = new FakeBroadcastChannel(ACCOUNT_CHANNEL);
  const heard: AccountMessage[] = [];
  ch.onmessage = (ev) => heard.push(ev.data as AccountMessage);
  return { ch, heard };
}
const savedSettings = () => kvGet<Partial<AppSettings>>('settings', {});

describe('settings are saved key by key (a stale tab cannot wipe another tab\'s change)', () => {
  it('a patch made from an OLD copy in memory keeps a key another tab saved meanwhile', async () => {
    useSettings.getState().patch({ doctor: 'Dr First' });
    await settingsSaved();
    // another tab saves the clinic; this tab never hears about it (its memory still has clinic = '')
    await kvSet('settings', { ...(await savedSettings()), clinic: 'Smile House' });
    expect(useSettings.getState().clinic).toBe('');
    useSettings.getState().patch({ doctor: 'Dr Second' });
    await settingsSaved();
    expect(await savedSettings()).toMatchObject({ doctor: 'Dr Second', clinic: 'Smile House' });
  });

  it('two quick patches both reach the database, in order', async () => {
    useSettings.getState().patch({ doctor: 'A' });
    useSettings.getState().patch({ clinic: 'B' });
    useSettings.getState().patch({ doctor: 'C' });
    await settingsSaved();
    expect(await savedSettings()).toMatchObject({ doctor: 'C', clinic: 'B' });
  });

  it('the first patch of a fresh device also writes the "default applied" mark, so a later load keeps a switched-off choice', async () => {
    useSettings.getState().patch({ driveSaveExports: false });
    await settingsSaved();
    await useSettings.getState().load();
    expect(useSettings.getState().driveSaveExports).toBe(false);
  });

  it("never writes into another dentist's database when the account switched before the write ran", async () => {
    const other = userId + '-other';
    useSettings.getState().patch({ doctor: 'Dr Mine' });
    await openUserDb(other);
    await settingsSaved();
    expect(await savedSettings()).toEqual({});
    await deleteUserDb(other);
    await openUserDb(userId);
  });
});

describe('what a tab announces', () => {
  it('a saved setting is announced only AFTER it is in the database', async () => {
    stop = startCrossTab(userId, {});
    const tab = otherTab();
    let seenInDb: unknown;
    tab.ch.onmessage = () => {
      void kvGet<Partial<AppSettings>>('settings', {}).then((s) => (seenInDb = s.doctor));
    };
    useSettings.getState().patch({ doctor: 'Dr Announce' });
    await settingsSaved();
    await flush();
    expect(seenInDb).toBe('Dr Announce');
  });

  it('a theme choice is stamped, noted as a preference change and announced; one from the account is none of these', async () => {
    const noted = vi.fn();
    setPrefChangeHandler(noted);
    stop = startCrossTab(userId, {});
    const tab = otherTab();
    useTheme.getState().setMode('dark');
    await flush();
    expect(themeChosenAt()).toBeGreaterThan(0);
    expect(noted).toHaveBeenCalledWith('theme');
    expect(tab.heard.map((m) => m.t)).toEqual(['theme']);
    noted.mockClear();
    localStorage.removeItem(THEME_AT_KEY);
    useTheme.getState().setMode('light', { fromAccount: true });
    expect(noted).not.toHaveBeenCalled();
    expect(themeChosenAt()).toBeNull();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('a language choice is announced', async () => {
    stop = startCrossTab(userId, {});
    const tab = otherTab();
    setLang('ar');
    await flush();
    expect(tab.heard.map((m) => m.t)).toEqual(['lang']);
    setLang('en');
  });
});

describe('what a tab does with an announcement from another tab', () => {
  it('settings: the saved copy is loaded, and nothing is noted as a change by the dentist', async () => {
    const noted = vi.fn();
    setPrefChangeHandler(noted);
    stop = followOtherTabs(userId);
    const tab = otherTab();
    await kvSet('settings', { ...DEFAULT_SETTINGS, clinic: 'From the other tab', doctor: 'Dr Other' });
    tab.ch.postMessage({ t: 'settings', userId } satisfies AccountMessage);
    await vi.waitFor(() => expect(useSettings.getState().clinic).toBe('From the other tab'));
    expect(useSettings.getState().doctor).toBe('Dr Other');
    await flush();
    expect(noted).not.toHaveBeenCalled();
    // and it was not announced onward (no echo between tabs)
    expect(tab.heard).toEqual([]);
  });

  it('a settings announcement waits for this tab\'s own pending save, so it cannot be overwritten by the older copy', async () => {
    stop = followOtherTabs(userId);
    const tab = otherTab();
    useSettings.getState().patch({ doctor: 'Dr Mine' });
    tab.ch.postMessage({ t: 'settings', userId } satisfies AccountMessage);
    await flush(80);
    expect(useSettings.getState().doctor).toBe('Dr Mine');
    expect((await savedSettings()).doctor).toBe('Dr Mine');
  });

  it('theme: read again from local storage and applied, with no change time and no note', async () => {
    const noted = vi.fn();
    setPrefChangeHandler(noted);
    stop = followOtherTabs(userId);
    const tab = otherTab();
    localStorage.setItem('cc.theme', 'dark');
    tab.ch.postMessage({ t: 'theme', userId } satisfies AccountMessage);
    await vi.waitFor(() => expect(useTheme.getState().mode).toBe('dark'));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(themeChosenAt()).toBeNull();
    expect(noted).not.toHaveBeenCalled();
  });

  it('lang: switched without stamping a choice time', async () => {
    stop = followOtherTabs(userId);
    const tab = otherTab();
    localStorage.setItem('cc.lang', 'ar');
    tab.ch.postMessage({ t: 'lang', userId } satisfies AccountMessage);
    await vi.waitFor(() => expect(i18n.language).toBe('ar'));
    expect(document.documentElement.dir).toBe('rtl');
    expect(localStorage.getItem(LANG_AT_KEY)).toBeNull();
    localStorage.setItem('cc.lang', 'en');
    tab.ch.postMessage({ t: 'lang', userId } satisfies AccountMessage);
    await vi.waitFor(() => expect(i18n.language).toBe('en'));
  });

  it('library: templates saved by the other tab show up in this tab\'s stores (settings are not reloaded)', async () => {
    stop = followOtherTabs(userId);
    const tab = otherTab();
    useSettings.setState({ doctor: 'Unsaved in memory' });
    await db.templates.put({ id: 'ortho', baseId: 'ortho', name: 'Mine', updatedAt: 1 } as unknown as CustomTemplate);
    expect(useSpecialties.getState().custom).toHaveLength(0);
    tab.ch.postMessage({ t: 'library', userId } satisfies AccountMessage);
    await vi.waitFor(() => expect(useSpecialties.getState().custom.map((t) => t.id)).toEqual(['ortho']));
    expect(useSettings.getState().doctor).toBe('Unsaved in memory');
  });

  it('an announcement for another account is ignored', async () => {
    stop = followOtherTabs(userId);
    const tab = otherTab();
    await kvSet('settings', { ...DEFAULT_SETTINGS, clinic: 'Not for me' });
    tab.ch.postMessage({ t: 'settings', userId: 'another-dentist' } satisfies AccountMessage);
    await flush(80);
    expect(useSettings.getState().clinic).toBe('');
  });
});

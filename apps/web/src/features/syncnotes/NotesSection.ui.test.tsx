import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { NotesSection } from './NotesSection';
import { DEVICE_SWITCH_KEY } from './runtime';
import { initialNotes, recordArrival, useNotes } from './store';
import { notesDeviceOff, setNotesDeviceOff } from './appRuntime';

/** The "Small changes" block of the Sync details screen: state, counts, how the last changes arrived (by note or by the whole case), the emergency switch of this device. */
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
const text = () => host!.textContent ?? '';
const ms = (v: number) => (v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`);
const num = (v: number) => String(v);
const ago = (at: number | null) => (at === null ? 'never' : `at ${at}`);

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<NotesSection ms={ms} num={num} ago={ago} />));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `notes-section-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useNotes.setState(initialNotes());
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  await setNotesDeviceOff(false);
  useNotes.setState(initialNotes());
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the Small changes block', () => {
  it('says whether notes work on this device and why not, in English and Arabic', async () => {
    useNotes.setState({ state: 'on' });
    await render();
    expect(text()).toContain('Small changes (change notes)');
    expect(text()).toContain('Small changes by note');
    expect(text()).toContain('On');
    await act(async () => useNotes.setState({ state: 'otherTab' }));
    expect(text()).toContain('another window of this browser handles it');
    await act(async () => useNotes.setState({ state: 'noKey' }));
    expect(text()).toContain('no account key');
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(text()).toContain('التغييرات الصغيرة');
    expect(text()).toContain('مفتاح الحساب');
  });

  it('shows the counts, the fingerprint check, the waiting changes and the catch-up', async () => {
    useNotes.setState({
      state: 'on',
      stats: { ...initialNotes().stats, made: 12, sent: 5, received: 7, applied: 6, checked: 6, mismatches: 1, unchecked: 2, fallbacks: 1, gaps: 3, catchUps: 4, segmentsRead: 9, segmentsWritten: 2, skipped: { ...initialNotes().stats.skipped, tooBig: 2 } },
      waiting: { line: 3, drive: 8 },
      lastCatchUp: { at: 1234, changes: 14 },
    });
    await render();
    expect(text()).toContain('made here 12 · sent 5 · received 7 · written here 6');
    expect(text()).toContain('5 equal · 1 different · 2 not comparable');
    expect(text()).toContain('3 to send · 8 to put in Google Drive');
    expect(text()).toContain('14 changes, at 1234');
    expect(text()).toContain('looks 4 · read 9 · written 2');
    expect(text()).toContain('too big for one message, left to Google Drive: 2');
  });

  it('lists how the last changes arrived, by note and by the whole case, each with its time', async () => {
    useNotes.setState({ state: 'on' });
    recordArrival({ at: 10, afterMs: 300, how: 'note' });
    recordArrival({ at: 20, afterMs: 1200, how: 'mirror' });
    recordArrival({ at: 30, afterMs: 4500, how: 'drive' });
    recordArrival({ at: 40, afterMs: 800, how: 'catchup' });
    await render();
    const rows = [...host!.querySelectorAll('[data-notes-arrivals] li')].map((li) => [li.getAttribute('data-how'), li.textContent]);
    expect(rows).toEqual([
      ['catchup', 'arrived in 800 ms by note from Google Drive'],
      ['drive', 'arrived in 4.5 s by the whole case (Google Drive)'],
      ['mirror', 'arrived in 1.2 s by the whole case (instant mirror)'],
      ['note', 'arrived in 300 ms by note'],
    ]);
  });

  it('the emergency switch of this device is remembered on the device', async () => {
    useNotes.setState({ state: 'on' });
    await render();
    const input = host!.querySelector('#notes-device-switch') as HTMLElement;
    expect(input).toBeTruthy();
    await act(async () => input.click());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(notesDeviceOff()).toBe(true);
    expect((await db.kv.get(DEVICE_SWITCH_KEY))?.value).toBe('off');
    expect(text()).toContain('switched off on this device');
    await act(async () => (host!.querySelector('#notes-device-switch') as HTMLElement).click());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(notesDeviceOff()).toBe(false);
    expect(await db.kv.get(DEVICE_SWITCH_KEY)).toBeUndefined();
  });
});

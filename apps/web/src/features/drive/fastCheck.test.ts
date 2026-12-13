import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SYNC_MODE, browserFastCheck, fastCheckAllowed, isSyncMode } from './fastCheck';

describe('fastCheckAllowed', () => {
  const ok = { visible: true, online: true, unsavedTyping: false };
  it('is fine for a visible, online tab with nothing unsaved', () => {
    expect(fastCheckAllowed(ok)).toBe(true);
    expect(fastCheckAllowed({ ...ok, connection: { saveData: false, type: 'wifi' } })).toBe(true);
    expect(fastCheckAllowed({ ...ok, connection: null })).toBe(true);
  });

  it('pauses for a hidden tab, offline, data saver, mobile data, or typing that is not saved yet', () => {
    expect(fastCheckAllowed({ ...ok, visible: false })).toBe(false);
    expect(fastCheckAllowed({ ...ok, online: false })).toBe(false);
    expect(fastCheckAllowed({ ...ok, connection: { saveData: true } })).toBe(false);
    expect(fastCheckAllowed({ ...ok, connection: { type: 'cellular' } })).toBe(false);
    expect(fastCheckAllowed({ ...ok, unsavedTyping: true })).toBe(false);
  });
});

describe('the setting', () => {
  it('knows its two choices; Standard is the default', () => {
    expect(DEFAULT_SYNC_MODE).toBe('standard');
    expect(isSyncMode('standard')).toBe(true);
    expect(isSyncMode('faster')).toBe(true);
    expect(isSyncMode('turbo')).toBe(false);
    expect(isSyncMode(undefined)).toBe(false);
  });
});

describe('browserFastCheck (reads the browser at the moment of each check)', () => {
  const hidden = (v: 'visible' | 'hidden') => vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(v);
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(navigator, 'connection', { configurable: true, value: undefined });
  });

  it('is on only for "faster"', () => {
    let mode: 'standard' | 'faster' = 'standard';
    const f = browserFastCheck({ mode: () => mode, unsavedTyping: () => false, isOnline: () => true });
    expect(f.enabled()).toBe(false);
    mode = 'faster';
    expect(f.enabled()).toBe(true);
  });

  it('follows the tab, the connection, the internet and the editor from one check to the next', () => {
    let typing = false;
    let online = true;
    const f = browserFastCheck({ mode: () => 'faster', unsavedTyping: () => typing, isOnline: () => online });
    const vis = hidden('visible');
    expect(f.allowed()).toBe(true);
    vis.mockReturnValue('hidden');
    expect(f.allowed()).toBe(false);
    vis.mockReturnValue('visible');
    typing = true;
    expect(f.allowed()).toBe(false);
    typing = false;
    online = false;
    expect(f.allowed()).toBe(false);
    online = true;
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } });
    expect(f.allowed()).toBe(false);
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: false, type: 'wifi' } });
    expect(f.allowed()).toBe(true);
  });
});

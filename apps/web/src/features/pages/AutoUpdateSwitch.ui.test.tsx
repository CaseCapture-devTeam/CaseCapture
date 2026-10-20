import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { AutoNote } from './AutoLive';
import { AutoUpdateSwitch } from './AutoUpdateSwitch';
import { phaseOf, useAutoStatus } from './autoStatus';

/**
 * What the switch's status line and the "case changed" note say while the updater works: always the truth of the moment (a countdown, "sending…", "sent 8:06 PM", why it cannot), in both
 * kinds of page and both languages, and never "about a minute".
 */
const T0 = Date.UTC(2026, 9, 20, 17, 6, 0);
let root: Root | null = null;
let host: HTMLElement | null = null;
async function render(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
}
const q = (sel: string) => host!.querySelector<HTMLElement>(sel);
const set = async (fn: () => void) => act(async () => fn());

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.useFakeTimers({ now: T0, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  useAutoStatus.getState().clear();
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useAutoStatus.getState().clear();
  vi.useRealTimers();
});

const sw = (kind: 'patient' | 'share' = 'patient') => <AutoUpdateSwitch kind={kind} caseId="c1" id="auto" checked onChange={() => undefined} lastAt={T0 - 600_000} />;

describe('phaseOf (the truth of the moment)', () => {
  const base = { due: {}, offline: {}, kinds: {} };
  it('sending beats everything, a countdown never shows below 1 s, and a sent mark waits for the next change', () => {
    expect(phaseOf(base, 'patient', 'c', T0)).toEqual({ phase: 'idle' });
    expect(phaseOf({ ...base, due: { c: T0 + 12_300 } }, 'patient', 'c', T0)).toEqual({ phase: 'waiting', secs: 13 });
    expect(phaseOf({ ...base, due: { c: T0 - 5 } }, 'patient', 'c', T0)).toEqual({ phase: 'waiting', secs: 1 });
    expect(phaseOf({ ...base, due: { c: T0 + 9_000 }, kinds: { 'patient:c': { s: 'sending' } } }, 'patient', 'c', T0)).toEqual({ phase: 'sending' });
    expect(phaseOf({ ...base, kinds: { 'patient:c': { s: 'sent', at: T0 } } }, 'patient', 'c', T0)).toEqual({ phase: 'sent', at: T0 });
    expect(phaseOf({ ...base, due: { c: T0 + 9_000 }, kinds: { 'patient:c': { s: 'sent', at: T0 } } }, 'patient', 'c', T0)).toEqual({ phase: 'waiting', secs: 9 });
    expect(phaseOf({ ...base, kinds: { 'patient:c': { s: 'blocked', why: 'consent' } } }, 'patient', 'c', T0)).toEqual({ phase: 'blocked', why: 'consent' });
    expect(phaseOf({ ...base, offline: { c: true } }, 'share', 'c', T0)).toEqual({ phase: 'offline' });
    // another page of the same case is not affected
    expect(phaseOf({ ...base, kinds: { 'share:c': { s: 'sending' } } }, 'patient', 'c', T0)).toEqual({ phase: 'idle' });
  });
});

describe('the status line under the switch', () => {
  it('idle: the old line; waiting: a live countdown that ticks down; sending; sent with the time and a tick', async () => {
    await render(sw());
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toMatch(/^Updates by itself · last updated /);
    await set(() => useAutoStatus.getState().setDue('c1', Date.now() + 12_000));
    const line = q('[data-testid="patient-auto-status"]')!;
    expect(line.textContent).toBe('Updates by itself · sending in 12 s…');
    expect(line.getAttribute('data-phase')).toBe('waiting');
    await act(async () => void vi.advanceTimersByTime(5_000));
    expect(line.textContent).toBe('Updates by itself · sending in 7 s…');
    await set(() => {
      useAutoStatus.getState().setDue('c1', null);
      useAutoStatus.getState().setKind('patient', 'c1', { s: 'sending' });
    });
    expect(line.textContent).toBe('Updates by itself · sending…');
    await set(() => useAutoStatus.getState().setKind('patient', 'c1', { s: 'sent', at: Date.now() }));
    expect(line.textContent).toMatch(/^Updates by itself · sent \d{1,2}:\d{2}/);
    expect(line.getAttribute('data-phase')).toBe('sent');
    expect(line.querySelector('svg')).not.toBeNull(); // the tick is an icon
    expect(line.textContent).not.toContain('minute');
  });

  it('a long wait (a back-off) is told in minutes, not in a big number of seconds', async () => {
    await render(sw());
    await set(() => useAutoStatus.getState().setDue('c1', Date.now() + 180_000));
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toBe('Updates by itself · sending in about 3 min…');
  });

  it('a "sent" from before the page was last made by hand is old news', async () => {
    await render(<AutoUpdateSwitch kind="patient" caseId="c1" id="auto" checked onChange={() => undefined} lastAt={T0 + 60_000} />);
    await set(() => useAutoStatus.getState().setKind('patient', 'c1', { s: 'sent', at: T0 }));
    expect(q('[data-testid="patient-auto-status"]')!.getAttribute('data-phase')).toBe('idle');
  });

  it('says why it cannot: offline, a face photo to confirm, too big, ended', async () => {
    await render(sw());
    await set(() => useAutoStatus.getState().setOffline('c1', true));
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toContain('Waiting for a connection');
    await set(() => {
      useAutoStatus.getState().setOffline('c1', false);
      useAutoStatus.getState().setKind('patient', 'c1', { s: 'blocked', why: 'consent' });
    });
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toContain('Needs your OK');
    await set(() => useAutoStatus.getState().setKind('patient', 'c1', { s: 'blocked', why: 'too_large' }));
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toContain('too big');
    await set(() => useAutoStatus.getState().setKind('patient', 'c1', { s: 'blocked', why: 'ended' }));
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toContain('has ended');
  });

  it('the shared case says the same in its own words', async () => {
    await render(sw('share'));
    await set(() => useAutoStatus.getState().setDue('c1', Date.now() + 8_000));
    expect(q('[data-testid="share-auto-status"]')!.textContent).toBe('Updates by itself · sending in 8 s…');
    await set(() => {
      useAutoStatus.getState().setDue('c1', null);
      useAutoStatus.getState().setKind('share', 'c1', { s: 'blocked', why: 'consent' });
    });
    expect(q('[data-testid="share-auto-status"]')!.textContent).toContain('Update the shared copy');
  });

  it('switched off: the off line, whatever the updater says', async () => {
    await render(<AutoUpdateSwitch kind="patient" caseId="c1" id="auto" checked={false} onChange={() => undefined} lastAt={T0} />);
    await set(() => useAutoStatus.getState().setDue('c1', Date.now() + 8_000));
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toContain('Off. Tap Update');
  });

  it('in Arabic the countdown, the sending and the sent words are Arabic', async () => {
    await i18n.changeLanguage('ar');
    await render(sw());
    await set(() => useAutoStatus.getState().setDue('c1', Date.now() + 12_000));
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toBe('تتحدّث تلقائيًا · الإرسال خلال 12 ث…');
    await set(() => {
      useAutoStatus.getState().setDue('c1', null);
      useAutoStatus.getState().setKind('patient', 'c1', { s: 'sending' });
    });
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toBe('تتحدّث تلقائيًا · جارٍ الإرسال…');
    await set(() => useAutoStatus.getState().setKind('patient', 'c1', { s: 'sent', at: Date.now() }));
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toContain('أُرسلت');
    await set(() => useAutoStatus.getState().setKind('patient', 'c1', { s: 'blocked', why: 'consent' }));
    expect(q('[data-testid="patient-auto-status"]')!.textContent).toContain('تحتاج موافقتك');
  });
});

describe('the "case changed" note', () => {
  it('shows the countdown with the tap-to-send-now words, then sending, and the plain fallback when nothing is counting; never "about a minute"', async () => {
    await render(<AutoNote kind="patient" caseId="c1" fallback="The case changed. It goes out by itself in a moment, or tap Update to send it now." testId="note" />);
    expect(q('[data-testid="note"]')!.textContent).toContain('in a moment');
    await set(() => useAutoStatus.getState().setDue('c1', Date.now() + 12_000));
    expect(q('[data-testid="note"]')!.textContent).toBe('Sending in 12 s… Or tap Update to send it now.');
    await set(() => {
      useAutoStatus.getState().setDue('c1', null);
      useAutoStatus.getState().setKind('patient', 'c1', { s: 'sending' });
    });
    expect(q('[data-testid="note"]')!.textContent).toBe('Sending…');
    await set(() => useAutoStatus.getState().setKind('patient', 'c1', { s: 'blocked', why: 'consent' }));
    expect(q('[data-testid="note"]')!.textContent).toContain('Needs your OK');
    expect(q('[data-testid="note"]')!.textContent).not.toContain('minute');
  });

  it('the shared case’s note names its own button; in Arabic it is Arabic', async () => {
    await render(<AutoNote kind="share" caseId="c1" fallback="x" testId="note" />);
    await set(() => useAutoStatus.getState().setDue('c1', Date.now() + 7_000));
    expect(q('[data-testid="note"]')!.textContent).toBe('Sending in 7 s… Or tap Update the shared copy to send it now.');
    await i18n.changeLanguage('ar');
    await act(async () => void vi.advanceTimersByTime(1_000));
    expect(q('[data-testid="note"]')!.textContent).toContain('الإرسال خلال');
    expect(q('[data-testid="note"]')!.textContent).toContain('أو اضغط «تحديث النسخة المشاركة»');
  });
});

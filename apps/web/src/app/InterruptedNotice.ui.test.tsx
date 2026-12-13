import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { ToastHost, toast } from '@/ui/overlays';
import { InterruptedNotice } from './InterruptedNotice';
import { INTERRUPTED_KEY, noteInterruptedJobs } from './interruptedJobs';

vi.mock('@/ui/overlays', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/ui/overlays')>();
  return { ...real, toast: vi.fn(real.toast) };
});

let root: Root | null = null;
let host: HTMLElement | null = null;
const here = { path: '' };

function Where() {
  const l = useLocation();
  here.path = l.pathname;
  return null;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.useFakeTimers();
  window.sessionStorage.clear();
  window.history.pushState({}, '', '/cases/abc123def456/export');
  here.path = '';
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
  vi.useRealTimers();
  await i18n.changeLanguage('en');
});

function mount(initial = '/cases') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[initial]}>
        <InterruptedNotice />
        <ToastHost />
        <Where />
      </MemoryRouter>,
    ),
  );
}
const toastText = () => document.body.querySelector('[role="status"]')?.textContent ?? '';
const toastButton = () => document.body.querySelector('[role="status"] button') as HTMLButtonElement | null;

describe('InterruptedNotice (a video or export cut off by an update)', () => {
  it('says nothing when no job was cut off', () => {
    mount();
    expect(toastText()).toBe('');
  });

  it('a video: says so in plain words and the button takes the dentist back to where it was started', () => {
    noteInterruptedJobs(['video']);
    mount();
    expect(toastText()).toContain('The app was updated while your video was being made');
    expect(toastText()).toContain('Tap to make it again');
    expect(toastButton()?.textContent).toBe('Make it again');
    act(() => toastButton()!.click());
    expect(here.path).toBe('/cases/abc123def456/export');
  });

  it('an export: says files, not video', () => {
    noteInterruptedJobs(['export']);
    mount();
    expect(toastText()).toContain('while your files were being made');
    expect(toastButton()).not.toBeNull();
  });

  it('another long job: asks to run it again, with no button (there is no single page to go back to)', () => {
    noteInterruptedJobs(['photos']);
    mount();
    expect(toastText()).toContain('while a task was running');
    expect(toastButton()).toBeNull();
  });

  it('both a video and an export: the video is named', () => {
    noteInterruptedJobs(['export', 'video']);
    mount();
    expect(toastText()).toContain('your video');
  });

  it('is said once: the note is used up by the first read', () => {
    noteInterruptedJobs(['video']);
    mount();
    expect(window.sessionStorage.getItem(INTERRUPTED_KEY)).toBeNull();
  });

  it('stays long enough to read and use the button: 20 seconds', () => {
    noteInterruptedJobs(['video']);
    mount();
    expect(toast).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ duration: 20_000, tone: 'error' }));
  });

  it('speaks Arabic when the app is in Arabic (a video)', async () => {
    await i18n.changeLanguage('ar');
    noteInterruptedJobs(['video']);
    mount();
    expect(toastText()).toContain('تم تحديث التطبيق أثناء إنشاء الفيديو');
    expect(toastButton()?.textContent).toBe('أنشئه مرة أخرى');
  });

  it('speaks Arabic when the app is in Arabic (an export, another job)', async () => {
    await i18n.changeLanguage('ar');
    noteInterruptedJobs(['export']);
    mount();
    expect(toastText()).toContain('أثناء إنشاء ملفاتك');
  });

  it('speaks Arabic when the app is in Arabic (another long job: no button)', async () => {
    await i18n.changeLanguage('ar');
    noteInterruptedJobs(['backup']);
    mount();
    expect(toastText()).toContain('أثناء تنفيذ مهمة');
    expect(toastButton()).toBeNull();
  });
});

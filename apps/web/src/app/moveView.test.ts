import { afterEach, describe, expect, it } from 'vitest';
import { createMoveView } from './moveView';

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

const text = () => document.getElementById('cc-move')?.textContent ?? '';
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('#cc-move button')];

describe('the move screen', () => {
  it('says "Moving to casecapture.pro…" in English, left to right, with a polite live region and nothing loaded from outside', () => {
    const view = createMoveView(document, 'en');
    view.show({ kind: 'checking' });
    const root = document.getElementById('cc-move')!;
    expect(text()).toContain('Moving to casecapture.pro…');
    expect(root.dir).toBe('ltr');
    expect(root.getAttribute('aria-live')).toBe('polite');
    expect(document.querySelector('#cc-move img, #cc-move link, #cc-move script')).toBeNull();
    expect(document.getElementById('cc-move-css')?.textContent).not.toMatch(/url\(|@import/);
  });

  it('says it in Arabic, right to left', () => {
    const view = createMoveView(document, 'ar');
    view.show({ kind: 'sending', step: 'drive', done: 2, total: 7 });
    expect(document.getElementById('cc-move')!.dir).toBe('rtl');
    expect(text()).toContain('جارٍ الانتقال إلى casecapture.pro…');
    expect(text()).toContain('جارٍ الحفظ في Google Drive… 2/7');
  });

  it('shows the sending step and the progress, and asks the dentist to keep the page open', () => {
    const view = createMoveView(document, 'en');
    view.show({ kind: 'sending', step: 'team' });
    expect(text()).toContain('Sending your team notes…');
    expect(text()).toContain('Please keep this page open.');
    view.show({ kind: 'sending', step: 'drive', done: 3, total: 9 });
    expect(text()).toContain('Saving to your Google Drive… 3/9');
  });

  it('asks with three choices when it can try again, and returns the one that was tapped', async () => {
    const view = createMoveView(document, 'en');
    const answer = view.ask({ savedBackup: false, backupFailed: false, canRetry: true });
    expect(buttons().map((b) => b.textContent)).toEqual(['Save a backup file first', 'Try sending again', 'Move anyway']);
    expect(text()).toContain('Some of your work is only on this device');
    buttons()[0]!.click();
    expect(await answer).toBe('backup');
  });

  it('offline: no "try again"; after a saved file it says so and "Move anyway" becomes the main button', async () => {
    const view = createMoveView(document, 'en');
    const answer = view.ask({ savedBackup: true, backupFailed: false, canRetry: false });
    expect(buttons().map((b) => b.textContent)).toEqual(['Save a backup file first', 'Move anyway']);
    expect(text()).toContain('Backup file saved. You can move now.');
    expect(buttons()[1]!.className).toContain('m-main');
    buttons()[1]!.click();
    expect(await answer).toBe('move');
  });

  it('says plainly when the backup file could not be made, in Arabic too', () => {
    createMoveView(document, 'ar').ask({ savedBackup: false, backupFailed: true, canRetry: true });
    expect(text()).toContain('تعذّر إنشاء ملف النسخة الاحتياطية');
    expect(buttons().map((b) => b.textContent)).toEqual(['احفظ ملف نسخة احتياطية أولًا', 'حاول الإرسال مرة أخرى', 'انتقل على أي حال']);
  });

  it('goes back to the working screen after a choice', async () => {
    const view = createMoveView(document, 'en');
    const answer = view.ask({ savedBackup: false, backupFailed: false, canRetry: true });
    buttons()[1]!.click();
    expect(await answer).toBe('retry');
    view.show({ kind: 'moving' });
    expect(text()).toContain('Almost there…');
    expect(buttons()).toHaveLength(0);
  });

  it('is drawn inside #root, so the blank-page guard never thinks the app failed to start', () => {
    document.body.innerHTML = '<div id="root"></div>';
    createMoveView(document, 'en');
    expect(document.querySelector('#root > #cc-move')).not.toBeNull();
  });

  it('hides the loading ring the link pages draw, so only one screen is up', () => {
    document.body.innerHTML = '<div id="cc-boot"></div>';
    createMoveView(document, 'en');
    expect(document.getElementById('cc-boot')!.hasAttribute('hidden')).toBe(true);
  });

  it('keeps turning for a phone that asks for less motion (slower, never stopped)', () => {
    createMoveView(document, 'en');
    const css = document.getElementById('cc-move-css')!.textContent!;
    expect(css).toMatch(/prefers-reduced-motion:reduce\)\{#cc-move \.m-ring\{animation-name:m-turn-soft;animation-duration:3\.2s\}/);
    expect(css).not.toMatch(/animation:\s*none/);
  });
});

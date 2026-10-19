/**
 * The door from the rest of the app into the pages' updater (./autoUpdate.ts). Tiny on purpose: the updater and everything it needs (the page builder, the share code) load only when a
 * signed-in dentist is there, after the app has started, so the main bundle carries just this file.
 */
import i18n from '@/i18n';
import { toast } from '@/ui/overlays';

let stopUpdater: (() => void) | null = null;
let generation = 0;

/** Start keeping the patient pages and shared cases of the signed-in dentist up to date (app start, account switch). */
export function startPages(): void {
  const mine = ++generation;
  void import('./autoUpdate')
    .then((m) => {
      if (mine !== generation) return;
      stopUpdater = m.startAutoUpdate((what) => toast(i18n.t(what === 'patient' ? 'patientPage.autoUpdatedToast' : 'share.update.autoDone'), { tone: 'ok' }));
    })
    .catch((e: unknown) => console.warn('Pages: the updater did not start', e instanceof Error ? e.message : e));
}

/** Stop it (sign-out, account switch). Safe when it never started. */
export function stopPages(): void {
  generation++;
  stopUpdater?.();
  stopUpdater = null;
}

/**
 * The dentist's own choice of tooth numbering, kept ready for the places that cannot wait for it (plan lines, steps, exports): it is read from the
 * account preferences when the app starts and again whenever it changes (here, in another tab, or after a sign-in), and handed to
 * `setChosenSystem`. Someone who never chose sees Palmer (see teeth/numbering.ts).
 */
import { setChosenSystem } from '@/features/specialties/widgets/teeth/numbering';
import { readKvPref, subscribeKvPref } from './kvPref';

let started = false;

export function startNumberingChoice(): void {
  if (started) return;
  started = true;
  const read = (retry = true) =>
    void readKvPref('toothNumbering')
      .then((v) => setChosenSystem(v ?? null))
      .catch(() => { if (retry) setTimeout(() => read(false), 2000); });
  read();
  subscribeKvPref((k) => (k === 'toothNumbering' || k === '*') && read());
}

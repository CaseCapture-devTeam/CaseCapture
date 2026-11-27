import type { TFunction } from 'i18next';
import { confirmDialog } from '@/ui/overlays';
import { getAccountPref, setAccountPref } from '@/features/prefs/accountPref';

/**
 * THE ONE-TIME PROMISE about patients' photos (the owner's decision of 2026-11-24, replacing every per-case "my patient agreed" tick).
 * The dentist promises ONCE per account: at sign-up (see RegisterPage), or, for an account that signed up before this existed, the first time it is about to share something with photos.
 * The time is kept as an account preference (`patientAgreementAt`) so every device agrees. Nothing about a patient is stored.
 */

/** Records the promise now (the sign-up box, or the one-time question). */
export const recordAgreement = (): Promise<void> => setAccountPref('patientAgreementAt', Date.now());

/** True once the promise was made; an older account that never made it is asked now, once. A "no" stops the share. */
export async function ensureAgreement(t: TFunction): Promise<boolean> {
  if (await getAccountPref('patientAgreementAt')) return true;
  const ok = await confirmDialog({ title: t('agreement.title'), body: t('agreement.body'), confirmLabel: t('agreement.confirm') });
  if (ok) await recordAgreement();
  return ok;
}

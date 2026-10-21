import { PATIENT_REMINDERS_DEFAULT, patientRemindersSchema, type PatientReminders } from '@casecapture/shared';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { engineNow } from './engine';

/** The dentist's "Patient reminders" choices as this device holds them (always a complete, valid object: anything else reads as the defaults). */
export function retentionPrefs(): PatientReminders {
  const raw = (useSettings.getState() as unknown as { patientReminders?: unknown }).patientReminders;
  const parsed = patientRemindersSchema.safeParse(raw);
  return parsed.success ? parsed.data : PATIENT_REMINDERS_DEFAULT;
}

/** The dentist is on a Pro plan (the patient engine is unlimited, and the full feedback details, the page insights and the portfolio rating are included). */
export const isProDentist = (): boolean => /^pro/i.test(useSession.getState().licence?.plan?.id ?? '');

/**
 * What `patientPageContents` needs to put the retention facts in a page: the prefs, or nothing when the dentist switched "Patient reminders" off. `engine` says whether THIS case may use the patient engine
 * (Pro, or a case that already used it, or a free case left): when it may not, the page is built without the phone-notification card, the check-in card and the review buttons (the private rating is still asked).
 * `pro` carries the same answer to the code that decides the review buttons.
 */
export function retentionOption(c?: { patientPage?: { id: string } | null }): { prefs: PatientReminders; pro: boolean; engine: boolean } | undefined {
  const prefs = retentionPrefs();
  if (!prefs.on) return undefined;
  const engine = engineNow().allows(c?.patientPage?.id ?? null);
  return { prefs, pro: engine, engine };
}

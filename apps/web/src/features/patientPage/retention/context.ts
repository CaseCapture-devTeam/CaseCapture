import { PATIENT_REMINDERS_DEFAULT, patientRemindersSchema, type PatientReminders } from '@casecapture/shared';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';

/** The dentist's "Patient reminders" choices as this device holds them (always a complete, valid object: anything else reads as the defaults). */
export function retentionPrefs(): PatientReminders {
  const raw = (useSettings.getState() as unknown as { patientReminders?: unknown }).patientReminders;
  const parsed = patientRemindersSchema.safeParse(raw);
  return parsed.success ? parsed.data : PATIENT_REMINDERS_DEFAULT;
}

/** The dentist is on a Pro plan (the Google and Facebook review buttons of the patient page are a Pro thing). */
export const isProDentist = (): boolean => /^pro/i.test(useSession.getState().licence?.plan?.id ?? '');

/** What `patientPageContents` needs to put the retention facts in a page: the prefs, or nothing when the dentist switched "Patient reminders" off. */
export function retentionOption(): { prefs: PatientReminders; pro: boolean } | undefined {
  const prefs = retentionPrefs();
  return prefs.on ? { prefs, pro: isProDentist() } : undefined;
}

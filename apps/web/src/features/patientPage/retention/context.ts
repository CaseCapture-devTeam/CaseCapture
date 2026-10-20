import { PATIENT_REMINDERS_DEFAULT, patientRemindersSchema, type PatientReminders } from '@casecapture/shared';
import { useSettings } from '@/app/stores';

/** The dentist's "Patient reminders" choices as this device holds them (always a complete, valid object: anything else reads as the defaults). */
export function retentionPrefs(): PatientReminders {
  const raw = (useSettings.getState() as unknown as { patientReminders?: unknown }).patientReminders;
  const parsed = patientRemindersSchema.safeParse(raw);
  return parsed.success ? parsed.data : PATIENT_REMINDERS_DEFAULT;
}

/** What `patientPageContents` needs to put the retention facts in a page: the prefs, or nothing when the dentist switched "Patient reminders" off. */
export function retentionOption(): { prefs: PatientReminders } | undefined {
  const prefs = retentionPrefs();
  return prefs.on ? { prefs } : undefined;
}

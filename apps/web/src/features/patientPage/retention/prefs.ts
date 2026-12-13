import {
  PATIENT_REMINDERS_DEFAULT,
  PATIENT_REMINDER_TIMES,
  PATIENT_RHYTHM_GROUPS,
  patientFacebookLinkSchema,
  patientReviewLinkSchema,
  type PatientReminders,
} from '@casecapture/shared';

/** Fresh copy of the defaults (the shared constant is never handed out, so nobody can change it by accident). */
export const defaultReminders = (): PatientReminders => structuredClone(PATIENT_REMINDERS_DEFAULT);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const weeks = (v: unknown, max: number, d: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max ? v : d);

/**
 * The patient-reminder choices as read from the device (an older copy, a Drive copy, a damaged value): every field that is valid is kept, every other field falls back to its default.
 * Never throws; always returns a complete, valid object.
 */
export function normalizeReminders(raw: unknown): PatientReminders {
  const d = defaultReminders();
  if (!isObj(raw)) return d;
  const rhythmRaw = isObj(raw.rhythm) ? raw.rhythm : {};
  const msgsRaw = isObj(raw.msgs) ? raw.msgs : {};
  const rhythm = { ...d.rhythm };
  for (const g of PATIENT_RHYTHM_GROUPS) {
    const row = rhythmRaw[g];
    if (!isObj(row)) continue;
    rhythm[g] = { every: weeks(row.every, 52, d.rhythm[g].every), after: weeks(row.after, 60, d.rhythm[g].after), on: bool(row.on, d.rhythm[g].on) };
  }
  const link = patientReviewLinkSchema.safeParse(raw.review);
  const fb = patientFacebookLinkSchema.safeParse(raw.reviewFb);
  return {
    on: bool(raw.on, d.on),
    rhythm,
    msgs: {
      dayBefore: bool(msgsRaw.dayBefore, d.msgs.dayBefore),
      confirm: bool(msgsRaw.confirm, d.msgs.confirm),
      checkin: bool(msgsRaw.checkin, d.msgs.checkin),
      late: bool(msgsRaw.late, d.msgs.late),
      finished: bool(msgsRaw.finished, d.msgs.finished),
    },
    review: link.success ? link.data : d.review,
    reviewFb: fb.success ? fb.data : (d.reviewFb ?? ''),
    time: (PATIENT_REMINDER_TIMES as readonly unknown[]).includes(raw.time) ? (raw.time as PatientReminders['time']) : d.time,
  };
}

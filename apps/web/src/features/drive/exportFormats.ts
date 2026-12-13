import type { OutputFormat } from '@/domain/types';

/**
 * Which export file kinds the AUTOMATIC "save every export to Google Drive" sends: PowerPoint, PDF and/or the web page. The dentist picks them in
 * Settings > Data (`driveExportFormats`). A file of a kind that is not picked is still made and can be downloaded or shared as usual, it is just
 * not uploaded. Nothing already in Drive is ever touched because of this choice, and the buttons that save to Drive by hand ignore it.
 */

/** Every export kind, in the order the app lists them. */
export const DRIVE_EXPORT_FORMATS: readonly OutputFormat[] = ['pptx', 'pdf', 'html'];

/**
 * The picked kinds, cleaned: only the three known kinds, each once, in the app's order. Anything that does not hold at least one valid kind
 * (a device or an older app that never stored the choice, a damaged value) means "all three", so the choice can never be "on, but nothing".
 */
export function normalizeDriveFormats(value: unknown): OutputFormat[] {
  if (!Array.isArray(value)) return [...DRIVE_EXPORT_FORMATS];
  const picked = DRIVE_EXPORT_FORMATS.filter((f) => value.includes(f));
  return picked.length > 0 ? picked : [...DRIVE_EXPORT_FORMATS];
}

/** The generated files split for the automatic save: `send` goes to Drive, `skipped` lists the kinds that were left out because they are not picked. */
export function pickForAutoSave<T extends { format: OutputFormat }>(files: readonly T[], picked: unknown): { send: T[]; skipped: OutputFormat[] } {
  const keep = normalizeDriveFormats(picked);
  const send = files.filter((f) => keep.includes(f.format));
  const skipped = DRIVE_EXPORT_FORMATS.filter((fmt) => !keep.includes(fmt) && files.some((f) => f.format === fmt));
  return { send, skipped };
}

/**
 * The settings to store when the dentist ticks or unticks one kind. Unticking the LAST one switches the automatic save off and ticks all
 * three again for next time (so the state is never "on, with nothing picked").
 */
export function afterToggle(current: unknown, format: OutputFormat, on: boolean): { driveExportFormats: OutputFormat[]; driveSaveExports?: false } {
  const now = normalizeDriveFormats(current);
  const next = on ? DRIVE_EXPORT_FORMATS.filter((f) => f === format || now.includes(f)) : now.filter((f) => f !== format);
  if (next.length === 0) return { driveExportFormats: [...DRIVE_EXPORT_FORMATS], driveSaveExports: false };
  return { driveExportFormats: next };
}

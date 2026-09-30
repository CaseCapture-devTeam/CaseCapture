import { profileSchema, type ClinicType, type Governorate, type ProfileInput } from '@casecapture/shared';
import type { UserDto } from '@/features/auth/api';

/** Pure rules for the "about your practice" questions (asked once after signup, editable later in Settings). */

export interface ProfileForm {
  governorate: Governorate | '';
  city: string;
  mainSpecialty: string;
  clinicType: ClinicType | '';
  marketingOptIn: boolean;
}

export const profileToForm = (u: Pick<UserDto, 'governorate' | 'city' | 'mainSpecialty' | 'clinicType' | 'marketingOptIn'> | null | undefined): ProfileForm => ({
  governorate: u?.governorate ?? '',
  city: u?.city ?? '',
  mainSpecialty: u?.mainSpecialty ?? '',
  clinicType: u?.clinicType ?? '',
  marketingOptIn: u?.marketingOptIn ?? false,
});

/** Has the dentist answered at least one of the four questions? */
export const profileAnswered = (u: Pick<UserDto, 'governorate' | 'city' | 'mainSpecialty' | 'clinicType'>): boolean =>
  !!(u.governorate || u.city?.trim() || u.mainSpecialty || u.clinicType);

/**
 * Should the one-time questions dialog open now?
 * Only for a signed-in dentist whose answers are KNOWN to be empty (a copy remembered on the device before these
 * questions existed has `undefined` fields: we wait for the server's answer instead of guessing), who has not
 * answered and has not chosen "Not now" before.
 */
export function shouldAskProfile(user: UserDto | null | undefined, alreadyDone: boolean | undefined): boolean {
  if (!user || alreadyDone !== false) return false; // undefined = not read from storage yet, true = answered or skipped
  if (user.governorate === undefined || user.city === undefined || user.mainSpecialty === undefined || user.clinicType === undefined) return false;
  return !profileAnswered(user);
}

/** Body of PATCH /me/profile. `clearEmpty` (Settings) sends null for a blanked field; the first-time dialog just leaves it out. */
export function buildProfileInput(form: ProfileForm, clearEmpty = false): ProfileInput {
  const out: ProfileInput = { marketingOptIn: form.marketingOptIn };
  const put = <K extends 'governorate' | 'city' | 'mainSpecialty' | 'clinicType'>(key: K, value: string) => {
    const v = value.trim();
    if (v) (out as Record<string, unknown>)[key] = v;
    else if (clearEmpty) (out as Record<string, unknown>)[key] = null;
  };
  put('governorate', form.governorate);
  put('city', form.city);
  put('mainSpecialty', form.mainSpecialty);
  put('clinicType', form.clinicType);
  return out;
}

/** Field problems for a form (empty = fine), using the shared schema the server uses. */
export function validateProfile(form: ProfileForm, clearEmpty = false): Record<string, string> {
  const r = profileSchema.safeParse(buildProfileInput(form, clearEmpty));
  if (r.success) return {};
  const out: Record<string, string> = {};
  for (const i of r.error.issues) out[String(i.path[0] ?? 'form')] ??= i.message;
  return out;
}

/** Storage key remembering that this dentist has answered or skipped. */
export const profilePromptKey = (userId: string): string => `profilePrompt:${userId}`;

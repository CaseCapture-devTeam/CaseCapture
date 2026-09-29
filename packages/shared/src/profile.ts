import { z } from 'zod';

/**
 * Optional "about your practice" answers, asked once after signup. They help the owner understand where dentists are
 * and what they treat. Stored as short codes; never patient data.
 */

/** The 27 Egyptian governorates (stored as these codes) plus 'other' for dentists outside Egypt. */
export const GOVERNORATES = [
  'cairo',
  'giza',
  'alexandria',
  'dakahlia',
  'red_sea',
  'beheira',
  'fayoum',
  'gharbia',
  'ismailia',
  'menofia',
  'minya',
  'qaliubiya',
  'new_valley',
  'suez',
  'aswan',
  'assiut',
  'beni_suef',
  'port_said',
  'damietta',
  'sharkia',
  'south_sinai',
  'kafr_el_sheikh',
  'matrouh',
  'luxor',
  'qena',
  'north_sinai',
  'sohag',
  'other',
] as const;
export type Governorate = (typeof GOVERNORATES)[number];

export const CLINIC_TYPES = ['private', 'center', 'hospital', 'university', 'other'] as const;
export type ClinicType = (typeof CLINIC_TYPES)[number];

/** Same shape as the specialty id used in sync events. */
export const SPECIALTY_ID_RE = /^[a-z][a-z0-9_~-]{1,40}$/;

export const CITY_MAX = 60;

/** Body of PATCH /v1/me/profile. Every field is optional; `null` clears a value. At least one field is required. */
export const profileSchema = z
  .strictObject({
    governorate: z.enum(GOVERNORATES, 'governorate_invalid').nullable().optional(),
    city: z.string('city_invalid').trim().min(1, 'city_invalid').max(CITY_MAX, 'city_invalid').nullable().optional(),
    mainSpecialty: z.string('specialty_invalid').regex(SPECIALTY_ID_RE, 'specialty_invalid').nullable().optional(),
    clinicType: z.enum(CLINIC_TYPES, 'clinic_type_invalid').nullable().optional(),
    marketingOptIn: z.boolean('marketing_opt_in_invalid').optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'no_fields' });
export type ProfileInput = z.infer<typeof profileSchema>;

/** The profile fields as returned inside the user object. */
export interface ProfileFields {
  governorate: Governorate | null;
  city: string | null;
  mainSpecialty: string | null;
  clinicType: ClinicType | null;
  marketingOptIn: boolean;
}

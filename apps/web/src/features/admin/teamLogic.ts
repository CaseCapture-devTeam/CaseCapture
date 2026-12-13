import { STAFF_ROLES, isEmail, type AdminUserRowDto, type StaffRole } from '@casecapture/shared';

/** Pure helpers for Team → "Add someone" (find an existing dentist account, or invite a new person by e-mail). */

/** Which of the two ways is open: pick a dentist who already has an account, or invite someone new. */
export type AddWay = 'existing' | 'new';

/** The search starts at this many characters (the same as the console's top-bar dentist search). */
export const MIN_SEARCH_CHARS = 2;
export const SEARCH_LIMIT = 8;

/** The query for the dentist search: name, e-mail or phone, only active plain dentist accounts (staff and suspended accounts never match). */
export function candidateQuery(text: string): { q: string; role: 'user'; status: 'active'; limit: number } {
  return { q: text.trim(), role: 'user', status: 'active', limit: SEARCH_LIMIT };
}

export const canSearch = (text: string): boolean => text.trim().length >= MIN_SEARCH_CHARS;

/** Only an owner may give the owner role (the server refuses it for anyone else). */
export const canGiveRole = (myRole: string | undefined, role: StaffRole): boolean => role !== 'owner' || myRole === 'owner';

export function roleOptions(myRole: string | undefined): { role: StaffRole; disabled: boolean }[] {
  return STAFF_ROLES.map((role) => ({ role, disabled: !canGiveRole(myRole, role) }));
}

/** The role that is pre-selected: the safest one (look, cannot change anything). */
export const DEFAULT_NEW_ROLE: StaffRole = 'viewer';

/** Does the text look like a complete e-mail address (worth looking up while the owner types it in the invite form)? */
export const looksLikeEmail = (text: string): boolean => isEmail(text.trim().toLowerCase());

/** The search answer entry that has exactly this e-mail address (ignoring case), if any. */
export function accountWithEmail(items: readonly AdminUserRowDto[], email: string): AdminUserRowDto | undefined {
  const wanted = email.trim().toLowerCase();
  return items.find((u) => u.email.toLowerCase() === wanted && u.role === 'user' && u.status === 'active');
}

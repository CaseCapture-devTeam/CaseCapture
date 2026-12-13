import { z } from 'zod';

/**
 * The "pulse": one tiny answer the app asks for every few seconds while it is open and visible (GET /v1/me/pulse), so every device of a
 * dentist feels live. It carries NO data of its own, only short fingerprints: the app compares each one with the last it saw and refreshes
 * only the part whose fingerprint changed. A fingerprint is an opaque string: the app only ever tests it for equality.
 * Account-level facts only (counts and times of the account's own rows, the support unread number), never anything about a case.
 */

/** How often the app asks while it is visible (the owner can change it in the console: rules.pulseEveryMs). */
export const PULSE_DEFAULT_MS = 20_000;
/** The owner's setting stays between these two: faster than 5 s costs too much, slower than 10 min is no longer "live". */
export const PULSE_MIN_MS = 5_000;
export const PULSE_MAX_MS = 600_000;
/** Once a device has been idle (no touch, key or mouse) for `PULSE_IDLE_AFTER_MS` it asks only this often. */
export const PULSE_IDLE_MS = 120_000;
export const PULSE_IDLE_AFTER_MS = 600_000;

const fingerprint = z.string().min(1).max(240);
const count = z.number().int().min(0);

/** Answer of GET /v1/me/pulse. Not strict: a newer server may add a part, an older app ignores it. */
export const pulseResponseSchema = z.object({
  /** The id of the deployed version (set at deploy time, 'dev' on a developer machine): a different one means "a new version of the app is out". */
  build: z.string().min(1).max(80),
  /** Changes when any synced preference, the clinic logo or the template/vocabulary library of the account changes. */
  prefs: fingerprint,
  /** Changes when the account's profile (name, e-mail verified, practice answers, Google Drive hint) changes. */
  profile: fingerprint,
  /** Changes when something the licence card is made from changes for this account (plan, payments, wallet, cases charged, trial limit). */
  licence: fingerprint,
  /** Changes when a notification arrives or one is read. */
  bell: fingerprint,
  /** Changes when a team case the account leads or belongs to changes (count : latest change : revisions + entries : device boxes). Missing on an older server. */
  team: fingerprint.optional(),
  /**
   * When a device last told the server "my Google Drive changed" (the server's clock, in ms, as text; '0' when there never was one). A time and nothing else:
   * no case, no count. Another device that sees it move looks at the dentist's Drive soon instead of waiting for its regular look (about every 5 minutes while the app is open on the screen, every 30 minutes otherwise). Missing on an older server.
   */
  drive: fingerprint.optional(),
  /** The same three facts as GET /v1/support/summary. */
  support: z.object({ unread: count, enabled: z.boolean(), whatsapp: z.string().nullable() }),
  /** How many (not deleted) cases of this account were counted on any device: the app shows "N cases on your other devices" from it. A number, never a case. */
  casesElsewhere: count,
});
export type PulseResponse = z.infer<typeof pulseResponseSchema>;

/**
 * The names of the parts of the pulse: the keys whose value is a fingerprint (or a number) that tells the app WHICH part of the account changed. The live line
 * (see live.ts) uses the same names to say "this part changed", so an app that gets a message refreshes the same thing it would refresh after a pulse.
 */
export const PULSE_PART_NAMES = ['build', 'prefs', 'profile', 'licence', 'bell', 'support', 'team', 'drive', 'casesElsewhere'] as const;
export const pulsePartName = z.enum(PULSE_PART_NAMES);
export type PulsePartName = z.infer<typeof pulsePartName>;

/** The owner's setting, forced into the allowed range (a stored value out of range, or a missing one, means the default). */
export function pulseIntervalMs(configured: number | null | undefined): number {
  if (typeof configured !== 'number' || !Number.isFinite(configured)) return PULSE_DEFAULT_MS;
  return Math.min(PULSE_MAX_MS, Math.max(PULSE_MIN_MS, Math.round(configured)));
}

/** Answer of POST /v1/me/drive-beat (an empty request): the server's own clock in ms, which is also what the pulse's `drive` will say. A device remembers it so it does not react to its own beat. */
export const driveBeatResponseSchema = z.object({
  at: z.number().int().min(0),
  /** The time that was stored before this beat (0: none). Not the sender's own last `at` = another device sent something in between. Missing on an older server. */
  prev: z.number().int().min(0).optional(),
});
export type DriveBeatResponse = z.infer<typeof driveBeatResponseSchema>;

import { LEVEL_IDS, PREF_FLAG_LIST_MAX, PREF_GUIDES_SEEN_MAX, PREF_SUMMARY_SEEN_MAX, PREF_TEAM_SEEN_MAX, PREF_WATCHED_PARTS_MAX, prefValueSchema, type PrefKey, type Prefs } from '@casecapture/shared';

/**
 * The rules for the small "seen / dismissed" memories that follow the dentist to every device (see `FLAG_PREF_SCHEMAS` in packages/shared).
 * Pure functions only (no storage, no network).
 *
 * THE PRINCIPLE: a memory only ever moves forward. Two devices may each have learned something the other has not (one closed a card, the other
 * saw a story part), so a device never simply "takes the newest row" (that would throw the other device's memory away): it MERGES its own value
 * with the account's - the larger number, the later time, the union of a list - and sends the merged value back when that is more than the account
 * had. A card dismissed on any device is dismissed on all of them after one look at the account, and it is never shown again because of a sync.
 * Every merge is commutative, associative and idempotent, so devices that merge in any order end with the same value (no ping-pong), and each
 * answers in a fixed canonical form (sorted lists, fixed key order) so equal values compare equal.
 *
 * `almostSeen` is the one memory with no order (it is the name of the level last pointed out): it stays plain last-write-wins per key.
 */

type Value<K extends PrefKey> = Prefs[K];

export interface FlagRule<K extends PrefKey> {
  /** The merged value of two devices' values (idempotent, commutative, canonical). */
  merge: (a: Value<K>, b: Value<K>) => Value<K>;
  /** Are two values the same memory? (Unordered lists compare as sets.) */
  same: (a: Value<K> | undefined, b: Value<K> | undefined) => boolean;
}

/** JSON text with the keys in order, so two objects with the same content compare equal whatever order their keys were written in. */
export function stableText(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));
}
export const sameJson = (a: unknown, b: unknown): boolean => a !== undefined && b !== undefined && stableText(a) === stableText(b);
const sameValue = (a: unknown, b: unknown): boolean => a !== undefined && b !== undefined && Object.is(a, b);

/** The larger of two numbers. */
export const maxNumber = (a: number, b: number): number => Math.max(a, b);
/** True when either is true (a dismissal never comes back). */
export const anyTrue = (a: boolean, b: boolean): boolean => a || b;
/** The later of two day / month texts that sort like dates ("2026-10-02"). */
export const laterText = (a: string, b: string): string => (a < b ? b : a);

/**
 * The union of two lists of plain values, as a set: no duplicates, sorted (so every device answers with the same list), the LAST `cap` kept
 * when there are more (the newest, for lists whose items sort by time or number).
 */
export function unionSorted<T extends string | number>(a: readonly T[], b: readonly T[], cap: number): T[] {
  const all = [...new Set([...a, ...b])].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  return all.slice(Math.max(0, all.length - cap));
}

/**
 * The union of two lists of ids that have no order (notification and gift ids): keeps the order of the first list and adds what only the second has.
 * Over the cap the result is made canonical (sorted, the last `cap` kept), so devices that overflow at different moments still end with the same set.
 */
export function unionIds(a: readonly string[], b: readonly string[], cap: number): string[] {
  const merged = [...new Set([...a, ...b])];
  return merged.length <= cap ? merged : unionSorted(merged, [], cap);
}

export const sameSet = <T extends string | number>(a: readonly T[] | undefined, b: readonly T[] | undefined): boolean => {
  if (!a || !b) return false;
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((v) => y.has(v));
};

const maxNullable = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.max(a, b));

/** The Google Drive offers: each field the larger one (a count and times only grow). */
export function mergeDriveOffer(a: Value<'driveOffer'>, b: Value<'driveOffer'>): Value<'driveOffer'> {
  return {
    dismissals: Math.max(a.dismissals, b.dismissals),
    lastDismissedAt: maxNullable(a.lastDismissedAt, b.lastDismissedAt),
    welcomeAt: maxNullable(a.welcomeAt, b.welcomeAt),
    mirrorAt: maxNullable(a.mirrorAt, b.mirrorAt),
  };
}

/** The gifts already shown: the union of the ids and the later time. */
export function mergeGifts(a: Value<'giftsSeen'>, b: Value<'giftsSeen'>): Value<'giftsSeen'> {
  return { ids: unionIds(a.ids, b.ids, PREF_FLAG_LIST_MAX), at: Math.max(a.at, b.at) };
}
const sameGifts = (a: Value<'giftsSeen'> | undefined, b: Value<'giftsSeen'> | undefined): boolean => !!a && !!b && a.at === b.at && sameSet(a.ids, b.ids);

/** How high a level word is: its place in the natural order of the levels (an unknown word is below them all). */
const levelRank = (id: string): number => LEVEL_IDS.indexOf(id as (typeof LEVEL_IDS)[number]);
/** The higher of two levels; two unknown words: the later in the alphabet (any fixed choice keeps every device in step). */
export function higherLevel(a: string, b: string): string {
  const ra = levelRank(a);
  const rb = levelRank(b);
  if (ra !== rb) return ra > rb ? a : b;
  return laterText(a, b);
}

/** The newest `PREF_TEAM_SEEN_MAX` entries (a tie goes by id), written in id order so equal maps are equal text. */
export function capTeamSeen(map: Readonly<Record<string, number>>): Record<string, number> {
  const newest = Object.entries(map)
    .sort(([ia, ta], [ib, tb]) => tb - ta || (ia < ib ? -1 : ia > ib ? 1 : 0))
    .slice(0, PREF_TEAM_SEEN_MAX);
  return Object.fromEntries(newest.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
/** The shared-case "last looked" moments: per case the later one; only the newest cases are kept (see {@link capTeamSeen}). */
export function mergeTeamSeen(a: Value<'teamSeen'>, b: Value<'teamSeen'>): Value<'teamSeen'> {
  const best: Record<string, number> = {};
  for (const src of [a, b]) for (const [id, at] of Object.entries(src)) if (!Object.hasOwn(best, id) || best[id]! < at) best[id] = at;
  return capTeamSeen(best);
}

/** The rule of every memory that merges. A key that is not here (`almostSeen`) is plain last-write-wins. */
export const FLAG_RULES: { [K in PrefKey]?: FlagRule<K> } = {
  seenStoryVersion: { merge: maxNumber, same: sameValue },
  seenTeamScenes: { merge: maxNumber, same: sameValue },
  watchedParts: { merge: (a, b) => unionSorted(a, b, PREF_WATCHED_PARTS_MAX), same: sameSet },
  guidesSeen: { merge: (a, b) => unionSorted(a, b, PREF_GUIDES_SEEN_MAX), same: sameSet },
  checklistDismissed: { merge: anyTrue, same: sameValue },
  summarySeen: { merge: (a, b) => unionSorted(a, b, PREF_SUMMARY_SEEN_MAX), same: sameSet },
  pushCardDismissedAt: { merge: maxNumber, same: sameValue },
  driveOffer: { merge: mergeDriveOffer, same: sameJson },
  driveProtectDismissedAt: { merge: maxNumber, same: sameValue },
  giftsSeen: { merge: mergeGifts, same: sameGifts },
  medalSeen: { merge: maxNumber, same: sameValue },
  shareMedalSeen: { merge: maxNumber, same: sameValue },
  levelSeen: { merge: higherLevel, same: sameValue },
  inviteNudgeDay: { merge: laterText, same: sameValue },
  exportInviteHiddenUntil: { merge: maxNumber, same: sameValue },
  fifthExportCardAt: { merge: maxNumber, same: sameValue },
  guestCardDismissed: { merge: anyTrue, same: sameValue },
  sampleCardDismissed: { merge: anyTrue, same: sameValue },
  portfolioMomentSeen: { merge: anyTrue, same: sameValue },
  billingNotified: { merge: (a, b) => unionIds(a, b, PREF_FLAG_LIST_MAX), same: sameSet },
  teamSeen: { merge: mergeTeamSeen, same: sameJson },
};

/** The rule of a key, typed loosely for the code that handles all keys alike. */
export function flagRule(key: PrefKey): FlagRule<PrefKey> | undefined {
  return FLAG_RULES[key] as FlagRule<PrefKey> | undefined;
}

/** Every memory of this kind, merging or not: they are kept in the device's key/value table (not in the settings), see `flags.ts`. */
export const FLAG_PREF_KEYS = [
  'seenStoryVersion',
  'seenTeamScenes',
  'watchedParts',
  'guidesSeen',
  'checklistDismissed',
  'summarySeen',
  'pushCardDismissedAt',
  'driveOffer',
  'driveProtectDismissedAt',
  'giftsSeen',
  'medalSeen',
  'shareMedalSeen',
  'levelSeen',
  'almostSeen',
  'inviteNudgeDay',
  'exportInviteHiddenUntil',
  'fifthExportCardAt',
  'guestCardDismissed',
  'sampleCardDismissed',
  'portfolioMomentSeen',
  'billingNotified',
  'teamSeen',
] as const satisfies readonly PrefKey[];
export type FlagPrefKey = (typeof FLAG_PREF_KEYS)[number];
export const isFlagPrefKey = (k: string): k is FlagPrefKey => (FLAG_PREF_KEYS as readonly string[]).includes(k);

/** Where each memory lives in the device's key/value table (the keys the screens already read and write). `teamSeen` is one row per case: see {@link TEAM_SEEN_PREFIX}. */
export const FLAG_KV_KEY: Readonly<Record<Exclude<FlagPrefKey, 'teamSeen'>, string>> = {
  seenStoryVersion: 'howItWorks.seenStoryVersion',
  seenTeamScenes: 'howItWorks.seenTeamScenes',
  watchedParts: 'howItWorks.watchedParts',
  guidesSeen: 'guide.seen',
  checklistDismissed: 'engage.checklist.dismissed',
  summarySeen: 'engage.summary.seen',
  pushCardDismissedAt: 'push.card.dismissed',
  driveOffer: 'drive.offer',
  driveProtectDismissedAt: 'drive.protectDismissedAt',
  giftsSeen: 'hero.giftsSeen',
  medalSeen: 'hero.medalSeen',
  shareMedalSeen: 'hero.shareMedalSeen',
  levelSeen: 'hero.levelSeen',
  almostSeen: 'hero.almostSeen',
  inviteNudgeDay: 'hero.inviteNudge',
  exportInviteHiddenUntil: 'hero.exportInviteHiddenUntil',
  fifthExportCardAt: 'hero.fifthExportCardAt',
  guestCardDismissed: 'team.guestCard.dismissed',
  sampleCardDismissed: 'sample.card.dismissed',
  portfolioMomentSeen: 'portfolio.momentSeen',
  billingNotified: 'billing.notified',
};
/** The shared-case "last looked" rows: `team.seen.<teamCaseId>` (see `features/team/seen.ts`). */
export const TEAM_SEEN_PREFIX = 'team.seen.';

/** The memory a stored row belongs to, or undefined (also: any `team.seen.<id>` row is `teamSeen`). */
export function flagOfKvKey(kvKey: string): FlagPrefKey | undefined {
  if (kvKey.startsWith(TEAM_SEEN_PREFIX)) return 'teamSeen';
  for (const [pref, key] of Object.entries(FLAG_KV_KEY)) if (key === kvKey) return pref as FlagPrefKey;
  return undefined;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * What a stored row says, as the value of its preference, or undefined for "nothing worth sending" (absent, unreadable, or the empty state:
 * `false`, `0`, an empty list). Tolerant on purpose: a value written by an older version, or a boolean where a time is expected, is read as far
 * as it can be and never throws. The result always fits its preference's schema.
 */
export function flagFromStored<K extends FlagPrefKey>(key: K, raw: unknown): Prefs[K] | undefined {
  let v: unknown;
  switch (key) {
    case 'seenStoryVersion':
    case 'seenTeamScenes':
    case 'medalSeen':
    case 'shareMedalSeen':
    case 'pushCardDismissedAt':
    case 'driveProtectDismissedAt':
    case 'exportInviteHiddenUntil':
    case 'fifthExportCardAt':
      v = isNum(raw) && raw > 0 ? Math.floor(raw) : undefined;
      break;
    case 'watchedParts':
      v = Array.isArray(raw) ? unionSorted((raw as unknown[]).filter((p): p is number => Number.isInteger(p) && (p as number) >= 1 && (p as number) <= 9), [], PREF_WATCHED_PARTS_MAX) : undefined;
      if (Array.isArray(v) && v.length === 0) v = undefined;
      break;
    case 'guidesSeen': {
      const ids = Array.isArray(raw) ? (raw as unknown[]).filter((m): m is string => typeof m === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(m)) : [];
      v = ids.length > 0 ? unionSorted(ids, [], PREF_GUIDES_SEEN_MAX) : undefined;
      break;
    }
    case 'checklistDismissed':
    case 'guestCardDismissed':
    case 'sampleCardDismissed':
    case 'portfolioMomentSeen':
      v = raw === true ? true : undefined;
      break;
    case 'summarySeen': {
      const list = Array.isArray(raw) ? unionSorted((raw as unknown[]).filter((m): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m)), [], PREF_SUMMARY_SEEN_MAX) : [];
      v = list.length > 0 ? list : undefined;
      break;
    }
    case 'billingNotified': {
      const ids = Array.isArray(raw) ? (raw as unknown[]).filter((m): m is string => typeof m === 'string' && /^[A-Za-z0-9_.:~-]{1,64}$/.test(m)) : [];
      v = ids.length > 0 ? unionIds(ids, [], PREF_FLAG_LIST_MAX) : undefined;
      break;
    }
    case 'driveOffer': {
      if (!isObj(raw)) break;
      const time = (x: unknown): number | null => (isNum(x) && x >= 0 ? Math.floor(x) : null);
      const offer = { dismissals: Math.min(1000, Math.max(0, Math.floor(isNum(raw.dismissals) ? raw.dismissals : 0))), lastDismissedAt: time(raw.lastDismissedAt), welcomeAt: time(raw.welcomeAt), mirrorAt: time(raw.mirrorAt) };
      v = offer.dismissals === 0 && offer.lastDismissedAt === null && offer.welcomeAt === null && offer.mirrorAt === null ? undefined : offer;
      break;
    }
    case 'giftsSeen': {
      if (!isObj(raw) || !Array.isArray(raw.ids) || !isNum(raw.at)) break;
      const ids = (raw.ids as unknown[]).filter((m): m is string => typeof m === 'string' && /^[A-Za-z0-9_.:~-]{1,64}$/.test(m));
      v = { ids: unionIds(ids, [], PREF_FLAG_LIST_MAX), at: Math.max(0, Math.floor(raw.at)) };
      break;
    }
    case 'levelSeen':
      v = typeof raw === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(raw) ? raw : undefined;
      break;
    case 'almostSeen':
      v = typeof raw === 'string' && raw.length > 0 && raw.length <= 80 ? raw : undefined;
      break;
    case 'inviteNudgeDay':
      v = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : undefined;
      break;
    case 'teamSeen': {
      if (!isObj(raw)) break;
      const map: Record<string, number> = {};
      for (const [id, at] of Object.entries(raw)) if (/^[A-Za-z0-9_-]{1,64}$/.test(id) && isNum(at) && at >= 0) map[id] = Math.floor(at);
      v = Object.keys(map).length > 0 ? capTeamSeen(map) : undefined;
      break;
    }
  }
  if (v === undefined) return undefined;
  const parsed = prefValueSchema(key).safeParse(v);
  return parsed.success ? (parsed.data as Prefs[K]) : undefined;
}

/**
 * The same rules for the stored rows that travel in a backup or the Google Drive library file (the `drive.`, `hero.` and `team.` rows never do): when both
 * copies hold a memory, the stored value to keep is their merge (undefined = nothing to change on this device). Used by `mergeKv`.
 */
export function mergeStoredFlag(kvKey: string, mine: unknown, theirs: unknown): { value: unknown } | undefined {
  const key = flagOfKvKey(kvKey);
  const rule = key ? flagRule(key) : undefined;
  if (!key || !rule || key === 'teamSeen') return undefined;
  const a = flagFromStored(key, mine);
  const b = flagFromStored(key, theirs);
  if (b === undefined) return undefined;
  const merged = a === undefined ? b : rule.merge(a, b);
  return rule.same(merged, a) ? undefined : { value: merged };
}

import { prefValueSchema, type Prefs } from '@casecapture/shared';
import { db, kvGet, kvSet } from '@/storage/db';
import { FLAG_KV_KEY, FLAG_PREF_KEYS, TEAM_SEEN_PREFIX, capTeamSeen, flagFromStored, flagOfKvKey, flagRule, type FlagPrefKey } from './flagRules';

/**
 * The storage half of the synced "seen / dismissed" memories (the rules are in `flagRules.ts`). Each memory stays in the on-device key/value table under
 * the key the screens already use (`howItWorks.seenStoryVersion`, `hero.levelSeen` ...), with the same shape, so every screen that reads or writes it keeps
 * working unchanged; this file only reads them for the sync engine, puts an account value in (merged with what the device holds, so nothing is ever
 * un-seen) and tells the engine when the dentist's own action wrote one.
 */

/** What this device holds for the memory, or undefined when there is nothing worth sending (never set here, unreadable, or the empty state). Never throws. */
export async function readFlag<K extends FlagPrefKey>(key: K): Promise<Prefs[K] | undefined> {
  try {
    if (key === 'teamSeen') {
      const rows = await db.kv.where('key').startsWith(TEAM_SEEN_PREFIX).toArray();
      return flagFromStored(key, Object.fromEntries(rows.map((r) => [r.key.slice(TEAM_SEEN_PREFIX.length), r.value])));
    }
    return flagFromStored(key, await kvGet<unknown>(FLAG_KV_KEY[key as Exclude<FlagPrefKey, 'teamSeen'>], undefined));
  } catch {
    return undefined;
  }
}

/**
 * Put the account's value in. A memory with a merge rule is merged with what the device already holds (so a card dismissed here stays dismissed even if the
 * account's copy is older); `almostSeen` simply takes the value. Writes nothing when nothing would change.
 */
export async function writeFlag<K extends FlagPrefKey>(key: K, value: Prefs[K]): Promise<void> {
  if (!prefValueSchema(key).safeParse(value).success) return;
  const current = await readFlag(key);
  const rule = flagRule(key);
  const next = (current !== undefined && rule ? rule.merge(current as never, value as never) : value) as Prefs[K];
  if (rule ? rule.same(next as never, current as never) : Object.is(next, current)) return;
  if (key === 'teamSeen') {
    const have = (await db.kv.where('key').startsWith(TEAM_SEEN_PREFIX).toArray()).reduce<Record<string, unknown>>((m, r) => ((m[r.key] = r.value), m), {});
    for (const [id, at] of Object.entries(capTeamSeen(next as Prefs['teamSeen']))) {
      const row = `${TEAM_SEEN_PREFIX}${id}`;
      if (!(typeof have[row] === 'number' && (have[row] as number) >= at)) await kvSet(row, at);
    }
    return;
  }
  await kvSet(FLAG_KV_KEY[key as Exclude<FlagPrefKey, 'teamSeen'>], next);
}

/** Every memory this device holds, for the first look at the account. */
export async function readAllFlags(): Promise<Partial<Prefs>> {
  const out: Record<string, unknown> = {};
  for (const key of FLAG_PREF_KEYS) {
    const v = await readFlag(key);
    if (v !== undefined) out[key] = v;
  }
  return out as Partial<Prefs>;
}

interface KvHook {
  (primKey: unknown, obj: { key?: unknown } | undefined): void;
}

/**
 * Be told when anything writes one of the memories' rows in this tab's database (any screen, through `kvSet` or a direct `put`): `onWrite(key)` runs a
 * moment later, after the write has finished. The sync engine decides whether the write was its own (an account value being put in) and ignores those.
 * Returns the function that stops listening. Never throws (a database that is not open means there is nothing to watch).
 */
export function watchFlagWrites(onWrite: (key: FlagPrefKey) => void): () => void {
  let table: typeof db.kv;
  try {
    table = db.kv;
  } catch {
    return () => undefined;
  }
  const seen = (primKey: unknown, obj: { key?: unknown } | undefined): void => {
    const row = typeof primKey === 'string' ? primKey : typeof obj?.key === 'string' ? obj.key : undefined;
    const flag = row ? flagOfKvKey(row) : undefined;
    if (flag) onWrite(flag);
  };
  const onCreate: KvHook = (primKey, obj) => seen(primKey, obj);
  const onUpdate = (_mods: unknown, primKey: unknown, obj: { key?: unknown } | undefined) => seen(primKey, obj);
  try {
    table.hook('creating', onCreate as never);
    table.hook('updating', onUpdate as never);
  } catch {
    return () => undefined;
  }
  return () => {
    try {
      table.hook('creating').unsubscribe(onCreate as never);
      table.hook('updating').unsubscribe(onUpdate as never);
    } catch {
      /* the database is gone */
    }
  };
}

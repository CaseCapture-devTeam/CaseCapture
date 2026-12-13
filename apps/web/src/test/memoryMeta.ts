import type { DeviceAccount, MetaStore } from '@/storage/metaDb';

/** In-memory stand-in for the device-wide account store, for tests. */
export function memoryMeta(seed: { account?: DeviceAccount; current?: string | null } = {}): MetaStore & {
  accounts: Map<string, DeviceAccount>;
  kv: Map<string, unknown>;
  current: () => string | null;
} {
  const accounts = new Map<string, DeviceAccount>();
  const kv = new Map<string, unknown>();
  let current: string | null = seed.current ?? null;
  if (seed.account) {
    accounts.set(seed.account.userId, seed.account);
    current ??= seed.account.userId;
  }
  return {
    accounts,
    kv,
    current: () => current,
    getCurrentUserId: async () => current,
    setCurrentUserId: async (id) => {
      current = id;
    },
    getAccount: async (id) => accounts.get(id),
    putAccount: async (a) => {
      accounts.set(a.userId, a);
    },
    deleteAccount: async (id) => {
      accounts.delete(id);
    },
    lastAccount: async () =>
      [...accounts.values()].filter((a) => a.rememberMe !== false).sort((a, b) => b.lastSignedInAt - a.lastSignedInAt)[0],
    kvGet: async <T>(key: string) => kv.get(key) as T | undefined,
    kvSet: async (key, value) => {
      kv.set(key, value);
    },
  };
}

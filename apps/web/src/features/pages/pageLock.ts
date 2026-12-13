/**
 * One upload at a time for one page, across every tab of this browser (the Web Locks API) and, where the browser has none, inside this tab. The manual "Update the page" and the
 * automatic update both go through here, so a page is never sent twice at the same moment. The key is the kind of page and the case ("patient:<caseId>", "share:<shareId>").
 */

const chains = new Map<string, Promise<unknown>>();
const held = new Set<string>();

const locks = (): LockManager | undefined => {
  const l = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { locks?: LockManager }).locks;
  return l && typeof l.request === 'function' ? l : undefined;
};

/** Run `run` when nobody else is sending this page: it waits its turn (a manual update waits for an automatic one that is already on its way). */
export async function withPageLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const l = locks();
  if (l) {
    return (await l.request(`cc-page:${key}`, async () => {
      held.add(key);
      try {
        return await run();
      } finally {
        held.delete(key);
      }
    })) as T;
  }
  const before = chains.get(key) ?? Promise.resolve();
  const mine = before.then(
    () => runHeld(key, run),
    () => runHeld(key, run),
  );
  chains.set(key, mine.catch(() => undefined));
  return mine;
}

async function runHeld<T>(key: string, run: () => Promise<T>): Promise<T> {
  held.add(key);
  try {
    return await run();
  } finally {
    held.delete(key);
  }
}

/** The automatic update never waits: when another tab (or this one) is already sending the page it steps aside (`'busy'`) and looks again later. */
export async function tryPageLock<T>(key: string, run: () => Promise<T>): Promise<T | 'busy'> {
  const l = locks();
  if (l) {
    const out = await l.request(`cc-page:${key}`, { ifAvailable: true }, async (lock) => {
      if (!lock) return 'busy' as const;
      held.add(key);
      try {
        return await run();
      } finally {
        held.delete(key);
      }
    });
    return out as T | 'busy';
  }
  if (held.has(key)) return 'busy';
  return withPageLock(key, run);
}

/** Tests only. */
export function resetPageLocksForTests(): void {
  chains.clear();
  held.clear();
}

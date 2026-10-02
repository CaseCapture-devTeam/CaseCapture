import { ServerError } from './provider';

/** Run `fn` over `items`, at most `limit` at a time; the first failure stops starting new ones and is rethrown. */
export async function mapLimit<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed: { error: unknown } | null = null;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++]!;
      try {
        await fn(item);
      } catch (error) {
        failed ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failed) throw (failed as { error: unknown }).error;
}

/** A refused request that retrying cannot fix (the provider said no to this very case). */
export const isPermanent = (e: unknown): boolean => e instanceof ServerError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;

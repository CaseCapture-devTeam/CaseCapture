/**
 * Case usage for a user, for the licence card's `used.cases` field.
 *
 * There is no quota ledger yet — case creation/export events aren't tracked
 * server-side until the sync branch lands (patient data never reaches the
 * server; only anonymous counts will, later). Until then every licence is
 * issued with used.cases = 0, so limits are effectively unenforced offline.
 */
export function getUsage(_userId: string): Promise<{ cases: number }> {
  return Promise.resolve({ cases: 0 });
}

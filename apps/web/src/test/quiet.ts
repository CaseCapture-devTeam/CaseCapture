/**
 * "Let the work that is in flight finish" for tests that used to sleep a fixed 40 ms and then assert.
 *
 * A fixed sleep is a race: on a busy machine (several test suites at once) the same work takes longer and the check runs too early.
 * This waits the old minimum, then keeps waiting while `signature()` (something that changes whenever the code under test does
 * more: a call count, a status count, the text on screen) is still changing, and returns once it has stood still for one more
 * short look. It never waits less than the old sleep, so a test that asserts that something did NOT happen is no weaker than before.
 */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function quiet(signature: () => string, opts: { min?: number; calm?: number; max?: number } = {}): Promise<void> {
  const { min = 40, calm = 25, max = 4000 } = opts;
  const started = Date.now();
  await sleep(min);
  let seen = signature();
  while (Date.now() - started < max) {
    await sleep(calm);
    const now = signature();
    if (now === seen) return;
    seen = now;
  }
}

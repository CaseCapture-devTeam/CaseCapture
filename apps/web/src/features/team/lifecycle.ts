/**
 * The two doors from the rest of the app into the team engine. They are tiny on purpose: the engine and everything it needs (the crypto, the picture
 * work, the publish) are loaded only when a signed-in dentist is there, so the main bundle carries just this file.
 */

let stopEngine: (() => void) | null = null;
let generation = 0;

/**
 * Start the team engine for the signed-in dentist (app start, account switch). The engine's first look also registers this device's lock with the server
 * (when the owner's team switch is on; see `device.ts`), so a dentist who adds this person by name finds a device to lock the case for.
 */
export function startTeam(userId: string): void {
  const mine = ++generation;
  void import('./lead/engine')
    .then((m) => {
      // Stopped (sign-out) or restarted for somebody else before the chunk arrived: do not start.
      if (mine !== generation) return;
      stopEngine = m.startTeamEngine(userId);
    })
    .catch((e: unknown) => console.warn('Team cases: the engine did not start', e instanceof Error ? e.message : e));
}

/** Stop it (sign-out, account switch). Safe when it never started. */
export function stopTeam(): void {
  generation++;
  stopEngine?.();
  stopEngine = null;
}

/** The pulse says a team case this account leads or belongs to changed: look again (open screens reload, the engine takes a pass). */
export function onTeamPulse(): void {
  void import('./lead/engine').then((m) => m.onTeamPulse()).catch(() => undefined);
  void import('./cache').then((m) => m.nudgeTeam()).catch(() => undefined);
}

/**
 * The two doors from the rest of the app into the team engine. They are tiny on purpose: the engine and everything it needs (the crypto, the picture
 * work, the publish) are loaded only when a signed-in dentist is there, so the main bundle carries just this file.
 */

import type { TeamApi } from './api';

let stopEngine: (() => void) | null = null;
let generation = 0;

/**
 * Start the team engine for the signed-in dentist (app start, account switch). The engine's first look also registers this device's lock with the server
 * (when the owner's team switch is on; see `device.ts`), so a dentist who adds this person by name finds a device to lock the case for.
 */
export function startTeam(userId: string): void {
  const mine = ++generation;
  // The lock goes to the server at once, whether or not the team switch is on and without waiting for the engine's chunk, so a colleague who has never opened a
  // shared case still has a lock when a dentist adds them (see `registerThisDevice`).
  void registerThisDevice();
  void import('./lead/engine')
    .then((m) => {
      // Stopped (sign-out) or restarted for somebody else before the chunk arrived: do not start.
      if (mine !== generation) return;
      stopEngine = m.startTeamEngine(userId);
    })
    .catch((e: unknown) => console.warn('Team cases: the engine did not start', e instanceof Error ? e.message : e));
}

/**
 * Tell the server this device's lock (made now when this device has none). Small and lazy: only the lock code and the team calls are loaded, never the engine.
 * Once per sign-in (the answer is remembered in memory by `registerDevice`; a refusal is retried after a minute, at the next team pulse). Never throws, never
 * blocks the start. When the lock is new, the screens that listed before it existed look again so a box the server already holds for it opens the case.
 */
export async function registerThisDevice(using?: Pick<TeamApi, 'putDevice'>): Promise<void> {
  try {
    const [{ registerDevice, currentDeviceId }, api, { nudgeTeam }] = await Promise.all([import('./device'), using ?? import('./api').then((m) => m.teamApi), import('./cache')]);
    const had = currentDeviceId();
    await registerDevice(api);
    if (!had && currentDeviceId()) nudgeTeam();
  } catch {
    /* tried again at the next start / team pulse */
  }
}

/** Stop it (sign-out, account switch). Safe when it never started. */
export function stopTeam(): void {
  generation++;
  stopEngine?.();
  stopEngine = null;
}

/** The pulse says a team case this account leads or belongs to changed: look again (open screens reload, the engine takes a pass). */
export function onTeamPulse(): void {
  void registerThisDevice();
  void import('./lead/engine').then((m) => m.onTeamPulse()).catch(() => undefined);
  void import('./cache').then((m) => m.nudgeTeam()).catch(() => undefined);
}

import type { MoveStep } from './moveToMain';

/**
 * The real "send what is left" and "save a backup file" of the move away from a test address (see `moveToMain.ts`). Loaded only when the device really has
 * something unsent, so a device with nothing local never pays for it. It reuses the app's own passes (the sign-in, the team queue, the usage and problem
 * reports, the Google Drive pass) and never invents a second way of sending.
 */

const POLL_MS = 400;

/** Waits until `test` says yes, `stop` says so, or the time is up. */
async function until(test: () => boolean, stopped: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (!stopped() && Date.now() < end) {
    if (test()) return true;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return test();
}

/**
 * Sends what this device still holds: team entries, usage numbers, problem reports and (unless `minorOnly`) one Google Drive pass. Stops after `limitMs`
 * whatever is running. Resolves true when everything it tried went through; the caller looks at the device again either way.
 */
export async function sendWhatIsLeft(o: { limitMs: number; minorOnly: boolean; onStep: (s: MoveStep) => void }): Promise<boolean> {
  let cancelled = false;
  let ok = true;
  let userId: string | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;

  const work = async (): Promise<void> => {
    o.onStep({ step: 'account' });
    const { useSession } = await import('@/features/auth/session');
    await useSession.getState().boot();
    const session = useSession.getState();
    if (session.status !== 'signedIn' || !session.user) {
      ok = false;
      return;
    }
    userId = session.user.id;
    if (cancelled) return;

    if (!o.minorOnly) {
      o.onStep({ step: 'team' });
      try {
        const [{ flushOutbox }, { teamApi }] = await Promise.all([import('@/features/team/outbox'), import('@/features/team/api')]);
        const result = await flushOutbox(teamApi);
        if (result.waiting > 0) ok = false;
      } catch {
        ok = false;
      }
      if (cancelled) return;
    }

    o.onStep({ step: 'extras' });
    try {
      const { startSync, flushOutbox: flushUsage } = await import('@/features/sync/engine');
      startSync(userId);
      await flushUsage();
    } catch {
      /* small anonymous numbers: they never stop the move */
    }
    try {
      const { flushIssues } = await import('@/features/issues/reporting');
      await flushIssues({ force: true });
    } catch {
      /* same */
    }
    if (o.minorOnly || cancelled) return;

    o.onStep({ step: 'drive' });
    const [{ startDrive, syncNowDrive }, { useDrive }, { useAppConfig }] = await Promise.all([import('@/features/drive/lifecycle'), import('@/features/drive/store'), import('@/features/appconfig/store')]);
    await useAppConfig.getState().load();
    startDrive(userId);
    const ready = await until(() => useDrive.getState().ready, () => cancelled, 15_000);
    const status = useDrive.getState().status;
    if (!ready || cancelled || status === 'off' || status === 'disconnected' || status === 'error_auth') {
      ok = false;
      return;
    }
    poll = setInterval(() => {
      const p = useDrive.getState().progress;
      o.onStep(p ? { step: 'drive', done: p.done, total: p.total } : { step: 'drive' });
    }, 700);
    const result = await syncNowDrive();
    if (!result || result.kind === 'error') ok = false;
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      cancelled = true;
      ok = false;
      resolve();
    }, o.limitMs);
  });
  try {
    await Promise.race([
      work().catch(() => {
        ok = false;
      }),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
    cancelled = true;
    if (poll) clearInterval(poll);
    // Whatever is still running is told to stop; the files already in Drive stay there.
    try {
      const [{ stopDrive }, { stopSync }] = await Promise.all([import('@/features/drive/lifecycle'), import('@/features/sync/engine')]);
      stopDrive();
      stopSync();
    } catch {
      /* nothing was started */
    }
  }
  return ok;
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** One `.ccbackup` file for each named database (the same file as Settings makes). Resolves true when every file was made. */
export async function saveBackupFiles(names: string[]): Promise<boolean> {
  const [{ openNamedDb }, { exportBackup, backupFileName }] = await Promise.all([import('@/storage/db'), import('@/storage/backup')]);
  let all = true;
  let n = 0;
  for (const name of names) {
    try {
      await openNamedDb(name);
      const blob = await exportBackup();
      n += 1;
      const file = backupFileName();
      download(blob, names.length > 1 ? file.replace(/\.ccbackup$/, `-${n}.ccbackup`) : file);
    } catch {
      all = false;
    }
  }
  return all;
}

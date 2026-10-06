import { useEffect, useRef } from 'react';
import { useSession } from '@/features/auth/session';
import { useDriveAvailable } from '@/features/drive/available';
import { useAccountUsesDrive } from '@/features/drive/account';
import { useDrive } from '@/features/drive/store';
import { usePulse } from '@/features/pulse/store';
import { ANSWER_GRACE_MS, restoreIsActive, welcomeBackState, welcomeBackWaiting, type WelcomeBackInput, type WelcomeBackState } from './welcomeBack';
import { useAnswerGrace } from '@/features/pulse/useAnswerGrace';

/** The last restore that was seen running began on an empty device. Kept outside the screen so leaving Home and coming back mid-restore still knows. */
let restoreFromEmptyNote = false;

/** For tests only. */
export function resetWelcomeBackForTests(): void {
  restoreFromEmptyNote = false;
}

export interface WelcomeBack {
  state: WelcomeBackState;
  /** Show the quiet skeleton block (neither the first-case card nor the welcome-back card). */
  waiting: boolean;
  input: WelcomeBackInput;
}

/** Everything Home needs to decide what to say on a device with no cases (see `welcomeBackState`). `localCount` is null while the list loads. */
export function useWelcomeBack(localCount: number | null): WelcomeBack {
  const casesElsewhere = usePulse((s) => s.casesElsewhere);
  const online = useSession((s) => s.online);
  const accountUsesDrive = useAccountUsesDrive();
  const driveAvailable = useDriveAvailable();
  const driveReady = useDrive((s) => s.ready);
  const driveStatus = useDrive((s) => s.status);
  const restore = useDrive((s) => s.restore);
  const restoreOffer = useDrive((s) => s.restoreOffer);
  const restoreWanted = useDrive((s) => s.restoreWanted);
  // Once the server has answered there is nothing left to wait for.
  const graceOver = useAnswerGrace(ANSWER_GRACE_MS, casesElsewhere !== null || !online);

  const active = restoreIsActive({ driveAvailable, driveStatus, restore, restoreWanted, restoreOffer, localCount });
  // Remember (until the restore ends) that it began while this device had no cases.
  const startedEmpty = useRef(restoreFromEmptyNote);
  if (!active) {
    startedEmpty.current = false;
    restoreFromEmptyNote = false;
  } else if (localCount === 0) {
    startedEmpty.current = true;
    restoreFromEmptyNote = true;
  }
  useEffect(() => {
    if (!active) restoreFromEmptyNote = false;
  }, [active]);

  const input: WelcomeBackInput = {
    localCount,
    casesElsewhere,
    accountUsesDrive,
    driveAvailable,
    driveReady,
    driveStatus,
    restore,
    restoreOffer,
    restoreWanted,
    restoreFromEmpty: startedEmpty.current,
    online,
  };
  return { state: welcomeBackState(input), waiting: welcomeBackWaiting({ ...input, graceOver }), input };
}

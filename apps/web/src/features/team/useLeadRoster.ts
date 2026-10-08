import { useEffect, useState } from 'react';
import type { CaseTeam } from '@/domain/types';
import type { CreditMember } from './credit';
import { leadRoster } from './creditRoster';
import { useTeamNudge } from './cache';

/**
 * The people of the shared case this device leads, for the export screen's slide list and preview ("Treatment team"). Read from the device's own cache (no
 * network); null while it loads, for a case that is not shared, and when the device has no roster. It reloads when the team engine reports a change.
 */
export function useLeadRoster(team: CaseTeam | undefined): CreditMember[] | null {
  const nudge = useTeamNudge((s) => s.n);
  const [roster, setRoster] = useState<CreditMember[] | null>(null);
  const id = team?.id;
  const key = team?.key;
  useEffect(() => {
    if (!id || !key) {
      setRoster(null);
      return;
    }
    let live = true;
    void leadRoster({ team: { id, key } as CaseTeam }).then((r) => live && setRoster(r));
    return () => {
      live = false;
    };
  }, [id, key, nudge]);
  return roster;
}

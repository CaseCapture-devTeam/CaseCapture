import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { CaseCharge } from '@/domain/types';
import { useSession } from '@/features/auth/session';
import { planForCase, type ExportPlan } from '@/features/sync/charge';
import { pendingChargeCount } from '@/features/sync/exportPlan';
import { countRuleOf } from '@/features/sync/gate';
import { db } from '@/storage/db';

/**
 * What exporting a SHARED case will cost the colleague, live, for the line above the Export button: the same plan `exportSharedCase` makes (their own
 * remembered charge for this case, the photo-reuse guard off). The export itself decides again, online; this is only the forecast.
 */
export function useSharedExportPlan(teamCaseId: string): ExportPlan {
  const claims = useSession((s) => s.licence);
  const rule = countRuleOf(claims);
  const pending = useLiveQuery(() => pendingChargeCount(), [], 0);
  const charge = useLiveQuery(async () => ((await db.teamCases.get(teamCaseId))?.exportCharge as CaseCharge | undefined) ?? null, [teamCaseId], null);
  return useMemo(
    () => planForCase({ charge, countedAt: charge ? charge.chargedAt : null }, { claims, countRule: rule, pendingLocal: pending, now: Date.now(), currentHashes: null }),
    [claims, rule, pending, charge],
  );
}

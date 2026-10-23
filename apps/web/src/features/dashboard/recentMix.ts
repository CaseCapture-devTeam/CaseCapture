import type { CaseRecord } from '@/domain/types';
import { editedOf } from '@/domain/edited';
import type { SharedCaseSummary } from '@/features/team/store';

/** One card of Home's "Recent" grid: the dentist's own case, or a case a colleague shared with them. */
export type RecentItem = { kind: 'own'; c: CaseRecord } | { kind: 'shared'; s: SharedCaseSummary };

/** The shared cases that belong on Home: the ones the dentist was invited to and can open here (a case they lead is already one of their own; a locked one has nothing to show yet). */
export function homeShared(list: readonly SharedCaseSummary[]): SharedCaseSummary[] {
  return list.filter((s) => s.role !== 'lead' && !s.locked);
}

/** Own and shared cases in one list, the most recently active first (the dentist's own case by its last change, a shared one by its last activity), cut to `limit`. On a tie the dentist's own case comes first. */
export function mergeRecent(own: readonly CaseRecord[], shared: readonly SharedCaseSummary[], limit: number): RecentItem[] {
  const items: { item: RecentItem; at: number }[] = [
    ...own.map((c) => ({ item: { kind: 'own', c } as RecentItem, at: editedOf(c) })),
    ...shared.map((s) => ({ item: { kind: 'shared', s } as RecentItem, at: s.lastActivity ?? 0 })),
  ];
  // Array.sort is stable: equal moments keep the order above (own cases first, each list in the order it came).
  return items.sort((a, b) => b.at - a.at).slice(0, limit).map((x) => x.item);
}

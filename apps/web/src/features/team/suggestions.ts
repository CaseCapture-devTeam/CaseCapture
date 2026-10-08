import type { TeamSuggestionDto } from '@casecapture/shared';
import { db } from '@/storage/db';

/**
 * Colleague suggestions on this device. The server tells a member only "a suggestion of yours is waiting / approved / declined" (an id and a state); WHO was
 * suggested is remembered here, on the device that made the suggestion, so the member can read their own list. The key starts with `team.`, so it stays on the
 * device and out of every backup. A suggestion made on another device simply has no name here and reads as "a colleague you suggested".
 */

const KEY = (teamCaseId: string) => `team.suggested.${teamCaseId}`;
const KEEP = 30;
const LABEL_MAX = 120;

export async function suggestedLabels(teamCaseId: string): Promise<Record<string, string>> {
  try {
    const raw = (await db.kv.get(KEY(teamCaseId)))?.value;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}

export async function rememberSuggested(teamCaseId: string, suggestionId: string, label: string): Promise<void> {
  try {
    const all = { ...(await suggestedLabels(teamCaseId)), [suggestionId]: label.trim().slice(0, LABEL_MAX) };
    const ids = Object.keys(all);
    for (const old of ids.slice(0, Math.max(0, ids.length - KEEP))) delete all[old];
    await db.kv.put({ key: KEY(teamCaseId), value: all });
  } catch {
    /* no storage: the list simply has no names */
  }
}

/** Who a suggestion is about, for a line of words: the dentist's name, or the e-mail address. */
export const targetLabel = (s: Pick<TeamSuggestionDto, 'target'>): string => ('email' in s.target ? s.target.email : s.target.name);

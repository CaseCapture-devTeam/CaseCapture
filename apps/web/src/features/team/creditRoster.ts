import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { getCaseRow } from './cache';
import type { CreditMember } from './credit';
import { importTeamKey } from './keys';
import { rosterView } from './pull';

/**
 * The people of a shared case, read from the roster this device already keeps (`teamCases`, filled by the team engine whenever the case was opened or
 * synced). NO network call: an export never waits for a server. When the roster is not there (the case was never synced on this device, the key is
 * damaged, anything unexpected) the answer is `null`, which means "no credit": an export is never blocked or failed because of it.
 */

/** A specialty id in the directory's words, or undefined for an id the directory does not know (the General fallback must not be passed off as theirs). */
function specialtyWords(id: string): CreditMember['specialty'] {
  const sp = getSpecialty(id);
  return sp.id === id && sp.name ? { en: sp.name, ...(sp.nameAr ? { ar: sp.nameAr } : {}) } : undefined;
}

/** The lead and the people on the case now, from a roster as the server listed it, opened with the case key. */
export async function membersFromRoster(roster: unknown, key: CryptoKey): Promise<CreditMember[] | null> {
  if (!Array.isArray(roster)) return null;
  try {
    const view = await rosterView(roster as Parameters<typeof rosterView>[0], [], key);
    return [view.lead, ...view.current].map(({ name, role, specialty, stageIds }): CreditMember => {
      const label = specialty ? specialtyWords(specialty) : undefined;
      return { name, role, ...(label ? { specialty: label } : {}), ...(stageIds ? { stageIds } : {}) };
    });
  } catch {
    return null;
  }
}

/** The roster of a case this device leads (`c.team` is set), or null for a case that is not shared, or when this device has no copy of the roster. */
export async function leadRoster(c: Pick<CaseRecord, 'team'>): Promise<CreditMember[] | null> {
  if (!c.team) return null;
  try {
    const row = await getCaseRow(c.team.id);
    if (!row) return null;
    return await membersFromRoster(row.roster, await importTeamKey(c.team.key));
  } catch {
    return null;
  }
}

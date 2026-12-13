import { getSpecialty } from '@/app/stores';
import { deriveJourney } from '@/features/cases/journey';
import { teamApi, type TeamApi } from '../api';
import { getCaseRow } from '../cache';
import { importTeamKey } from '../keys';
import { rosterView, type StampedRow } from '../pull';
import { announceTurn, turnRecipients } from '../turn';
import { currentCase } from './commit';

/**
 * "It is your turn" for the LEAD's own tick. The lead ticks steps in the real case (the editor's journey), not through the team page, so the page's write layer
 * never sees it; the editor calls this after a tap that finished a stage of a case that has a team. The memory in `announceTurn` (one announcement per finished
 * stage and case on this device) makes it safe to call again: an undo and a redo, a re-publish or another tap on the same stage tells nobody twice.
 *
 * Never throws and never shows anything: offline, a case that is not shared any more, a roster that cannot be read, a refusal from the server all end quietly.
 */
export async function notifyLeadStageDone(caseId: string, stageId: string, deps: { api?: TeamApi } = {}): Promise<boolean> {
  try {
    const api = deps.api ?? teamApi;
    const c = await currentCase(caseId);
    if (!c?.team) return false;
    const key = await importTeamKey(c.team.key);
    // The team as this device last knew it (the engine keeps it); a device that never loaded the case asks the server once.
    const row = await getCaseRow(c.team.id);
    const roster = Array.isArray(row?.roster) ? (row!.roster as Parameters<typeof rosterView>[0]) : (await api.open(c.team.id, Number.MAX_SAFE_INTEGER)).members;
    const rows = Array.isArray(row?.entries) ? (row!.entries as StampedRow[]) : [];
    const team = await rosterView(roster, rows, key);
    const stages = deriveJourney(c, getSpecialty(c.specialty)).stages;
    const recipients = turnRecipients({ journey: { stages }, members: [team.lead, ...team.current] }, stageId, team.lead.userId);
    const tell = { turn: (id: string, ids: string[]) => api.turn(id, ids).then(() => true, () => false) };
    return await announceTurn(tell, c.team.id, stageId, recipients);
  } catch {
    return false;
  }
}

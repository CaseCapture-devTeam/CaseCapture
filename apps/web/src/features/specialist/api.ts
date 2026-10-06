import { DENTIST_SEARCH_LIMIT, DENTIST_SEARCH_MIN, STAGE_NOTICE_TITLE_MAX, dentistMatchSchema, stageNoticeResponseSchema, type DentistMatch } from '@casecapture/shared';
import { authedCall } from '@/features/auth/api';

/**
 * The colleague search of the Specialist field (`GET /v1/dentists/search?q=`). Only the few letters being typed go up (never a case, a patient or
 * a note) and only `{ id, name, specialty, governorate }` of colleagues who can be found comes back. Anything in the answer that does not look
 * like that is dropped, never shown. Network or server trouble throws (the field then stays plain text).
 */
export async function searchDentists(text: string): Promise<DentistMatch[]> {
  const q = text.trim();
  if (q.length < DENTIST_SEARCH_MIN) return [];
  const raw = await authedCall<{ dentists?: unknown }>('GET', `/dentists/search?q=${encodeURIComponent(q)}`);
  const list = Array.isArray(raw?.dentists) ? raw.dentists : [];
  const out: DentistMatch[] = [];
  for (const item of list) {
    const parsed = dentistMatchSchema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
  }
  return out.slice(0, DENTIST_SEARCH_LIMIT);
}

/**
 * "Notify" for a picked colleague (`POST /v1/dentists/:id/stage-notice`). The ONLY thing sent is the stage's title (clinical vocabulary): no patient,
 * no case id, no note. Resolves `true` when the colleague was just notified and `false` when they already had been today (nothing new was sent);
 * either way the button may read "Notified". Throws the API's error otherwise (404 colleague not found, 429 limit, network trouble).
 */
export async function sendStageNotice(userId: string, stageTitle: string): Promise<boolean> {
  const title = stageTitle.trim().slice(0, STAGE_NOTICE_TITLE_MAX);
  const raw = await authedCall<unknown>('POST', `/dentists/${encodeURIComponent(userId)}/stage-notice`, { stageTitle: title });
  const parsed = stageNoticeResponseSchema.safeParse(raw);
  return parsed.success ? parsed.data.sent : true;
}

import { PATIENT_ENGINE_ERROR, PATIENT_NOTIFY_ERROR, type PatientPageInsightsDto, type PatientReviewSummaryDto, type PatientAnswersHandledBody, type PatientAnswersResponse, type PatientNotifyBody, type PatientNotifyKind, type PatientNotifyResponse } from '@casecapture/shared';
import { authedCall, isApiError } from '@/features/auth/api';
import { PatientEngineLockedError } from './engine';

/**
 * The dentist's side of the patient page that brings patients back (`/v1/patient-answers`, `/v1/patient-pages/:id/notify`). Only locked answers come down: opening them happens on the device
 * (`answers.ts`). Nothing here carries a name, a case id or a key.
 */

/** The page was told "News about your treatment" less than a week ago (429 `notify_too_soon`). */
export class NotifyTooSoonError extends Error {
  readonly code = PATIENT_NOTIFY_ERROR.tooSoon;
  constructor() {
    super(PATIENT_NOTIFY_ERROR.tooSoon);
    this.name = 'NotifyTooSoonError';
  }
}

/** The dentist's stored answers (newest first, at most 200). Failures (offline, signed out) throw the usual `ApiError`. */
export const fetchAnswers = (): Promise<PatientAnswersResponse> => authedCall<PatientAnswersResponse>('GET', '/patient-answers');

/** Mark answers handled (or not). Idempotent; only the owner's rows change. At most 100 ids per call: longer lists go in several calls. */
export async function markAnswersHandled(ids: readonly string[], handled: boolean): Promise<void> {
  for (let i = 0; i < ids.length; i += 100) {
    const body: PatientAnswersHandledBody = { ids: ids.slice(i, i + 100), handled };
    await authedCall<unknown>('POST', '/patient-answers/handled', body);
  }
}

/**
 * Tell a page's phones "News about your treatment". `sent` = how many phones were buzzed (0 when nobody turned notifications on). The 429 (`error.code` = `notify_too_soon`, `retryAt` next to `error`)
 * comes as a {@link NotifyTooSoonError}. `kind` is only a hint for the server's allowance (aftercare check-ins may go out up to 3 times in a week); it says nothing about the patient.
 */
export async function notifyPage(pageId: string, kind: PatientNotifyKind = 'reminder'): Promise<PatientNotifyResponse> {
  try {
    const body: PatientNotifyBody = { kind };
    const res = await authedCall<PatientNotifyResponse | undefined>('POST', `/patient-pages/${encodeURIComponent(pageId)}/notify`, body);
    return { sent: typeof res?.sent === 'number' ? res.sent : 0 };
  } catch (e) {
    if (isApiError(e) && e.code === PATIENT_NOTIFY_ERROR.tooSoon) throw new NotifyTooSoonError();
    if (isApiError(e) && e.code === PATIENT_ENGINE_ERROR.locked) throw new PatientEngineLockedError();
    throw e;
  }
}

/** The numbers of one patient page (basics for everyone, Pro details): `GET /v1/patient-pages/:id/insights`. */
export const fetchPageInsights = (pageId: string): Promise<PatientPageInsightsDto> => authedCall<PatientPageInsightsDto>('GET', `/patient-pages/${pageId}/insights`);

/** Review invitations opened across all pages since `since` (ms): `GET /v1/patient-pages/insights/summary`. */
export const fetchReviewSummary = (since: number): Promise<PatientReviewSummaryDto> => authedCall<PatientReviewSummaryDto>('GET', `/patient-pages/insights/summary?since=${Math.max(0, Math.floor(since))}`);

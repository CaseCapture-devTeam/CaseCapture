import {
  type PortfolioCaseBody,
  type PortfolioCaseDto,
  type PortfolioCasePatch,
  type PortfolioFeedbackBody,
  type PortfolioHandleCheckResponse,
  type PortfolioMineResponse,
  type PortfolioPageBody,
  type PortfolioPageDto,
} from '@casecapture/shared';
import { authedCall, authedForm, isApiError } from '@/features/auth/api';

/**
 * The portfolio calls of the server (`/v1/portfolio`, `/v1/public/portfolio/:handle`). What goes up is built from an allow-list on this device (see build.ts): a title, a
 * month, plain-words lines and the chosen pictures, never anything about the patient. Pictures are plain files here on purpose: the page is public.
 */

export const getMine = (): Promise<PortfolioMineResponse> => authedCall<PortfolioMineResponse>('GET', '/portfolio');

export const checkHandle = (handle: string): Promise<PortfolioHandleCheckResponse> => authedCall<PortfolioHandleCheckResponse>('GET', `/portfolio/handle/${encodeURIComponent(handle)}`);

export async function savePage(body: PortfolioPageBody): Promise<PortfolioPageDto> {
  return (await authedCall<{ page: PortfolioPageDto }>('PUT', '/portfolio', body)).page;
}

/** "Show my patient rating": the switch, the overall rating this device worked out and the comments patients allowed (`PUT /portfolio/feedback`). */
export async function saveFeedback(body: PortfolioFeedbackBody): Promise<PortfolioPageDto> {
  return (await authedCall<{ page: PortfolioPageDto }>('PUT', '/portfolio/feedback', body)).page;
}

export const deletePage = (): Promise<{ ok: true }> => authedCall<{ ok: true }>('DELETE', '/portfolio');

/** One case: the JSON (with the consent) and its pictures, in the order the JSON names them. */
export async function addCase(body: PortfolioCaseBody, pictures: readonly Blob[]): Promise<PortfolioCaseDto> {
  const form = new FormData();
  form.set('meta', JSON.stringify(body));
  pictures.forEach((blob, i) => form.set(`p${i}`, blob, `p${i}`));
  return (await authedForm<{ case: PortfolioCaseDto }>('POST', '/portfolio/cases', form)).case;
}

export async function patchCase(id: string, patch: PortfolioCasePatch): Promise<PortfolioMineResponse> {
  return authedCall<PortfolioMineResponse>('PATCH', `/portfolio/cases/${id}`, patch);
}

export const removeCase = (id: string): Promise<{ ok: true }> => authedCall<{ ok: true }>('DELETE', `/portfolio/cases/${id}`);

/** What the server said "no" with, as a plain word the screens can word: the error code, or null for network trouble and other failures. */
export function refusalOf(e: unknown): string | null {
  return isApiError(e) && e.status !== 0 ? e.code : null;
}

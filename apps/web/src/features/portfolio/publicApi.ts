import { PORTFOLIO_HANDLE_RE, type PortfolioReportReason, type PublicPortfolioResponse } from '@casecapture/shared';

/**
 * The public side of the portfolio: no sign-in, no cookies, and nothing from the signed-in app (this file and the page that uses it must stay light: a test keeps it so).
 */

export const publicPicture = (handle: string, key: string): string => `/v1/public/portfolio/${handle}/pic/${key}`;

/** The public page by its address: the page, or 'gone' (one answer for every "no"). Network trouble and server errors throw. */
export async function fetchPublicPortfolio(handle: string): Promise<PublicPortfolioResponse | 'gone'> {
  if (!PORTFOLIO_HANDLE_RE.test(handle)) return 'gone';
  const res = await fetch(`/v1/public/portfolio/${handle}`, { method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' } });
  if (res.status === 404) return 'gone';
  if (!res.ok) throw new Error(`portfolio_http_${res.status}`);
  return (await res.json()) as PublicPortfolioResponse;
}

/** "Report this page": a reason from a short list and, when a case was open, which one. Never throws: false means it could not be sent. */
export async function reportPortfolio(handle: string, reason: PortfolioReportReason, caseId?: string): Promise<boolean> {
  try {
    const res = await fetch(`/v1/public/portfolio/${handle}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason, ...(caseId ? { caseId } : {}) }),
      credentials: 'omit',
    });
    return res.ok;
  } catch {
    return false;
  }
}

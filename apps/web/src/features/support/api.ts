import type { QuickReplyId, SupportLang, SupportPollResponse, SupportSendResponse, SupportSummaryResponse } from '@casecapture/shared';
import { authedCall } from '@/features/auth/api';

/** The dentist's side of the support chat. Account-level text only: patient data never goes through here. */
export const supportApi = {
  poll: (q: { after?: number; markRead: boolean; lang: SupportLang }) => {
    const p = new URLSearchParams({ lang: q.lang });
    if (q.after !== undefined) p.set('after', String(q.after));
    if (q.markRead) p.set('markRead', '1');
    return authedCall<SupportPollResponse>('GET', `/support?${p.toString()}`);
  },
  summary: () => authedCall<SupportSummaryResponse>('GET', '/support/summary'),
  send: (body: string, clientId: string, lang: SupportLang) => authedCall<SupportSendResponse>('POST', '/support/messages', { body, clientId, lang }),
  quick: (id: QuickReplyId, clientId: string, lang: SupportLang) => authedCall<SupportSendResponse>('POST', '/support/quick', { id, clientId, lang }),
};

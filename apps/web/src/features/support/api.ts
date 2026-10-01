import type { QuickReplyId, SupportContextMeta, SupportLang, SupportPollResponse, SupportSendResponse, SupportSummaryResponse } from '@casecapture/shared';
import { authedBlob, authedCall, authedForm } from '@/features/auth/api';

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
  /** A message with one picture (a JPEG made by the app) and the page context. */
  sendImage: (image: Blob, body: string, clientId: string, lang: SupportLang, context: SupportContextMeta) => {
    const form = new FormData();
    form.append('clientId', clientId);
    form.append('lang', lang);
    if (body) form.append('body', body);
    form.append('meta', JSON.stringify(context));
    form.append('image', image, 'picture.jpg');
    return authedForm<SupportSendResponse>('POST', '/support/messages', form);
  },
  /** A picture needs the sign-in header, so it is downloaded and shown from a local address. */
  attachment: (id: string) => authedBlob(`/support/attachments/${id}`),
  quick: (id: QuickReplyId, clientId: string, lang: SupportLang) => authedCall<SupportSendResponse>('POST', '/support/quick', { id, clientId, lang }),
};

import type {
  NotificationDto,
  PaymentPreview,
  PaymentPreviewInput,
  PaymentRequestDto,
  PlansResponse,
  SubscriptionResponse,
  WalletGiftsResponse,
  WalletResponse,
} from '@casecapture/shared';
import { authedBlob, authedCall, authedForm, publicCall } from '@/features/auth/api';
import { toFormData, type SubmissionFields } from './logic';
import type { RechargeRequest } from './autoDecision';

/** Everything the web app asks the server about plans, payments and notifications. Errors are the shared ApiError. */

/** The receipt link the server hands out is a full `/v1/...` path; our transport adds `/v1` itself. */
const apiPath = (p: string) => p.replace(/^\/v1(?=\/)/, '');

export const billingApi = {
  plans: () => publicCall<PlansResponse>('GET', '/plans'),
  subscription: () => authedCall<SubscriptionResponse>('GET', '/subscription'),
  /** Pay-as-you-go wallet: balance, cases left, bonus tiers, minimum top-up and the last 50 ledger rows. */
  wallet: () => authedCall<WalletResponse>('GET', '/wallet'),
  /** The gift history (levels, streaks, weekly goals, invites, campaigns): the newest 100, loaded only when the dialog opens. */
  gifts: () => authedCall<WalletGiftsResponse>('GET', '/wallet/gifts'),
  preview: async (input: PaymentPreviewInput): Promise<PaymentPreview> => (await authedCall<{ preview: PaymentPreview }>('POST', '/payment-requests/preview', input)).preview,
  submit: async (fields: SubmissionFields, receipt: Blob, fileName: string): Promise<RechargeRequest> =>
    (await authedForm<{ request: RechargeRequest }>('POST', '/payment-requests', toFormData(fields, receipt, fileName))).request,
  requests: async (): Promise<PaymentRequestDto[]> => (await authedCall<{ requests: PaymentRequestDto[] }>('GET', '/payment-requests')).requests,
  cancel: async (id: string): Promise<PaymentRequestDto> => (await authedCall<{ request: PaymentRequestDto }>('POST', `/payment-requests/${id}/cancel`)).request,
  receipt: (receiptUrl: string) => authedBlob(apiPath(receiptUrl)),
  notifications: () => authedCall<{ notifications: NotificationDto[]; unreadCount: number }>('GET', '/notifications'),
  markRead: (ids: string[]) => authedCall<{ marked: number }>('POST', '/notifications/read', { ids }),
  /** Every unread notice created at or before `upTo` (ISO), however many the device holds. One request. */
  markAllRead: (upTo: string) => authedCall<{ marked: number }>('POST', '/notifications/read', { all: true, upTo }),
};

export type BillingApi = typeof billingApi;

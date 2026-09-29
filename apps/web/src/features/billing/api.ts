import type {
  AdminPaymentRequestDto,
  AdminPaymentRequestsResponse,
  NotificationDto,
  PaymentPreview,
  PaymentPreviewInput,
  PaymentRequestDto,
  PaymentStatus,
  PlansResponse,
  SubscriptionResponse,
} from '@casecapture/shared';
import { authedBlob, authedCall, authedForm, publicCall } from '@/features/auth/api';
import { toFormData, type SubmissionFields } from './logic';

/** Everything the web app asks the server about plans, payments and notifications. Errors are the shared ApiError. */

/** The receipt link the server hands out is a full `/v1/...` path; our transport adds `/v1` itself. */
const apiPath = (p: string) => p.replace(/^\/v1(?=\/)/, '');

export const billingApi = {
  plans: () => publicCall<PlansResponse>('GET', '/plans'),
  subscription: () => authedCall<SubscriptionResponse>('GET', '/subscription'),
  preview: async (input: PaymentPreviewInput): Promise<PaymentPreview> => (await authedCall<{ preview: PaymentPreview }>('POST', '/payment-requests/preview', input)).preview,
  submit: async (fields: SubmissionFields, receipt: Blob, fileName: string): Promise<PaymentRequestDto> =>
    (await authedForm<{ request: PaymentRequestDto }>('POST', '/payment-requests', toFormData(fields, receipt, fileName))).request,
  requests: async (): Promise<PaymentRequestDto[]> => (await authedCall<{ requests: PaymentRequestDto[] }>('GET', '/payment-requests')).requests,
  cancel: async (id: string): Promise<PaymentRequestDto> => (await authedCall<{ request: PaymentRequestDto }>('POST', `/payment-requests/${id}/cancel`)).request,
  receipt: (receiptUrl: string) => authedBlob(apiPath(receiptUrl)),
  notifications: () => authedCall<{ notifications: NotificationDto[]; unreadCount: number }>('GET', '/notifications'),
  markRead: (ids: string[]) => authedCall<{ marked: number }>('POST', '/notifications/read', { ids }),
};

export type BillingApi = typeof billingApi;

export const adminApi = {
  list: (status: PaymentStatus | 'all', cursor?: string | null) => {
    const q = new URLSearchParams({ status, limit: '50' });
    if (cursor) q.set('cursor', cursor);
    return authedCall<AdminPaymentRequestsResponse>('GET', `/admin/payment-requests?${q.toString()}`);
  },
  approve: async (id: string): Promise<AdminPaymentRequestDto> => (await authedCall<{ request: AdminPaymentRequestDto }>('POST', `/admin/payment-requests/${id}/approve`)).request,
  reject: async (id: string, note: string): Promise<AdminPaymentRequestDto> =>
    (await authedCall<{ request: AdminPaymentRequestDto }>('POST', `/admin/payment-requests/${id}/reject`, { note })).request,
};

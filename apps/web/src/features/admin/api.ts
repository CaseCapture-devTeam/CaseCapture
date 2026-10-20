import type {
  FinanceFactsResponse,
  FinanceGoalDto,
  FinanceProposalDto,
  FinanceProposalsResponse,
  FinanceScenarioDto,
  FinanceScenariosResponse,
  FinanceGoalsResponse,
  GoalInput,
  GoalKind,
  ProposalApproveInput,
  ProposalCreateInput,
  ProposalNoticePutInput,
  ScenarioInput,
  AutopilotKey,
  AutopilotPatchInput,
  AutopilotResponse,
  AutopilotRuleDto,
  MessagingSettings,
  WhatsappContactResponse,
  WhatsappListResponse,
  WhatsappTemplateInput,
  CampaignCreateInput,
  CampaignDto,
  CampaignPatchInput,
  EmailAudienceResponse,
  EmailCampaignCreateInput,
  EmailCampaignPatchInput,
  EmailSettings,
  EmailStats,
  EmailStatsResponse,
  EmailStatusResponse,
  EmailTestResponse,
  SendBatchResponse,
  CampaignResponse,
  CampaignsResponse,
  SegmentCreateInput,
  SegmentDto,
  SegmentPatchInput,
  SegmentPreviewInput,
  SegmentPreviewResponse,
  SegmentsResponse,
  AdminMeResponse,
  CategoryInput,
  ExpenseInput,
  FinanceCategoriesResponse,
  FinanceCategoryDto,
  FinanceCurrency,
  FinanceExpenseDto,
  FinanceExpensesResponse,
  FinanceRateResponse,
  FinanceSummaryResponse,
  AdminSupportSummary,
  AdminSupportThreadList,
  AdminSupportThreadResponse,
  SupportMessageDto,
  SupportStatus,
  AdminInsightsResponse,
  InsightsDigestSendResponse,
  InsightsDigestStatus,
  AdminOverviewResponse,
  InsightRange,
  AdminPackDto,
  AdminPaymentRequestDto,
  AdminPaymentRequestsResponse,
  AdminPlanDto,
  AdminSubscriptionRowDto,
  AdminSubscriptionsResponse,
  AdminUserDetailResponse,
  AdminUserFeaturesResponse,
  AdminReferralsResponse,
  AdminUsersResponse,
  AdminWalletResponse,
  AdminNoteDto,
  AuditListResponse,
  BillingCycle,
  BulkApproveResult,
  PackCreateInput,
  PackPatchInput,
  PlanCreateInput,
  PlanPatchInput,
  RolesResponse,
  SettingsGroup,
  SettingsResponse,
  StaffInviteDto,
  StaffMemberDto,
  StaffRole,
  TeamResponse,
  HostingPrices,
  UsageDentistDetail,
  UsageDentists,
  UsageSummary,
  TimelineItemDto,
  WalletAdjustInput,
  WalletAdjustResponse,
  AdminUserTechnicalDto,
  SettingsFeaturesOnlyResponse,
} from '@casecapture/shared';
import { paymentsAutoSettingsSchema, type SorterOverview, type IssueDetailResponse, type IssueGroup, type IssuePatch, type IssuesDrillResponse, type IssuesListResponse, type IssuesOverviewResponse, type AdminMarketingResponse, type AdminPortfoliosResponse, type MarketingSettingsPut, type MarketingTaskState, type ReaderHealthResponse } from '@casecapture/shared';
import { authedBlob, authedCall, authedForm } from '@/features/auth/api';
import type { PaymentsAutoSettings } from '@/features/billing/autoDecision';

/** Everything the Owner Console asks the server. Errors are the shared ApiError (code, status, per-field codes). */

/** The answer of the "Recharge without typing" switches: the settings themselves or { settings }; a missing field gets the shared default. */
export function readPaymentsAuto(raw: unknown): PaymentsAutoSettings {
  const inner = raw && typeof raw === 'object' && 'settings' in raw ? (raw as { settings: unknown }).settings : raw;
  return paymentsAutoSettingsSchema.parse(inner ?? {});
}

export type Query = Record<string, string | number | boolean | null | undefined>;

/** `?a=1&b=2` from a filter object: empty, null and undefined values are left out. */
export function toQuery(q: Query): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** The receipt link the server hands out is a full `/v1/...` path; our transport adds `/v1` itself. */
export const apiPath = (p: string) => p.replace(/^\/v1(?=\/)/, '');

export interface UsersFilter extends Query {
  q?: string;
  role?: string;
  plan?: string;
  status?: string;
  specialty?: string;
  governorate?: string;
  activeWithin?: number | string;
  casesMin?: number | string;
  sort?: string;
  dir?: string;
  cursor?: string | null;
  limit?: number;
}
export interface ReferralsFilter extends Query {
  status?: string;
  inviterId?: string;
  cursor?: string | null;
  limit?: number;
}
export interface SupportThreadsFilter extends Query {
  status?: string;
  unread?: number;
  needsHuman?: number;
  q?: string;
  cursor?: string | null;
  limit?: number;
}
export interface RequestsFilter extends Query {
  status?: string;
  q?: string;
  method?: string;
  /** 'plan' | 'pack' | 'topup' */
  kind?: string;
  planCode?: string;
  /** 'approved' (approved automatically) | 'held' | 'dry' (dry run); empty = all. */
  auto?: string;
  cursor?: string | null;
  limit?: number;
}
export interface SubscriptionsFilter extends Query {
  status?: string;
  plan?: string;
  expiringWithinDays?: number | string;
  q?: string;
  cursor?: string | null;
  limit?: number;
}
export interface AuditFilter extends Query {
  actor?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
  from?: string;
  to?: string;
  cursor?: string | null;
  limit?: number;
}

export interface GrantPlanBody {
  planCode: string;
  billing: BillingCycle;
  days: number;
  reason: string;
  queue?: boolean;
}

const get = <T>(path: string) => authedCall<T>('GET', path);
const post = <T>(path: string, body?: unknown) => authedCall<T>('POST', path, body);

export interface CampaignsFilter extends Query {
  status?: string;
  kind?: string;
}

export interface WhatsappFilter extends Query {
  segmentId: string;
  filter?: string;
  cursor?: string | null;
  limit?: number;
}

export const adminApi = {
  me: () => get<AdminMeResponse>('/admin/me'),
  overview: () => get<AdminOverviewResponse>('/admin/overview'),
  /** The Insights page. `refresh` skips the server's 10-minute cache. */
  /** The weekly Insights e-mail: its switch and status (anyone who may see Insights reads; only the owner changes), and "Send me this now" (to the caller's own address). */
  insightsDigest: {
    status: () => get<InsightsDigestStatus>('/admin/insights/digest'),
    setEnabled: (enabled: boolean) => authedCall<InsightsDigestStatus>('PUT', '/admin/insights/digest', { enabled }),
    send: () => post<InsightsDigestSendResponse>('/admin/insights/digest/send'),
  },
  /** Finance (owner only): the summary the page is made of, the expenses and rates the owner types, and the CSV Excel opens. Money is in minor units. */
  finance: {
    summary: (months: number, currency: FinanceCurrency) => get<FinanceSummaryResponse>(`/admin/finance/summary${toQuery({ months, currency })}`),
    expenses: () => get<FinanceExpensesResponse>('/admin/finance/expenses'),
    createExpense: async (body: ExpenseInput): Promise<FinanceExpenseDto> => (await post<{ expense: FinanceExpenseDto }>('/admin/finance/expenses', body)).expense,
    updateExpense: async (id: string, body: ExpenseInput): Promise<FinanceExpenseDto> => (await authedCall<{ expense: FinanceExpenseDto }>('PUT', `/admin/finance/expenses/${id}`, body)).expense,
    /** A one-time expense is removed; one that repeats and already counted is only ended today (the answer says which). */
    deleteExpense: (id: string) => authedCall<{ removed: boolean; expense: FinanceExpenseDto | null }>('DELETE', `/admin/finance/expenses/${id}`),
    setRate: (month: string, egpPerUsd: number) => authedCall<FinanceRateResponse>('PUT', `/admin/finance/rates/${month}`, { egpPerUsd }),
    categories: () => get<FinanceCategoriesResponse>('/admin/finance/categories'),
    createCategory: async (body: CategoryInput): Promise<FinanceCategoryDto> => (await post<{ category: FinanceCategoryDto }>('/admin/finance/categories', body)).category,
    /** The CSV (UTF-8 with a BOM) that Excel opens directly. */
    exportCsv: (months: number, currency: FinanceCurrency) => authedBlob(`/admin/finance/export${toQuery({ months, currency })}`),
    /** What the decisions read (saved prices, plan use, wallet, free-case results, how long payers stay). */
    facts: () => get<FinanceFactsResponse>('/admin/finance/facts'),
    /** The proposals; opening this also starts a scheduled change whose day has come (the answer says how many it just started). */
    proposals: () => get<FinanceProposalsResponse>('/admin/finance/proposals'),
    propose: async (body: ProposalCreateInput): Promise<FinanceProposalDto> => (await post<{ proposal: FinanceProposalDto }>('/admin/finance/proposals', body)).proposal,
    approveProposal: async (id: string, body: ProposalApproveInput): Promise<FinanceProposalDto> => (await post<{ proposal: FinanceProposalDto }>(`/admin/finance/proposals/${id}/approve`, body)).proposal,
    rejectProposal: async (id: string): Promise<FinanceProposalDto> => (await post<{ proposal: FinanceProposalDto }>(`/admin/finance/proposals/${id}/reject`)).proposal,
    cancelProposal: async (id: string): Promise<FinanceProposalDto> => (await post<{ proposal: FinanceProposalDto }>(`/admin/finance/proposals/${id}/cancel`)).proposal,
    undoProposal: async (id: string): Promise<FinanceProposalDto> => (await post<{ proposal: FinanceProposalDto }>(`/admin/finance/proposals/${id}/undo`)).proposal,
    saveProposalNotice: async (id: string, body: ProposalNoticePutInput): Promise<FinanceProposalDto> => (await authedCall<{ proposal: FinanceProposalDto }>('PUT', `/admin/finance/proposals/${id}/notice`, body)).proposal,
    scenarios: () => get<FinanceScenariosResponse>('/admin/finance/scenarios'),
    createScenario: async (body: ScenarioInput): Promise<FinanceScenarioDto> => (await post<{ scenario: FinanceScenarioDto }>('/admin/finance/scenarios', body)).scenario,
    updateScenario: async (id: string, body: ScenarioInput): Promise<FinanceScenarioDto> => (await authedCall<{ scenario: FinanceScenarioDto }>('PUT', `/admin/finance/scenarios/${id}`, body)).scenario,
    deleteScenario: (id: string) => authedCall<{ ok: true }>('DELETE', `/admin/finance/scenarios/${id}`),
    goals: () => get<FinanceGoalsResponse>('/admin/finance/goals'),
    setGoal: async (kind: GoalKind, body: GoalInput): Promise<FinanceGoalDto> => (await authedCall<{ goal: FinanceGoalDto }>('PUT', `/admin/finance/goals/${kind}`, body)).goal,
    deleteGoal: (kind: GoalKind) => authedCall<{ ok: true }>('DELETE', `/admin/finance/goals/${kind}`),
  },
  /** "Usage & hosting" (owner only): the meter's numbers and the editable price list. */
  usage: {
    summary: (days: number) => get<UsageSummary>(`/admin/usage/summary${toQuery({ days })}`),
    dentists: (days: number, limit = 200) => get<UsageDentists>(`/admin/usage/dentists${toQuery({ days, sort: 'requests', limit })}`),
    dentist: (id: string, days: number) => get<UsageDentistDetail>(`/admin/usage/dentist/${id}${toQuery({ days })}`),
    prices: () => get<HostingPrices>('/admin/usage/prices'),
    sorter: () => get<SorterOverview>('/admin/usage/sorter'),
    savePrices: (prices: HostingPrices) => authedCall<HostingPrices>('PUT', '/admin/usage/prices', prices),
  },
  insights: (range: InsightRange, refresh = false) => get<AdminInsightsResponse>(`/admin/insights${toQuery({ range, refresh: refresh ? 1 : undefined })}`),

  // ---- marketing (owner only)
  marketing: {
    get: (months: number) => get<AdminMarketingResponse>(`/admin/marketing${toQuery({ months })}`),
    setTask: async (id: string, done: boolean): Promise<MarketingTaskState> => (await authedCall<{ task: MarketingTaskState }>('PUT', `/admin/marketing/tasks/${id}`, { done })).task,
    putSettings: async (body: MarketingSettingsPut): Promise<MarketingSettingsPut> => (await authedCall<{ settings: MarketingSettingsPut }>('PUT', '/admin/marketing/settings', body)).settings,
  },

  // ---- issues (`issues.view` to read, `issues.manage` to change): the app's own problem reports, grouped
  issues: {
    list: (q: { kind?: string; status?: string; build?: string; formFactor?: string; days?: number; q?: string }) => get<IssuesListResponse>(`/admin/issues${toQuery(q)}`),
    overview: (days: 7 | 30) => get<IssuesOverviewResponse>(`/admin/issues/overview${toQuery({ days })}`),
    drill: (dim: string, value: string, days: 7 | 30) => get<IssuesDrillResponse>(`/admin/issues/drill${toQuery({ dim, value, days })}`),
    group: (signature: string) => get<IssueDetailResponse>(`/admin/issues/${encodeURIComponent(signature)}`),
    patch: async (signature: string, body: IssuePatch): Promise<IssueGroup> => (await authedCall<{ group: IssueGroup }>('PATCH', `/admin/issues/${encodeURIComponent(signature)}`, body)).group,
    csv: (days: number) => authedBlob(`/admin/issues/export${toQuery({ days })}`),
  },

  // ---- users
  users: {
    list: (f: UsersFilter) => get<AdminUsersResponse>(`/admin/users${toQuery(f)}`),
    csv: (f: UsersFilter) => authedBlob(`/admin/users${toQuery({ ...f, cursor: undefined, limit: undefined, format: 'csv' })}`),
    features: (id: string) => get<AdminUserFeaturesResponse>(`/admin/users/${id}/features`),
    /** Devices and app builds, the latest problem reports and the sync figures of one dentist (needs `usage.view`). */
    technical: (id: string) => get<AdminUserTechnicalDto>(`/admin/users/${id}/technical`),
    detail: (id: string, timelineCursor?: string | null) => get<AdminUserDetailResponse>(`/admin/users/${id}${toQuery({ timelineCursor })}`),
    timeline: async (id: string, cursor: string): Promise<{ items: TimelineItemDto[]; nextCursor: string | null }> =>
      (await get<AdminUserDetailResponse>(`/admin/users/${id}${toQuery({ timelineCursor: cursor })}`)).timeline,
    addNote: async (id: string, text: string): Promise<AdminNoteDto> => (await post<{ note: AdminNoteDto }>(`/admin/users/${id}/notes`, { text })).note,
    deleteNote: (id: string, noteId: string) => authedCall<void>('DELETE', `/admin/users/${id}/notes/${noteId}`),
    suspend: (id: string, reason: string) => post<{ status: 'suspended' }>(`/admin/users/${id}/suspend`, { reason }),
    reactivate: (id: string) => post<{ status: 'active' }>(`/admin/users/${id}/reactivate`),
    logoutAll: (id: string) => post<{ devicesSignedOut: number }>(`/admin/users/${id}/logout-all`),
    resetLink: (id: string) => post<{ ok: true }>(`/admin/users/${id}/reset-link`),
    /** Fix a typo in the dentist's e-mail (audited, no mail is sent; the new address is not verified). */
    correctEmail: (id: string, email: string) => post<{ email: string; emailVerified: false }>(`/admin/users/${id}/email`, { email }),
    trialLimit: (id: string, limit: number | null) => post<{ trialLimitOverride: number | null }>(`/admin/users/${id}/trial-limit`, { limit }),
    /** Stop (blocked = true) or allow again one dentist from inviting colleagues. */
    setReferralBlocked: (id: string, blocked: boolean) => post<{ blocked: boolean }>(`/admin/users/${id}/referral-block`, { blocked }),
    /** Never list this dentist on a WhatsApp outreach list (blocked = true), or allow it again. */
    setWhatsappBlocked: (id: string, blocked: boolean) => post<{ blocked: boolean }>(`/admin/users/${id}/whatsapp-block`, { blocked }),
    bonus: (id: string, cases: number, reason: string) => post<{ cases: number }>(`/admin/users/${id}/bonus`, { cases, reason }),
    grantPlan: (id: string, body: GrantPlanBody) => post<{ subscriptionId: string; startsAt: string; endsAt: string; status: string }>(`/admin/users/${id}/grant-plan`, body),
    extend: (id: string, days: number, reason?: string) => post<{ subscriptionId: string; endsAt: string }>(`/admin/users/${id}/extend`, { days, ...(reason ? { reason } : {}) }),
    remove: (id: string, confirmEmail: string) => authedCall<void>('DELETE', `/admin/users/${id}`, { confirmEmail }),
    /** A dentist's wallet: balance, reuse flags and the whole ledger (newest first, paged with `cursor`). */
    wallet: (id: string, cursor?: string | null, limit?: number) => get<AdminWalletResponse>(`/admin/users/${id}/wallet${toQuery({ cursor, limit })}`),
    /** Add (positive) or take away (negative) credit with a reason. */
    adjustWallet: (id: string, body: WalletAdjustInput) => post<WalletAdjustResponse>(`/admin/users/${id}/wallet/adjust`, body),
  },

  // ---- invites log (read-only)
  referrals: {
    list: (f: ReferralsFilter) => get<AdminReferralsResponse>(`/admin/referrals${toQuery(f)}`),
  },

  // ---- payment requests
  requests: {
    list: (f: RequestsFilter) => get<AdminPaymentRequestsResponse>(`/admin/payment-requests${toQuery({ limit: 50, ...f })}`),
    approve: async (id: string): Promise<AdminPaymentRequestDto> => (await post<{ request: AdminPaymentRequestDto }>(`/admin/payment-requests/${id}/approve`)).request,
    reject: async (id: string, note: string): Promise<AdminPaymentRequestDto> => (await post<{ request: AdminPaymentRequestDto }>(`/admin/payment-requests/${id}/reject`, { note })).request,
    bulkApprove: async (ids: string[]): Promise<BulkApproveResult[]> => (await post<{ results: BulkApproveResult[] }>('/admin/payment-requests/bulk-approve', { ids })).results,
    /** Take back an automatic approval (only while its undo window is open). */
    undoAuto: (id: string) => post<unknown>(`/admin/requests/${id}/undo-auto`),
    /** Ask the AI to read the saved picture of a WAITING request again (owner only). `ok: false` = it gave no answer and nothing changed. */
    reread: (id: string) => post<{ request: AdminPaymentRequestDto; ok: boolean; reason?: string }>(`/admin/payment-requests/${id}/reread`),
  },

  // ---- subscriptions
  subscriptions: {
    list: (f: SubscriptionsFilter) => get<AdminSubscriptionsResponse>(`/admin/subscriptions${toQuery({ limit: 50, ...f })}`),
    csv: (f: SubscriptionsFilter) => authedBlob(`/admin/subscriptions${toQuery({ ...f, cursor: undefined, limit: undefined, format: 'csv' })}`),
    cancel: async (id: string, reason: string): Promise<AdminSubscriptionRowDto> => (await post<{ subscription: AdminSubscriptionRowDto }>(`/admin/subscriptions/${id}/cancel`, { reason })).subscription,
  },

  // ---- the public portfolios
  portfolios: {
    list: () => get<AdminPortfoliosResponse>('/admin/portfolios'),
    act: (userId: string, action: 'take-down' | 'allow' | 'dismiss-reports') => post<{ ok: true }>(`/admin/portfolios/${userId}/${action}`),
  },

  // ---- audit
  audit: {
    list: (f: AuditFilter) => get<AuditListResponse>(`/admin/audit${toQuery({ limit: 50, ...f })}`),
    csv: (f: AuditFilter) => authedBlob(`/admin/audit${toQuery({ ...f, cursor: undefined, limit: undefined, format: 'csv' })}`),
  },

  // ---- plans & packs
  plans: {
    list: async (): Promise<AdminPlanDto[]> => (await get<{ plans: AdminPlanDto[] }>('/admin/plans')).plans,
    create: async (body: PlanCreateInput): Promise<AdminPlanDto> => (await post<{ plan: AdminPlanDto }>('/admin/plans', body)).plan,
    patch: async (code: string, body: PlanPatchInput): Promise<AdminPlanDto> => (await authedCall<{ plan: AdminPlanDto }>('PATCH', `/admin/plans/${code}`, body)).plan,
    order: async (codes: string[]): Promise<AdminPlanDto[]> => (await authedCall<{ plans: AdminPlanDto[] }>('PUT', '/admin/plans/order', { codes })).plans,
    archive: async (code: string): Promise<AdminPlanDto> => (await post<{ plan: AdminPlanDto }>(`/admin/plans/${code}/archive`)).plan,
    restore: async (code: string): Promise<AdminPlanDto> => (await post<{ plan: AdminPlanDto }>(`/admin/plans/${code}/restore`)).plan,
    remove: (code: string) => authedCall<void>('DELETE', `/admin/plans/${code}`),
  },
  support: {
    summary: () => authedCall<AdminSupportSummary>('GET', '/admin/support/summary'),
    threads: (f: SupportThreadsFilter) => authedCall<AdminSupportThreadList>('GET', `/admin/support/threads${toQuery(f)}`),
    thread: (id: string, q: { after?: number; markRead?: boolean } = {}) =>
      authedCall<AdminSupportThreadResponse>('GET', `/admin/support/threads/${id}${toQuery({ after: q.after, markRead: q.markRead === false ? 0 : undefined })}`),
    reply: async (id: string, body: string, clientId: string): Promise<SupportMessageDto[]> =>
      (await authedCall<{ messages: SupportMessageDto[] }>('POST', `/admin/support/threads/${id}/messages`, { body, clientId })).messages,
    setStatus: async (id: string, status: SupportStatus) => (await authedCall<{ thread: { id: string; status: SupportStatus; needsHuman: boolean } }>('POST', `/admin/support/threads/${id}/status`, { status })).thread,
    /** A picture needs the sign-in header, so it is downloaded and shown from a local address. */
    attachment: (id: string) => authedBlob(`/admin/support/attachments/${id}`),
  },
  packs: {
    list: async (): Promise<AdminPackDto[]> => (await get<{ packs: AdminPackDto[] }>('/admin/packs')).packs,
    create: async (body: PackCreateInput): Promise<AdminPackDto> => (await post<{ pack: AdminPackDto }>('/admin/packs', body)).pack,
    patch: async (code: string, body: PackPatchInput): Promise<AdminPackDto> => (await authedCall<{ pack: AdminPackDto }>('PATCH', `/admin/packs/${code}`, body)).pack,
    order: async (codes: string[]): Promise<AdminPackDto[]> => (await authedCall<{ packs: AdminPackDto[] }>('PUT', '/admin/packs/order', { codes })).packs,
    archive: async (code: string): Promise<AdminPackDto> => (await post<{ pack: AdminPackDto }>(`/admin/packs/${code}/archive`)).pack,
    restore: async (code: string): Promise<AdminPackDto> => (await post<{ pack: AdminPackDto }>(`/admin/packs/${code}/restore`)).pack,
    remove: (code: string) => authedCall<void>('DELETE', `/admin/packs/${code}`),
  },

  // ---- settings
  settings: {
    get: () => get<SettingsResponse>('/admin/settings'),
    /** The Settings page's call: the whole thing, or only the feature switches for a role that has `settings.features` but not `settings.view`. */
    getForPage: () => get<SettingsResponse | SettingsFeaturesOnlyResponse>('/admin/settings'),
    put: (group: SettingsGroup, body: unknown) => authedCall<SettingsResponse>('PUT', `/admin/settings/${group}`, body),
    /** "Recharge without typing" switches (Settings -> Payments). The answer may be the settings themselves or { settings }: both are read, and missing fields get the shared defaults. */
    paymentsAuto: {
      /** How the AI reader has been doing (owner only). */
      health: (days = 7) => get<ReaderHealthResponse>(`/admin/payments/reader-health?days=${days}`),
      get: async () => readPaymentsAuto(await get<unknown>('/admin/settings/payments-auto')),
      put: async (body: PaymentsAutoSettings) => readPaymentsAuto(await authedCall<unknown>('PUT', '/admin/settings/payments-auto', body)),
    },
    uploadQr: (file: Blob, name: string) => {
      const form = new FormData();
      form.append('file', file, name);
      return authedForm<{ fileId: string; url: string; settings: SettingsResponse['payments'] }>('POST', '/admin/settings/payments/qr', form);
    },
  },

  // ---- messaging: segments and campaigns
  messaging: {
    autopilot: {
      get: () => get<AutopilotResponse>('/admin/autopilot'),
      patch: async (key: AutopilotKey, body: AutopilotPatchInput): Promise<AutopilotRuleDto> => (await authedCall<{ rule: AutopilotRuleDto }>('PATCH', `/admin/autopilot/${key}`, body)).rule,
      saveSettings: async (body: MessagingSettings): Promise<MessagingSettings> => (await authedCall<{ settings: MessagingSettings }>('PUT', '/admin/autopilot/settings', body)).settings,
    },
    whatsapp: {
      list: (f: WhatsappFilter) => get<WhatsappListResponse>(`/admin/whatsapp/list${toQuery(f)}`),
      saveTemplate: async (segmentId: string, body: WhatsappTemplateInput) => (await authedCall<{ template: WhatsappTemplateInput }>('PUT', `/admin/whatsapp/lists/${segmentId}/template`, body)).template,
      contacted: (segmentId: string, userId: string) => post<WhatsappContactResponse>(`/admin/whatsapp/lists/${segmentId}/contacted`, { userId }),
    },
    segments: {
      list: () => get<SegmentsResponse>('/admin/segments'),
      preview: (body: SegmentPreviewInput) => post<SegmentPreviewResponse>('/admin/segments/preview', body),
      create: async (body: SegmentCreateInput): Promise<SegmentDto> => (await post<{ segment: SegmentDto }>('/admin/segments', body)).segment,
      patch: async (id: string, body: SegmentPatchInput): Promise<SegmentDto> => (await authedCall<{ segment: SegmentDto }>('PATCH', `/admin/segments/${id}`, body)).segment,
      remove: (id: string) => authedCall<{ ok: true }>('DELETE', `/admin/segments/${id}`),
    },
    /** Email campaigns: the settings and the global switch, the audience count, one campaign's numbers, the send loop and the test send. */
    email: {
      status: () => get<EmailStatusResponse>('/admin/email/status'),
      saveSettings: async (body: EmailSettings): Promise<EmailSettings> => (await authedCall<{ settings: EmailSettings }>('PUT', '/admin/email/settings', body)).settings,
      audience: (segmentId: string | null) => post<EmailAudienceResponse>('/admin/email/audience', { segmentId }),
      stats: async (id: string): Promise<EmailStats> => (await get<EmailStatsResponse>(`/admin/campaigns/${id}/email-stats`)).stats,
      /** Send the next group (or retry the failed ones). The console calls this again and again until nothing is waiting. */
      sendBatch: (id: string, retryFailed = false) => post<SendBatchResponse>(`/admin/campaigns/${id}/send-batch`, retryFailed ? { retryFailed: true } : {}),
      test: (id: string) => post<EmailTestResponse>(`/admin/campaigns/${id}/test-send`),
    },
    campaigns: {
      list: (f: CampaignsFilter = {}) => get<CampaignsResponse>(`/admin/campaigns${toQuery(f)}`),
      get: async (id: string): Promise<CampaignDto> => (await get<CampaignResponse>(`/admin/campaigns/${id}`)).campaign,
      create: async (body: CampaignCreateInput | EmailCampaignCreateInput): Promise<CampaignDto> => (await post<CampaignResponse>('/admin/campaigns', body)).campaign,
      patch: async (id: string, body: CampaignPatchInput | EmailCampaignPatchInput): Promise<CampaignDto> => (await authedCall<CampaignResponse>('PATCH', `/admin/campaigns/${id}`, body)).campaign,
      activate: async (id: string): Promise<CampaignDto> => (await post<CampaignResponse>(`/admin/campaigns/${id}/activate`)).campaign,
      pause: async (id: string): Promise<CampaignDto> => (await post<CampaignResponse>(`/admin/campaigns/${id}/pause`)).campaign,
      end: async (id: string): Promise<CampaignDto> => (await post<CampaignResponse>(`/admin/campaigns/${id}/end`)).campaign,
      duplicate: async (id: string): Promise<CampaignDto> => (await post<CampaignResponse>(`/admin/campaigns/${id}/duplicate`)).campaign,
    },
  },

  // ---- team
  team: {
    get: () => get<TeamResponse>('/admin/team'),
    invite: async (body: { email: string; name: string; role: StaffRole }): Promise<StaffInviteDto> => (await post<{ invite: StaffInviteDto }>('/admin/team/invite', body)).invite,
    /** Give an existing dentist account a console role at once (no invitation). */
    promote: async (body: { userId: string; role: StaffRole }): Promise<StaffMemberDto> => (await post<{ member: StaffMemberDto }>('/admin/team/promote', body)).member,
    revokeInvite: (id: string) => authedCall<void>('DELETE', `/admin/team/invites/${id}`),
    changeRole: (userId: string, role: StaffRole) => authedCall<{ member: { id: string; role: string } }>('PATCH', `/admin/team/${userId}`, { role }),
    remove: (userId: string) => authedCall<void>('DELETE', `/admin/team/${userId}`),
    resetMfa: (userId: string) => post<{ ok: true }>(`/admin/team/${userId}/reset-mfa`),
    roles: () => get<RolesResponse>('/admin/roles'),
    saveRoles: (roles: Partial<Record<Exclude<StaffRole, 'owner'>, string[]>>) => authedCall<RolesResponse>('PUT', '/admin/roles', { roles }),
  },
};

/** Download a Blob as a file (used by the CSV buttons and the recovery-codes file). */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

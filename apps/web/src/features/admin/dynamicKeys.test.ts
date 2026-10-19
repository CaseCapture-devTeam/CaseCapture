// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { EXPENSE_KINDS, PAYMENT_KINDS, AUTOPILOT_KEYS, DEFAULT_GLOBAL_FEATURES, WHATSAPP_ONLY_BUILTINS, WHATSAPP_VARIABLES, CAMPAIGN_KINDS, CAMPAIGN_STATUSES, CTA_KINDS, CLINIC_TYPES, DEVICE_TYPES, PLAN_STATES, SEGMENT_OPS, EXPORT_FORMATS, FEATURES, FUNNEL_STEP_IDS, GOVERNORATES, OPPORTUNITY_IDS, PERMISSIONS, REFERRAL_STATUSES, REFERRAL_TRIGGERS, ROLES, SUBSCRIPTION_STATUSES, USAGE_FEATURES } from '@casecapture/shared';
import { arFull as ar, enFull as en } from '@/test/fullText';
import { KNOWN_ERRORS, FIELD_ERROR_CODES } from './errors';
import { AUDIT_ACTIONS, ENDED_REASONS, actionKey } from './labels';
import { NAV_ITEMS, NAV_GROUPS } from './access';
import { permKey } from './rolesLogic';
import { CANNED_REPLIES, INBOX_FILTERS } from './supportLogic';
import { CONCLUSION_IDS } from './insights/conclusions';
import { JOURNEY_VIEWS } from './insights/storage';
import { LANE_STEP_IDS } from './insightsLogic';
import { FINANCE_FIELD_CODES } from './finance/ExpenseDialog';
import { PRICE_FIELDS } from './usage/usageLogic';
import { STORAGE_KINDS, HOSTING_IDS, COST_PART_IDS } from './usage/usageCost';

/** Screens build some translation keys at run time (a role name, an audit action…). Every such key must exist in both languages. */

const get = (tree: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), tree);

function expectKeys(keys: string[]) {
  for (const [name, tree] of [['en', en], ['ar', ar]] as const) {
    const missing = keys.filter((k) => typeof get(tree, k) !== 'string');
    expect({ lang: name, missing }).toEqual({ lang: name, missing: [] });
  }
}

const TIMELINE_KINDS = [
  'login', 'login_failed', 'logout', 'password_reset', 'mfa_enabled', 'mfa_failed',
  'app_opened', 'case_created', 'case_exported', 'case_counted', 'case_deleted', 'case_status_changed', 'feature_used',
  'payment_request.submitted', 'payment_request.approved', 'payment_request.rejected', 'payment_request.cancelled',
  'subscription.started', 'subscription.cancelled', 'bonus.granted',
];

describe('run-time translation keys', () => {
  it('roles, statuses and role help', () => {
    expectKeys(ROLES.map((r) => `console.roles.${r}`));
    expectKeys(ROLES.filter((r) => r !== 'user').map((r) => `console.roleHelp.${r}`));
    expectKeys(SUBSCRIPTION_STATUSES.map((s) => `console.subStatus.${s}`));
  });
  it('permissions', () => expectKeys(PERMISSIONS.map((p) => `console.perm.${permKey(p)}`)));
  it('support inbox filters and canned replies', () => {
    expectKeys(INBOX_FILTERS.map((f) => `console.support.filters.${f}`));
    expectKeys(CANNED_REPLIES.map((c) => `console.support.templates.${c.id}`));
  });
  it('audit actions and timeline lines', () => {
    expectKeys(AUDIT_ACTIONS.map((a) => `console.auditActions.${actionKey(a)}`));
    expectKeys(TIMELINE_KINDS.map((k) => `console.timeline.${actionKey(k)}`));
    expectKeys(ENDED_REASONS.map((r) => `console.subs.endedReason.${r}`));
  });
  it('invite reward: trigger options, invites-log statuses and the dentist-facing wording of every trigger', () => {
    expectKeys(REFERRAL_TRIGGERS.flatMap((x) => [`console.settings.trigger_${x}`, `console.settings.trigger_${x}_help`, `console.settings.referralNote_${x}`]));
    expectKeys(REFERRAL_STATUSES.map((s) => `console.invites.status_${s}`));
    expectKeys(REFERRAL_TRIGGERS.flatMap((x) => [`invite.whenThey_${x}`, `invite.whenColleague_${x}`, `invite.after_${x}`, `invite.stats_${x}`, `invite.rewardInviter_${x}`]));
  });
  it('Usage & hosting: feature groups, storage kinds, hosting kinds, formula parts and price boxes', () => {
    expectKeys(USAGE_FEATURES.map((f) => `console.usage.features.${f}`));
    expectKeys(STORAGE_KINDS.map((k) => `console.usage.storageKinds.${k}`));
    expectKeys(HOSTING_IDS.flatMap((id) => [`console.usage.hosting.${id}.name`, `console.usage.hosting.${id}.tagline`, `console.usage.hosting.${id}.includes`, `console.usage.hosting.${id}.move`, `console.usage.hosting.${id}.care`, `console.usage.hosting.${id}.risk`]));
    expectKeys(COST_PART_IDS.map((p) => `console.usage.formula.part.${p}`));
    expectKeys(PRICE_FIELDS.flatMap((f) => [`console.usage.prices.field.${f.group}.${f.key}`, `console.usage.prices.unit.${f.unit}`, `console.usage.prices.group.${f.group}`]));
    expectKeys(['fix', 'keep', 'grow'].map((k) => `console.usage.say.tone.${k}`));
  });
  it('error sentences', () => {
    expectKeys([...KNOWN_ERRORS, 'unknown'].map((c) => `console.errors.${c}`));
    expectKeys([...FIELD_ERROR_CODES, 'invalid'].map((c) => `console.fieldErrors.${c}`));
  });
  it('menu', () => {
    expectKeys(NAV_ITEMS.map((i) => `console.nav.${i.labelKey}`));
    expectKeys(NAV_GROUPS.map((g) => `console.nav.group.${g}`));
  });
  it('governorates and clinic types', () => {
    expectKeys(GOVERNORATES.map((g) => `profile.governorates.${g}`));
    expectKeys(CLINIC_TYPES.map((c) => `profile.clinicTypes.${c}`));
  });
  it('Insights: opportunity groups, funnel steps, formats, features and device kinds', () => {
    expectKeys(OPPORTUNITY_IDS.flatMap((id) => [`console.insights.opp.${id}.title`, `console.insights.opp.${id}.hint`]));
    expectKeys(FUNNEL_STEP_IDS.map((id) => `console.insights.funnel.${id}`));
    expectKeys(EXPORT_FORMATS.map((f) => `console.insights.formats.${f}`));
    expectKeys(FEATURES.map((f) => `console.insights.features.${f}`));
    expectKeys(DEVICE_TYPES.map((d) => `console.insights.devices.${d}`));
  });
  it('Insights page: scoreboard tiles, journey views, sources, the shared-link lane, every sentence it can write and the fold summaries', () => {
    expectKeys(['newDentists', 'activeDentists', 'firstCase', 'paid', 'exports', 'money', 'week4', 'sharing'].flatMap((id) => [`console.insights.score.tile.${id}.label`, `console.insights.score.tile.${id}.meaning`]));
    expectKeys(['good', 'watch', 'act'].map((k) => `console.insights.score.status.${k}`));
    expectKeys(JOURNEY_VIEWS.map((v) => `console.insights.journey.view.${v}`));
    expectKeys(['share', 'file', 'invite', 'direct'].map((k) => `console.insights.sources.${k}`));
    expectKeys(LANE_STEP_IDS.map((k) => `console.insights.lane.step.${k}`));
    expectKeys(CONCLUSION_IDS.flatMap((id) => [`console.insights.say.${id}.title`, `console.insights.say.${id}.body`]));
    expectKeys(['fix', 'keep', 'grow'].map((k) => `console.insights.say.tone.${k}`));
    expectKeys(['money', 'back', 'use', 'places', 'when', 'groups'].map((k) => `console.insights.fold.${k}.title`));
    expectKeys(OPPORTUNITY_IDS.map((id) => `console.insights.fold.groups.short.${id}`));
    expectKeys(['plan', 'topup', 'pack'].map((k) => `console.insights.revenue.${k}`)); // the "biggest part" of the money sentences
  });
  it('Messaging: operators, account stages, units, campaign kinds and statuses, buttons and actions, and the dentist-side button words', () => {
    expectKeys(SEGMENT_OPS.map((o) => `console.messaging.ops.${o}`));
    expectKeys(PLAN_STATES.map((p) => `console.messaging.planState.${p}`));
    expectKeys(['cases', 'days'].map((u) => `console.messaging.unit.${u}`));
    expectKeys(CAMPAIGN_KINDS.map((k) => `console.messaging.kind.${k}`));
    expectKeys(CAMPAIGN_STATUSES.map((s) => `console.messaging.status.${s}`));
    expectKeys(['none', ...CTA_KINDS].map((k) => `console.messaging.cta.${k}`));
    expectKeys(['edit', 'activate', 'resume', 'pause', 'end', 'duplicate'].map((a) => `console.messaging.action.${a}`));
    expectKeys(CTA_KINDS.map((k) => `announce.cta.${k}`));
    expectKeys(['segment', 'campaign'].map((t) => `console.audit.type.${t}`));
    expectKeys(AUTOPILOT_KEYS.flatMap((k) => [`console.messaging.autopilot.rule.${k}.title`, `console.messaging.autopilot.rule.${k}.when`]));
    expectKeys(WHATSAPP_VARIABLES.map((v) => `console.messaging.whatsapp.var.${v}`));
    expectKeys(WHATSAPP_ONLY_BUILTINS.flatMap((id) => [`console.insights.opp.${id}.title`, `console.insights.opp.${id}.hint`]));
  });
  it('settings screens, feature switches and misc families', () => {
    expectKeys(['payments', 'credits', 'trial', 'features', 'registration', 'support', 'legal', 'maintenance'].map((g) => `console.settings.group.${g}`));
    expectKeys(Object.keys(DEFAULT_GLOBAL_FEATURES).flatMap((k) => [`console.settings.feature.${k}`, `console.settings.featureHelp.${k}`]));
    expectKeys(['plan', 'pack', 'topup'].map((k) => `console.requests.kind.${k}`));
    expectKeys(['topup', 'bonus', 'charge', 'adjustment', 'refund'].flatMap((k) => [`console.wallet.kind.${k}`, `wallet.kind.${k}`]));
    expectKeys(['empty_amount', 'duplicate', 'unsorted'].map((k) => `console.settings.tierProblem.${k}`));
    expectKeys(['wallet'].map((k) => `console.userDetail.tab.${k}`));
    expectKeys(['members', 'roles'].map((t) => `console.team.tab.${t}`));
    expectKeys(['overview', 'activity', 'subscriptions', 'payments', 'cases', 'devices', 'notes'].map((t) => `console.userDetail.tab.${t}`));
    expectKeys(['payment', 'admin'].map((s) => `console.subs.source.${s}`));
    expectKeys(['suspend', 'reactivate', 'logoutAll', 'resetLink', 'trialLimit', 'bonus', 'grant', 'extend', 'delete'].map((k) => `console.userActions.done.${k}`));
    expectKeys(['user', 'plan', 'pack', 'settings', 'invite', 'roles', 'subscription', 'payment_request', 'export', 'content', 'autopilot', 'finance_expense', 'finance_category', 'finance_rate'].map((t) => `console.audit.type.${t}`));
    expectKeys(['settings.countExportHelp', 'settings.countCreateHelp', 'plans.created', 'plans.saved', 'plans.archived', 'plans.restored', 'packs.created', 'packs.saved'].map((k) => `console.${k}`));
  });
  it('Finance: expense kinds, income kinds, break-even words and every field problem the form can show', () => {
    expectKeys(EXPENSE_KINDS.flatMap((k) => [`console.finance.expenses.kind.${k}`, `console.finance.dialog.kindHint.${k}`]));
    expectKeys(PAYMENT_KINDS.map((k) => `console.finance.incomeList.kind.${k}`));
    expectKeys(['below', 'close', 'above', 'unknown'].map((k) => `console.finance.figures.breakEven.status.${k}`));
    expectKeys(FINANCE_FIELD_CODES.map((c) => `console.finance.err.${c}`));
  });
});

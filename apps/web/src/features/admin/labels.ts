import type { TFunction } from 'i18next';
import type { ContentDoc, LocalizedText } from '@casecapture/shared';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';

/** Names for codes the server sends (specialty ids, governorates, audit actions, timeline kinds). Unknown codes show as they are. */

export const SPECIALTY_IDS: readonly string[] = BUILT_IN_ORDER;

/** The published content (or nothing: the built-in specialties are used). Only the specialties are read. */
type Published = Pick<ContentDoc, 'specialties'> | null | undefined;

/** Specialty ids in the order dentists see them: the published order when there is one, else the built-in order. */
export function specialtyIds(doc?: Published): readonly string[] {
  if (!doc) return BUILT_IN_ORDER;
  const listed = doc.specialties.order.filter((id) => id in doc.specialties.items);
  const rest = Object.keys(doc.specialties.items).filter((id) => !listed.includes(id));
  return [...listed, ...rest];
}

/** A specialty's name. The published content wins (it may have renamed or added specialties); the built-ins are the fallback. */
export function specialtyLabel(id: string | null | undefined, lang: string, doc?: Published): string {
  if (!id) return '—';
  const item = doc?.specialties.items[id];
  if (item) return (lang === 'ar' ? item.name.ar : item.name.en) || item.name.en;
  const sp = BUILT_IN_SPECIALTIES[id];
  if (!sp) return id;
  return lang === 'ar' ? sp.nameAr || sp.name : sp.name;
}

/** "Class II malocclusion" for a case-type index, when the specialty is known (published content first, then built-in) and the index is in range. */
export function caseTypeLabel(specialty: string | null | undefined, index: number | null | undefined, doc?: Published): string | null {
  if (!specialty || index === null || index === undefined) return null;
  return doc?.specialties.items[specialty]?.caseTypes[index] ?? BUILT_IN_SPECIALTIES[specialty]?.caseTypes[index] ?? null;
}

export const governorateLabel = (t: TFunction, code: string | null | undefined): string => (code ? t(`profile.governorates.${code}`, { defaultValue: code }) : '—');
export const clinicTypeLabel = (t: TFunction, code: string | null | undefined): string => (code ? t(`profile.clinicTypes.${code}`, { defaultValue: code }) : '—');

export const pickText = (text: LocalizedText | null | undefined, lang: string): string => (text ? (lang === 'ar' ? text.ar : text.en) || text.en : '');

/** Audit action codes contain dots, which i18n uses as separators: "user.grant_plan" → "user_grant_plan". */
export const actionKey = (action: string): string => action.replace(/[.:]/g, '_');

/** The plain-language name of an audit action ("Suspended an account"). */
export const auditActionLabel = (t: TFunction, action: string): string => t(`console.auditActions.${actionKey(action)}`, { defaultValue: action });

/** Why a subscription ended (the server's `endedReason` codes), so the console never shows a raw code. Unknown codes show as they are. */
export const ENDED_REASONS: readonly string[] = ['renewed_early', 'admin_cancelled', 'replaced_by_admin'];
export const endedReasonLabel = (t: TFunction, reason: string | null | undefined): string => (reason ? t(`console.subs.endedReason.${reason}`, { defaultValue: reason }) : '—');

export const AUDIT_ACTIONS: readonly string[] = [
  'user.viewed',
  'user.suspend',
  'user.reactivate',
  'user.logout_all',
  'user.reset_link_sent',
  'user.email_corrected',
  'user.trial_limit',
  'user.referral_block',
  'user.bonus_cases',
  'wallet.adjust',
  'user.grant_plan',
  'user.extend_subscription',
  'user.delete',
  'user.note_added',
  'user.note_deleted',
  'payment_request.approve',
  'payment_request.reject',
  'subscription.cancel',
  'subscription.queued_started',
  'plan.create',
  'plan.update',
  'plan.archive',
  'plan.restore',
  'plan.reorder',
  'plan.removed',
  'pack.create',
  'pack.update',
  'pack.archive',
  'pack.restore',
  'pack.reorder',
  'pack.removed',
  'support.resolved',
  'support.reopened',
  'settings.update',
  'content.draft_saved',
  'content.draft_discarded',
  'content.published',
  'content.rolled_back',
  'content.exported',
  'content.imported',
  'team.invite',
  'team.invite_revoked',
  'team.promoted',
  'team.change_role',
  'team.remove',
  'team.reset_mfa',
  'roles.update',
  'export.users',
  'export.subscriptions',
  'export.audit',
  'segment.create',
  'segment.update',
  'segment.delete',
  'campaign.create',
  'campaign.update',
  'campaign.activate',
  'campaign.pause',
  'campaign.end',
  'campaign.duplicate',
  'autopilot.enable',
  'autopilot.disable',
  'autopilot.update',
  'messaging.settings',
  'whatsapp.template',
  'whatsapp.contacted',
  'user.whatsapp_block',
  'insights.digest_sent',
  'insights.digest_test',
  'insights.digest_setting',
];

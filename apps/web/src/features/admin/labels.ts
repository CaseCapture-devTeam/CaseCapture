import type { TFunction } from 'i18next';
import type { LocalizedText } from '@casecapture/shared';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';

/** Names for codes the server sends (specialty ids, governorates, audit actions, timeline kinds). Unknown codes show as they are. */

export const SPECIALTY_IDS: readonly string[] = BUILT_IN_ORDER;

export function specialtyLabel(id: string | null | undefined, lang: string): string {
  if (!id) return '—';
  const sp = BUILT_IN_SPECIALTIES[id];
  if (!sp) return id;
  return lang === 'ar' ? sp.nameAr || sp.name : sp.name;
}

/** "Class II malocclusion" for a case-type index, when the specialty is one of ours and the index is in range. */
export function caseTypeLabel(specialty: string | null | undefined, index: number | null | undefined): string | null {
  if (!specialty || index === null || index === undefined) return null;
  return BUILT_IN_SPECIALTIES[specialty]?.caseTypes[index] ?? null;
}

export const governorateLabel = (t: TFunction, code: string | null | undefined): string => (code ? t(`profile.governorates.${code}`, { defaultValue: code }) : '—');
export const clinicTypeLabel = (t: TFunction, code: string | null | undefined): string => (code ? t(`profile.clinicTypes.${code}`, { defaultValue: code }) : '—');

export const pickText = (text: LocalizedText | null | undefined, lang: string): string => (text ? (lang === 'ar' ? text.ar : text.en) || text.en : '');

/** Audit action codes contain dots, which i18n uses as separators: "user.grant_plan" → "user_grant_plan". */
export const actionKey = (action: string): string => action.replace(/[.:]/g, '_');

/** The plain-language name of an audit action ("Suspended an account"). */
export const auditActionLabel = (t: TFunction, action: string): string => t(`console.auditActions.${actionKey(action)}`, { defaultValue: action });

export const AUDIT_ACTIONS: readonly string[] = [
  'user.viewed',
  'user.suspend',
  'user.reactivate',
  'user.logout_all',
  'user.reset_link_sent',
  'user.trial_limit',
  'user.bonus_cases',
  'user.grant_plan',
  'user.extend_subscription',
  'user.delete',
  'user.note_added',
  'user.note_deleted',
  'payment_request.approve',
  'payment_request.reject',
  'subscription.cancel',
  'plan.create',
  'plan.update',
  'plan.archive',
  'plan.restore',
  'plan.reorder',
  'pack.create',
  'pack.update',
  'pack.archive',
  'pack.restore',
  'pack.reorder',
  'settings.update',
  'content.draft_saved',
  'content.draft_discarded',
  'content.published',
  'content.rolled_back',
  'content.exported',
  'content.imported',
  'team.invite',
  'team.invite_revoked',
  'team.change_role',
  'team.remove',
  'team.reset_mfa',
  'roles.update',
  'export.users',
  'export.subscriptions',
  'export.audit',
];

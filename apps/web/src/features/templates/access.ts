import { DEFAULT_GLOBAL_FEATURES, type GlobalFeatures, type LicenceClaims } from '@casecapture/shared';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { combineFeatures } from '@/features/appconfig/features';

/**
 * "My specialty templates" exist for a dentist only when BOTH hold: their plan includes templates (the licence card) and
 * the owner has not switched templates off for everybody (the global switch). A missing card or switch counts as on.
 * Templates a dentist already made keep working either way; only making and changing them is locked.
 */
export type TemplatesLock = 'plan' | 'global' | null;

export function templatesAccess(i: { licence: Pick<LicenceClaims, 'features' | 'globalFeatures'> | null | undefined; configFeatures?: GlobalFeatures | null }): { allowed: boolean; lock: TemplatesLock } {
  // The licence card carries the owner's global switches too; the public config is the fresher copy of the same switches.
  const global = combineFeatures(i.licence?.globalFeatures, i.configFeatures);
  // The plan's own switch, shaped like the global ones so the same "both must agree" rule applies.
  const plan: GlobalFeatures = { ...DEFAULT_GLOBAL_FEATURES, templates: i.licence?.features?.templates !== false };
  const both = combineFeatures(plan, global);
  if (both.templates) return { allowed: true, lock: null };
  return { allowed: false, lock: global.templates ? 'plan' : 'global' };
}

export function useTemplatesAccess() {
  const licence = useSession((s) => s.licence);
  const configFeatures = useAppConfig((s) => s.config?.globalFeatures);
  return templatesAccess({ licence, configFeatures });
}

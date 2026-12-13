/** Test helper: every widget id the built-in specialties name. Never imported by app code. */
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';

export const catalogWidgetIds = (): string[] => [...new Set(Object.values(BUILT_IN_SPECIALTIES).flatMap((s) => s.widgets))];

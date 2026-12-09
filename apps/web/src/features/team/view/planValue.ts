/**
 * A treatment-plan value as the team page draws it. The lead's plan rows hold short chips, and the tooth chart adds chips of the shape
 * "Veneer: 15, 14, 13" (a treatment, a colon, the teeth). Those are shown as a name with one small chip per tooth instead of one long string; any other
 * text stays as it is. The value comes from another device, so nothing is assumed: a value that does not have exactly that shape is plain text.
 */

import { isGroupWords } from '@/features/specialties/widgets/teeth/toothGroups';

export interface PlanValue {
  /** What is planned ("Veneer"); the whole text when the value has no tooth list. */
  name: string;
  /** The teeth written after the colon, as typed ("15", "14", "A"); empty for a plain value. */
  teeth: string[];
}

/** One tooth as a chart writes it: a one- or two-digit number (FDI, universal, Palmer digits) or a single letter (primary teeth, A to T). */
const TOOTH = /^(?:\d{1,2}|[A-Ta-t])$/;
const MAX_TEETH = 52;

export function splitPlanValue(raw: string): PlanValue {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const at = text.lastIndexOf(':');
  if (at <= 0 || at === text.length - 1) return { name: text, teeth: [] };
  const name = text.slice(0, at).trim();
  const parts = text
    .slice(at + 1)
    .split(/\s*[,،]\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (name && parts.length === 1 && isGroupWords(parts[0]!)) return { name, teeth: parts }; // "Crown: full mouth": the group's words are the one chip
  if (!name || parts.length === 0 || parts.length > MAX_TEETH || !parts.every((x) => TOOTH.test(x))) return { name: text, teeth: [] };
  return { name, teeth: parts };
}

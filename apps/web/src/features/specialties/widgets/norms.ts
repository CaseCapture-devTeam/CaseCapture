/**
 * The review document's data, gathered from the tools. Every clinical number, threshold and sentence lives in the tool's own file
 * (`tools/<id>.tool.ts`, or the norm file it imports) so the owner (a dentist) can review them all in `docs/clinical-norms.md`, which
 * is generated from this (see `norms.test.ts`: the test fails when the document is out of date).
 *
 * How to read an entry in a tool file
 *   norm      the normal value: `{ mean, sd }` (normal = mean ± 1 SD) or `{ low, high }` (normal = inside the range), or a lookup by the
 *             patient's sex / age (`{ general, rules }`). A reading outside the norm is "low" / "high"; beyond two SD (or beyond one
 *             extra range-width) it is "marked".
 *   bands     what the reading MEANS, first match wins. `at: 'high'` = above the norm, `at: 'low'` = below it;
 *             `when` = an explicit number condition; `given` = a condition on other inputs. `tone` overrides the status the norm gives.
 *   suggest   chips offered to the dentist for the problem list / plan / findings. The wording copies the specialty's
 *             own presets so a chip lands next to the dentist's usual ones.
 *   source    the named analysis the value comes from. Where authorities differ, the most widely taught value is used
 *             and the difference is said in the review note.
 *
 * Norms are adult values unless said otherwise. Nothing here is a diagnosis: the app only describes the numbers.
 */
import type { NormRow } from './normsKit';
import { TOOLS, ensureAllTools } from './registry';
import type { ClinicalTool } from './tool';

export type { NormRow, NormWidget } from './normsKit';

// The review document covers every tool, so this module (never part of the app, only of the document and its tests) loads them all.
await ensureAllTools();

const DEFAULT_ORDER = 1000;
const orderOf = (t: ClinicalTool) => t.norms?.order ?? DEFAULT_ORDER;

/** The tools that have a part in the review document, in the order of the document (then by id). */
export const NORM_TOOLS: readonly ClinicalTool[] = TOOLS.filter((t) => t.norms).sort((a, b) => orderOf(a) - orderOf(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Every measure of every clinical widget with its norm, thresholds and wording, for review. */
export const CLINICAL_NORMS: readonly NormRow[] = NORM_TOOLS.flatMap((t) => t.norms!.rows);

/** What the owner is asked to confirm first, widget by widget (the table at the top of the review document). */
export const CONFIRM_LIST: readonly { widget: NormRow['widget']; item: string; question: string }[] = NORM_TOOLS.flatMap((t) => (t.norms!.confirm ?? []).map((c) => ({ widget: t.id, item: c.item, question: c.question })));

/** Review notes where authorities differ or a value is approximate (shown in the review document). */
export const NORM_REVIEW_NOTES: Record<string, string> = Object.assign({}, ...NORM_TOOLS.map((t) => t.norms!.notes ?? {}));

/** The widgets of the document with their headings, in document order. */
export const NORM_WIDGETS: readonly { id: string; title: string }[] = NORM_TOOLS.map((t) => ({ id: t.id, title: t.norms!.title }));

/** Lines printed once near the top (the standard a tool follows). */
export const NORM_INTROS: readonly string[] = NORM_TOOLS.flatMap((t) => (t.norms!.intro ? [t.norms!.intro] : []));

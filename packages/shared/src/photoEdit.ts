import { z } from 'zod';

/**
 * The photo editor's "recipe": a small piece of plain JSON that says how a photo was touched up (rotate, crop, brightness,
 * arrows and so on). The picture on the device is always the RENDERED result; the untouched original is kept next to it, so
 * the dentist can come back and change or undo anything. The recipe travels with the case (Google Drive, .ccbackup) and is
 * read back TOLERANTLY: a value that is missing, out of range or from a newer app version is repaired or ignored, never a reason
 * to refuse a case.
 *
 * Every position is NORMALISED (0..1) to the cropped picture, so the same recipe draws the same result at any size.
 */

import type { CropRect } from './photoEditCore.js';
import { ADJUST_MAX, MAX_ANNOTATIONS, MAX_PEN_POINTS, MAX_TEXT_LENGTH, RECIPE_VERSION, STRAIGHTEN_MAX, FULL_CROP } from './photoEditCore.js';
export * from './photoEditCore.js';

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export interface EditRecipe {
  v: 1;
  rotate90: 0 | 1 | 2 | 3;
  flipH: boolean;
  straighten: number;
  crop: CropRect;
  brightness: number;
  contrast: number;
  annotations: Annotation[];
}

export const identityRecipe = (): EditRecipe => ({ v: 1, rotate90: 0, flipH: false, straighten: 0, crop: { ...FULL_CROP }, brightness: 0, contrast: 0, annotations: [] });
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** A coordinate may sit a little outside the picture (a mark that was moved off the edge), but never anywhere absurd. */
const coord = z.number().refine(finite).transform((n) => clamp(n, -2, 3));
const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const strokeWidth = z.number().refine(finite).transform((n) => clamp(n, 0.001, 0.05));
const pt = z.object({ x: coord, y: coord });
const annotationId = z.string().max(40).optional();

export const annotationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('arrow'), id: annotationId, from: pt, to: pt, color: colour, width: strokeWidth }),
  z.object({
    type: z.literal('ellipse'),
    id: annotationId,
    cx: coord,
    cy: coord,
    rx: z.number().refine(finite).transform((n) => clamp(n, 0.002, 2)),
    ry: z.number().refine(finite).transform((n) => clamp(n, 0.002, 2)),
    color: colour,
    width: strokeWidth,
  }),
  z.object({
    type: z.literal('pen'),
    id: annotationId,
    points: z.array(z.tuple([coord, coord])).min(1).max(MAX_PEN_POINTS),
    color: colour,
    width: strokeWidth,
  }),
  z.object({
    type: z.literal('text'),
    id: annotationId,
    x: coord,
    y: coord,
    text: z.string().min(1).max(MAX_TEXT_LENGTH),
    color: colour,
    size: z.number().refine(finite).transform((n) => clamp(n, 0.01, 0.2)),
    bg: colour.optional(),
  }),
]);

export type Annotation = z.infer<typeof annotationSchema>;
export type AnnotationType = Annotation['type'];

const rotate = z
  .number()
  .refine(finite)
  .transform((n) => (((Math.round(n) % 4) + 4) % 4) as 0 | 1 | 2 | 3);

const cropSchema = z
  .object({ x: z.number().refine(finite), y: z.number().refine(finite), w: z.number().refine(finite), h: z.number().refine(finite) })
  .transform((c): CropRect => {
    const w = clamp(c.w, 0.02, 1);
    const h = clamp(c.h, 0.02, 1);
    return { x: clamp(c.x, 0, 1 - w), y: clamp(c.y, 0, 1 - h), w, h };
  });

const recipeShape = z.object({
  rotate90: rotate.catch(0),
  flipH: z.boolean().catch(false),
  straighten: z
    .number()
    .refine(finite)
    .transform((n) => clamp(n, -STRAIGHTEN_MAX, STRAIGHTEN_MAX))
    .catch(0),
  crop: cropSchema.catch({ ...FULL_CROP }),
  brightness: z
    .number()
    .refine(finite)
    .transform((n) => clamp(n, -ADJUST_MAX, ADJUST_MAX))
    .catch(0),
  contrast: z
    .number()
    .refine(finite)
    .transform((n) => clamp(n, -ADJUST_MAX, ADJUST_MAX))
    .catch(0),
  annotations: z.array(z.unknown()).catch([]),
});

/**
 * Reads a recipe back from stored JSON. Returns null when it is not a recipe at all (or says nothing we can use). Anything
 * inside that is out of range is clamped, an annotation we do not understand (a newer kind, a damaged one) is dropped, and a
 * recipe written by a NEWER app version is read as far as this version understands it (unknown fields are ignored).
 */
export function parseEditRecipe(raw: unknown): EditRecipe | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const v = (raw as { v?: unknown }).v;
  if (!finite(v) || v < 1) return null;
  const parsed = recipeShape.safeParse(raw);
  if (!parsed.success) return null;
  const annotations: Annotation[] = [];
  for (const a of parsed.data.annotations) {
    if (annotations.length >= MAX_ANNOTATIONS) break;
    const r = annotationSchema.safeParse(a);
    if (r.success) annotations.push({ ...r.data, id: r.data.id ?? `a${annotations.length + 1}` });
  }
  return { v: RECIPE_VERSION, rotate90: parsed.data.rotate90, flipH: parsed.data.flipH, straighten: parsed.data.straighten, crop: parsed.data.crop, brightness: parsed.data.brightness, contrast: parsed.data.contrast, annotations };
}

/* ------------------------------ before / after composite ------------------------------ */

export const beforeAfterSideSchema = z.object({
  /** 1 = the picture just fits its half; larger zooms in. */
  zoom: z.number().refine(finite).transform((n) => clamp(n, 1, 4)).catch(1),
  /** Where the picture sits inside its half, -1..1 (0 = centred). */
  panX: z.number().refine(finite).transform((n) => clamp(n, -1, 1)).catch(0),
  panY: z.number().refine(finite).transform((n) => clamp(n, -1, 1)).catch(0),
});

export const beforeAfterLayoutSchema = z.object({
  orientation: z.enum(['side', 'stacked']).catch('side'),
  divider: z.boolean().catch(true),
  showLabels: z.boolean().catch(true),
  /** What the dentist typed (or the default words of the app language at the time). */
  beforeLabel: z.string().max(40).catch(''),
  afterLabel: z.string().max(40).catch(''),
  left: beforeAfterSideSchema.catch({ zoom: 1, panX: 0, panY: 0 }),
  right: beforeAfterSideSchema.catch({ zoom: 1, panX: 0, panY: 0 }),
});
export type BeforeAfterLayout = z.infer<typeof beforeAfterLayoutSchema>;

export const defaultBeforeAfterLayout = (beforeLabel = 'Before', afterLabel = 'After'): BeforeAfterLayout => ({
  orientation: 'side',
  divider: true,
  showLabels: true,
  beforeLabel,
  afterLabel,
  left: { zoom: 1, panX: 0, panY: 0 },
  right: { zoom: 1, panX: 0, panY: 0 },
});

export interface CompositeInfo {
  kind: 'beforeAfter';
  /** The "before" photo (left or top) and the "after" photo (right or bottom). */
  leftId: string;
  rightId: string;
  layout: BeforeAfterLayout;
}

/** Reads composite details back from stored JSON; null when it is not usable. */
export function parseCompositeInfo(raw: unknown): CompositeInfo | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (o.kind !== 'beforeAfter' || typeof o.leftId !== 'string' || !o.leftId || typeof o.rightId !== 'string' || !o.rightId) return null;
  const layout = beforeAfterLayoutSchema.safeParse(o.layout ?? {});
  return { kind: 'beforeAfter', leftId: o.leftId, rightId: o.rightId, layout: layout.success ? layout.data : defaultBeforeAfterLayout() };
}

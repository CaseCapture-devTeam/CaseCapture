/**
 * The photo editor's recipe: the plain parts (sizes, limits, the "no change" recipe) with NO dependencies, so the image worker and
 * the editor's drawing code can use them without loading the validation library. The schemas that read a recipe back from stored
 * JSON are in `photoEdit.ts`.
 */

export const RECIPE_VERSION = 1;

/** Six print-safe colours for annotations (they must read on a dark X-ray and on white paper). */
export const ANNOTATION_COLORS = ['#E53935', '#FFD600', '#00C853', '#1E88E5', '#FFFFFF', '#111111'] as const;
/** Thin, medium and thick, as a share of the cropped picture's long side (so a mark looks the same at any size). */
export const ANNOTATION_WIDTHS = [0.004, 0.008, 0.014] as const;
/** Text sizes (share of the long side). */
export const ANNOTATION_TEXT_SIZES = [0.03, 0.045, 0.065] as const;

export const MAX_ANNOTATIONS = 200;
export const MAX_PEN_POINTS = 1500;
export const MAX_TEXT_LENGTH = 200;
export const STRAIGHTEN_MAX = 15;
export const ADJUST_MAX = 100;

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };


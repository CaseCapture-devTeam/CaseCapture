import type { Annotation, EditRecipe } from '@casecapture/shared';

export type EditorTab = 'crop' | 'adjust' | 'annotate';
export type MarkTool = 'select' | 'arrow' | 'ellipse' | 'pen' | 'text';

/**
 * How the screens change the recipe. A drag or a slider calls `live` many times and `end` once (one undo step); a button press is a
 * single `step`.
 */
export interface Gestures {
  live: (next: EditRecipe) => void;
  end: () => void;
  step: (next: EditRecipe) => void;
}

/** A text mark being typed (a new one has no id yet). */
export interface TextEdit {
  id: string | null;
  /** Where it starts, normalised to the cropped picture. */
  x: number;
  y: number;
  value: string;
  color: string;
  /** Share of the long side (see ANNOTATION_TEXT_SIZES). */
  size: number;
}

export type { Annotation };

import { pointKeyOfChip } from '../pointPhotos';
import { pointOfText, type DiagnosisPoint } from '../diagnosisPoints';
import type { PointRef } from './PointPhotoStrip';
import type { PointTarget } from './PointPhotoSheet';

/** What a list of chips needs to draw the photos of its points: the case's points, and what to do when a camera button is tapped. */
export interface PointPhotoUi {
  points: readonly DiagnosisPoint[];
  onAdd: (target: PointTarget) => void;
}

/** The point a chip says: the case's point with these words, or (a chip the points do not know yet) the typed point of these words, without photos. */
export const pointRefOf = (points: readonly DiagnosisPoint[], text: string): PointRef => pointOfText(points, text) ?? { key: pointKeyOfChip(text), text, teeth: [], photos: [] };

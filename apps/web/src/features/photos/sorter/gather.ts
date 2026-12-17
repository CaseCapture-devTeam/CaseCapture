/**
 * What the sorter looks at for one photo, gathered the same way when photos are added and when the dentist taps "Sort these photos" again:
 * the face check and the picture fingerprint (both on this device), or NOTHING from pixels when the browser protects its canvas (what it hands back is wrong, see availability.ts):
 * then only the file name and the dentist's own earlier choices by name can sort a photo, and the rest waits in "Not sorted yet".
 */
import { classifyByName, isGrayscale, type FaceEvidence, type ImageStats } from '../classifier';
import { photoEmbedder } from './embedPhoto';
import { faceCheck } from './faceDetect';
import type { SorterAvailability } from './availability';

export interface Gathered {
  stats: ImageStats | null;
  features: number[] | null;
  face: FaceEvidence | null;
  embed: Int8Array | null;
}

export async function gatherEvidence(args: {
  name: string;
  thumb: Blob;
  stats: ImageStats | null;
  features: number[] | null;
  availability: SorterAvailability;
  /** The light path: no fingerprint model. */
  light: boolean;
}): Promise<Gathered> {
  const { name, thumb, stats, features, availability, light } = args;
  // Pixels cannot be trusted: no colour rules, no face check, no fingerprint (the name still counts).
  if (availability === 'canvas_protected') return { stats: null, features: null, face: null, embed: null };
  const named = classifyByName(name) !== null;
  const [face, embed] = await Promise.all([named || (stats && isGrayscale(stats)) ? null : faceCheck().check(thumb), light ? null : photoEmbedder().embed(thumb)]);
  return { stats, features, face, embed };
}

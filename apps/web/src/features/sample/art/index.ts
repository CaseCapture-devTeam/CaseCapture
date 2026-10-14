import { frontalDrawing } from './frontal';
import { occlusalDrawing } from './occlusal';
import { bitewingDrawing, panoDrawing, periapicalDrawing } from './xray';
import { lesionDrawing } from './lesion';
import { cephDrawing, profileDrawing } from './skeletal';
import { resolve } from './state';
import type { ArtInput, ArtLang, Drawing, DrawingKind, Phase } from './types';

export type { ArtInput, ArtLang, Drawing, DrawingKind, Dentition, MouthLook, Phase } from './types';

export function drawing(kind: DrawingKind, phase: Phase, input: ArtInput, lang: ArtLang): Drawing {
  const res = resolve(input, phase);
  switch (kind) {
    case 'smile':
    case 'retracted':
    case 'lateralRight':
    case 'lateralLeft':
      return frontalDrawing(kind, res, lang);
    case 'occlusalUpper':
      return occlusalDrawing(true, res, lang);
    case 'occlusalLower':
      return occlusalDrawing(false, res, lang);
    case 'pano':
      return panoDrawing(res, lang);
    case 'periapical':
      return periapicalDrawing(res, input.look.focusTooth, lang);
    case 'bitewing':
      return bitewingDrawing(res, input.look.focusTooth, lang);
    case 'ceph':
      return cephDrawing(input, phase, lang);
    case 'profile':
      return profileDrawing(input, phase, lang);
    case 'lesion':
      return lesionDrawing(input, phase, lang);
  }
}

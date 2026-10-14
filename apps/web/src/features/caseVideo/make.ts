import type { CaseVideoFormat } from '@casecapture/shared';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import type { VideoProgress, VideoResult } from '@/features/export/video/engine';
import type { VideoStyleId } from '@/features/export/video/style';
import type { MusicMood, VideoLength } from '@/features/export/video/types';

/**
 * Making the video of a case: reads the case into the film's allow-list, decides the film, and runs the engine. This whole file (and the engine, the drawing and the
 * patient page's word tables it pulls in) is loaded with `import()` only when a video is made, so the app's first load and the checkout never carry it.
 * Nothing here talks to the server; the charge is asked for before (see `useCaseVideo`).
 */

export interface MakeOptions {
  c: CaseRecord;
  sp: Specialty;
  /** The photos of the case with their full pictures (call `ensureFullPhotos` first). */
  photos: readonly PhotoRecord[];
  format: CaseVideoFormat;
  lang: 'en' | 'ar';
  /** An audio context made inside the dentist's tap, or null. (Only the live-recorder path plays the music through it.) */
  audio: AudioContext | null;
  /** The look of the film. Default: clean. */
  style?: VideoStyleId;
  /** Short (about 30 seconds of the best moments) or full (the whole case, up to 90). Default: short. */
  length?: VideoLength;
  /** The music. Default: calm when an audio context was given, none otherwise. */
  mood?: MusicMood;
  /** Draw "Made with CaseCapture" on the closing card (when the plan has the line). Default: true. */
  brandLine?: boolean;
  /** Force a way of recording (measuring only). Default: the best the browser has. */
  path?: 'auto' | 'webcodecs' | 'recorder';
  /** The dentist's changes from the studio (see `applyEdits`); applied to the storyboard before it is made. */
  edits?: import('@/features/export/video/storyboard').StoryEdits;
  signal?: AbortSignal;
  onProgress?: (p: VideoProgress) => void;
}

/** The made film and how it was made (the numbers feed the checks, never a server). */
export interface Made extends VideoResult {
  /** The shape that was made. */
  format: CaseVideoFormat;
}

export async function makeVideoOfCase(o: MakeOptions): Promise<Made> {
  const [{ storyInputOf }, { buildStoryboard, applyEdits }, { makeCaseVideo }, { loadPageWording }, { pageBrand }, { paletteForLogo }, { madeWith }, { getSpecialty }, i18nModule, { leaksPatient }] = await Promise.all([
    import('@/features/export/video/input'),
    import('@/features/export/video/storyboard'),
    import('@/features/export/video/engine'),
    import('@/features/patientPage/build'),
    import('@/features/patientPage/settings'),
    import('@/features/export/looks/brandPalette'),
    import('@/features/export/madeWith'),
    import('@/app/stores'),
    import('@/i18n'),
    import('@/features/portfolio/build'),
  ]);
  const brand = pageBrand();
  const wording = await loadPageWording(o.c);
  const palette = brand.logo ? await paletteForLogo(brand.logo) : null;
  const sample = !!o.c.sample && typeof o.c.sample === 'object';
  const input = storyInputOf(o.c, o.sp, {
    lang: o.lang,
    brand: { clinic: brand.clinic, doctor: brand.doctor, whatsapp: brand.whatsapp ?? '', hasLogo: !!brand.logo, palette },
    wording,
    madeWith: brand.madeWith ? madeWith(o.lang) : null,
    sample,
    sampleMark: i18nModule.default.t('sample.markShort', { lng: o.lang }),
    specialtyName: (id) => {
      const s = getSpecialty(id);
      return { en: s.name, ar: s.nameAr || s.name };
    },
    photos: o.photos.map((p) => ({ id: p.id, category: p.category, cover: p.cover, order: p.order, w: p.w, h: p.h })),
  });
  let storyboard = buildStoryboard(input, { format: o.format, length: o.length ?? 'short', style: o.style ?? 'clean', brandLine: o.brandLine ?? true });
  // the dentist's own words from the studio go through the same identity guard as every other line
  if (o.edits) storyboard = applyEdits(storyboard, o.edits, { isSafe: (t) => !leaksPatient(t, o.c.patient) });
  const byId = new Map(o.photos.map((p) => [p.id, p.blob]));
  const result = await makeCaseVideo({
    storyboard,
    loadPhoto: async (id) => byId.get(id) ?? null,
    logo: brand.logo,
    audio: o.audio,
    mood: o.mood ?? (o.audio ? 'calm' : 'none'),
    path: o.path,
    signal: o.signal,
    onProgress: o.onProgress,
  });
  return { ...result, format: o.format };
}

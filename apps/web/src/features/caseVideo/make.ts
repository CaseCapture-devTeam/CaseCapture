import type { CaseVideoFormat } from '@casecapture/shared';
import type { CaseRecord, CaseVideoStudio, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import type { VideoProgress, VideoResult } from '@/features/export/video/engine';
import type { StoryEdits } from '@/features/export/video/storyboard';
import type { VideoStyleId } from '@/features/export/video/style';
import { helloSeconds, type HelloClip } from '@/features/export/video/hello';
import type { MusicMood, StoryInput, Storyboard, VideoLength } from '@/features/export/video/types';

/**
 * Making the video of a case: reads the case into the film's allow-list (`loadStoryKit`), decides the film from the dentist's choices (`boardOf`, which the studio also uses
 * for its preview and its list of lines), and runs the engine. This whole file (and the engine, the drawing and the patient page's word tables it pulls in) is loaded with
 * `import()` only when the studio is opened, so the app's first load and the checkout never carry it.
 * Nothing here talks to the server; the charge is asked for before (see `useVideoStudio`).
 */

/** Everything the studio and the maker need that depends on the case but not on the choices: the allow-listed input, the logo and the identity guard. */
export interface StoryKit {
  input: StoryInput;
  /** The clinic's logo as a data URL, or null. */
  logo: string | null;
  /** The identity guard: false for a line that would reveal the patient (name, age, date of birth, file number, phone). */
  isSafe: (text: string) => boolean;
  lang: 'en' | 'ar';
  sample: boolean;
}

/** The choices that decide the film (see `CaseVideoStudio`). */
export interface FilmChoices {
  format: CaseVideoFormat;
  style: VideoStyleId;
  length: VideoLength;
  brandLine: boolean;
  /** The animated dentist and patient open and close the film. */
  characters?: boolean;
  /** The dentist's own hello (its length and the shape of the clip), or none. */
  hello?: { seconds: number; aspect: number } | null;
  edits?: CaseVideoStudio['edits'];
}

export async function loadStoryKit(o: { c: CaseRecord; sp: Specialty; photos: readonly PhotoRecord[]; lang: 'en' | 'ar' }): Promise<StoryKit> {
  const [{ storyInputOf }, { loadPageWording }, { pageBrand }, { paletteForLogo }, { madeWith }, { getSpecialty }, i18nModule, { leaksPatient }] = await Promise.all([
    import('@/features/export/video/input'),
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
    // The line is always part of the film; whether it is DRAWN is the studio's switch (removing it costs a case, see `ensureVideoCleanCharged`), not the plan's setting.
    madeWith: madeWith(o.lang),
    sample,
    sampleMark: i18nModule.default.t('sample.markShort', { lng: o.lang }),
    specialtyName: (id) => {
      const s = getSpecialty(id);
      return { en: s.name, ar: s.nameAr || s.name };
    },
    photos: o.photos.map((p) => ({ id: p.id, category: p.category, cover: p.cover, order: p.order, w: p.w, h: p.h, createdAt: p.createdAt })),
  });
  const patient = o.c.patient;
  return { input, logo: brand.logo, isSafe: (text) => !leaksPatient(text, patient), lang: o.lang, sample };
}

/**
 * The film for these choices: the storyboard the case gives (`base`), and the same with the dentist's own changes applied (`board`: what is made and what the preview
 * shows). A line the dentist wrote goes through the same identity guard as every other line. The pieces of the engine used here are loaded by `loadStoryKit`'s caller
 * (`loadFilmPieces`), so this is synchronous and cheap enough to run on every change.
 */
export interface FilmPieces {
  buildStoryboard: typeof import('@/features/export/video/storyboard').buildStoryboard;
  applyEdits: typeof import('@/features/export/video/storyboard').applyEdits;
  outline: typeof import('@/features/export/video/storyboard').outline;
}

export async function loadFilmPieces(): Promise<FilmPieces> {
  const { buildStoryboard, applyEdits, outline } = await import('@/features/export/video/storyboard');
  return { buildStoryboard, applyEdits, outline };
}

export function boardOf(kit: StoryKit, pieces: Pick<FilmPieces, 'buildStoryboard' | 'applyEdits'>, ch: FilmChoices): { base: Storyboard; board: Storyboard } {
  const base = pieces.buildStoryboard(kit.input, { format: ch.format, length: ch.length, style: ch.style, brandLine: ch.brandLine, characters: ch.characters, hello: ch.hello });
  if (!ch.edits || Object.keys(ch.edits).length === 0) return { base, board: base };
  // The closing card carries the clinic's details and the CaseCapture line (which has its own switch and its own price): no edit, however old or odd, can take it out.
  const card = base.scenes.filter((s) => s.kind === 'card').map((s) => s.id);
  const edits: StoryEdits = { ...ch.edits, off: (ch.edits.off ?? []).filter((id) => !card.includes(id)), on: [...(ch.edits.on ?? []), ...card] };
  return { base, board: pieces.applyEdits(base, edits, { isSafe: kit.isSafe }) };
}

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
  /** Short (about 30 seconds of the best moments), full (the whole case, up to 90) or story (tooth by tooth, every picture, up to about 3 minutes). Default: short. */
  length?: VideoLength;
  /** The music. Default: calm when an audio context was given, none otherwise. */
  mood?: MusicMood;
  /** Draw "Made with CaseCapture" on the closing card. Default: true. */
  brandLine?: boolean;
  /** The animated dentist and patient open and close the film. Default: no. */
  characters?: boolean;
  /** The dentist's own hello for this case (from this device only). Default: none. */
  hello?: HelloClip | null;
  /** Force a way of recording (measuring only). Default: the best the browser has. */
  path?: 'auto' | 'webcodecs' | 'recorder';
  /** The dentist's changes from the studio (see `applyEdits`); applied to the storyboard before it is made. */
  edits?: CaseVideoStudio['edits'];
  signal?: AbortSignal;
  onProgress?: (p: VideoProgress) => void;
}

/** The made film and how it was made (the numbers feed the checks, never a server). */
export interface Made extends VideoResult {
  /** The shape that was made. */
  format: CaseVideoFormat;
}

export async function makeVideoOfCase(o: MakeOptions): Promise<Made> {
  const [kit, pieces, { makeCaseVideo }] = await Promise.all([loadStoryKit({ c: o.c, sp: o.sp, photos: o.photos, lang: o.lang }), loadFilmPieces(), import('@/features/export/video/engine')]);
  const { board } = boardOf(kit, pieces, { format: o.format, length: o.length ?? 'short', style: o.style ?? 'clean', brandLine: o.brandLine ?? true, characters: o.characters ?? false, hello: o.hello ? { seconds: helloSeconds(o.hello), aspect: o.hello.w > 0 && o.hello.h > 0 ? o.hello.w / o.hello.h : 9 / 16 } : null, edits: o.edits });
  const byId = new Map(o.photos.map((p) => [p.id, p.blob]));
  const result = await makeCaseVideo({
    storyboard: board,
    loadPhoto: async (id) => byId.get(id) ?? null,
    logo: kit.logo,
    audio: o.audio,
    mood: o.mood ?? (o.audio ? 'calm' : 'none'),
    hello: o.hello ?? null,
    path: o.path,
    signal: o.signal,
    onProgress: o.onProgress,
  });
  return { ...result, format: o.format };
}

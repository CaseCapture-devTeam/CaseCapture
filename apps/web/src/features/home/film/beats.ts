/**
 * The story of the home page film, as plain data: seven beats, the first is the finished result (the poster), the last is the call to action.
 * Everything that moves in a beat is worked out from the time since the beat began (`t`, in ms), never from its own timers, so the film can pause,
 * jump to a beat and show a beat as a still picture (reduced motion) from one clock.
 */

export type BeatId = 'result' | 'photos' | 'findings' | 'plan' | 'files' | 'patient' | 'end';

export interface Beat {
  id: BeatId;
  /** How long the beat runs (ms). 0 = the beat stays (the last one). */
  ms: number;
}

export const BEATS: readonly Beat[] = [
  { id: 'result', ms: 2600 },
  { id: 'photos', ms: 4200 },
  { id: 'findings', ms: 4600 },
  { id: 'plan', ms: 4400 },
  { id: 'files', ms: 6800 },
  { id: 'patient', ms: 3800 },
  { id: 'end', ms: 0 },
];

/** Where the story starts when a visitor picks a specialty: the beat after the poster. */
export const FIRST_STORY_BEAT = 1;

/** The whole film in seconds, as the title says it (the end card stays on screen and is not counted). */
export const FILM_SECONDS = Math.round(BEATS.reduce((a, b) => a + b.ms, 0) / 1000);

/** The five specialties shown first, in the order of the owner's list. "More…" shows the rest of the specialties that have a sample. */
export const FEATURED_SPECIALTIES = ['ortho', 'implant', 'cosmetic', 'endo', 'prostho'] as const;

/** The specialty the poster is made from before the visitor chooses one. */
export const DEFAULT_SPECIALTY = 'ortho';

/** The pictures of the film are made for these specialties (the ones with a drawn sample: every built-in one). */
export const FILM_SPECIALTIES = ['ortho', 'aligner', 'endo', 'perio', 'prostho', 'fullrehab', 'implant', 'surgery', 'pedo', 'cosmetic', 'resto', 'oralmed', 'tmd', 'sleep', 'general'] as const;
export type FilmSpecialty = (typeof FILM_SPECIALTIES)[number];

export const isFilmSpecialty = (id: unknown): id is FilmSpecialty => typeof id === 'string' && (FILM_SPECIALTIES as readonly string[]).includes(id);

/**
 * Scenes are drawn this many ms ahead of the beat's clock, so the first frame of every beat already shows the first things in place (never an empty card): what is
 * due in the first 0.5 s is simply there, the rest arrives as before.
 */
export const SCENE_LEAD_MS = 500;

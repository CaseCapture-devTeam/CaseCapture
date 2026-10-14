/**
 * What the film shows for one specialty in one language: a small data file (the drawn sample case's findings, plan and steps) and a few pictures, all made by
 * `scripts/film/gen.mjs` from the app's own drawing kit and export engines (so the slide, the PDF page, the web page and the patient page are the real outputs).
 * This file is its own chunk: the film asks for it (`import('./data')`) once the page has painted. The data file is fetched by address, the pictures are plain
 * image addresses; nothing is downloaded until a specialty is on show.
 */
import type { FilmSpecialty } from './beats';

export type FilmLang = 'en' | 'ar';

export interface FilmData {
  specialty: string;
  lang: FilmLang;
  specialtyName: string;
  caseType: string;
  patient: { name: string; age: string; cc: string };
  dentition: 'permanent' | 'mixed' | 'primary';
  /** Tooth (FDI) -> the findings on it (option ids of the tooth chart). Empty for a specialty with no tooth chart. */
  findings: Record<string, string[]>;
  planned: Record<string, string[]>;
  keyFindings: Array<{ text: string; flag: boolean }>;
  problem: Array<{ label: string; chips: string[] }>;
  /** Plan lines: what is planned, and the reason given for it (the problem it answers; empty when none was written). */
  plan: Array<{ label: string; values: string[]; why?: string }>;
  steps: Array<{ name: string; state: 'planned' | 'done' | 'skipped' }>;
  photos: Array<{ file: string; label: string }>;
  webFrames: number;
}

/** The addresses of the pictures of one specialty and language (hashed file names that Vite gives them). */
export interface FilmPictures {
  slide: string;
  pdf: string;
  web: string[];
  patient: string;
  photos: string[];
}

export interface FilmSet {
  data: FilmData;
  pictures: FilmPictures;
}

// Every file the film can show, by name. (`?url` = the address of the file, not its content; the addresses are text inside this chunk, the files are not downloaded.)
const FILES = import.meta.glob('./assets/*', { query: '?url&no-inline', import: 'default', eager: true }) as Record<string, string>;

const urlOf = (name: string): string => {
  const url = FILES[`./assets/${name}`];
  if (!url) throw new Error(`film file missing: ${name}`);
  return url;
};

export const hasFilmFile = (name: string): boolean => Object.hasOwn(FILES, `./assets/${name}`);

const cache = new Map<string, Promise<FilmSet>>();

/** The data file and the picture addresses of one specialty in one language. Remembered, so choosing a specialty twice loads nothing twice. */
export function loadFilmSet(specialty: FilmSpecialty | string, lang: FilmLang): Promise<FilmSet> {
  const key = `${specialty}.${lang}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const res = await fetch(urlOf(`${key}.json`));
      if (!res.ok) throw new Error(`film data ${key}: ${res.status}`);
      const data = (await res.json()) as FilmData;
      const web = Array.from({ length: Math.max(1, data.webFrames) }, (_, i) => urlOf(`${key}.web${i + 1}.webp`));
      return { data, pictures: { slide: urlOf(`${key}.slide.webp`), pdf: urlOf(`${key}.pdf.webp`), web, patient: urlOf(`${key}.patient.webp`), photos: data.photos.map((ph) => urlOf(ph.file)) } };
    })();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

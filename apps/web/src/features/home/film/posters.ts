/**
 * The three pictures of the poster (the "finished result" frame the film starts on and ends behind): the slide, a page of the PDF and the top of the web page of the
 * default specialty, in each language. They are the only pictures the page itself carries, so they are listed here by name, apart from the rest of the film's files
 * (`data.ts`, which is fetched later): a slow phone or a paused film still explains the product.
 */
import { DEFAULT_SPECIALTY } from './beats';
import type { FilmLang, FilmPictures } from './data';

const POSTER_FILES = import.meta.glob(
  [
    './assets/ortho.en.slide.webp',
    './assets/ortho.en.pdf.webp',
    './assets/ortho.en.web1.webp',
    './assets/ortho.ar.slide.webp',
    './assets/ortho.ar.pdf.webp',
    './assets/ortho.ar.web1.webp',
  ],
  { query: '?url&no-inline', import: 'default', eager: true },
) as Record<string, string>;

/** The addresses of the poster's three pictures in a language, known at once (nothing to wait for). */
export function posterPictures(lang: FilmLang): Pick<FilmPictures, 'slide' | 'pdf' | 'web'> {
  const f = (kind: string) => POSTER_FILES[`./assets/${DEFAULT_SPECIALTY}.${lang}.${kind}.webp`] ?? '';
  return { slide: f('slide'), pdf: f('pdf'), web: [f('web1')] };
}

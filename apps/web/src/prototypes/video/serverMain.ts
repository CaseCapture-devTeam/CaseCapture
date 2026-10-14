import '@/styles/index.css';
import { buildServerFilm } from './serverVideo';

declare global {
  interface Window {
    __film: { frame: (t: number) => void; ready: Promise<void> };
  }
}

const film = buildServerFilm(document.getElementById('stage') as HTMLElement);
const ready = (async () => {
  await Promise.all([document.fonts.load('700 100px Fraunces'), document.fonts.load('800 40px Inter'), document.fonts.load('500 40px Inter')]);
  const imgs = Array.from(document.images);
  await Promise.all(imgs.map((i) => i.decode().catch(() => undefined)));
  film.frame(0);
})();
window.__film = { frame: film.frame, ready };

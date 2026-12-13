/**
 * The film on the home page: a short story of a case (photos, findings, plan, the real files, the patient's page, then "Start free") in a box beside the headline,
 * with a row of specialties under it. This file is what the page carries at first: the box with its poster (the finished result, three small pictures), the
 * captions, the controls and the chips. The scenes that need real parts of the app are a separate chunk, fetched once the page has painted.
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { useMotionMode } from '@/features/motion/motion';
import { BEATS, DEFAULT_SPECIALTY, FEATURED_SPECIALTIES, FILM_SECONDS, FILM_SPECIALTIES, SCENE_LEAD_MS } from './beats';
import type { FilmPictures, FilmSet } from './data';
import { posterPictures } from './posters';
import { ALL_HOME, Devices } from './Devices';
import { EndCard } from './EndCard';
import { registerFilmWords } from './i18n';
import { COMPLETE, fillOf, lastIndex } from './logic';
import { Stage } from './Stage';
import { useFilmPlayer } from './useFilmPlayer';

registerFilmWords();

const FilmScenes = lazy(() => import('./FilmScenes'));
const warmScenes = () => import('./FilmScenes');
/** The data and pictures of a specialty: their own chunk, fetched only now. */
const loadFilmSet = (specialty: string, lang: 'en' | 'ar'): Promise<FilmSet> => import('./data').then((m) => m.loadFilmSet(specialty, lang));

/** Run `fn` when the browser has nothing better to do (soon after the first paint); returns how to cancel. */
function whenIdle(fn: () => void): () => void {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  if (typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(fn, { timeout: 1500 });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(fn, 400);
  return () => window.clearTimeout(id);
}

/** True while the visitor asked the browser to save data: nothing is fetched ahead of a tap. */
const savesData = (): boolean => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

const FEATURED = new Set<string>(FEATURED_SPECIALTIES);
const MORE_SPECIALTIES = FILM_SPECIALTIES.filter((id) => !FEATURED.has(id));

interface FilmSectionProps {
  /** The specialty the visitor chose (null = none yet: the film shows the default one and the sign-up links carry no specialty). */
  specialty: string | null;
  onSpecialty: (id: string) => void;
  /** Where "Start free" goes (it carries the chosen specialty). */
  registerHref: string;
  className?: string;
}

export function FilmSection({ specialty, onSpecialty, registerHref, className }: FilmSectionProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const rtl = lang === 'ar';
  // Motion: only "Off" shows still pictures. On a phone that asks for less motion ("Auto") the film plays all the same, gentler (see features/motion).
  const motion = useMotionMode();
  const still = motion.off;
  const gentle = motion.gentle;
  const shown = specialty ?? DEFAULT_SPECIALTY;

  const [set, setSet] = useState<FilmSet | null>(null);
  const [scenesReady, setScenesReady] = useState(false);
  const [broken, setBroken] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const restartOnLoad = useRef(false);
  const firstRun = useRef(true);

  const player = useFilmPlayer({ still, holdAtStart: !(scenesReady && set) });
  const { pos } = player;
  const beat = BEATS[pos.index]!;

  // The scenes' chunk, once the page has painted (not at all when the visitor saves data: then it waits for the first tap).
  useEffect(() => {
    if (savesData()) {
      setScenesReady(false);
      return;
    }
    return whenIdle(() => void warmScenes().then(() => setScenesReady(true), () => setBroken(true)));
  }, []);

  // The pictures and data of the specialty in the language in use.
  const restart = player.restartStory;
  useEffect(() => {
    let live = true;
    const run = () => {
      setLoading(shown);
      loadFilmSet(shown, lang).then(
        (s) => {
          if (!live) return;
          setSet(s);
          setLoading(null);
          if (savesData()) void warmScenes().then(() => live && setScenesReady(true));
          if (restartOnLoad.current) {
            restartOnLoad.current = false;
            restart();
          }
        },
        () => {
          if (!live) return;
          setLoading(null);
          setBroken(true);
        },
      );
    };
    // the first time waits for the page to be painted; a later choice starts at once
    const first = firstRun.current;
    firstRun.current = false;
    const cancel = first ? whenIdle(run) : (run(), () => undefined);
    return () => {
      live = false;
      cancel();
    };
  }, [shown, lang, restart]);

  // Something went wrong while loading: the film is not worth waiting for, the call to action is shown at once.
  const jump = player.jump;
  const isEnd = player.ended;
  useEffect(() => {
    if (broken && !isEnd) jump(lastIndex, { play: false });
  }, [broken, isEnd, jump]);

  const choose = (id: string) => {
    // the specialty on show again: no new files, the film simply plays again; another one plays from its first beat once its pictures are here
    if (id === shown) restart();
    else restartOnLoad.current = !still;
    onSpecialty(id);
  };

  // What the poster and the last card show: the three devices in their places. The chosen specialty's own pictures once they are here, the default ones before.
  const poster = posterPictures(lang);
  const pictures: Pick<FilmPictures, 'slide' | 'pdf' | 'web'> = set ? set.pictures : poster;
  const words = { powerpoint: t('home.film.scene.powerpoint'), pdf: t('home.film.scene.pdf'), web: t('home.film.scene.web') };
  const showScene = beat.id !== 'result' && beat.id !== 'end' && !!set && scenesReady;
  const ended = pos.index === lastIndex;
  const webAt = beat.id === 'result' && !still ? Math.min(2, Math.max(0, Math.floor((pos.t - 500) / 700))) : 0;
  const caption = t(`home.film.captions.${beat.id}`);
  const playLabel = ended ? t('home.film.replay') : player.playing ? t('home.film.pause') : t('home.film.play');
  const PlayIcon = ended ? RotateCcw : player.playing ? Pause : Play;
  const chipName = (id: string) => {
    if (FEATURED.has(id)) return t(`home.film.chips.${id}`);
    const sp = BUILT_IN_SPECIALTIES[id];
    return sp ? (rtl ? sp.nameAr : sp.name) : id;
  };

  const chip = (id: string) => {
    const on = specialty === id;
    return (
      <li key={id}>
        <button
          type="button"
          aria-pressed={on}
          onClick={() => choose(id)}
          data-film-specialty={id}
          className={cx(
            'flex min-h-11 items-center gap-2 rounded-full border py-1 pe-3.5 ps-1.5 text-[14px] font-semibold transition-colors duration-150',
            on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2',
          )}
        >
          <SpecialtyIcon id={id} size="sm" className="!rounded-full" />
          {chipName(id)}
        </button>
      </li>
    );
  };

  return (
    <div ref={player.rootRef} role="group" aria-label={t('home.film.region', { seconds: FILM_SECONDS })} className={className} data-testid="home-film" data-beat={beat.id} data-still={still || undefined} data-gentle={gentle || undefined}>
      <Stage
        note={t('home.film.sampleNote')}
        overlay={ended ? <EndCard href={registerHref} onAgain={player.replay} /> : undefined}
      >
        {showScene ? (
          <Suspense fallback={<Devices pictures={pictures} state={ALL_HOME} words={words} rtl={rtl} still gentle={gentle} />}>
            <FilmScenes key={`${beat.id}-${shown}`} beat={beat.id} set={set!} t={player.t >= COMPLETE ? player.t : player.t + SCENE_LEAD_MS} still={player.still || player.t >= COMPLETE} gentle={gentle} rtl={rtl} />
          </Suspense>
        ) : (
          <Devices pictures={pictures} state={{ ...ALL_HOME, webAt }} words={words} rtl={rtl} still={still} gentle={gentle} />
        )}
      </Stage>

      {/* The caption: big, one sentence per beat. The picture itself is hidden from screen readers; this line (a live region) tells what it shows. */}
      <div className="mt-4 min-h-[4rem]">
        <p
          key={beat.id}
          aria-hidden="true"
          data-testid="film-caption"
          className={cx('text-[20px] font-bold leading-snug tracking-[-0.01em] text-ink rtl:leading-[1.55] rtl:tracking-normal sm:text-[22px]', !still && 'film-caption-in')}
        >
          {caption}
        </p>
        <p className="sr-only" role="status" aria-live="polite" data-testid="film-live">
          {caption}
        </p>
      </div>

      <div className="mt-1 flex items-center gap-1">
        {!still && (
          <button
            type="button"
            onClick={player.toggle}
            aria-label={playLabel}
            data-testid="film-toggle"
            className="grid size-11 shrink-0 place-items-center rounded-full text-accent-text transition-colors hover:bg-accent-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <PlayIcon className="size-[18px]" aria-hidden />
          </button>
        )}
        <ol className="flex min-w-0 flex-1 items-center gap-1.5" aria-label={t('home.film.chapters')}>
          {BEATS.map((b, i) => {
            const on = i === pos.index;
            const fill = still ? (i <= pos.index ? 1 : 0) : fillOf(pos, i);
            return (
              <li key={b.id} className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => player.jump(i)}
                  aria-label={t('home.film.chapterOf', { n: i + 1, label: t(`home.film.labels.${b.id}`) })}
                  aria-current={on ? 'step' : undefined}
                  data-testid={`film-segment-${b.id}`}
                  className="grid h-11 w-full place-items-center rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <span className={cx('relative block w-full overflow-hidden rounded-full bg-accent/20 transition-[height] duration-150', on ? 'h-2' : 'h-1.5')}>
                    <span
                      className="absolute inset-0 block origin-left rounded-full bg-accent rtl:origin-right"
                      style={{ transform: `scaleX(${fill})`, transition: player.running ? 'transform 100ms linear' : 'none' }}
                    />
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {still && (
        <div className="mt-1 flex items-center gap-2" data-testid="film-still-controls">
          <button
            type="button"
            onClick={player.prev}
            disabled={pos.index === 0}
            className="inline-flex h-11 items-center justify-center rounded-xl border border-line bg-surface px-5 text-[15px] font-semibold text-ink transition-colors hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-40"
          >
            {t('home.film.back')}
          </button>
          <button
            type="button"
            onClick={player.next}
            disabled={ended}
            data-testid="film-next"
            className="inline-flex h-11 items-center justify-center rounded-xl bg-accent px-6 text-[15px] font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:pointer-events-none disabled:opacity-40"
          >
            {t('home.film.next')}
          </button>
          <span className="sr-only">{t('home.film.stillHint')}</span>
        </div>
      )}

      {/* See it for your specialty. */}
      <section aria-labelledby="film-pick-title" className="mt-6">
        <h2 id="film-pick-title" className="text-[16px] font-bold text-ink">
          {t('home.film.pickTitle')}
        </h2>
        <p className="mt-0.5 text-[13.5px] text-ink-3" aria-live="polite">
          {loading && loading !== DEFAULT_SPECIALTY ? t('home.film.loading') : t('home.film.pickHint')}
        </p>
        <ul aria-label={t('home.film.pickLabel')} className="mt-3 flex flex-wrap gap-2" aria-busy={loading !== null}>
          {FEATURED_SPECIALTIES.map(chip)}
          <li>
            <button
              type="button"
              aria-expanded={moreOpen}
              aria-controls="film-more"
              onClick={() => setMoreOpen((v) => !v)}
              data-testid="film-more"
              className="flex min-h-11 items-center rounded-full border border-dashed border-line-strong bg-bg px-4 text-[14px] font-semibold text-ink-2 transition-colors hover:bg-surface-2"
            >
              {moreOpen ? t('home.film.fewer') : t('home.film.more')}
            </button>
          </li>
        </ul>
        {(moreOpen || (specialty && !FEATURED.has(specialty))) && (
          <ul id="film-more" aria-label={t('home.film.pickLabel')} className="mt-2 flex flex-wrap gap-2" data-testid="film-more-list">
            {MORE_SPECIALTIES.map(chip)}
          </ul>
        )}
      </section>
    </div>
  );
}


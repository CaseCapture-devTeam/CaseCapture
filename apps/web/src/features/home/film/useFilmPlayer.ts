import { useCallback, useEffect, useRef, useState } from 'react';
import { advance, clampIndex, COMPLETE, isLast, lastIndex, START, type FilmPos } from './logic';
import { FIRST_STORY_BEAT } from './beats';

export interface FilmPlayerOptions {
  /** The visitor asked for less motion: no clock at all, every beat is a finished still picture. */
  still: boolean;
  /** The pictures of the story are not ready: the film waits at the end of the poster beat. */
  holdAtStart: boolean;
}

const TICK_MS = 100;

/**
 * The clock of the film. One position (beat and time into it) drives everything: the captions, the progress segments and the scenes. It runs only while the
 * film is playing AND on screen AND the tab is visible; scrolled away or in another tab it simply waits and carries on from the same moment.
 * Without motion (`still`) nothing runs: the visitor steps through the beats with Next and Back.
 */
export function useFilmPlayer({ still, holdAtStart }: FilmPlayerOptions) {
  const [pos, setPos] = useState<FilmPos>(START);
  const [playing, setPlaying] = useState(!still);
  // After a jump while paused (or in still mode) the beat is shown finished, not at its first instant.
  const [settled, setSettled] = useState(false);
  const [inView, setInView] = useState(true);
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const holdRef = useRef(holdAtStart);
  holdRef.current = holdAtStart;

  // Reduced motion switched on while the page is open: stop the clock at once.
  useEffect(() => {
    if (still) setPlaying(false);
  }, [still]);

  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  // The film stops by itself while it is scrolled out of sight.
  const ioRef = useRef<IntersectionObserver | null>(null);
  const rootRef = useCallback((el: HTMLElement | null) => {
    ioRef.current?.disconnect();
    ioRef.current = null;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setInView(!!e?.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    ioRef.current = io;
  }, []);
  useEffect(() => () => ioRef.current?.disconnect(), []);

  const ended = isLast(pos);
  const running = playing && !ended && inView && !hidden && !still;

  useEffect(() => {
    if (!running) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(now - last, 250);
      last = now;
      setPos((p) => advance(p, dt, holdRef.current));
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [running]);

  // The film is over: the play button turns into "play again".
  useEffect(() => {
    if (ended) setPlaying(false);
  }, [ended]);

  const jump = useCallback(
    (i: number, opts: { play?: boolean } = {}) => {
      const index = clampIndex(i);
      const play = opts.play ?? (!still && (playing || isLast(pos)));
      setPos({ index, t: 0 });
      setSettled(!play);
      setPlaying(play && index < lastIndex);
    },
    [playing, still, pos],
  );

  const play = useCallback(() => {
    if (still) return;
    if (isLast(pos)) {
      setPos(START);
      setSettled(false);
      setPlaying(true);
      return;
    }
    setSettled(false);
    setPlaying(true);
  }, [pos, still]);

  const pause = useCallback(() => setPlaying(false), []);

  /** The visitor chose a specialty: the story plays again from its first beat after the poster (still mode: it stays where it is, with the new pictures). */
  const restartStory = useCallback(() => {
    if (still) return;
    setPos({ index: FIRST_STORY_BEAT, t: 0 });
    setSettled(false);
    setPlaying(true);
  }, [still]);

  return {
    pos,
    playing,
    running,
    ended,
    /** The time scenes are drawn at: the real one while playing, "finished" for a still picture. */
    t: still || settled ? COMPLETE : pos.t,
    still,
    rootRef,
    play,
    pause,
    toggle: () => (playing ? pause() : play()),
    jump,
    next: () => jump(pos.index + 1, { play: false }),
    prev: () => jump(pos.index - 1, { play: false }),
    replay: () => {
      setPos(START);
      setSettled(false);
      setPlaying(!still);
    },
    restartStory,
  };
}

export type FilmPlayer = ReturnType<typeof useFilmPlayer>;

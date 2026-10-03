import { useCallback, useEffect, useRef, useState } from 'react';
import { SCENE_COUNT, SCENE_MS, afterScene, stepIndex, type Step } from './logic';

export interface StoryPlayer {
  /** 0 to `count - 1` are the scenes; `count` is the finale with the call to action. */
  index: number;
  playing: boolean;
  finished: boolean;
  /** Changes whenever the progress bar has to start over (a new scene or a replay). */
  runKey: string;
  toggle: () => void;
  step: (s: Step) => void;
  goTo: (i: number) => void;
  replay: () => void;
}

/**
 * The story's clock. It plays a scene for `durationMs`, then moves on; pausing keeps the time left in the scene.
 * It pauses by itself while the tab is hidden and carries on when the dentist is back. Reduced motion does NOT stop it: the story
 * still advances by itself (the drawings then only cross-fade) and the pause button stays, which is what WCAG asks of moving
 * content. A touch, a swipe or a scroll never stops it either; only the pause button, the finale or a hidden tab do.
 * `onFinish` is called each time the finale is reached.
 */
export function useStoryPlayer({
  count = SCENE_COUNT,
  durationMs = SCENE_MS,
  loop,
  startAt = 0,
  onFinish,
}: {
  count?: number;
  durationMs?: number;
  loop: boolean;
  startAt?: number;
  onFinish?: () => void;
}): StoryPlayer {
  const [index, setIndex] = useState(startAt);
  const [playing, setPlaying] = useState(true);
  const [round, setRound] = useState(0);
  // Time already spent in the current scene (so a pause and a resume do not start the scene over).
  const spent = useRef(0);
  // Bumped whenever the scene restarts, so a clock that is being torn down does not add its time to the new scene.
  const epoch = useRef(0);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const resumeWhenVisible = useRef(false);
  const finish = useRef(onFinish);
  finish.current = onFinish;

  const goTo = useCallback(
    (i: number) => {
      spent.current = 0;
      epoch.current += 1;
      setIndex(Math.max(0, Math.min(i, count)));
      setRound((r) => r + 1);
    },
    [count],
  );
  const step = useCallback((s: Step) => goTo(stepIndex(index, s, count)), [goTo, index, count]);

  // The clock.
  useEffect(() => {
    if (!playing || index >= count) return;
    const startedAt = Date.now();
    const mine = epoch.current;
    const id = setTimeout(() => {
      spent.current = 0;
      epoch.current += 1;
      const next = afterScene(index, loop, count);
      setIndex(next);
      setRound((r) => r + 1);
      if (next >= count) setPlaying(false);
    }, Math.max(0, durationMs - spent.current));
    return () => {
      clearTimeout(id);
      if (epoch.current === mine) spent.current += Date.now() - startedAt;
    };
  }, [playing, index, round, loop, count, durationMs]);

  // Pause while the tab is hidden.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        // A phone can report "hidden" more than once; the second report must not forget that we were playing.
        resumeWhenVisible.current = resumeWhenVisible.current || playingRef.current;
        setPlaying(false);
      } else if (resumeWhenVisible.current) {
        resumeWhenVisible.current = false;
        setPlaying(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // The finale was reached (by time, a step, a dot or Skip).
  useEffect(() => {
    if (index >= count) {
      setPlaying(false);
      finish.current?.();
    }
  }, [index, count]);

  const toggle = useCallback(() => {
    // A pause chosen by the dentist is never undone by a tab coming back.
    resumeWhenVisible.current = false;
    setPlaying((p) => !p);
  }, []);

  const replay = useCallback(() => {
    goTo(0);
    setPlaying(true);
  }, [goTo]);

  return { index, playing, finished: index >= count, runKey: `${index}-${round}`, toggle, step, goTo, replay };
}

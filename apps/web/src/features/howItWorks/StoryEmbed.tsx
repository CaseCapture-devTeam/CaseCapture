import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { ChevronRight, Pause, Play } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { useMotionMode } from '@/features/motion/motion';
import { SCENES, Stage } from './Illustrations';
import { SCENE_MS, allScenesInPartOrder, scenesFor, sceneLabel } from './logic';
import { useStoryFlags } from './storyFlags';
import { useStoryPlayer } from './useStoryPlayer';


/**
 * The "How it works" story as a small, always-playing loop for the sign-in and sign-up screens (loaded lazily, so the form never waits).
 *  - `panel`: inside the big brand panel (wide screens): the picture, the step label, the headline and one line.
 *  - `strip`: a compact card above the form on phones and tablets: a small picture, the headline and a "See how it works" link.
 * It plays by itself in a loop (also in gentle motion, where the drawings only fade, and when Motion is Off, where they stand finished), has tiny progress segments and a pause button,
 * and the picture opens the full /how-it-works page. Sizes are fixed by CSS alone (see `StoryEmbedSkeleton`) so nothing moves when it arrives.
 */
export default function StoryEmbed({ variant }: { variant: 'panel' | 'strip' }) {
  const { t } = useTranslation();
  const mm = useMotionMode();
  // calm: the drawings only fade in (gentle motion and Off); the little progress fills keep running unless Motion is Off.
  const calm = !mm.full;
  const fills = !mm.off;
  const flags = useStoryFlags();
  const mine = useMemo(() => scenesFor(flags), [flags]);
  const count = mine.length;
  const segments = useMemo(() => Array.from({ length: count }, (_, i) => i), [count]);
  const player = useStoryPlayer({ loop: true, count });
  // Every scene, part by part (the same order as the full story's three parts).
  const order = useMemo(() => allScenesInPartOrder(mine), [mine]);
  const sceneNo = order[Math.min(player.index, count - 1)] ?? 1;
  const Scene = SCENES[sceneNo - 1]!;
  const label = sceneLabel(sceneNo - 1, t);
  const title = t(`howItWorks.s${sceneNo}Title`);
  const body = t(`howItWorks.s${sceneNo}Body`);
  const panel = variant === 'panel';

  const picture = (
    <Link
      to="/how-it-works"
      aria-label={t('howItWorks.seeHow')}
      title={t('howItWorks.seeHow')}
      tabIndex={panel ? undefined : -1}
      aria-hidden={panel ? undefined : true}
      className="block rounded-[20px] outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-transparent"
      data-testid="story-embed-link"
    >
      <Stage className={cx(panel ? 'aspect-[9/7] w-full !rounded-[20px] ring-1 ring-white/20' : 'h-[5rem] w-[6.5rem] !rounded-xl !shadow-none ring-1 ring-white/25')}>
        <Scene key={player.runKey} calm={calm} />
      </Stage>
    </Link>
  );

  const progress = (
    <div aria-hidden="true" className="flex min-w-0 flex-1 gap-[3px]" data-testid="story-embed-progress">
      {segments.map((i) => {
        const current = i === player.index;
        const done = i < player.index;
        return (
          <span key={i} className="block h-1 flex-1 overflow-hidden rounded-full bg-white/25">
            <span
              key={current ? player.runKey : 'static'}
              className={cx('block h-full w-full origin-left rounded-full bg-white rtl:origin-right', current && fills && 'story-fill')}
              data-fill={done ? 'done' : current ? (fills ? 'running' : 'done') : 'empty'}
              style={
                current && fills
                  ? { animationDuration: `${SCENE_MS}ms`, animationPlayState: player.playing ? 'running' : 'paused' }
                  : { transform: `scaleX(${done || (current && !fills) ? 1 : 0})` }
              }
            />
          </span>
        );
      })}
    </div>
  );

  const PlayPauseIcon = player.playing ? Pause : Play;
  const pause = (
    <button
      type="button"
      onClick={player.toggle}
      aria-label={player.playing ? t('howItWorks.pause') : t('howItWorks.play')}
      title={player.playing ? t('howItWorks.pause') : t('howItWorks.play')}
      className="grid size-11 shrink-0 place-items-center rounded-full text-white outline-none transition-colors duration-150 hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white"
      data-testid="story-embed-pause"
    >
      <PlayPauseIcon className="size-[18px] rtl:-scale-x-100" aria-hidden />
    </button>
  );

  if (panel) {
    return (
      <div data-testid="story-embed" data-variant="panel" role="group" aria-label={t('howItWorks.embedLabel')}>
        {picture}
        <div className="mt-4 min-h-[8.75rem]">
          <motion.div key={sceneNo} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3, ease: 'easeOut' }}>
            <p className="text-[12.5px] font-semibold text-white tnum" data-testid="story-embed-label">
              {label}
            </p>
            <p className="mt-1 text-[20px] font-bold leading-[1.2] tracking-[-0.01em] text-white" data-testid="story-embed-title">
              {title}
            </p>
            <p className="mt-1.5 text-[14px] leading-snug text-white">{body}</p>
          </motion.div>
        </div>
        <div className="-mt-1 flex items-center gap-1">
          {progress}
          {pause}
        </div>
      </div>
    );
  }

  return (
    <div data-testid="story-embed" data-variant="strip" role="group" aria-label={t('howItWorks.embedLabel')} className="flex gap-2.5 rounded-2xl bg-grad-hero p-1.5 text-white shadow-md">
      {/* The picture is a mouse/touch shortcut to the same place as the text link beside it, so it is not a second tab stop. */}
      {picture}
      <div className="flex min-w-0 flex-1 flex-col justify-between">
        <Link to="/how-it-works" className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-white" data-testid="story-embed-textlink">
          <motion.span key={sceneNo} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3, ease: 'easeOut' }} className="block">
            <span className="line-clamp-2 block h-[2rem] text-[13.5px] font-bold leading-[1.15] text-white" data-testid="story-embed-title">
              {title}
            </span>
          </motion.span>
          <span className="mt-0.5 inline-flex items-center gap-0.5 text-[12.5px] font-semibold text-white underline underline-offset-2">
            {t('howItWorks.seeHow')}
            <ChevronRight className="size-3.5 rtl:rotate-180" aria-hidden />
          </span>
        </Link>
        <div className="-my-1.5 flex items-center gap-1">
          {progress}
          {pause}
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pause, Play } from 'lucide-react';
import { SCENES, Stage } from '@/features/howItWorks/Illustrations';
import { useStoryPlayer } from '@/features/howItWorks/useStoryPlayer';

/**
 * One drawn scene of the "How it works" story, playing by itself in a loop inside a guide sheet. THIS FILE IS THE ONLY PLACE the guide touches the story's
 * drawings and clock, and it is loaded on demand (see `GuideSheet`), so none of that code is part of the editor's first load. It reuses the story's own
 * scene components and player (`useStoryPlayer` with one scene on a loop: it pauses by itself while the tab is hidden, and the sheet closing unmounts it).
 * The scenes are drawings, so there is no sound to mute. With reduced motion nothing plays by itself: the scene shows as a still picture (every piece in
 * its final place) and the Play button plays it, as a gentle fade, on request.
 */
export default function GuideScene({ sceneNo, calm }: { sceneNo: number; calm: boolean }) {
  const { t } = useTranslation();
  const Scene = SCENES[sceneNo - 1];
  // Reduced motion: still until the dentist asks. Otherwise it plays at once.
  const [started, setStarted] = useState(!calm);
  const player = useStoryPlayer({ loop: true, count: 1 });
  if (!Scene) return null;

  const running = started && player.playing;
  const toggle = () => {
    if (!started) {
      setStarted(true);
      player.replay();
    } else player.toggle();
  };
  const label = running ? t('howItWorks.pause') : t('howItWorks.play');
  const Icon = running ? Pause : Play;

  return (
    <div className="relative size-full" data-guide-scene={sceneNo} data-state={!started ? 'still' : running ? 'playing' : 'paused'}>
      <Stage className="size-full !rounded-2xl !shadow-none ring-1 ring-line">
        {/* A new key restarts the drawing for each round of the loop; the still picture has its own key so Play starts it from the top. */}
        <Scene key={started ? player.runKey : 'still'} calm={calm} />
      </Stage>
      <button
        type="button"
        onClick={toggle}
        aria-label={label}
        title={label}
        data-guide-playpause
        className="absolute bottom-1 end-1 grid size-11 place-items-center rounded-full text-white outline-none transition-colors duration-150 hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white"
      >
        <span className="grid size-8 place-items-center rounded-full bg-white/20">
          <Icon className="size-4 rtl:-scale-x-100" aria-hidden />
        </span>
      </button>
    </div>
  );
}

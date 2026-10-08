import { useCallback, useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Languages, Moon, Pause, Play, Plus, RotateCcw, Sparkles, Sun, SunMoon } from 'lucide-react';
import { BrandLogo } from '@/ui/BrandLogo';
import { Button, IconButton, cx } from '@/ui/primitives';
import { setLang } from '@/i18n';
import { PHONE_QUERY, useMediaQuery } from '@/lib/hooks';
import { PhoneStatus } from '@/app/PhoneStatus';
import { useTheme } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useNewCase } from '@/features/cases/newCase';
import { FinaleArt, PartEndArt, SCENES, Stage } from './Illustrations';
import {
  SCENE_MS, defaultView, firstUnwatchedPart, nextPart, parseLoop, partOfScene, partScenes, scenesFor, sceneLabel, stepForKey, stepForSwipe, trackFor, viewFromAddress,
  type Dir, type PartId, type StoryView,
} from './logic';
import { useStoryFlags } from './storyFlags';
import { markStorySeen, markStoryWatched, markWhatsNewSeen } from './autoShow';
import { allPartsWatched, useWatchedParts } from './watched';
import { PartCards } from './PartCards';
import { WhatsNewDialog } from '@/features/whatsNew/WhatsNewDialog';
import { useStoryPlayer } from './useStoryPlayer';

const REDUCED = '(prefers-reduced-motion: reduce)';

const linkBtn = (variant: 'primary' | 'secondary' | 'ghost') =>
  cx(
    'inline-flex h-12 shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-xl px-5 text-[15px] font-semibold',
    'transition-[background-color,border-color,color,transform] duration-150 ease-out active:translate-y-px',
    variant === 'primary' && 'bg-accent text-on-accent shadow-sm hover:bg-accent-hover',
    variant === 'secondary' && 'border border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2',
    variant === 'ghost' && 'text-ink-2 hover:bg-surface-2 hover:text-ink',
  );

/**
 * "How it works": the animated story (what the dentist does and what they get), used to guide new dentists and as a marketing piece. It is told in three
 * short parts, cut by topic (see `STORY_PARTS` in logic.ts), chosen with three cards above the player; the player plays ONE part, with that part's own
 * progress, counter and controls, and stops on an end card that offers the next part (nothing continues by itself). It is one page for both uses: signed in it
 * sits inside the app (side menu stays) and the last part ends with "Start your first case"; signed out (`standalone`) it is a clean full-screen page that ends
 * with "Create a free account" and "Log in".
 * It always plays by itself, at every width: reduced motion only swaps the movement for gentle fades (the pause button stays), and a touch or a swipe never
 * stops it. The tab opens on the first part not yet watched. Links: `?part=N` opens a part, `?scene=N` (today's scene numbers) the part that scene is in,
 * `?since=N` the short "What's new" playlist of the scenes added after story version N, and `?loop=1` is the clean recording / embed mode that plays over and
 * over (one part with `?part=N`, otherwise every scene part by part) with no cards and no buttons.
 * A signed-in dentist also has a quiet "What's new" button (the dated list of every improvement, see features/whatsNew) that plays its playlist or one scene right here, without a new address.
 */
export default function HowItWorksPage({ standalone = false }: { standalone?: boolean }) {
  const { t, i18n } = useTranslation();
  const loc = useLocation();
  const [params] = useSearchParams();
  const signedIn = useSession((s) => s.status === 'signedIn');
  const { mode, setMode } = useTheme();
  const calm = useMediaQuery(REDUCED);
  const phone = useMediaQuery(PHONE_QUERY);
  const loop = parseLoop(params.get('loop'));
  const flags = useStoryFlags();
  const scenes = useMemo(() => scenesFor(flags), [flags]);
  // The "What's new" sheet that the quiet link below the title opens at any time (signed in only: it is about the dentist's own app).
  const [newsOpen, setNewsOpen] = useState(false);
  // Opened by itself right after the first sign-in (see autoShow): "Skip" then goes straight on to Home.
  const welcome = (loc.state as { welcome?: boolean } | null)?.welcome === true;
  const titleId = useId();

  const { watched, ready, markWatched } = useWatchedParts();
  // What the address asks for. Only the first value counts: later changes to the address do not yank the dentist to another scene.
  const asked = useMemo(
    () => viewFromAddress({ part: params.get('part'), scene: params.get('scene'), since: params.get('since'), team: params.get('team'), loop }, flags),
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // What opens: the address, else the first part not yet watched (which needs the device note, so a signed-in dentist waits a moment for it). Decided once.
  const opened = useRef<StoryView | null>(null);
  if (opened.current === null && (asked !== null || ready)) opened.current = asked ?? defaultView(watched);
  // What the dentist chose since: a card, or Play on an end card. `id` restarts the player even when the same part is chosen again.
  const [picked, setPicked] = useState<{ view: StoryView; id: number; viaEnd: boolean } | null>(null);
  // The player is on an end card (the selected card then says "Finished" instead of "Now playing").
  const [ended, setEnded] = useState(false);
  const chosen = picked?.view ?? opened.current;
  const track = useMemo(() => (chosen ? trackFor(chosen, flags) : []), [chosen, flags]);
  // A playlist with nothing in it (the switches changed under it) falls back to the part the dentist is due.
  const view: StoryView | null = chosen && track.length === 0 ? defaultView(watched) : chosen;
  const played = view && track.length === 0 ? trackFor(view, flags) : track;

  const pickPart = useCallback((part: PartId, viaEnd = false) => setPicked((p) => ({ view: { kind: 'part', part, startAt: 0 }, id: (p?.id ?? 0) + 1, viaEnd })), []);
  // From the "What's new" sheet: the playlist, or one scene (its part, opened at that scene). The page reads its address only once, so these switch the player directly.
  const watchNews = useCallback((since: number, team: number) => setPicked((p) => ({ view: { kind: 'news', since, team }, id: (p?.id ?? 0) + 1, viaEnd: false })), []);
  const watchScene = useCallback(
    (scene: number) => {
      const part = partOfScene(scene, scenes);
      if (part) setPicked((p) => ({ view: { kind: 'part', part, startAt: Math.max(0, partScenes(part, scenes).indexOf(scene)) }, id: (p?.id ?? 0) + 1, viaEnd: false }));
    },
    [scenes],
  );
  const onPartEnd = useCallback(
    (part: PartId) => {
      markStorySeen();
      // Seeing every part is seeing every scene of this story version, so the one-time "See what's new" chip is done too.
      if (allPartsWatched(markWatched(part))) void markWhatsNewSeen();
    },
    [markWatched],
  );

  // The page title (and put it back for the next page).
  useEffect(() => {
    const prev = document.title;
    document.title = t('howItWorks.docTitle');
    return () => {
      document.title = prev;
    };
  }, [t, i18n.language]);

  // Focus: the page's heading when it opens (not while recording).
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!loop) headingRef.current?.focus({ preventScroll: true });
  }, [loop]);

  const nextMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : SunMoon;

  return (
    <div
      className={cx(
        '@container flex flex-col bg-bg',
        standalone ? 'min-h-dvh' : 'min-h-[calc(100dvh-72px-env(safe-area-inset-bottom))] md:min-h-dvh',
      )}
      data-testid="how-it-works"
      data-mode={loop ? 'loop' : standalone ? 'public' : 'app'}
    >
      {/* Inside the app on a phone there is no side menu, so the sync icon and the bell sit at the end of the first row. */}
      {!standalone && phone && (
        <div className="flex justify-end px-4 pt-3">
          <PhoneStatus />
        </div>
      )}
      {standalone && !loop && (
        <header className="mx-auto flex w-full max-w-[1200px] items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-10">
          <Link to="/" aria-label="CaseCapture" className="inline-flex min-h-11 items-center rounded-lg">
            <BrandLogo variant="full" className="h-9 w-auto" />
          </Link>
          <div className="flex items-center gap-1">
            <IconButton label={i18n.language === 'ar' ? 'English' : 'العربية'} className="!size-11" onClick={() => setLang(i18n.language === 'ar' ? 'en' : 'ar')}>
              <Languages className="size-5" />
            </IconButton>
            <IconButton label={t(`settings.${mode}`)} className="!size-11" onClick={() => setMode(nextMode)}>
              <ThemeIcon className="size-5" />
            </IconButton>
            {!signedIn && (
              <Link to="/login" className={linkBtn('ghost')}>
                {t('howItWorks.login')}
              </Link>
            )}
          </div>
        </header>
      )}

      <div className={cx('mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-10', loop ? 'pt-2' : 'pt-1')}>
        <div className="flex items-center justify-between gap-3">
          <h1
            id={titleId}
            ref={headingRef}
            tabIndex={-1}
            className={cx('text-[13px] font-bold uppercase tracking-[0.1em] text-accent-text outline-none', loop ? 'sr-only' : 'max-sm:sr-only')}
          >
            {t('howItWorks.title')}
          </h1>
          {!loop && view?.kind === 'news' && (
            <p data-testid="story-news-tag" className="inline-flex h-7 items-center gap-1.5 rounded-full bg-accent-soft px-3 text-[12.5px] font-semibold text-accent-text">
              <Sparkles className="size-3.5" aria-hidden />
              {t('howItWorks.whatsNewTag')}
            </p>
          )}
          {/* A quiet, permanent door to the list of every improvement. */}
          {!loop && signedIn && (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setNewsOpen(true)}
              data-testid="whats-new-open"
              className="-me-2 ms-auto inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-[13.5px] font-semibold text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
            >
              <Sparkles className="size-4 text-accent-text" aria-hidden />
              {t('howItWorks.newsOpen')}
            </button>
          )}
        </div>
        {!loop && view && <PartCards selected={view.kind === 'part' ? view.part : null} watched={watched} scenes={scenes} calm={calm} finished={ended} onPick={(part) => pickPart(part)} />}
      </div>

      {!loop && signedIn && <WhatsNewDialog open={newsOpen} onOpenChange={setNewsOpen} onWatchNews={watchNews} onWatchScene={watchScene} />}

      {view ? (
        <PartPlayer
          key={`${picked?.id ?? 0}`}
          view={view}
          track={played}
          loop={loop}
          welcome={welcome}
          titleId={titleId}
          calm={calm}
          focusControls={picked?.viaEnd === true}
          watched={watched}
          onPick={pickPart}
          onPartEnd={onPartEnd}
          onEndedChange={setEnded}
        />
      ) : (
        <div className="flex-1" />
      )}
    </div>
  );
}

/**
 * The player for ONE track of scenes (a part, the "What's new" playlist, or every scene in the clean loop). It starts over whenever the page gives it a new key.
 * Its progress segments, counter, buttons, keys and swipes all stay inside the track; at the end it stops on an end card and never moves on by itself.
 */
function PartPlayer({
  view, track, loop, welcome, titleId, calm, focusControls, watched, onPick, onPartEnd, onEndedChange,
}: {
  view: StoryView;
  track: readonly number[];
  loop: boolean;
  welcome: boolean;
  titleId: string;
  calm: boolean;
  focusControls: boolean;
  watched: readonly PartId[];
  onPick: (part: PartId, viaEnd?: boolean) => void;
  onPartEnd: (part: PartId) => void;
  onEndedChange: (ended: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const signedIn = useSession((s) => s.status === 'signedIn');
  const showNew = useNewCase((s) => s.show);
  const dir: Dir = i18n.dir() === 'rtl' ? 'rtl' : 'ltr';
  const total = track.length;
  // "Skip to the end" ends the part without watching it: that is not a tick on the card.
  const skipped = useRef(false);
  const onFinish = () => {
    if (skipped.current) {
      skipped.current = false;
      return;
    }
    if (view.kind === 'part') onPartEnd(view.part);
    else if (view.kind === 'news') markStoryWatched();
  };
  const player = useStoryPlayer({ loop, startAt: view.kind === 'news' ? 0 : view.startAt, count: total, onFinish });
  const { index, finished } = player;
  useEffect(() => {
    onEndedChange(finished);
    return () => onEndedChange(false);
  }, [finished, onEndedChange]);

  const skip = () => {
    markStoryWatched();
    if (welcome) nav('/', { replace: true });
    else {
      skipped.current = true;
      player.goTo(total);
    }
  };

  // Keyboard: the arrow keys follow the reading direction (mirrored in Arabic).
  const stepRef = useRef(player.step);
  stepRef.current = player.step;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]')) return;
      const s = stepForKey(e.key, dir);
      if (!s) return;
      e.preventDefault();
      stepRef.current(s);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dir]);

  // Swipe: a clear sideways drag; towards the start of the line goes forward.
  const down = useRef<{ x: number; y: number } | null>(null);
  const onDown = (e: ReactPointerEvent) => {
    if (e.pointerType === 'mouse') return;
    down.current = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: ReactPointerEvent) => {
    const from = down.current;
    down.current = null;
    if (!from) return;
    const s = stepForSwipe(e.clientX - from.x, e.clientY - from.y, dir);
    if (s) player.step(s);
  };

  // The end card is only ever on screen because the part ended (or was skipped / stepped to), so it takes focus as it appears.
  const endRef = useCallback((el: HTMLHeadingElement | null) => el?.focus({ preventScroll: true }), []);
  // After "Play" on an end card the card is gone, so the keyboard lands on the new part's pause button instead of on nothing.
  const toggleRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusControls) toggleRef.current?.focus({ preventScroll: true });
  }, [focusControls]);

  const sceneNo = track[Math.min(index, total - 1)] ?? 1;
  const title = t(`howItWorks.s${sceneNo}Title`);
  const body = t(`howItWorks.s${sceneNo}Body`);
  const label = sceneLabel(sceneNo - 1, t);
  const Scene = SCENES[sceneNo - 1]!;
  const position = Math.min(index, total - 1) + 1;

  // What the end card offers: the next part, or (after the last part) the call to action, or (after the "What's new" playlist) the whole story.
  const next = view.kind === 'part' ? nextPart(view.part) : null;
  const endKind: 'next' | 'finale' | 'news' = view.kind === 'news' ? 'news' : next ? 'next' : 'finale';
  const finaleBody = t(signedIn ? 'howItWorks.finaleBodyIn' : 'howItWorks.finaleBodyOut');
  const nextTitle = next ? t(`howItWorks.part${next}Title`) : '';
  const nextMessage = next ? t(`howItWorks.part${next}Message`) : '';
  const newsBody = t('howItWorks.whatsNewEndBody');
  const wholeStory = () => onPick(firstUnwatchedPart(watched), true);
  const announcement = !finished
    ? t('howItWorks.announce', { n: position, total, title, body })
    : endKind === 'next'
      ? t('howItWorks.announcePartEnd', { n: view.kind === 'part' ? view.part : 1, title: nextTitle, body: nextMessage })
      : endKind === 'news'
        ? t('howItWorks.announceNewsEnd', { body: newsBody })
        : t('howItWorks.announceFinale', { body: finaleBody });

  const PlayPauseIcon = player.playing ? Pause : Play;
  const motionIn = calm ? { opacity: 0 } : { opacity: 0, y: 10 };
  const motionOut = calm ? { opacity: 0 } : { opacity: 0, y: -6 };
  const fade = { duration: calm ? 0.35 : 0.25, ease: 'easeOut' } as const;
  const endTitle = 'text-[28px] font-bold leading-[1.15] tracking-[-0.02em] text-ink outline-none @min-[860px]:text-[40px]';
  const endBody = 'mt-2.5 max-w-[34rem] text-[15.5px] leading-relaxed text-ink-2 @min-[860px]:text-[17px]';

  return (
    <>
      <section
        aria-labelledby={titleId}
        data-view={view.kind === 'part' ? `part-${view.part}` : view.kind}
        className={cx(
          'mx-auto flex w-full max-w-[1200px] flex-1 flex-col justify-center gap-5 px-4 pb-6 sm:px-6 lg:px-10',
          loop ? 'pt-2' : 'pt-2 sm:pt-4',
          '@min-[860px]:grid @min-[860px]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] @min-[860px]:items-center @min-[860px]:gap-14',
        )}
        style={{ touchAction: 'pan-y' }}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerCancel={() => (down.current = null)}
      >
        {/* Words, progress and buttons */}
        <div className="flex min-w-0 flex-col">
          <div className="min-h-[11.5rem] @min-[860px]:min-h-[15rem]">
            <AnimatePresence mode="wait" initial={false}>
              {finished ? (
                <motion.div key="end" data-testid="story-end" data-end={endKind} initial={motionIn} animate={{ opacity: 1, y: 0 }} exit={motionOut} transition={fade}>
                  {endKind === 'next' && next && (
                    <>
                      <h2 ref={endRef} tabIndex={-1} className={endTitle}>
                        {t('howItWorks.nextPart', { title: nextTitle })}
                      </h2>
                      <p className={endBody}>{nextMessage}</p>
                      <div className="mt-5 flex flex-wrap items-center gap-3">
                        <Button
                          variant="primary"
                          size="lg"
                          icon={<Play className="size-5 rtl:-scale-x-100" aria-hidden />}
                          aria-label={t('howItWorks.playPart', { n: next, title: nextTitle })}
                          onClick={() => onPick(next, true)}
                        >
                          {t('howItWorks.play')}
                        </Button>
                        <Button variant="ghost" size="lg" icon={<RotateCcw className="size-5 rtl:-scale-x-100" aria-hidden />} onClick={player.replay}>
                          {t('howItWorks.replayPart')}
                        </Button>
                      </div>
                    </>
                  )}
                  {endKind === 'news' && (
                    <>
                      <h2 ref={endRef} tabIndex={-1} className={endTitle}>
                        {t('howItWorks.whatsNewEndTitle')}
                      </h2>
                      <p className={endBody}>{newsBody}</p>
                      <div className="mt-5 flex flex-wrap items-center gap-3">
                        <Button variant="primary" size="lg" icon={<Play className="size-5 rtl:-scale-x-100" aria-hidden />} onClick={wholeStory}>
                          {t('howItWorks.seeWholeStory')}
                        </Button>
                        <Button variant="ghost" size="lg" icon={<RotateCcw className="size-5 rtl:-scale-x-100" aria-hidden />} onClick={player.replay}>
                          {t('howItWorks.replay')}
                        </Button>
                      </div>
                    </>
                  )}
                  {endKind === 'finale' && (
                    <>
                      <h2 ref={endRef} tabIndex={-1} className={endTitle}>
                        {t('howItWorks.finaleTitle')}
                      </h2>
                      <p className={endBody}>{finaleBody}</p>
                      <div className="mt-5 flex flex-wrap items-center gap-3">
                        {signedIn ? (
                          <>
                            <Button variant="primary" size="lg" icon={<Plus className="size-5" aria-hidden />} onClick={showNew}>
                              {t('howItWorks.startCase')}
                            </Button>
                            <Link to="/" className={linkBtn('ghost')}>
                              {t('howItWorks.backHome')}
                            </Link>
                          </>
                        ) : (
                          <>
                            <Link to="/register" className={linkBtn('primary')}>
                              {t('howItWorks.register')}
                            </Link>
                            <Link to="/login" className={linkBtn('secondary')}>
                              {t('howItWorks.login')}
                            </Link>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </motion.div>
              ) : (
                <motion.div key={sceneNo} data-scene={sceneNo} initial={motionIn} animate={{ opacity: 1, y: 0 }} exit={motionOut} transition={fade}>
                  <p className="mb-2 text-[13px] font-semibold text-ink-3 tnum" data-testid="story-step-label">{label}</p>
                  <h2 className="text-[28px] font-bold leading-[1.15] tracking-[-0.02em] text-ink @min-[860px]:text-[40px]">{title}</h2>
                  <p className="mt-2.5 max-w-[34rem] text-[15.5px] leading-relaxed text-ink-2 @min-[860px]:text-[17px]">{body}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Progress: one segment per scene of this part; the current one fills while it plays */}
          <div role="group" aria-label={t('howItWorks.progress')} className="mt-4 flex gap-1.5">
            {track.map((n, i) => {
              const done = finished || i < index;
              const current = !finished && i === index;
              const goLabel = t('howItWorks.goTo', { n: i + 1, title: t(`howItWorks.s${n}Title`) });
              return (
                <button
                  key={n}
                  type="button"
                  aria-label={goLabel}
                  title={goLabel}
                  aria-current={current ? 'step' : undefined}
                  onClick={() => player.goTo(i)}
                  className="group grid h-11 min-w-0 flex-1 items-center rounded-md"
                  data-segment={n}
                >
                  <span className="block h-1.5 overflow-hidden rounded-full bg-line transition-[height] duration-150 group-hover:h-2">
                    <span
                      key={current ? player.runKey : 'static'}
                      className={cx('block h-full w-full rounded-full bg-accent', current && !calm && 'story-fill')}
                      data-fill={done ? 'done' : current ? (calm ? 'done' : 'running') : 'empty'}
                      style={
                        current && !calm
                          ? { animationDuration: `${SCENE_MS}ms`, animationPlayState: player.playing ? 'running' : 'paused' }
                          : { transform: `scaleX(${done || (current && calm) ? 1 : 0})`, transformOrigin: dir === 'rtl' ? 'right' : 'left' }
                      }
                    />
                  </span>
                </button>
              );
            })}
          </div>

          {!loop && (
            <div className="mt-1 flex items-center gap-2">
              <IconButton variant="secondary" label={t('howItWorks.prev')} className="!size-11" disabled={index === 0} onClick={() => player.step('prev')}>
                <ChevronLeft className="size-5 rtl:rotate-180" aria-hidden />
              </IconButton>
              {finished ? (
                <IconButton variant="secondary" label={t('howItWorks.replay')} className="!size-11" onClick={player.replay}>
                  <RotateCcw className="size-5 rtl:-scale-x-100" aria-hidden />
                </IconButton>
              ) : (
                // Always there (also under reduced motion): moving content must be pausable.
                <IconButton ref={toggleRef} variant="secondary" label={player.playing ? t('howItWorks.pause') : t('howItWorks.play')} className="!size-11" onClick={player.toggle}>
                  <PlayPauseIcon className="size-5 rtl:-scale-x-100" aria-hidden />
                </IconButton>
              )}
              <IconButton variant="secondary" label={t('howItWorks.next')} className="!size-11" disabled={finished} onClick={() => player.step('next')}>
                <ChevronRight className="size-5 rtl:rotate-180" aria-hidden />
              </IconButton>
              <span className="ms-1 text-[13px] font-semibold text-ink-3 tnum" data-testid="story-counter">
                <bdi dir="ltr">{finished ? total : position} / {total}</bdi>
              </span>
              <div className="ms-auto">
                {!finished && (
                  <Button variant="ghost" className="!h-11" onClick={skip}>
                    {welcome ? t('howItWorks.skip') : t('howItWorks.skipToEnd')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* The drawing */}
        <Stage className="aspect-[9/7] max-h-[42dvh] w-full order-first @min-[860px]:order-none @min-[860px]:max-h-[min(540px,72dvh)]">
          {finished ? (
            endKind === 'next' && next ? (
              <PartEndArt key="end" calm={calm} partNo={next} title={nextTitle} />
            ) : (
              <FinaleArt key="end" calm={calm} />
            )
          ) : (
            <Scene key={player.runKey} calm={calm} />
          )}
        </Stage>
      </section>

      {/* Each scene is announced politely (the drawing itself is decorative). */}
      <p role="status" aria-live="polite" className="sr-only" data-testid="story-live">
        {announcement}
      </p>
    </>
  );
}

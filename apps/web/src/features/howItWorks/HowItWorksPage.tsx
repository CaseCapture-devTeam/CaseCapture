import { useCallback, useEffect, useId, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Languages, Moon, Pause, Play, Plus, RotateCcw, Sun, SunMoon } from 'lucide-react';
import { BrandLogo } from '@/ui/BrandLogo';
import { Button, IconButton, cx } from '@/ui/primitives';
import { setLang } from '@/i18n';
import { PHONE_QUERY, useMediaQuery } from '@/lib/hooks';
import { PhoneStatus } from '@/app/PhoneStatus';
import { useTheme } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useNewCase } from '@/features/cases/newCase';
import { FinaleArt, SCENES, Stage } from './Illustrations';
import { SCENE_MS, parseLoop, parseScene, sceneCountFor, sceneLabel, stepForKey, stepForSwipe, type Dir } from './logic';
import { useStoryFlags } from './storyFlags';
import { markStoryWatched } from './autoShow';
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
 * "How it works": the twenty-one-scene (twenty-two with Team cases on) animated story (what the dentist does and what they get), used to guide new dentists and as a
 * marketing piece. It is one page for both uses: signed in it sits inside the app (side menu stays) and ends with "Start your first
 * case"; signed out (`standalone`) it is a clean full-screen page that ends with "Create a free account" and "Log in".
 * One scene per step of the case editor, labelled "Step N · Name". It always plays by itself, at every width: reduced motion only swaps
 * the movement for gentle fades (the pause button stays), and a touch or a swipe never stops it. `?scene=N` opens at scene N; `?loop=1` is the clean recording / embed mode that plays the scenes over and over with no buttons.
 */
export default function HowItWorksPage({ standalone = false }: { standalone?: boolean }) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const loc = useLocation();
  const [params] = useSearchParams();
  const signedIn = useSession((s) => s.status === 'signedIn');
  const showNew = useNewCase((s) => s.show);
  const { mode, setMode } = useTheme();
  const calm = useMediaQuery(REDUCED);
  const phone = useMediaQuery(PHONE_QUERY);
  const dir: Dir = i18n.dir() === 'rtl' ? 'rtl' : 'ltr';
  const loop = parseLoop(params.get('loop'));
  // Only the first value counts: later changes to the address do not yank the dentist to another scene.
  const count = sceneCountFor(useStoryFlags());
  const sceneKeys = useMemo(() => Array.from({ length: count }, (_, i) => i + 1), [count]);
  const startAt = useMemo(() => parseScene(params.get('scene'), count), []); // eslint-disable-line react-hooks/exhaustive-deps
  // Opened by itself right after the first sign-in (see autoShow): "Skip" then goes straight on to Home.
  const welcome = (loc.state as { welcome?: boolean } | null)?.welcome === true;

  const player = useStoryPlayer({ loop, startAt, count, onFinish: markStoryWatched });
  const { index, finished } = player;
  const titleId = useId();

  const skip = () => {
    markStoryWatched();
    if (welcome) nav('/', { replace: true });
    else player.goTo(count);
  };

  // The page title (and put it back for the next page).
  useEffect(() => {
    const prev = document.title;
    document.title = t('howItWorks.docTitle');
    return () => {
      document.title = prev;
    };
  }, [t, i18n.language]);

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

  // Focus: the page's heading when it opens (not while recording), and the call to action when the story ends.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!loop) headingRef.current?.focus({ preventScroll: true });
  }, [loop]);
  // The ending is only ever on screen because the story ended (or was skipped / stepped to), so it takes focus as it appears.
  const finaleRef = useCallback((el: HTMLHeadingElement | null) => el?.focus({ preventScroll: true }), []);

  const sceneNo = Math.min(index, count - 1) + 1;
  const title = t(`howItWorks.s${sceneNo}Title`);
  const body = t(`howItWorks.s${sceneNo}Body`);
  const finaleBody = t(signedIn ? 'howItWorks.finaleBodyIn' : 'howItWorks.finaleBodyOut');
  const announcement = finished ? t('howItWorks.announceFinale', { body: finaleBody }) : t('howItWorks.announce', { n: sceneNo, total: count, title, body });
  const label = sceneLabel(sceneNo - 1, t);
  const Scene = SCENES[sceneNo - 1]!;

  const nextMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : SunMoon;
  const PlayPauseIcon = player.playing ? Pause : Play;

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
              <Link to="/login" className={cx(linkBtn('ghost'), '!h-11 !px-3')}>
                {t('howItWorks.login')}
              </Link>
            )}
          </div>
        </header>
      )}

      <section
        aria-labelledby={titleId}
        className={cx(
          'mx-auto flex w-full max-w-[1200px] flex-1 flex-col justify-center gap-5 px-4 pb-6 pt-2 sm:px-6 lg:px-10',
          '@min-[860px]:grid @min-[860px]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] @min-[860px]:items-center @min-[860px]:gap-14',
        )}
        style={{ touchAction: 'pan-y' }}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerCancel={() => (down.current = null)}
      >
        {/* Words, progress and buttons */}
        <div className="flex min-w-0 flex-col">
          <h1
            id={titleId}
            ref={headingRef}
            tabIndex={-1}
            className={cx('text-[13px] font-bold uppercase tracking-[0.1em] text-accent-text outline-none', loop && 'sr-only')}
          >
            {t('howItWorks.title')}
          </h1>

          <div className="mt-3 min-h-[11.5rem] @min-[860px]:min-h-[15rem]">
            <AnimatePresence mode="wait" initial={false}>
              {finished ? (
                <motion.div
                  key="finale"
                  initial={calm ? { opacity: 0 } : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={calm ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={{ duration: calm ? 0.35 : 0.25, ease: 'easeOut' }}
                >
                  <h2 ref={finaleRef} tabIndex={-1} className="text-[28px] font-bold leading-[1.15] tracking-[-0.02em] text-ink outline-none @min-[860px]:text-[40px]">
                    {t('howItWorks.finaleTitle')}
                  </h2>
                  <p className="mt-2.5 max-w-[34rem] text-[15.5px] leading-relaxed text-ink-2 @min-[860px]:text-[17px]">{finaleBody}</p>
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
                </motion.div>
              ) : (
                <motion.div
                  key={sceneNo}
                  data-scene={sceneNo}
                  initial={calm ? { opacity: 0 } : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={calm ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={{ duration: calm ? 0.35 : 0.25, ease: 'easeOut' }}
                >
                  <p className="mb-2 text-[13px] font-semibold text-ink-3 tnum" data-testid="story-step-label">{label}</p>
                  <h2 className="text-[28px] font-bold leading-[1.15] tracking-[-0.02em] text-ink @min-[860px]:text-[40px]">{title}</h2>
                  <p className="mt-2.5 max-w-[34rem] text-[15.5px] leading-relaxed text-ink-2 @min-[860px]:text-[17px]">{body}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Progress: one segment per scene; the current one fills while it plays */}
          <div role="group" aria-label={t('howItWorks.progress')} className="mt-4 flex gap-1.5">
            {sceneKeys.map((n) => {
              const i = n - 1;
              const done = finished || i < index;
              const current = !finished && i === index;
              const label = t('howItWorks.goTo', { n, title: t(`howItWorks.s${n}Title`) });
              return (
                <button
                  key={n}
                  type="button"
                  aria-label={label}
                  title={label}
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
                <IconButton variant="secondary" label={player.playing ? t('howItWorks.pause') : t('howItWorks.play')} className="!size-11" onClick={player.toggle}>
                  <PlayPauseIcon className="size-5 rtl:-scale-x-100" aria-hidden />
                </IconButton>
              )}
              <IconButton variant="secondary" label={t('howItWorks.next')} className="!size-11" disabled={finished} onClick={() => player.step('next')}>
                <ChevronRight className="size-5 rtl:rotate-180" aria-hidden />
              </IconButton>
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
          {finished ? <FinaleArt key="finale" calm={calm} /> : <Scene key={player.runKey} calm={calm} />}
        </Stage>
      </section>

      {/* Each scene is announced politely (the drawing itself is decorative). */}
      <p role="status" aria-live="polite" className="sr-only" data-testid="story-live">
        {announcement}
      </p>
    </div>
  );
}

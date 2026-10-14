/**
 * ROUND 26 PROTOTYPE (never merged): three ways to give the public home page motion. Switched by `?lp=1|2|3` on `/` so the owner can compare them.
 *  1  "Short film on top": the hero picture becomes a ~25 s looping film made from the "How it works" scenes (`HeroFilm`).
 *  2  "Motion while scrolling": every section animates in as it enters the screen (`Rv`, `AnimatedLock`).
 *  3  both.
 * Nothing here is used by the real page unless the address carries `?lp=`.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, type TargetAndTransition, type Transition, type Variants } from 'motion/react';
import { Check, FileText, Globe, Pause, Play, Presentation, Timer, UserRound } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { useMediaQuery } from '@/lib/hooks';
import { HeroSample } from '@/features/home/HeroSample';

export type LandingProto = { film: boolean; scroll: boolean };

/** Which prototype the address asks for. */
export function useLandingProto(): LandingProto {
  const v = typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('lp');
  return { film: v === '1' || v === '3', scroll: v === '2' || v === '3' };
}

/* ------------------------------------------------------------------ option 1: the film ------------------------------------------------------------------ */

interface Beat {
  /** index into SCENES, or -1 for the closing card */
  scene: number;
  ms: number;
  caption: string;
  label: string;
}

/** The film is a playlist of our own scenes: photos -> diagnosis -> plan -> steps -> exports -> present -> "Made in minutes". */
const BEATS: Beat[] = [
  { scene: 0, ms: 4000, caption: 'howItWorks.s1Title', label: 'Photos' },
  { scene: 2, ms: 4000, caption: 'howItWorks.s3Title', label: 'Diagnose' },
  { scene: 3, ms: 4000, caption: 'howItWorks.s4Title', label: 'Plan' },
  { scene: 6, ms: 3500, caption: 'howItWorks.s7Title', label: 'Steps' },
  { scene: 7, ms: 4000, caption: 'howItWorks.s8Title', label: 'Export' },
  { scene: 8, ms: 3500, caption: 'howItWorks.s9Title', label: 'Present' },
  { scene: -1, ms: 2500, caption: '', label: 'Done' },
];

function MadeInMinutes({ calm, lines }: { calm: boolean; lines: string[] }) {
  const icons = [Presentation, FileText, Globe, UserRound];
  const pop = (d: number) => (calm ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { delay: d * 0.5 } } : { initial: { opacity: 0, scale: 0.4, y: 14 }, animate: { opacity: 1, scale: 1, y: 0 }, transition: { delay: d, type: 'spring' as const, stiffness: 320, damping: 18 } });
  return (
    <div className="absolute inset-0 grid place-items-center">
      <div className="flex flex-col items-center gap-3">
        <div className="flex gap-2.5">
          {icons.map((Icon, i) => (
            <motion.span key={i} className="grid size-14 place-items-center rounded-2xl border border-line bg-surface text-accent-text shadow-lg" {...pop(0.1 + i * 0.12)}>
              <Icon className="size-7" aria-hidden />
            </motion.span>
          ))}
        </div>
        <motion.div className="flex items-center gap-2 rounded-full bg-surface px-4 py-2 shadow-lg" {...pop(0.7)}>
          <span className="grid size-6 place-items-center rounded-full bg-ok-fill text-white">
            <Check className="size-4" strokeWidth={3} aria-hidden />
          </span>
          <span className="text-[17px] font-bold text-ink">{lines[0]}</span>
        </motion.div>
        <motion.p className="flex items-center gap-1.5 text-[13.5px] font-semibold text-white/90" {...pop(1)}>
          <Timer className="size-4" aria-hidden />
          {lines[1]}
        </motion.p>
      </div>
    </div>
  );
}

function FilmInner({ className }: { className?: string }) {
  const { t } = useTranslation();
  const calm = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [Scenes, setScenes] = useState<null | typeof import('@/features/howItWorks/Illustrations')>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(!calm);
  const [run, setRun] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    let live = true;
    void import('@/features/howItWorks/Illustrations').then((m) => live && setScenes(m));
    return () => {
      live = false;
    };
  }, []);
  // The film stops by itself while it is off screen and while the tab is hidden.
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setVisible(!!e?.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const [hidden, setHidden] = useState(typeof document !== 'undefined' && document.hidden);
  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  const running = playing && visible && !hidden && !!Scenes;
  useEffect(() => {
    if (!running) return;
    const id = window.setTimeout(() => {
      setIndex((i) => (i + 1) % BEATS.length);
      setRun((r) => r + 1);
    }, BEATS[index]!.ms);
    return () => window.clearTimeout(id);
  }, [running, index, run]);

  const beat = BEATS[index]!;
  const Scene = Scenes && beat.scene >= 0 ? Scenes.SCENES[beat.scene] : null;
  const Stage = Scenes?.Stage;
  const caption = beat.caption ? t(beat.caption) : 'Made in minutes';
  const total = useMemo(() => BEATS.length, []);

  return (
    <div ref={root} role="group" aria-label="CaseCapture in 25 seconds" className={cx('rounded-[var(--radius)] bg-accent-soft p-3 sm:p-5', className)} data-testid="hero-film">
      {Stage ? (
        <Stage className="aspect-[9/7] w-full !rounded-xl">
          <motion.div key={`${index}-${run}`} className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
            {Scene ? <Scene calm={calm} /> : <MadeInMinutes calm={calm} lines={['Made in minutes', 'Photos in, finished case out']} />}
          </motion.div>
        </Stage>
      ) : (
        <div className="aspect-[9/7] w-full animate-pulse rounded-xl bg-grad-hero opacity-80" />
      )}
      <div className="mt-3 flex min-h-[2.75rem] items-start gap-2.5 sm:min-h-[1.5rem]">
        <p className="min-w-0 flex-1 text-[15px] font-semibold leading-snug text-ink" aria-live="off" data-testid="film-caption">
          <span className="me-2 text-[12.5px] font-bold text-accent-text tnum">{index + 1}/{total}</span>
          <motion.span key={index} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="inline">
            {caption}
          </motion.span>
        </p>
      </div>
      <div className="-mb-1 mt-1 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          aria-label={playing ? 'Pause the film' : 'Play the film'}
          className="grid size-11 shrink-0 place-items-center rounded-full text-accent-text transition-colors hover:bg-white/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          data-testid="film-toggle"
        >
          {playing ? <Pause className="size-[18px]" aria-hidden /> : <Play className="size-[18px]" aria-hidden />}
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-1.5" role="tablist" aria-label="Film chapters">
          {BEATS.map((b, i) => (
            <button
              key={b.label}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={`${i + 1}: ${b.label}`}
              onClick={() => {
                setIndex(i);
                setRun((r) => r + 1);
              }}
              className="group grid h-11 flex-1 place-items-center"
            >
              <span className="relative block h-1.5 w-full overflow-hidden rounded-full bg-accent/20">
                <span
                  key={i === index ? `${run}-${playing}` : 'x'}
                  className={cx('absolute inset-y-0 start-0 block rounded-full bg-accent', i < index ? 'w-full' : i === index ? '' : 'w-0')}
                  style={i === index ? { width: playing && !calm ? undefined : '100%', animation: playing && !calm ? `lp-fill ${b.ms}ms linear forwards` : undefined, animationPlayState: running ? 'running' : 'paused' } : undefined}
                />
              </span>
            </button>
          ))}
        </div>
      </div>
      <style>{`@keyframes lp-fill{from{width:0}to{width:100%}}`}</style>
    </div>
  );
}

const FilmLazy = lazy(async () => ({ default: FilmInner }));

/** The hero picture of option 1 / 3. */
export function HeroFilm({ className }: { className?: string }) {
  return (
    <Suspense fallback={<HeroSample className={className} />}>
      <FilmLazy className={className} />
    </Suspense>
  );
}

/* ------------------------------------------------------------------ option 2: motion while scrolling ------------------------------------------------------------------ */

type Kind = 'step' | 'fan' | 'chip' | 'point' | 'fade';

/** Columns of the outputs grid at this width (1, 2 or 4), so the cards know where to fan out from. */
function useCols(): number {
  const lg = useMediaQuery('(min-width: 1024px)');
  const sm = useMediaQuery('(min-width: 640px)');
  return lg ? 4 : sm ? 2 : 1;
}

const SPRING = { type: 'spring' as const, stiffness: 260, damping: 24 };

/**
 * One animated child. `on` false = the plain element (option 1 or no prototype). Each kind has its own entrance:
 *   step: slides up, its top bar is drawn from the start side and its icon pops; fan: leaves a stack in the middle of the row and spreads out;
 *   chip: flows in from the side one after another; point: rises; fade: heading block.
 */
export function Rv({ on, kind, i = 0, as = 'div', className, children, ...rest }: { on: boolean; kind: Kind; i?: number; as?: 'div' | 'li'; className?: string; children?: ReactNode; 'data-specialty'?: string }) {
  const cols = useCols();
  const calm = useMediaQuery('(prefers-reduced-motion: reduce)');
  const Tag = (as === 'li' ? motion.li : motion.div) as typeof motion.div;
  if (!on) {
    const Plain = as;
    return <Plain className={className} {...rest}>{children}</Plain>;
  }
  if (calm) {
    return (
      <Tag {...rest} className={className} initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.5, delay: Math.min(i, 4) * 0.05 }}>
        {children}
      </Tag>
    );
  }
  let initial: TargetAndTransition = { opacity: 0, y: 24 };
  let transition: Transition = { duration: 0.55, ease: [0.2, 0.8, 0.2, 1], delay: 0 };
  if (kind === 'step') {
    initial = { opacity: 0, y: 36 };
    transition = { ...SPRING, delay: i * 0.38 };
  } else if (kind === 'fan') {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const centre = (cols - 1) / 2;
    initial = { opacity: 0, x: `${(centre - col) * 105}%`, y: `${-row * 104}%`, rotate: (i - 1.5) * 7, scale: 0.9 };
    transition = { type: 'spring', stiffness: 130, damping: 17, delay: 0.25 + i * 0.09 };
  } else if (kind === 'chip') {
    initial = { opacity: 0, x: -34, scale: 0.85 };
    transition = { ...SPRING, delay: Math.min(i, 30) * 0.045 };
  } else if (kind === 'point') {
    initial = { opacity: 0, y: 22, scale: 0.97 };
    transition = { ...SPRING, delay: 0.5 + i * 0.14 };
  }
  return (
    <Tag {...rest} className={className} initial={initial} whileInView={{ opacity: 1, x: 0, y: 0, rotate: 0, scale: 1 }} viewport={{ once: true, amount: kind === 'chip' ? 0.5 : 0.25 }} transition={transition}>
      {kind === 'step' ? (
        <>
          {/* the bar that "draws" the step in */}
          <motion.span
            aria-hidden
            className="pointer-events-none absolute inset-x-5 top-0 h-[3px] origin-left rounded-full bg-accent rtl:origin-right"
            initial={{ scaleX: 0 }}
            whileInView={{ scaleX: 1 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.7, ease: 'easeOut', delay: i * 0.38 + 0.25 }}
          />
          {children}
        </>
      ) : (
        children
      )}
    </Tag>
  );
}

/** The padlock of the privacy section: the shackle is lifted, then it closes with a small press and a ring of calm. */
export function AnimatedLock({ on, children }: { on: boolean; children?: ReactNode }) {
  const calm = useMediaQuery('(prefers-reduced-motion: reduce)');
  if (!on) return <>{children}</>;
  const go = { once: true, amount: 0.6 };
  return (
    <motion.span className="relative grid size-14 place-items-center" initial="out" whileInView="in" viewport={go} data-testid="animated-lock">
      <motion.span
        aria-hidden
        className="absolute inset-0 rounded-2xl border border-white/50"
        variants={{ out: { opacity: 0, scale: 1 }, in: { opacity: [0, 0.9, 0], scale: [1, 1.5, 1.5], transition: { delay: calm ? 0 : 1.15, duration: 0.9 } } } as Variants}
      />
      <span className="grid size-14 place-items-center rounded-2xl bg-white/10 text-white">
        <svg viewBox="0 0 32 32" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <motion.path
            d="M10 14v-4a6 6 0 0 1 12 0v4"
            variants={{ out: { y: calm ? 0 : -6 }, in: { y: 0, transition: { delay: calm ? 0 : 0.9, type: 'spring', stiffness: 420, damping: 16 } } } as Variants}
          />
          <motion.g variants={{ out: { y: 0 }, in: { y: calm ? 0 : [0, 1.2, 0], transition: { delay: calm ? 0 : 1.05, duration: 0.25 } } } as Variants}>
            <rect x="6" y="14" width="20" height="14" rx="3.5" fill="currentColor" fillOpacity="0.16" />
            <motion.circle cx="16" cy="21" r="1.6" fill="currentColor" variants={{ out: { opacity: 0 }, in: { opacity: 1, transition: { delay: calm ? 0 : 1.1 } } } as Variants} />
          </motion.g>
        </svg>
      </span>
    </motion.span>
  );
}

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import {
  ArrowRight, Check, ClipboardList, FileText, Flag, Globe, GripVertical, ImagePlus, Link2, ListChecks, Mail, MessageCircle, MessageSquareQuote, MousePointer2, Presentation, Ruler, Sparkles, Stethoscope, UserRound,
  type LucideIcon,
} from 'lucide-react';
import { BrandLogo } from '@/ui/BrandLogo';
import { cx } from '@/ui/primitives';

/**
 * The nine drawn scenes of the story (one per step of the case editor), built only from the app's own look: tokens, the logo,
 * Lucide icons and simplified mock UI made of divs and SVG. Everything moves with transform and opacity (plus a couple of tiny
 * clip and stroke reveals). With `calm` (reduced motion) nothing travels: each piece simply fades in, in order, at its final place,
 * and the things that only exist while moving (pointer, flash, ripple, drawing line) are left out.
 * The drawing is decorative: the headline and the line under it carry the meaning, so the stage is hidden from screen readers.
 */

/** The size every scene is drawn at; the stage scales it to fit (phones to wide screens). */
export const ART_W = 360;
export const ART_H = 280;
const EASE = [0.2, 0.8, 0.2, 1] as const;

type From = { opacity?: number; x?: number; y?: number; scale?: number; rotate?: number };
const TO = { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0 };

/** Props that bring something in from `from` after `delay` seconds. In calm mode it only fades in, at its final place (no movement at all). */
export function enter(calm: boolean, from: From, delay: number, duration = 0.45) {
  if (calm) {
    return { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { delay: Math.min(delay, 2.4) * 0.8, duration: 0.45, ease: 'easeOut' as const } };
  }
  return { initial: { opacity: 0, ...from }, animate: TO, transition: { delay, duration, ease: EASE } };
}

/** Fit the fixed drawing into whatever space the stage has. */
export function Artboard({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) setScale(Math.min(el.clientWidth / ART_W, el.clientHeight / ART_H) * 0.96);
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="absolute inset-0">
      <div
        className="absolute left-1/2 top-1/2 origin-center"
        style={{ width: ART_W, height: ART_H, transform: `translate(-50%, -50%) scale(${scale})` } as CSSProperties}
        // Absolute offsets inside are left-based on purpose: the picture does not mirror, only its words follow the language.
        data-artboard
      >
        <div className="relative size-full" style={{ direction: 'ltr' }}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** The framed picture area: the hero gradient with two soft rings, like the welcome boxes elsewhere in the app. */
export function Stage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div aria-hidden="true" data-testid="story-stage" className={cx('relative isolate overflow-hidden rounded-[24px] bg-grad-hero shadow-lg', className)}>
      <div className="pointer-events-none absolute -end-16 -top-20 size-64 rounded-full bg-white/[0.06]" />
      <div className="pointer-events-none absolute -bottom-24 -start-12 size-72 rounded-full bg-white/[0.05]" />
      <Artboard>{children}</Artboard>
    </div>
  );
}

/* ---------------------------------- small drawn things ---------------------------------- */

type PhotoKind = 'front' | 'right' | 'occlusal' | 'opg';

/** A made-up case photo: an abstract mouth drawn from tokens (no stock images, no real patients). */
export function Thumb({ kind, className }: { kind: PhotoKind; className?: string }) {
  return (
    <svg viewBox="0 0 68 56" preserveAspectRatio="xMidYMid slice" className={cx('block overflow-hidden rounded-lg', className)} focusable="false">
      {kind === 'opg' ? (
        <>
          <rect width="68" height="56" fill="var(--stage)" />
          <path d="M8 20 C10 44 58 44 60 20" fill="none" stroke="var(--on-stage)" strokeOpacity="0.35" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M12 26 C20 38 48 38 56 26" fill="none" stroke="var(--on-stage)" strokeOpacity="0.9" strokeWidth="6" strokeLinecap="butt" strokeDasharray="3 1.4" />
          <path d="M12 31 C20 42 48 42 56 31" fill="none" stroke="var(--on-stage)" strokeOpacity="0.75" strokeWidth="5" strokeLinecap="butt" strokeDasharray="3 1.4" />
          <circle cx="12" cy="15" r="2" fill="var(--on-stage)" fillOpacity="0.4" />
          <circle cx="56" cy="15" r="2" fill="var(--on-stage)" fillOpacity="0.4" />
        </>
      ) : kind === 'occlusal' ? (
        <>
          <rect width="68" height="56" fill="var(--danger-soft)" />
          <path d="M14 48 C14 4 54 4 54 48" fill="none" stroke="var(--surface)" strokeWidth="10" strokeLinecap="round" strokeDasharray="6.5 1.6" />
          <path d="M23 44 C23 20 45 20 45 44" fill="var(--surface-3)" />
        </>
      ) : kind === 'right' ? (
        <>
          <rect width="68" height="56" fill="var(--danger-soft)" />
          <rect x="0" y="22" width="68" height="12" fill="var(--surface-3)" opacity="0.5" />
          {[0, 1, 2, 3, 4].map((i) => (
            <rect key={`u${i}`} x={8 + i * 11} y={13} width={9 - i * 0.6} height={15 + i * 0.4} rx="3" fill="var(--surface)" />
          ))}
          {[0, 1, 2, 3, 4].map((i) => (
            <rect key={`l${i}`} x={13 + i * 11} y={29} width={9 - i * 0.6} height={14 - i * 0.4} rx="3" fill="var(--surface)" />
          ))}
        </>
      ) : (
        <>
          <rect width="68" height="56" fill="var(--danger-soft)" />
          <path d="M0 22 C20 14 48 14 68 22 L68 34 C48 44 20 44 0 34Z" fill="var(--danger)" fillOpacity="0.18" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <rect key={`u${i}`} x={7 + i * 9.6} y={17} width="8.6" height="12" rx="3" fill="var(--surface)" />
          ))}
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <rect key={`l${i}`} x={7 + i * 9.6} y={30} width="8.6" height="10" rx="3" fill="var(--surface)" />
          ))}
        </>
      )}
    </svg>
  );
}

/** A grey bar standing in for a line of text in a mock card. */
function Line({ w, className }: { w: number | string; className?: string }) {
  return <div className={cx('h-[7px] rounded-full bg-surface-3', className)} style={{ width: w }} />;
}

function CheckBadge({ calm, delay, className }: { calm: boolean; delay: number; className?: string }) {
  return (
    <motion.span
      className={cx('grid size-[18px] place-items-center rounded-full bg-ok-fill text-white shadow-sm', className)}
      initial={calm ? { opacity: 0 } : { scale: 0, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ delay: calm ? Math.min(delay, 2.4) * 0.8 : delay, duration: calm ? 0.4 : 0.25, ease: EASE }}
    >
      <Check className="size-3" strokeWidth={3} aria-hidden />
    </motion.span>
  );
}

/* ------------------------------------ small shared pieces ------------------------------------ */

const pillBase = 'inline-flex h-[30px] items-center gap-1 rounded-full px-2.5 text-[12.5px] font-semibold';

/** Props for something that fades in (and, when moving is allowed, settles from `from`): the final state is also what calm shows. */
function fadeIn(calm: boolean, delay: number, duration = 0.4) {
  return {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    transition: { delay: calm ? Math.min(delay, 2.4) : delay, duration: calm ? 0.45 : duration, ease: 'easeOut' as const },
  };
}

/** The mouse pointer that visits some spots (x, y, at seconds) inside a scene of length `total`. Not drawn at all in calm mode. */
function Pointer({ calm, path, total }: { calm: boolean; path: { x: number; y: number; t: number }[]; total: number }) {
  if (calm) return null;
  const first = path[0]!;
  return (
    <motion.div
      className="absolute text-white drop-shadow-md"
      style={{ left: 0, top: 0 }}
      initial={{ opacity: 0, x: first.x, y: first.y }}
      animate={{ opacity: path.map((_, i) => (i === 0 || i === path.length - 1 ? 0 : 1)), x: path.map((s) => s.x), y: path.map((s) => s.y) }}
      transition={{ duration: total, times: path.map((s) => s.t / total), ease: 'easeInOut' }}
    >
      <MousePointer2 className="size-6 fill-stage text-white" aria-hidden />
    </motion.div>
  );
}

/** A white card with a small icon and a title, like the editor's cards. */
function CardHead({ icon: Icon, title, className }: { icon: LucideIcon; title: string; className?: string }) {
  return (
    <div className={cx('flex items-center gap-2', className)}>
      <span className="grid size-6 place-items-center rounded-lg bg-accent-soft text-accent-text">
        <Icon className="size-3.5" aria-hidden />
      </span>
      <span dir="auto" className="text-[13px] font-bold text-ink">
        {title}
      </span>
    </div>
  );
}

/* ------------------------------------ scene 1: photos ------------------------------------ */

const SLOT_W = 156;
const SLOT_H = 80;
const SLOTS = [
  { key: 'front', kind: 'front', x: 16, y: 100, tray: 1 },
  { key: 'right', kind: 'right', x: 188, y: 100, tray: 3 },
  { key: 'upperOcclusal', kind: 'occlusal', x: 16, y: 192, tray: 2 },
  { key: 'opg', kind: 'opg', x: 188, y: 192, tray: 0 },
] as const;
const TRAY_X = [14, 96, 178, 260];
const TRAY_Y = 14;
const TRAY_ROT = [-9, 6, -5, 8];

function Photos({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.4;
  return (
    <>
      <motion.div
        className="absolute grid place-items-center rounded-2xl border-2 border-dashed border-white/50"
        style={{ left: 6, top: 4, width: 348, height: 80 }}
        {...enter(calm, {}, 0, 0.3)}
      >
        <ImagePlus className="size-6 text-white/70" aria-hidden />
      </motion.div>

      {SLOTS.map((s, i) => (
        <motion.div
          key={s.key}
          className="absolute rounded-2xl border border-line bg-surface shadow-md"
          style={{ left: s.x, top: s.y, width: SLOT_W, height: SLOT_H }}
          {...enter(calm, { y: 10 }, 0.1 + i * 0.07, 0.35)}
        >
          <span dir="auto" className="absolute text-[13px] font-semibold leading-tight text-ink" style={{ left: 84, top: 14, width: 66 }}>
            {t(`howItWorks.${s.key}`)}
          </span>
          <CheckBadge calm={calm} delay={1.55 + i * 0.2} className="!absolute left-[84px] top-[54px]" />
        </motion.div>
      ))}

      {SLOTS.map((s, i) => {
        const appear = 0.1 + i * 0.22;
        const fly = 1.0 + i * 0.2;
        const fx = TRAY_X[s.tray]! - (s.x + 8);
        const fy = TRAY_Y - (s.y + 12);
        const rot = TRAY_ROT[s.tray]!;
        const times = [0, appear, appear + 0.25, fly, fly + 0.5, D].map((x) => x / D);
        return (
          <motion.div
            key={`${s.key}-photo`}
            className="absolute overflow-hidden rounded-xl border border-line bg-surface p-[3px] shadow-md"
            style={{ left: s.x + 8, top: s.y + 12, width: 68, height: 56 }}
            initial={calm ? { opacity: 0 } : { opacity: 0, x: fx, y: fy - 30, rotate: rot }}
            animate={
              calm
                ? { opacity: 1 }
                : { opacity: [0, 0, 1, 1, 1, 1], x: [fx, fx, fx, fx, 0, 0], y: [fy - 30, fy - 30, fy, fy, 0, 0], rotate: [rot, rot, rot, rot, 0, 0] }
            }
            transition={calm ? { delay: 0.3 + i * 0.2, duration: 0.45, ease: 'easeOut' } : { duration: D, times, ease: EASE }}
          >
            <Thumb kind={s.kind} className="size-full" />
            {/* the shutter flash of the shot landing in the tray */}
            {!calm && (
              <motion.span
                className="absolute inset-0 rounded-xl bg-white"
                initial={{ opacity: 0 }}
                animate={{ opacity: [0, 0.9, 0] }}
                transition={{ delay: appear + 0.1, duration: 0.3, times: [0, 0.2, 1], ease: 'easeOut' }}
              />
            )}
          </motion.div>
        );
      })}
    </>
  );
}

/* ------------------------------------ scene 2: patient from the X-ray ------------------------------------ */

function Patient({ calm }: { calm: boolean }) {
  const { t, i18n } = useTranslation();
  const rtl = i18n.dir() === 'rtl';
  const fields = [
    { label: 'fieldName', value: 'sampleName', at: 0.9, check: 2.0 },
    { label: 'fieldAge', value: 'sampleAge', at: 1.4, check: 2.2 },
    { label: 'fieldComplaint', value: null, at: 0, check: 0 },
  ] as const;
  const hidden = rtl ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)';
  return (
    <>
      <motion.div className="absolute rounded-2xl border border-line bg-surface p-2.5 shadow-md" style={{ left: 10, top: 40, width: 128, height: 190 }} {...enter(calm, { y: 12 }, 0, 0.4)}>
        <div className="relative space-y-1.5 rounded-md bg-stage p-2">
          <div className="h-[6px] w-[72%] rounded-full bg-on-stage/70" />
          <div className="h-[6px] w-[48%] rounded-full bg-on-stage/50" />
          <motion.span className="absolute -inset-1 rounded-lg border-2 border-accent" {...fadeIn(calm, 0.5, 0.3)} />
        </div>
        <Thumb kind="opg" className="mt-3 h-[96px] w-full" />
        <div dir="auto" className="mt-2.5 text-[12px] font-semibold text-ink-3">
          {t('howItWorks.opg')}
        </div>
      </motion.div>

      <motion.span className="absolute text-white" style={{ left: 139, top: 122 }} {...fadeIn(calm, 0.7, 0.3)}>
        <ArrowRight className="size-[11px] rtl:hidden" strokeWidth={3} aria-hidden />
      </motion.span>

      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 150, top: 14, width: 200, height: 252 }} {...enter(calm, { y: 12 }, 0.1, 0.4)}>
        <div className="flex items-center justify-between gap-2 px-3 pt-3">
          <CardHead icon={UserRound} title={t('steps.patient')} />
          <motion.span className="inline-flex h-6 items-center gap-1 rounded-full bg-reward-soft px-2 text-[11px] font-bold text-reward-text" {...fadeIn(calm, 0.8, 0.3)}>
            <Sparkles className="size-3" aria-hidden />
            <span dir="auto">{t('howItWorks.autoFill')}</span>
          </motion.span>
        </div>
        {fields.map((f, i) => (
          <div key={f.label} className="absolute inset-x-3" style={{ top: 52 + i * 62 }}>
            <div dir="auto" className="text-[11.5px] font-semibold text-ink-3">
              {t(`howItWorks.${f.label}`)}
            </div>
            <div className="relative mt-1 flex h-[34px] items-center rounded-lg border border-line bg-surface-2 px-2.5">
              {f.value ? (
                <>
                  <motion.span
                    dir="auto"
                    className="text-[14px] font-bold text-ink"
                    initial={calm ? { opacity: 0 } : { clipPath: hidden }}
                    animate={calm ? { opacity: 1 } : { clipPath: 'inset(0 0% 0 0%)' }}
                    transition={{ delay: calm ? f.at * 0.8 : f.at, duration: calm ? 0.45 : 0.5, ease: 'easeOut' }}
                  >
                    {t(`howItWorks.${f.value}`)}
                  </motion.span>
                  <CheckBadge calm={calm} delay={f.check} className="!absolute -end-2 -top-2" />
                </>
              ) : (
                <Line w="55%" />
              )}
            </div>
          </div>
        ))}
      </motion.div>
    </>
  );
}

/* ------------------------------------ scene 4: key findings ------------------------------------ */

const CHIPS = ['chipCrowding', 'chipDeepBite', 'chipClass2', 'chipSpacing', 'chipOpenBite', 'chipOverjet'] as const;
const CHIP_W = 104;
const CHIP_H = 30;
const chipPos = (i: number) => ({ x: 18 + (i % 3) * (CHIP_W + 6), y: 178 + Math.floor(i / 3) * (CHIP_H + 8) });
/** Which suggestion gets ticked, and when (seconds). */
const PICKS = [
  { chip: 0, at: 0.6 },
  { chip: 2, at: 1.3 },
  { chip: 4, at: 2.0 },
] as const;

function Findings({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  const px = (i: number) => chipPos(i).x + CHIP_W / 2 - 4;
  const py = (i: number) => chipPos(i).y + CHIP_H / 2 - 2;
  const path = [{ x: 330, y: 276, t: 0.05 }, ...PICKS.map((p) => ({ x: px(p.chip), y: py(p.chip), t: p.at - 0.2 })), { x: 340, y: 280, t: 2.75 }];
  return (
    <>
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 14, width: 340, height: 100 }} {...enter(calm, { y: 10 }, 0, 0.4)}>
        <CardHead icon={Flag} title={t('steps.findings')} className="px-3.5 pt-3" />
        <div className="mt-3 flex gap-1.5 px-3.5" style={{ height: 30 }}>
          {PICKS.map((p) => (
            <motion.span key={p.chip} className={cx(pillBase, 'bg-accent text-on-accent')} {...enter(calm, { y: 14, scale: 0.85 }, p.at + 0.2, 0.35)}>
              {t(`howItWorks.${CHIPS[p.chip]}`)}
            </motion.span>
          ))}
        </div>
      </motion.div>

      <motion.div className="absolute rounded-2xl border border-line bg-surface-2 shadow-md" style={{ left: 10, top: 132, width: 340, height: 124 }} {...enter(calm, { y: 10 }, 0.15, 0.4)}>
        <div className="flex items-center gap-1.5 px-3.5 pt-3 text-[12px] font-semibold text-ink-3">
          <Sparkles className="size-3.5 text-reward-text" aria-hidden />
          <span dir="auto">{t('howItWorks.suggestions')}</span>
        </div>
      </motion.div>
      {CHIPS.map((k, i) => {
        const p = chipPos(i);
        const pick = PICKS.find((x) => x.chip === i);
        return (
          <motion.div key={k} className="absolute" style={{ left: p.x, top: p.y, width: CHIP_W, height: CHIP_H }} {...enter(calm, { y: 8 }, 0.3 + i * 0.05, 0.3)}>
            <span className={cx(pillBase, 'absolute inset-0 justify-center border border-line-strong bg-surface text-ink-2')}>
              <span className="truncate">{t(`howItWorks.${k}`)}</span>
            </span>
            {pick && (
              <motion.span
                className={cx(pillBase, 'absolute inset-0 justify-center bg-accent text-on-accent')}
                initial={calm ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: calm ? pick.at * 0.8 : pick.at, duration: calm ? 0.4 : 0.25, ease: EASE }}
              >
                <Check className="size-3.5 shrink-0" strokeWidth={3} aria-hidden />
                <span className="truncate">{t(`howItWorks.${k}`)}</span>
              </motion.span>
            )}
          </motion.div>
        );
      })}
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 3: clinical records ------------------------------------ */

type ToothState = 'filled' | 'caries' | 'missing' | null;
const UPPER: ToothState[] = [null, null, 'filled', null, null, 'caries', null, null];
const LOWER: ToothState[] = [null, 'filled', null, null, null, null, 'missing', null];
const TOOTH_AT: Record<string, number> = { 'u2': 0.9, 'u5': 1.25, 'l1': 1.6, 'l6': 1.95 };

function Tooth({ calm, state, at, i }: { calm: boolean; state: ToothState; at: number; i: number }) {
  return (
    <motion.span
      className="absolute grid size-[30px] place-items-center rounded-[10px] border border-line-strong bg-surface"
      style={{ left: 24 + i * 38 }}
      {...enter(calm, { y: 6 }, 0.15 + i * 0.04, 0.3)}
    >
      {state && (
        <motion.span
          className={cx('absolute inset-0 rounded-[10px]', state === 'filled' && 'bg-accent', state === 'caries' && 'bg-danger', state === 'missing' && 'border-2 border-dashed border-ink-3 bg-surface-3')}
          {...fadeIn(calm, at, 0.3)}
        />
      )}
    </motion.span>
  );
}

const CEPH_ROWS = [
  { name: 'SNA', value: '82°', at: 1.5 },
  { name: 'SNB', value: '78°', at: 1.85 },
  { name: 'ANB', value: '4°', at: 2.2 },
] as const;

function Clinical({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 8, width: 340, height: 130 }} {...enter(calm, { y: 10 }, 0, 0.4)}>
        <CardHead icon={Stethoscope} title={t('howItWorks.toothChart')} className="px-3.5 pt-3" />
        <div className="absolute inset-x-0" style={{ top: 46 }}>
          {UPPER.map((s, i) => (
            <div key={`u${i}`} className="absolute" style={{ top: 0, left: 0 }}>
              <Tooth calm={calm} state={s} at={TOOTH_AT[`u${i}`] ?? 0} i={i} />
            </div>
          ))}
        </div>
        <div className="absolute inset-x-0" style={{ top: 86 }}>
          {LOWER.map((s, i) => (
            <div key={`l${i}`} className="absolute" style={{ top: 0, left: 0 }}>
              <Tooth calm={calm} state={s} at={TOOTH_AT[`l${i}`] ?? 0} i={i} />
            </div>
          ))}
        </div>
      </motion.div>

      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 148, width: 340, height: 124 }} {...enter(calm, { y: 10 }, 0.15, 0.4)}>
        <CardHead icon={Ruler} title={t('howItWorks.ceph')} className="px-3.5 pt-3" />
        {/* the tracing: a profile line that draws itself, with the landmarks it reads */}
        <svg viewBox="0 0 110 76" className="absolute" style={{ left: 16, top: 38, width: 110, height: 76 }} focusable="false">
          <motion.path
            d="M30 4 C44 6 40 24 44 32 C46 38 56 40 52 46 C50 50 54 54 50 58 C46 64 40 68 30 72"
            fill="none"
            stroke="var(--accent)"
            strokeWidth="3"
            strokeLinecap="round"
            initial={calm ? { opacity: 0 } : { pathLength: 0 }}
            animate={calm ? { opacity: 1 } : { pathLength: 1 }}
            transition={calm ? { delay: 0.3, duration: 0.5 } : { delay: 0.3, duration: 1.1, ease: 'easeInOut' }}
          />
          {[
            [30, 4],
            [44, 32],
            [52, 46],
            [30, 72],
          ].map(([x, y], i) => (
            <motion.circle key={i} cx={x} cy={y} r="3.5" fill="var(--reward)" {...fadeIn(calm, 0.9 + i * 0.12, 0.25)} />
          ))}
        </svg>
        <div className="absolute" style={{ left: 150, top: 38, width: 176 }}>
          {CEPH_ROWS.map((r) => (
            <div key={r.name} className="flex h-[24px] items-center justify-between border-b border-line last:border-0">
              <span className="text-[12px] font-semibold text-ink-3">{r.name}</span>
              <motion.span className="rounded-md bg-accent-soft px-2 text-[12.5px] font-bold text-accent-text tnum" {...enter(calm, { y: 6 }, r.at, 0.3)}>
                {r.value}
              </motion.span>
            </div>
          ))}
        </div>
      </motion.div>
    </>
  );
}

/* ------------------------------------ scene 5: problem list ------------------------------------ */

const COL_X = [10, 126, 242];
const COL_W = 108;
const COL_TOP = 118;
const TRAY_CHIPS = [
  { key: 'chipClass2', col: 0, row: 0, at: 0.7 },
  { key: 'chipCrowding', col: 1, row: 0, at: 1.0 },
  { key: 'chipOpenBite', col: 0, row: 1, at: 1.3 },
  { key: 'chipSpacing', col: 1, row: 1, at: 1.6 },
  { key: 'chipDeepBite', col: 1, row: 2, at: 1.9 },
  { key: 'chipLips', col: 2, row: 0, at: 2.2 },
] as const;
/** Where each suggestion waits in the tray (3 by 2). */
const trayPos = (i: number) => ({ x: 18 + (i % 3) * 110, y: 44 + Math.floor(i / 3) * 36 });
const COLS = ['colSkeletal', 'colDental', 'colSoft'] as const;

function Problems({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <motion.div className="absolute rounded-2xl border border-line bg-surface-2 shadow-md" style={{ left: 10, top: 6, width: 340, height: 100 }} {...enter(calm, { y: 8 }, 0, 0.35)}>
        <div className="flex items-center gap-1.5 px-3.5 pt-2.5 text-[12px] font-semibold text-ink-3">
          <Sparkles className="size-3.5 text-reward-text" aria-hidden />
          <span dir="auto">{t('howItWorks.suggestions')}</span>
        </div>
      </motion.div>
      {COLS.map((c, i) => (
        <motion.div key={c} className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: COL_X[i], top: COL_TOP, width: COL_W, height: 154 }} {...enter(calm, { y: 10 }, 0.1 + i * 0.07, 0.35)}>
          <div dir="auto" className="px-3 pt-2.5 text-[12.5px] font-bold text-ink">
            {t(`howItWorks.${c}`)}
          </div>
        </motion.div>
      ))}
      {TRAY_CHIPS.map((c, i) => {
        const from = trayPos(i);
        const tx = COL_X[c.col]! + 8;
        const ty = COL_TOP + 34 + c.row * 36;
        return (
          <div key={c.key}>
            {/* the suggestion waiting in the tray, left faded once it has gone */}
            <motion.span
              className={cx(pillBase, 'absolute justify-center border border-line-strong bg-surface text-ink-2')}
              style={{ left: from.x, top: from.y, width: 100 }}
              initial={{ opacity: 0 }}
              animate={{ opacity: [0, 1, 1, 0.3, 0.3] }}
              transition={{ duration: 2.4, times: [0, 0.1, c.at / 2.4, (c.at + 0.2) / 2.4, 1], ease: 'easeOut' }}
            >
              <span className="truncate">{t(`howItWorks.${c.key}`)}</span>
            </motion.span>
            <motion.span
              className={cx(pillBase, 'absolute justify-center bg-accent text-on-accent')}
              style={{ left: tx, top: ty, width: 92 }}
              initial={calm ? { opacity: 0 } : { opacity: 0, x: from.x - tx, y: from.y - ty }}
              animate={calm ? { opacity: 1 } : { opacity: 1, x: 0, y: 0 }}
              transition={calm ? { delay: c.at * 0.8, duration: 0.45, ease: 'easeOut' } : { delay: c.at, duration: 0.5, ease: EASE }}
            >
              <span className="truncate">{t(`howItWorks.${c.key}`)}</span>
            </motion.span>
          </div>
        );
      })}
    </>
  );
}

/* ------------------------------------ scene 6: plan and justification ------------------------------------ */

const PLAN_OPTS = [
  { key: 'planBraces', x: 18, w: 96 },
  { key: 'planAligners', x: 122, w: 100 },
  { key: 'planExpander', x: 230, w: 96 },
] as const;
const REASONS = [
  { key: 'reasonStable', x: 18, w: 96, at: 1.5 },
  { key: 'reasonFit', x: 124, w: 96, at: 2.0 },
  { key: 'reasonChoice', x: 230, w: 96, at: 99 },
] as const;

function PlanJustify({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: 70, y: 72, t: 0.65 },
    { x: 50, y: 188, t: 1.35 },
    { x: 150, y: 188, t: 1.85 },
    { x: 340, y: 280, t: 2.75 },
  ];
  return (
    <>
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 8, width: 340, height: 108 }} {...enter(calm, { y: 10 }, 0, 0.4)}>
        <CardHead icon={ClipboardList} title={t('steps.plan')} className="px-3.5 pt-3" />
        {PLAN_OPTS.map((o, i) => (
          <div key={o.key} className="absolute" style={{ left: o.x, top: 56, width: o.w, height: 30 }}>
            <span className={cx(pillBase, 'absolute inset-0 justify-center border border-line-strong bg-surface text-ink-2')}>
              <span className="truncate">{t(`howItWorks.${o.key}`)}</span>
            </span>
            {i === 0 && (
              <motion.span
                className={cx(pillBase, 'absolute inset-0 justify-center bg-accent text-on-accent')}
                initial={calm ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: calm ? 0.5 : 0.7, duration: 0.3, ease: EASE }}
              >
                <Check className="size-3.5 shrink-0" strokeWidth={3} aria-hidden />
                <span className="truncate">{t(`howItWorks.${o.key}`)}</span>
              </motion.span>
            )}
          </div>
        ))}
      </motion.div>

      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 128, width: 340, height: 142 }} {...enter(calm, { y: 10 }, 0.15, 0.4)}>
        <CardHead icon={MessageSquareQuote} title={t('steps.justify')} className="px-3.5 pt-3" />
        {REASONS.map((r) => (
          <div key={r.key} className="absolute" style={{ left: r.x, top: 44, width: r.w, height: 30 }}>
            <span className={cx(pillBase, 'absolute inset-0 justify-center border border-line-strong bg-surface text-ink-2')}>
              <span className="truncate">{t(`howItWorks.${r.key}`)}</span>
            </span>
            {r.at < 90 && (
              <motion.span
                className={cx(pillBase, 'absolute inset-0 justify-center bg-accent text-on-accent')}
                initial={calm ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: calm ? r.at * 0.8 : r.at, duration: 0.3, ease: EASE }}
              >
                <Check className="size-3.5 shrink-0" strokeWidth={3} aria-hidden />
                <span className="truncate">{t(`howItWorks.${r.key}`)}</span>
              </motion.span>
            )}
          </div>
        ))}
        {/* the written reason that appears once a reason is picked */}
        <div className="absolute inset-x-3.5 space-y-2" style={{ top: 92 }}>
          {[
            { w: '100%', at: 1.7 },
            { w: '78%', at: 2.2 },
          ].map((l, i) => (
            <motion.div
              key={i}
              className="h-[7px] origin-left rounded-full bg-surface-3"
              style={{ width: l.w }}
              initial={calm ? { opacity: 0 } : { scaleX: 0 }}
              animate={calm ? { opacity: 1 } : { scaleX: 1 }}
              transition={{ delay: calm ? l.at * 0.8 : l.at, duration: calm ? 0.45 : 0.4, ease: 'easeOut' }}
            />
          ))}
        </div>
      </motion.div>
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 7: treatment steps ------------------------------------ */

const ROW_H = 38;
const ROW_STEP = 46;
const ROW_TOP = 56;
/** `from` is where the chip is added, `to` where it ends after the drag (slot numbers 0 to 3). */
const STEP_ROWS = [
  { key: 'stepBraces', from: 0, to: 1, at: 0.25 },
  { key: 'stepReview', from: 1, to: 2, at: 0.5 },
  { key: 'stepRecords', from: 2, to: 0, at: 0.75 },
  { key: 'stepRetainers', from: 3, to: 3, at: 1.0 },
] as const;

function StepsScene({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  const DRAG_AT = 1.6;
  const DRAG_DUR = 0.6;
  const grab = { x: 40, y: ROW_TOP + 2 * ROW_STEP + ROW_H / 2 };
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: grab.x, y: grab.y, t: DRAG_AT - 0.25 },
    { x: grab.x, y: grab.y, t: DRAG_AT },
    { x: grab.x, y: ROW_TOP + ROW_H / 2, t: DRAG_AT + DRAG_DUR },
    { x: 340, y: 280, t: 2.8 },
  ];
  return (
    <>
      <motion.div className="absolute rounded-2xl border border-line bg-surface-2 shadow-md" style={{ left: 10, top: 8, width: 340, height: 262 }} {...enter(calm, { y: 10 }, 0, 0.4)}>
        <CardHead icon={ListChecks} title={t('steps.steps')} className="px-3.5 pt-3" />
      </motion.div>
      {/* the numbers belong to the places, not to the chips */}
      {[0, 1, 2, 3].map((n) => (
        <motion.span
          key={n}
          className="absolute grid size-[22px] place-items-center rounded-full bg-accent-soft text-[12px] font-bold text-accent-text tnum"
          style={{ left: 22, top: ROW_TOP + n * ROW_STEP + (ROW_H - 22) / 2 }}
          {...fadeIn(calm, 0.2 + n * 0.1, 0.3)}
        >
          {n + 1}
        </motion.span>
      ))}
      {STEP_ROWS.map((r) => {
        const dy = (r.to - r.from) * ROW_STEP;
        const moves = dy !== 0;
        const drag = r.key === 'stepRecords';
        const startY = ROW_TOP + r.from * ROW_STEP;
        const total = DRAG_AT + DRAG_DUR + 0.2 - r.at;
        return (
          <motion.div
            key={r.key}
            className={cx('absolute flex items-center gap-2 rounded-xl border bg-surface px-2.5 text-[13.5px] font-semibold text-ink', drag ? 'border-accent' : 'border-line-strong')}
            style={{ left: 54, top: startY, width: 278, height: ROW_H, zIndex: drag ? 2 : 1 }}
            initial={calm ? { opacity: 0 } : { opacity: 0, y: 10 }}
            animate={calm ? { opacity: 1, y: dy } : moves ? { opacity: [0, 1, 1, 1, 1], y: [10, 0, 0, dy, dy], ...(drag ? { scale: [1, 1, 1.03, 1, 1] } : {}) } : { opacity: 1, y: 0 }}
            transition={calm ? { delay: r.at * 0.8, duration: 0.45, ease: 'easeOut' } : moves ? { delay: r.at, duration: total, times: [0, 0.3 / total, (DRAG_AT - r.at) / total, (DRAG_AT + DRAG_DUR - r.at) / total, 1], ease: 'easeInOut' } : { delay: r.at, duration: 0.35, ease: EASE }}
          >
            <GripVertical className="size-4 shrink-0 text-ink-3" aria-hidden />
            <span dir="auto" className="truncate">
              {t(`howItWorks.${r.key}`)}
            </span>
          </motion.div>
        );
      })}
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 8: review and export ------------------------------------ */

const STYLES = [
  { x: 10, tone: 'bg-surface', bar: 'bg-ink', line: 'bg-surface-3' },
  { x: 126, tone: 'bg-stage', bar: 'bg-on-stage', line: 'bg-on-stage/40' },
  { x: 242, tone: 'bg-accent-soft', bar: 'bg-accent-text', line: 'bg-accent/40' },
] as const;
const FILES = [
  { key: 'filePptx', Icon: Presentation, x: 14, from: 116 },
  { key: 'filePdf', Icon: FileText, x: 130, from: 0 },
  { key: 'fileWeb', Icon: Globe, x: 246, from: -116 },
] as const;

function Export({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: 178, y: 56, t: 0.65 },
    { x: 168, y: 118, t: 1.25 },
    { x: 340, y: 280, t: 2.5 },
  ];
  return (
    <>
      {STYLES.map((s, i) => (
        <motion.div key={i} className={cx('absolute overflow-hidden rounded-xl border border-line shadow-md', s.tone)} style={{ left: s.x, top: 8, width: 108, height: 66 }} {...enter(calm, { y: 10 }, i * 0.08, 0.35)}>
          <div className="p-2">
            <div className="flex items-center gap-1.5">
              <BrandLogo variant="mark" tone={i === 1 ? 'onDark' : 'auto'} className="h-3 w-auto" />
              <div className={cx('h-[5px] w-12 rounded-full', s.bar)} />
            </div>
            <div className="mt-2 flex gap-1.5">
              <Thumb kind="front" className="h-[22px] w-1/2" />
              <Thumb kind="right" className="h-[22px] w-1/2" />
            </div>
            <div className={cx('mt-2 h-[5px] w-4/5 rounded-full', s.line)} />
          </div>
          {i === 1 && (
            <motion.span className="absolute inset-0 rounded-xl ring-[3px] ring-inset ring-accent" {...fadeIn(calm, 0.8, 0.25)} />
          )}
        </motion.div>
      ))}
      <CheckBadge calm={calm} delay={0.95} className="!absolute left-[225px] top-[1px]" />
      {!calm && (
        <motion.span
          className="absolute rounded-xl border-2 border-white/80"
          style={{ left: 110, top: 92, width: 140, height: 40 }}
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 0.8, 0], scale: [1, 1, 1.4] }}
          transition={{ delay: 1.3, duration: 0.55, times: [0, 0.01, 1], ease: 'easeOut' }}
        />
      )}
      <motion.div
        className="absolute flex items-center justify-center gap-2 rounded-xl bg-accent text-[14.5px] font-bold text-on-accent shadow-lg ring-1 ring-white/40"
        style={{ left: 110, top: 92, width: 140, height: 40 }}
        initial={calm ? { opacity: 0 } : { opacity: 0, y: -8, scale: 1 }}
        animate={{ opacity: 1, y: 0, scale: calm ? 1 : [1, 1, 1, 0.93, 1] }}
        transition={calm ? { delay: 0.4, duration: 0.45 } : { duration: 1.4, times: [0, 0.2, 0.7, 0.85, 1], ease: 'easeOut' }}
      >
        <Sparkles className="size-[18px]" aria-hidden />
        <span dir="auto">{t('howItWorks.generate')}</span>
      </motion.div>

      {FILES.map(({ key, Icon, x, from }, i) => (
        <motion.div
          key={key}
          className="absolute rounded-2xl border border-line bg-surface shadow-lg"
          style={{ left: x, top: 150, width: 100, height: 118 }}
          {...enter(calm, { x: from, y: -50, scale: 0.4 }, 1.4 + i * 0.2, 0.5)}
        >
          <div className="m-2 grid h-[50px] place-items-center rounded-xl bg-accent-soft text-accent-text">
            <Icon className="size-7" strokeWidth={1.75} aria-hidden />
          </div>
          <div className="space-y-1.5 px-3">
            <Line w="100%" />
            <Line w="70%" />
          </div>
          <div dir="auto" className="absolute inset-x-0 bottom-2.5 text-center text-[13px] font-bold text-ink">
            {t(`howItWorks.${key}`)}
          </div>
          <CheckBadge calm={calm} delay={1.95 + i * 0.2} className="!absolute -end-1.5 -top-1.5" />
        </motion.div>
      ))}
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 9: present & share ------------------------------------ */

function Slide({ variant }: { variant: 'a' | 'b' }) {
  return (
    <div className="absolute inset-0 bg-surface p-3">
      <div className="flex items-center gap-2">
        <BrandLogo variant="mark" className="h-4 w-auto" />
        <div className="h-[7px] w-24 rounded-full bg-ink" />
      </div>
      {variant === 'a' ? (
        <div className="mt-2.5 flex gap-2">
          <Thumb kind="front" className="h-[60px] w-1/2" />
          <Thumb kind="right" className="h-[60px] w-1/2" />
        </div>
      ) : (
        <div className="mt-2.5 flex gap-2">
          <Thumb kind="occlusal" className="h-[60px] w-1/3" />
          <Thumb kind="opg" className="h-[60px] w-2/3" />
        </div>
      )}
      <div className="mt-2.5 space-y-1.5">
        <Line w="90%" />
        <Line w="62%" />
      </div>
    </div>
  );
}

function Present({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <motion.div className="absolute" style={{ left: 14, top: 8, width: 236, height: 158 }} {...enter(calm, { y: 12, scale: 0.94 }, 0, 0.45)}>
        <div className="absolute inset-x-0 top-0 h-[138px] overflow-hidden rounded-xl bg-stage p-[5px] shadow-lg">
          <div className="relative size-full overflow-hidden rounded-lg">
            <Slide variant="a" />
            <motion.div className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: calm ? 1.2 : 1.4, duration: 0.4 }}>
              <Slide variant="b" />
            </motion.div>
          </div>
        </div>
        <div className="absolute start-1/2 top-[138px] h-3 w-12 -translate-x-1/2 bg-stage" />
        <div className="absolute start-1/2 top-[150px] h-1.5 w-24 -translate-x-1/2 rounded-full bg-stage" />
      </motion.div>

      <motion.div className="absolute rounded-[20px] bg-stage p-1.5 shadow-lg" style={{ left: 266, top: 36, width: 82, height: 148 }} {...enter(calm, { y: 40 }, 0.5, 0.5)}>
        <div className="relative size-full overflow-hidden rounded-[15px] bg-surface p-2">
          <div dir="auto" className="text-[11px] font-bold text-ink">
            {t('howItWorks.share')}
          </div>
          <div className="mt-2 flex justify-between">
            {[Link2, MessageCircle, Mail].map((Icon, i) => (
              <motion.span key={i} className="grid size-[19px] place-items-center rounded-full bg-accent-soft text-accent-text" {...enter(calm, { scale: 0.3, y: 6 }, 1.0 + i * 0.12, 0.3)}>
                <Icon className="size-[11px]" aria-hidden />
              </motion.span>
            ))}
          </div>
          <div className="mt-3.5 space-y-1.5">
            <Line w="100%" />
            <Line w="70%" />
            <Line w="85%" />
          </div>
        </div>
        <CheckBadge calm={calm} delay={1.6} className="!absolute -end-2 -top-2 !size-[22px]" />
      </motion.div>

      <motion.div className="absolute inset-x-0 flex justify-center" style={{ top: 212 }} {...enter(calm, { y: 10, scale: 0.94 }, 1.9, 0.6)}>
        <BrandLogo variant="full" tone="onDark" className="h-[46px] w-auto" />
      </motion.div>
    </>
  );
}

/* ------------------------------------ the finale ------------------------------------ */

export function FinaleArt({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <motion.div className="absolute rounded-full border border-white/25" style={{ left: 80, top: 20, width: 200, height: 200 }} {...enter(calm, { scale: 0.6 }, 0, 0.7)} />
      <motion.div className="absolute rounded-full border border-white/15" style={{ left: 40, top: -20, width: 280, height: 280 }} {...enter(calm, { scale: 0.6 }, 0.1, 0.8)} />
      <motion.div className="absolute inset-x-0 flex justify-center" style={{ top: 100 }} {...enter(calm, { y: 12, scale: 0.94 }, 0.15, 0.6)}>
        <BrandLogo variant="full" tone="onDark" className="h-[64px] w-auto" />
      </motion.div>
      <motion.p className="absolute inset-x-0 text-center text-[14px] font-medium text-white" style={{ top: 186 }} {...enter(calm, { y: 8 }, 0.5, 0.5)}>
        {t('howItWorks.tagline')}
      </motion.p>
    </>
  );
}

/** The nine scenes in the order of the case editor's steps (see `SCENE_STEPS` in logic.ts). */
export const SCENES = [Photos, Patient, Clinical, Findings, Problems, PlanJustify, StepsScene, Export, Present] as const;

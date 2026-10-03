import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { Camera, Check, FileText, Globe, ImagePlus, Images, Link2, ListChecks, Mail, MessageCircle, MousePointer2, Presentation, Sparkles } from 'lucide-react';
import { BrandLogo } from '@/ui/BrandLogo';
import { cx } from '@/ui/primitives';

/**
 * The five drawn scenes of the story, built only from the app's own look: tokens, the logo, Lucide icons and simplified
 * mock UI made of divs and SVG. Everything moves with transform and opacity only. With `calm` (reduced motion) nothing
 * moves: each scene is drawn straight in its final frame, and the things that only exist while moving (cursor, flash, ripple) are left out.
 * The drawing is decorative: the headline and the line under it carry the meaning, so the stage is hidden from screen readers.
 */

/** The size every scene is drawn at; the stage scales it to fit (phones to wide screens). */
export const ART_W = 360;
export const ART_H = 280;
const EASE = [0.2, 0.8, 0.2, 1] as const;

type From = { opacity?: number; x?: number; y?: number; scale?: number; rotate?: number };
const TO = { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0 };

/** Props that bring something in from `from` after `delay` seconds; in calm mode it is simply there. */
function enter(calm: boolean, from: From, delay: number, duration = 0.45) {
  return {
    initial: calm ? (false as const) : { opacity: 0, ...from },
    animate: TO,
    transition: calm ? { duration: 0 } : { delay, duration, ease: EASE },
  };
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
      initial={calm ? false : { scale: 0, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={calm ? { duration: 0 } : { delay, duration: 0.25, ease: EASE }}
    >
      <Check className="size-3" strokeWidth={3} aria-hidden />
    </motion.span>
  );
}

/* ------------------------------------ scene 1: snap ------------------------------------ */

const PHONE = { x: 40, y: 20, w: 132, h: 240 };
const SHOTS = [
  { kind: 'front', x: 206, y: 24, rotate: -4, at: 1.0 },
  { kind: 'right', x: 254, y: 100, rotate: 3, at: 1.55 },
  { kind: 'occlusal', x: 206, y: 176, rotate: -2, at: 2.1 },
] as const;

function Snap({ calm }: { calm: boolean }) {
  // The shutter is pressed once per photo.
  const total = 2.6;
  const presses = SHOTS.map((s) => s.at - 0.2);
  const times = [0, ...presses.flatMap((p) => [p / total, (p + 0.08) / total, (p + 0.2) / total]), 1];
  const scale = [1, ...presses.flatMap(() => [1, 0.82, 1]), 1];
  return (
    <>
      <motion.div className="absolute rounded-[26px] bg-stage p-2 shadow-lg" style={{ left: PHONE.x, top: PHONE.y, width: PHONE.w, height: PHONE.h }} {...enter(calm, { y: 18 }, 0, 0.5)}>
        <div className="relative size-full overflow-hidden rounded-[19px] bg-surface-3">
          <Thumb kind="front" className="!absolute inset-0 !size-full !rounded-none" />
          {/* focus corners */}
          {['start-3 top-3 border-s-2 border-t-2', 'end-3 top-3 border-e-2 border-t-2', 'start-3 bottom-[58px] border-s-2 border-b-2', 'end-3 bottom-[58px] border-e-2 border-b-2'].map((c) => (
            <span key={c} className={cx('absolute size-5 rounded-[3px] border-white', c)} />
          ))}
          <div className="absolute inset-x-0 bottom-0 grid h-[52px] place-items-center bg-stage/85">
            <motion.span
              className="grid size-[34px] place-items-center rounded-full border-[3px] border-white"
              animate={calm ? undefined : { scale }}
              transition={calm ? undefined : { duration: total, times, ease: 'easeOut', delay: 0 }}
            >
              <span className="size-[22px] rounded-full bg-white" />
            </motion.span>
          </div>
          <Camera className="absolute end-2.5 bottom-[17px] size-4 text-white/80" aria-hidden />
          {!calm &&
            SHOTS.map((s) => (
              <motion.div
                key={s.kind}
                className="absolute inset-0 bg-white"
                initial={{ opacity: 0 }}
                animate={{ opacity: [0, 0.9, 0] }}
                transition={{ delay: s.at - 0.2, duration: 0.3, times: [0, 0.2, 1], ease: 'easeOut' }}
              />
            ))}
        </div>
      </motion.div>

      {SHOTS.map((s) => {
        const fromX = PHONE.x + PHONE.w / 2 - s.x - 38;
        const fromY = PHONE.y + PHONE.h / 2 - s.y - 28;
        return (
          <motion.div
            key={s.kind}
            className="absolute rounded-xl border border-line bg-surface p-1 shadow-md"
            style={{ left: s.x, top: s.y, width: 84, height: 66 }}
            {...enter(calm, { x: fromX, y: fromY, scale: 0.35, rotate: -12 }, s.at, 0.6)}
            animate={{ ...TO, rotate: s.rotate }}
          >
            <Thumb kind={s.kind} className="size-full" />
          </motion.div>
        );
      })}

      <motion.div
        className="absolute flex h-8 items-center gap-1.5 rounded-full bg-surface px-3 text-[13px] font-bold text-ink shadow-md"
        style={{ left: 268, top: 246 }}
        {...enter(calm, { y: 8, scale: 0.8 }, 2.7, 0.35)}
      >
        <Images className="size-4 text-accent-text" aria-hidden />
        <span className="tnum">12</span>
      </motion.div>
    </>
  );
}

/* ------------------------------------ scene 2: sort ------------------------------------ */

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

function Sort({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 3.0;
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
          {...enter(calm, { y: 10 }, 0.2 + i * 0.08, 0.35)}
        >
          <span dir="auto" className="absolute text-[13px] font-semibold leading-tight text-ink" style={{ left: 84, top: 14, width: 66 }}>
            {t(`howItWorks.${s.key}`)}
          </span>
          <CheckBadge calm={calm} delay={0.95 + i * 0.28 + 0.6} className="!absolute left-[84px] top-[54px]" />
        </motion.div>
      ))}

      {SLOTS.map((s, i) => {
        const land = 0.95 + i * 0.28;
        const fx = TRAY_X[s.tray]! - (s.x + 8);
        const fy = TRAY_Y - (s.y + 12);
        const rot = TRAY_ROT[s.tray]!;
        // Drop into the tray, wait, then fly into the slot.
        const times = [0, 0.4 / D, land / D, (land + 0.55) / D, 1];
        return (
          <motion.div
            key={`${s.key}-photo`}
            className="absolute overflow-hidden rounded-xl border border-line bg-surface p-[3px] shadow-md"
            style={{ left: s.x + 8, top: s.y + 12, width: 68, height: 56 }}
            initial={calm ? false : { opacity: 0, x: fx, y: fy - 30, rotate: rot }}
            animate={{ opacity: [0, 1, 1, 1, 1], x: [fx, fx, fx, 0, 0], y: [fy - 30, fy, fy, 0, 0], rotate: [rot, rot, rot, 0, 0] }}
            transition={calm ? { duration: 0 } : { duration: D, times, ease: EASE }}
          >
            <Thumb kind={s.kind} className="size-full" />
          </motion.div>
        );
      })}
    </>
  );
}

/* ------------------------------------ scene 3: chips ------------------------------------ */

const CHIPS = ['chipCrowding', 'chipDeepBite', 'chipClass2', 'chipSpacing', 'chipOpenBite', 'chipOverjet'] as const;
const CHIP_W = 104;
const CHIP_H = 30;
const chipPos = (i: number) => ({ x: 18 + (i % 3) * (CHIP_W + 6), y: 180 + Math.floor(i / 3) * (CHIP_H + 6) });
/** Which suggestion gets ticked, when (seconds), and whether it also lands in the plan. */
const PICKS = [
  { chip: 0, at: 0.8 },
  { chip: 2, at: 1.7 },
  { chip: 4, at: 2.6 },
] as const;

const pillBase = 'inline-flex h-[30px] items-center gap-1 rounded-full px-2.5 text-[12.5px] font-semibold';

function Chips({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 3.6;
  // The pointer: comes in from the corner, visits each pick, leaves.
  const cx0 = (i: number) => chipPos(i).x + CHIP_W / 2 - 4;
  const cy0 = (i: number) => chipPos(i).y + CHIP_H / 2 - 2;
  const path = [
    { x: 330, y: 276, t: 0.1 },
    ...PICKS.map((p) => ({ x: cx0(p.chip), y: cy0(p.chip), t: p.at - 0.2 })),
    { x: 340, y: 280, t: 3.4 },
  ];
  return (
    <>
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 6, width: 340, height: 130 }} {...enter(calm, { y: 10 }, 0, 0.4)}>
        <div className="flex items-center gap-2 px-3.5 pt-3">
          <span className="grid size-6 place-items-center rounded-lg bg-accent-soft text-accent-text">
            <ListChecks className="size-3.5" aria-hidden />
          </span>
          <span className="text-[13px] font-bold text-ink">{t('howItWorks.problemList')}</span>
        </div>
        <div className="mt-2.5 flex gap-1.5 px-3.5" style={{ height: 30 }}>
          {PICKS.map((p) => (
            <motion.span key={p.chip} className={cx(pillBase, 'bg-accent text-on-accent')} {...enter(calm, { y: 14, scale: 0.85 }, p.at + 0.25, 0.35)}>
              {t(`howItWorks.${CHIPS[p.chip]}`)}
            </motion.span>
          ))}
        </div>
        <div className="mx-3.5 mt-3 border-t border-line pt-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[12px] font-semibold text-ink-3">{t('howItWorks.plan')}</span>
            <motion.span className={cx(pillBase, 'bg-accent-soft text-accent-text')} {...enter(calm, { y: 14, scale: 0.85 }, 3.0, 0.35)}>
              {t('howItWorks.planBraces')}
            </motion.span>
          </div>
        </div>
      </motion.div>

      <motion.div className="absolute rounded-2xl border border-line bg-surface-2 shadow-md" style={{ left: 10, top: 146, width: 340, height: 124 }} {...enter(calm, { y: 10 }, 0.15, 0.4)}>
        <div className="px-3.5 pt-3 text-[12px] font-semibold text-ink-3">{t('howItWorks.suggestions')}</div>
      </motion.div>
      {CHIPS.map((k, i) => {
        const p = chipPos(i);
        const pick = PICKS.find((x) => x.chip === i);
        return (
          <motion.div key={k} className="absolute" style={{ left: p.x, top: p.y, width: CHIP_W, height: CHIP_H }} {...enter(calm, { y: 8 }, 0.35 + i * 0.05, 0.3)}>
            <span className={cx(pillBase, 'absolute inset-0 justify-center border border-line-strong bg-surface text-ink-2')}>
              <span className="truncate">{t(`howItWorks.${k}`)}</span>
            </span>
            {pick && (
              <motion.span
                className={cx(pillBase, 'absolute inset-0 justify-center bg-accent text-on-accent')}
                initial={calm ? false : { opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={calm ? { duration: 0 } : { delay: pick.at, duration: 0.25, ease: EASE }}
              >
                <Check className="size-3.5 shrink-0" strokeWidth={3} aria-hidden />
                <span className="truncate">{t(`howItWorks.${k}`)}</span>
              </motion.span>
            )}
          </motion.div>
        );
      })}

      {!calm && (
        <motion.div
          className="absolute text-white drop-shadow-md"
          style={{ left: 0, top: 0 }}
          initial={{ opacity: 0, x: path[0]!.x, y: path[0]!.y }}
          animate={{
            opacity: [0, 1, 1, 1, 1, 0],
            x: path.map((s) => s.x),
            y: path.map((s) => s.y),
          }}
          transition={{ duration: D, times: path.map((s) => s.t / D), ease: 'easeInOut' }}
        >
          <MousePointer2 className="size-6 fill-stage text-white" aria-hidden />
        </motion.div>
      )}
    </>
  );
}

/* ------------------------------------ scene 4: generate ------------------------------------ */

const FILES = [
  { key: 'filePptx', Icon: Presentation, x: 14, from: 116 },
  { key: 'filePdf', Icon: FileText, x: 130, from: 0 },
  { key: 'fileWeb', Icon: Globe, x: 246, from: -116 },
] as const;

function Generate({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      {!calm && (
        <motion.span
          className="absolute rounded-xl border-2 border-white/80"
          style={{ left: 110, top: 16, width: 140, height: 46 }}
          initial={{ opacity: 0, scale: 1 }}
          animate={{ opacity: [0, 0.8, 0], scale: [1, 1, 1.5] }}
          transition={{ delay: 0.55, duration: 0.6, times: [0, 0.01, 1], ease: 'easeOut' }}
        />
      )}
      <motion.div
        className="absolute flex items-center justify-center gap-2 rounded-xl bg-accent text-[14.5px] font-bold text-on-accent shadow-lg ring-1 ring-white/40"
        style={{ left: 110, top: 16, width: 140, height: 46 }}
        initial={calm ? false : { opacity: 0, y: -8, scale: 1 }}
        animate={{ opacity: 1, y: 0, scale: calm ? 1 : [1, 1, 0.93, 1] }}
        transition={calm ? { duration: 0 } : { duration: 0.9, times: [0, 0.5, 0.65, 1], ease: 'easeOut' }}
      >
        <Sparkles className="size-[18px]" aria-hidden />
        {t('howItWorks.generate')}
      </motion.div>

      {FILES.map(({ key, Icon, x, from }, i) => (
        <motion.div
          key={key}
          className="absolute rounded-2xl border border-line bg-surface shadow-lg"
          style={{ left: x, top: 108, width: 100, height: 150 }}
          {...enter(calm, { x: from, y: -86, scale: 0.4 }, 0.75 + i * 0.22, 0.55)}
        >
          <div className="m-2 grid h-[68px] place-items-center rounded-xl bg-accent-soft text-accent-text">
            <Icon className="size-8" strokeWidth={1.75} aria-hidden />
          </div>
          <div className="space-y-1.5 px-3 pt-0.5">
            <Line w="100%" />
            <Line w="70%" />
          </div>
          <div className="absolute inset-x-0 bottom-3 text-center text-[13px] font-bold text-ink">{t(`howItWorks.${key}`)}</div>
          <CheckBadge calm={calm} delay={1.5 + i * 0.22} className="!absolute -end-1.5 -top-1.5" />
        </motion.div>
      ))}
    </>
  );
}

/* ------------------------------------ scene 5: present & share ------------------------------------ */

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
      <motion.div className="absolute" style={{ left: 14, top: 8, width: 236, height: 158 }} {...enter(calm, { y: 12, scale: 0.94 }, 0, 0.5)}>
        <div className="absolute inset-x-0 top-0 h-[138px] overflow-hidden rounded-xl bg-stage p-[5px] shadow-lg">
          <div className="relative size-full overflow-hidden rounded-lg">
            <Slide variant="a" />
            <motion.div className="absolute inset-0" initial={calm ? false : { opacity: 0 }} animate={{ opacity: calm ? 0 : 1 }} transition={calm ? { duration: 0 } : { delay: 1.7, duration: 0.4 }}>
              <Slide variant="b" />
            </motion.div>
          </div>
        </div>
        <div className="absolute start-1/2 top-[138px] h-3 w-12 -translate-x-1/2 bg-stage" />
        <div className="absolute start-1/2 top-[150px] h-1.5 w-24 -translate-x-1/2 rounded-full bg-stage" />
      </motion.div>

      <motion.div className="absolute rounded-[20px] bg-stage p-1.5 shadow-lg" style={{ left: 266, top: 36, width: 82, height: 148 }} {...enter(calm, { y: 40 }, 0.7, 0.55)}>
        <div className="relative size-full overflow-hidden rounded-[15px] bg-surface p-2">
          <div className="text-[11px] font-bold text-ink">{t('howItWorks.share')}</div>
          <div className="mt-2 flex justify-between">
            {[Link2, MessageCircle, Mail].map((Icon, i) => (
              <motion.span key={i} className="grid size-[19px] place-items-center rounded-full bg-accent-soft text-accent-text" {...enter(calm, { scale: 0.3, y: 6 }, 1.25 + i * 0.15, 0.3)}>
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
        <CheckBadge calm={calm} delay={2.0} className="!absolute -end-2 -top-2 !size-[22px]" />
      </motion.div>

      <motion.div className="absolute inset-x-0 flex justify-center" style={{ top: 212 }} {...enter(calm, { y: 10, scale: 0.94 }, 2.4, 0.6)}>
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

export const SCENES = [Snap, Sort, Chips, Generate, Present] as const;

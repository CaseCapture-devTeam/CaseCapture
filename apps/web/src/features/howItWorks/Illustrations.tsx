import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { animate, motion } from 'motion/react';
import {
  ArrowRight, AtSign, Bell, CalendarDays, Check, Clapperboard, ChevronLeft, ChevronRight, Circle, CircleCheck, ClipboardList, Clock, Cloud, Eye, FileText, Flag, Flame, Folder, FolderOpen, Gift, Globe, GripVertical, ImagePlus, Images, Link2, ListChecks, LoaderCircle, Lock, MapPin, Mail, Medal, MessageCircle, MessageSquareQuote, Moon, MousePointer2, Music2, Pencil, Phone, Plus, Presentation, RefreshCw, Share2,
  Search, ShieldCheck, Smile, Sparkles, Stethoscope, TriangleAlert, UserRound, Wallet, X, ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import { BrandLogo } from '@/ui/BrandLogo';
import { cx } from '@/ui/primitives';
import { mouthLayout, outlineOf } from '@/features/specialties/widgets/teeth/mouthMap';
import { bindFramerMotion } from '@/features/motion/framer';

// Motion = Off makes the library's animations jump to their end (see features/motion/framer.ts).
bindFramerMotion();

/**
 * The thirty-six drawn scenes of the story (1 to 8 follow the steps of the seven-step case editor: photos, patient, diagnose 3, plan 4 with its reasons 6 and steps 7, track 5, export 8; 9 the end of a case, 10 to 36 the app around the editor), built only from the app's own look: tokens, the logo,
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

/* ------------------------------------ scene 3: diagnose, record once ------------------------------------ */

type DiagState = 'caries' | 'missing';
const DX_TOOTH_W = 22;
const DX_TOOTH_H = 24;
const dxToothX = (i: number) => 14 + i * (DX_TOOTH_W + 4);
const DX_ROW_TOP = [44, 74] as const;
/** The two marked teeth (row 0 = upper, 1 = lower; i = place in the row; at = second the dentist marks it) and the tooth number their chips carry. */
const DX_MARKS = [
  { row: 0, i: 1, state: 'caries' as const, at: 0.7, tooth: '16', label: 'diagCaries' },
  { row: 1, i: 10, state: 'missing' as const, at: 1.2, tooth: '36', label: 'diagMissing' },
] as const;
/** Where a mark sits on the artboard: the chart card starts at (10, 8). */
const dxToothCentre = (m: (typeof DX_MARKS)[number]) => ({ x: 10 + dxToothX(m.i) + DX_TOOTH_W / 2, y: 8 + DX_ROW_TOP[m.row] + DX_TOOTH_H / 2 });
const DX_LIST_LEFT = [10, 185] as const;
const DX_LIST_TOP = 124;
const DX_CHIP_W = 145;
const dxChipTop = (i: number) => 44 + i * 40;

function DiagTooth({ calm, row, i, state, at }: { calm: boolean; row: 0 | 1; i: number; state?: DiagState; at: number }) {
  return (
    <motion.span
      className="absolute rounded-[7px] border border-line-strong bg-surface"
      style={{ left: dxToothX(i), top: DX_ROW_TOP[row], width: DX_TOOTH_W, height: DX_TOOTH_H }}
      {...enter(calm, { y: 5 }, 0.1 + i * 0.03, 0.3)}
    >
      {state && (
        <motion.span
          className={cx('absolute -inset-px rounded-[7px]', state === 'caries' ? 'bg-danger' : 'border-2 border-dashed border-ink-3 bg-surface-3')}
          {...fadeIn(calm, at, 0.3)}
        />
      )}
    </motion.span>
  );
}

function Diagnose({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  const spots = DX_MARKS.map(dxToothCentre);
  const path = [{ x: 330, y: 276, t: 0.05 }, ...DX_MARKS.map((m, k) => ({ x: spots[k]!.x - 2, y: spots[k]!.y - 2, t: m.at - 0.15 })), { x: 340, y: 280, t: 2.75 }];
  return (
    <>
      {/* the tooth chart: two teeth get marked, once */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 8, width: 340, height: 108 }} {...enter(calm, { y: 10 }, 0, 0.4)}>
        <CardHead icon={Stethoscope} title={t('howItWorks.toothChart')} className="px-3.5 pt-3" />
        {([0, 1] as const).map((row) =>
          Array.from({ length: 12 }, (_, i) => {
            const mark = DX_MARKS.find((m) => m.row === row && m.i === i);
            return <DiagTooth key={`${row}-${i}`} calm={calm} row={row} i={i} state={mark?.state} at={mark?.at ?? 0} />;
          }),
        )}
      </motion.div>

      {/* the chart feeds both lists */}
      {(['keyFindings', 'problemList'] as const).map((k, c) => (
        <motion.div
          key={k}
          className="absolute rounded-2xl border border-line bg-surface shadow-md"
          style={{ left: DX_LIST_LEFT[c], top: DX_LIST_TOP, width: 165, height: 148 }}
          {...enter(calm, { y: 10 }, 0.15 + c * 0.07, 0.4)}
        >
          <CardHead icon={c === 0 ? Flag : ListChecks} title={t(`howItWorks.${k}`)} className="px-3 pt-3" />
        </motion.div>
      ))}
      {DX_MARKS.map((m, k) =>
        ([0, 1] as const).map((c) => {
          // The chip leaves the marked tooth and lands in its list.
          const left = DX_LIST_LEFT[c] + 10;
          const top = DX_LIST_TOP + dxChipTop(k);
          const delay = m.at + 0.25 + c * 0.2;
          return (
            <motion.span
              key={`${m.tooth}-${c}`}
              className={cx(pillBase, 'absolute', c === 0 ? 'bg-danger-soft text-danger' : 'bg-accent text-on-accent')}
              style={{ left, top, width: DX_CHIP_W }}
              {...enter(calm, { x: spots[k]!.x - left - DX_CHIP_W / 2, y: spots[k]!.y - top - 15, scale: 0.5 }, delay, 0.5)}
            >
              {c === 0 ? <Flag className="size-3.5 shrink-0" aria-hidden /> : <Link2 className="size-3.5 shrink-0" aria-hidden />}
              <span dir="auto" className="min-w-0 flex-1 truncate">
                {t(`howItWorks.${m.label}`)}
              </span>
              <span className="tnum shrink-0">{m.tooth}</span>
            </motion.span>
          );
        }),
      )}
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 4: plan, every problem gets a treatment ------------------------------------ */

/** The third problem has no treatment yet: it is shown in the warning colour until a treatment appears (`PLAN_FIX_AT`). */
const PLAN_FIX_AT = 1.7;
const PLAN_ROWS = [
  { tooth: '16', problem: 'diagCaries', plan: 'optRootCanal', steps: 3, at: 0.35, late: false },
  { tooth: '36', problem: 'diagMissing', plan: 'jStepImplant', steps: 4, at: 0.5, late: false },
  { tooth: '24', problem: 'diagFractured', plan: 'optCrown', steps: 3, at: 0.65, late: true },
] as const;
const PLAN_BAR: [number, number][] = [[0, 0], [0.9, 2 / 3], [PLAN_FIX_AT + 0.1, 2 / 3], [PLAN_FIX_AT + 0.6, 1]];

function PlanRow({ calm, row, index }: { calm: boolean; row: (typeof PLAN_ROWS)[number]; index: number }) {
  const { t } = useTranslation();
  const warnEnd = PLAN_FIX_AT + 0.3;
  const warnFade = { opacity: [1, 1, 0] };
  const warnTimes = { duration: warnEnd, times: [0, PLAN_FIX_AT / warnEnd, 1], ease: 'linear' as const };
  const treatment = (
    <span className="flex items-center gap-1.5">
      <span className="inline-flex h-[24px] items-center rounded-full bg-accent px-2.5 text-[12px] font-semibold text-on-accent">
        <span dir="auto" className="truncate">
          {t(`howItWorks.${row.plan}`)}
        </span>
      </span>
      <span dir="auto" className="whitespace-nowrap text-[11.5px] font-semibold text-ink-3">
        {t('howItWorks.stepsCount', { n: row.steps })}
      </span>
    </span>
  );
  return (
    <motion.div
      className="absolute overflow-hidden rounded-xl border border-line bg-surface-2"
      style={{ left: 10, top: 44 + index * 54, width: 320, height: 46 }}
      {...enter(calm, { y: 8 }, row.at, 0.35)}
    >
      {row.late && !calm && <motion.span className="pointer-events-none absolute inset-0 border border-warn bg-warn-soft" initial={{ opacity: 1 }} animate={warnFade} transition={warnTimes} />}
      <div className="relative flex h-full items-center gap-2 px-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent-soft text-[12px] font-bold text-accent-text tnum">{row.tooth}</span>
        <span dir="auto" className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-ink">
          {t(`howItWorks.${row.problem}`)}
        </span>
        <ArrowRight className="size-3.5 shrink-0 text-ink-3" aria-hidden />
        <span className="relative h-[24px] shrink-0" style={{ width: 150 }}>
          {row.late ? (
            <motion.span className="absolute inset-y-0 left-0 flex items-center" {...fadeIn(calm, PLAN_FIX_AT, 0.3)}>
              {treatment}
            </motion.span>
          ) : (
            <span className="absolute inset-y-0 left-0 flex items-center">{treatment}</span>
          )}
          {row.late && !calm && (
            <motion.span className="absolute inset-y-0 left-0 flex items-center gap-1 whitespace-nowrap text-[12px] font-bold text-warn" initial={{ opacity: 1 }} animate={warnFade} transition={warnTimes}>
              <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
              <span dir="auto">{t('howItWorks.notPlanned')}</span>
            </motion.span>
          )}
        </span>
      </div>
    </motion.div>
  );
}

function PlanChain({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 8, width: 340, height: 262 }} {...enter(calm, { y: 10 }, 0, 0.4)}>
      <CardHead icon={ClipboardList} title={t('howItWorks.stepNamePlan')} className="px-3.5 pt-3" />
      {PLAN_ROWS.map((r, i) => (
        <PlanRow key={r.tooth} calm={calm} row={r} index={i} />
      ))}
      <Cycle
        calm={calm}
        at={[0, PLAN_FIX_AT + 0.3]}
        items={[2, 3].map((n) => (
          <span key={n} dir="auto" className="whitespace-nowrap text-[12.5px] font-semibold text-ink-2">
            {t('howItWorks.planCovered', { done: n, total: 3 })}
          </span>
        ))}
        className="absolute"
        style={{ left: 12, top: 214 }}
      />
      <FillBar calm={calm} pts={PLAN_BAR} fill="bg-ok-fill" className="absolute left-3 top-[240px] h-[6px] w-[316px]" />
    </motion.div>
  );
}

/* ------------------------------------ scene 5: track, tick and everything follows ------------------------------------ */

const TRACK_TICK_AT = 1.0;
const TRACK_ROWS = ['jStepXray', 'trackClean', 'trackFill'] as const;
const TRACK_BAR: [number, number][] = [[0, 1 / 3], [TRACK_TICK_AT, 1 / 3], [TRACK_TICK_AT + 0.3, 2 / 3]];
const TRACK_TEETH = 10;
/** One finished tooth (green tick, from the start) and the tooth of this treatment (a dot, once the step is ticked). */
const TRACK_TOOTH_DONE = 2;
const TRACK_TOOTH_NOW = 6;
const TRACK_TOOTH_NOW_AT = TRACK_TICK_AT + 0.45;

function TrackTick({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  const circle = { x: 10 + 14 + 9, y: 8 + 60 + 32 + 14 };
  const path = [{ x: 330, y: 276, t: 0.05 }, { x: circle.x + 4, y: circle.y + 4, t: 0.8 }, { x: circle.x + 4, y: circle.y + 4, t: 1.1 }, { x: 340, y: 280, t: 2.75 }];
  return (
    <>
      {/* the stage: its steps, one of them gets ticked, the bar follows */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 8, width: 340, height: 160 }} {...enter(calm, { y: 10 }, 0, 0.4)}>
        <CardHead icon={ListChecks} title={t('howItWorks.optRootCanal')} className="px-3.5 pt-3" />
        <Cycle
          calm={calm}
          at={[0, TRACK_TICK_AT + 0.05]}
          items={[1, 2].map((n) => (
            <span key={n} className="text-[13px] font-bold text-ink tnum">
              {t('journey.progress', { done: n, total: 3 })}
            </span>
          ))}
          className="absolute"
          style={{ right: 14, top: 12 }}
        />
        <FillBar calm={calm} pts={TRACK_BAR} fill="bg-accent" className="absolute left-3 top-[44px] h-[6px] w-[316px]" />
        {TRACK_ROWS.map((k, i) => (
          <motion.div key={k} className="absolute flex items-center gap-2.5" style={{ left: 14, top: 60 + i * 32, width: 312, height: 28 }} {...enter(calm, { y: 6 }, 0.2 + i * 0.1, 0.3)}>
            <span className="relative grid size-[18px] shrink-0 place-items-center">
              {i === 0 && <CheckBadge calm={calm} delay={0.4} />}
              {i > 0 && <span className="absolute inset-0 rounded-full border-2 border-line-strong" />}
              {i === 1 && (
                <>
                  <CheckBadge calm={calm} delay={TRACK_TICK_AT} className="absolute inset-0" />
                  {!calm && (
                    <motion.span
                      className="pointer-events-none absolute inset-0 rounded-full border-2 border-ok-fill"
                      initial={{ opacity: 0, scale: 1 }}
                      animate={{ opacity: [0, 0.9, 0], scale: [1, 1, 2.1] }}
                      transition={{ delay: TRACK_TICK_AT, duration: 0.7, times: [0, 0.1, 1], ease: 'easeOut' }}
                    />
                  )}
                </>
              )}
            </span>
            <span dir="auto" className={cx('truncate text-[13px] font-semibold', i === 2 ? 'text-ink-3' : 'text-ink')}>
              {t(`howItWorks.${k}`)}
            </span>
          </motion.div>
        ))}
      </motion.div>

      {/* the mouth follows: one tooth is finished, this one is in progress */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 178, width: 340, height: 94 }} {...enter(calm, { y: 10 }, 0.3, 0.4)}>
        <CardHead icon={Smile} title={t('howItWorks.mouthProgress')} className="px-3.5 pt-3" />
        <span dir="auto" className="absolute text-[12px] font-semibold text-ink-3" style={{ right: 14, top: 14 }}>
          {t('howItWorks.teethFinished', { done: 1, total: TRACK_TEETH })}
        </span>
        {Array.from({ length: TRACK_TEETH }, (_, i) => (
          <motion.span
            key={i}
            className={cx('absolute rounded-[8px] border bg-surface-2', i === TRACK_TOOTH_DONE ? 'border-ok-fill' : 'border-line-strong')}
            style={{ left: 14 + i * 32, top: 50, width: 24, height: 28 }}
            {...enter(calm, { y: 5 }, 0.4 + i * 0.03, 0.3)}
          >
            {i === TRACK_TOOTH_DONE && <CheckBadge calm={calm} delay={0.9} className="absolute -right-2 -top-2 !size-4" />}
            {i === TRACK_TOOTH_NOW && <motion.span className="absolute -right-1.5 -top-1.5 size-3 rounded-full border-2 border-surface bg-accent" {...enter(calm, { scale: 0.3 }, TRACK_TOOTH_NOW_AT, 0.3)} />}
          </motion.span>
        ))}
      </motion.div>
      <Pointer calm={calm} path={path} total={D} />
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

/* ------------------------------------ shared by scenes 10 to 13 ------------------------------------ */

/** A phone drawn the way scene 9 draws it: a dark bezel around a white screen. `children` are the screen's content; `outside` sits on the bezel (a badge). */
function PhoneShell({
  calm,
  left,
  top,
  width,
  height,
  delay,
  outside,
  children,
}: {
  calm: boolean;
  left: number;
  top: number;
  width: number;
  height: number;
  delay: number;
  outside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <motion.div className="absolute rounded-[20px] bg-stage p-1.5 shadow-lg" style={{ left, top, width, height }} {...enter(calm, { y: 14 }, delay, 0.45)}>
      <div className="relative size-full overflow-hidden rounded-[15px] bg-surface p-2">{children}</div>
      {outside}
    </motion.div>
  );
}

/** A case card in small: a photo and a line of text. The same card shows on every device. */
function MiniCase({ kind, className }: { kind: PhotoKind; className?: string }) {
  return (
    <div className={cx('rounded-md border border-line bg-surface-2 p-[3px]', className)}>
      <Thumb kind={kind} className="h-[16px] w-full" />
      <Line w="70%" className="mt-1" />
    </div>
  );
}

/** A thin accent ring that appears around something being edited and goes again (not drawn in calm mode). */
function EditRing({ calm, at, until, className }: { calm: boolean; at: number; until: number; className?: string }) {
  if (calm) return null;
  return (
    <motion.span
      className={cx('pointer-events-none absolute rounded-md border-2 border-accent', className)}
      initial={{ opacity: 0 }}
      animate={{ opacity: [0, 1, 1, 0] }}
      transition={{ delay: at, duration: until - at, times: [0, 0.15, 0.8, 1], ease: 'easeOut' }}
    />
  );
}

/* ------------------------------------ scene 10: share a link ------------------------------------ */

/** The link card leaves the dentist's phone along an arc to the colleague's phone: five points on it (x and y from where it starts). */
const SEND_X = [0, 34, 68, 102, 136];
const SEND_Y = [0, -26, -35, -26, 0];
const SEND_AT = 0.95;
const SEND_DUR = 0.9;

/** "7 days", "3 days", "1 day": each number takes over from the last while the ring drains (calm mode shows only the last). */
function Countdown({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const steps = [
    { key: 'expiry7', at: 1.25, until: 1.95 },
    { key: 'expiry3', at: 1.95, until: 2.55 },
  ] as const;
  return (
    <>
      {!calm &&
        steps.map((s) => (
          <motion.span
            key={s.key}
            dir="auto"
            className="absolute left-0 top-0 whitespace-nowrap text-[13.5px] font-bold text-ink tnum"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 1, 1, 0] }}
            transition={{ delay: s.at, duration: s.until - s.at + 0.15, times: [0, 0.2, 0.8, 1], ease: 'easeOut' }}
          >
            {t(`howItWorks.${s.key}`)}
          </motion.span>
        ))}
      <motion.span dir="auto" className="absolute left-0 top-0 whitespace-nowrap text-[13.5px] font-bold text-ink tnum" {...fadeIn(calm, 2.5, 0.3)}>
        {t('howItWorks.expiry1')}
      </motion.span>
    </>
  );
}

function ShareLink({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: 56, y: 164, t: 0.5 },
    { x: 56, y: 164, t: 0.9 },
    { x: 340, y: 280, t: 2.0 },
  ];
  return (
    <>
      {/* the dentist's phone: the case, and the Link button that gets tapped */}
      <PhoneShell calm={calm} left={12} top={34} width={100} height={196} delay={0}>
        <div dir="auto" className="text-[11px] font-bold text-ink">
          {t('howItWorks.share')}
        </div>
        <div className="mt-2 rounded-lg border border-line bg-surface-2 p-1">
          <Thumb kind="front" className="h-[52px] w-full" />
          <div className="mt-1.5 space-y-1.5 pb-1">
            <Line w="90%" />
            <Line w="60%" />
          </div>
        </div>
        <div className="mt-3">
          <motion.span
            className={cx(pillBase, 'flex w-full justify-center bg-accent text-on-accent')}
            animate={calm ? undefined : { scale: [1, 1, 0.92, 1] }}
            transition={{ delay: 0.5, duration: 0.7, times: [0, 0.3, 0.5, 1], ease: 'easeOut' }}
          >
            <Link2 className="size-3.5" aria-hidden />
            <span dir="auto">{t('howItWorks.linkWord')}</span>
          </motion.span>
        </div>
      </PhoneShell>

      {/* the colleague's phone: the case arrives, with a slim bar to sign up */}
      <PhoneShell calm={calm} left={248} top={34} width={100} height={196} delay={0.1}>
        <Line w={34} />
        <motion.div className="mt-2.5 rounded-lg border border-line bg-surface-2 p-1" {...enter(calm, { y: 8, scale: 0.92 }, 1.85, 0.4)}>
          <Thumb kind="front" className="h-[52px] w-full" />
          <div className="mt-1.5 space-y-1.5 pb-1">
            <Line w="90%" />
            <Line w="60%" />
          </div>
        </motion.div>
        <motion.div
          className="absolute inset-x-0 bottom-0 grid h-[32px] place-items-center bg-accent px-2 text-center text-[10.5px] font-bold leading-tight text-on-accent"
          {...enter(calm, { y: 32 }, 2.15, 0.4)}
        >
          <span dir="auto">{t('howItWorks.signupBar')}</span>
        </motion.div>
      </PhoneShell>

      {/* the way the link takes, with a lock halfway: encrypted on the way */}
      <svg viewBox="0 0 360 280" className="pointer-events-none absolute inset-0 size-full" focusable="false">
        <motion.path
          d="M112 110 Q180 40 248 110"
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          className="stroke-white/40"
          initial={calm ? { opacity: 0 } : { pathLength: 0 }}
          animate={calm ? { opacity: 1 } : { pathLength: 1 }}
          transition={calm ? { delay: 0.5, duration: 0.5 } : { delay: 0.55, duration: 0.75, ease: 'easeInOut' }}
        />
      </svg>
      {!calm && (
        <motion.div
          className="absolute rounded-xl border border-line bg-surface p-[3px] shadow-lg"
          style={{ left: 84, top: 89, width: 56, height: 42 }}
          initial={{ opacity: 0, x: 0, y: 0, scale: 0.9 }}
          animate={{ opacity: [0, 1, 1, 1, 0], x: SEND_X, y: SEND_Y, scale: [0.9, 1, 1, 1, 0.9] }}
          transition={{ delay: SEND_AT, duration: SEND_DUR, times: [0, 0.25, 0.5, 0.75, 1], ease: 'easeInOut' }}
        >
          <Thumb kind="front" className="size-full" />
          <span className="absolute -end-2 -top-2 grid size-5 place-items-center rounded-full bg-accent text-on-accent shadow-sm">
            <Link2 className="size-3" aria-hidden />
          </span>
        </motion.div>
      )}
      <motion.span className="absolute grid size-[26px] place-items-center rounded-full bg-surface text-accent-text shadow-md" style={{ left: 167, top: 62 }} {...enter(calm, { scale: 0.3 }, 1.0, 0.35)}>
        <Lock className="size-[14px]" aria-hidden />
      </motion.span>

      {/* the timer: the link stops working by itself */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 124, top: 150, width: 112, height: 64 }} {...enter(calm, { y: 10 }, 1.15, 0.4)}>
        <svg viewBox="0 0 34 34" className="absolute -rotate-90" style={{ left: 12, top: 15, width: 34, height: 34 }} focusable="false">
          <circle cx="17" cy="17" r="14" fill="none" strokeWidth="4" className="stroke-surface-3" />
          <motion.circle
            cx="17"
            cy="17"
            r="14"
            fill="none"
            strokeWidth="4"
            strokeLinecap="round"
            className="stroke-accent"
            initial={calm ? { opacity: 0, pathLength: 0.15 } : { pathLength: 1 }}
            animate={calm ? { opacity: 1 } : { pathLength: 0.12 }}
            transition={calm ? { delay: 1.2, duration: 0.45 } : { delay: 1.45, duration: 1.3, ease: 'easeInOut' }}
          />
        </svg>
        <Clock className="absolute size-[14px] text-ink-3" style={{ left: 22, top: 25 }} aria-hidden />
        <div className="absolute" style={{ left: 56, top: 14, width: 50, height: 20 }}>
          <Countdown calm={calm} />
        </div>
        <div className="absolute" style={{ left: 56, top: 38 }}>
          <Line w={38} />
        </div>
      </motion.div>
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 11: your cases, everywhere ------------------------------------ */

const DRIVE_TOP = 44;
const DRIVE_ROW = 28;

function Everywhere({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  // The folder tree builds itself row by row; each row hangs from its parent by a small elbow.
  const rows: { level: number; parent: number; Icon: LucideIcon; text: string; folder: boolean; brand?: boolean }[] = [
    { level: 0, parent: -1, Icon: FolderOpen, text: 'CaseCapture', folder: true, brand: true },
    { level: 1, parent: 0, Icon: Folder, text: t('howItWorks.specialtyOrtho'), folder: true },
    { level: 2, parent: 1, Icon: Folder, text: t('howItWorks.samplePatient2'), folder: true },
    { level: 3, parent: 2, Icon: FileText, text: t('howItWorks.filePdf'), folder: false },
    { level: 3, parent: 2, Icon: Presentation, text: t('howItWorks.filePptx'), folder: false },
    { level: 3, parent: 2, Icon: Globe, text: t('howItWorks.fileWeb'), folder: false },
    { level: 3, parent: 2, Icon: Images, text: t('steps.photos'), folder: false },
  ];
  const at = (i: number) => 0.55 + i * 0.26;
  return (
    <>
      {/* the laptop, with the dentist's cases */}
      <motion.div className="absolute" style={{ left: 10, top: 14, width: 148, height: 112 }} {...enter(calm, { y: 10 }, 0, 0.4)}>
        <div className="absolute inset-x-0 top-0 h-[104px] rounded-t-xl bg-stage p-[5px] shadow-lg">
          <div className="grid size-full grid-cols-2 content-start gap-1.5 overflow-hidden rounded-md bg-surface p-2">
            {(['front', 'right', 'occlusal', 'front'] as const).map((k, i) => (
              <motion.div key={i} {...fadeIn(calm, 0.3 + i * 0.1, 0.3)}>
                <MiniCase kind={k} />
              </motion.div>
            ))}
          </div>
        </div>
        <div className="absolute -inset-x-1.5 top-[104px] h-[7px] rounded-b-xl bg-stage" />
        <CheckBadge calm={calm} delay={2.35} className="!absolute -end-2 -top-2" />
      </motion.div>

      {/* the phone: the same cards, a moment later */}
      <PhoneShell calm={calm} left={47} top={140} width={74} height={124} delay={0.15} outside={<CheckBadge calm={calm} delay={2.5} className="!absolute -end-2 -top-2" />}>
        <Line w={30} />
        <div className="mt-1.5 space-y-1.5">
          {(['front', 'right'] as const).map((k, i) => (
            <motion.div key={k} {...fadeIn(calm, 1.0 + i * 0.15, 0.3)}>
              <MiniCase kind={k} />
            </motion.div>
          ))}
        </div>
      </PhoneShell>

      {/* the person's own Google Drive, and the tidy folders that build themselves */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 172, top: 14, width: 178, height: 252 }} {...enter(calm, { y: 10 }, 0.1, 0.4)}>
        <CardHead icon={Cloud} title={t('howItWorks.googleDrive')} className="px-3 pt-3" />
        {rows.map((r, i) => {
          const left = 12 + r.level * 14;
          const top = DRIVE_TOP + i * DRIVE_ROW;
          const parentBottom = DRIVE_TOP + r.parent * DRIVE_ROW + 20;
          return (
            <div key={i}>
              {r.parent >= 0 && (
                <motion.span
                  className="absolute rounded-bl-[4px] border-b-[1.5px] border-l-[1.5px] border-line-strong"
                  style={{ left: 12 + (r.level - 1) * 14 + 8, top: parentBottom, width: 6, height: top + 13 - parentBottom }}
                  {...fadeIn(calm, at(i), 0.3)}
                />
              )}
              <motion.div className="absolute flex items-center gap-1.5" style={{ left, top, height: 26, width: 178 - left - 8 }} {...enter(calm, { x: -8 }, at(i), 0.3)}>
                <r.Icon className={cx('size-4 shrink-0', r.folder ? 'text-accent-text' : 'text-ink-3')} aria-hidden />
                <span dir={r.brand ? 'ltr' : 'auto'} className={cx('truncate text-[12.5px]', r.folder ? 'font-bold text-ink' : 'font-semibold text-ink-2')}>
                  {r.text}
                </span>
              </motion.div>
            </div>
          );
        })}
      </motion.div>
    </>
  );
}

/* ------------------------------------ scene 12: make it yours (my templates) ------------------------------------ */

/** A word that is renamed: the old one fades out and the new one is written in from the start of the line (calm mode just shows the new one). */
function Renamed({ calm, from, to, at, className }: { calm: boolean; from: string; to: string; at: number; className?: string }) {
  const { i18n } = useTranslation();
  const rtl = i18n.dir() === 'rtl';
  if (calm) {
    return (
      <span dir="auto" className={className}>
        {to}
      </span>
    );
  }
  return (
    <span className="relative inline-block">
      <motion.span dir="auto" className={cx('inline-block', className)} animate={{ opacity: [1, 1, 0] }} transition={{ delay: at - 0.1, duration: 0.3, times: [0, 0.01, 1] }}>
        {from}
      </motion.span>
      <motion.span
        dir="auto"
        className={cx('absolute left-0 top-0 whitespace-nowrap', className)}
        initial={{ clipPath: rtl ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' }}
        animate={{ clipPath: 'inset(0 0% 0 0%)' }}
        transition={{ delay: at, duration: 0.5, ease: 'easeOut' }}
      >
        {to}
      </motion.span>
    </span>
  );
}

/** The three columns of the "My templates" card (also the left edge and width of each). */
const COL_X = [10, 126, 242];
const COL_W = 108;
const TPL_COLS = [
  { key: 'colSkeletal', chip: 'chipClass2' },
  { key: 'colDental', chip: 'chipCrowding' },
  { key: 'colSoft', chip: null },
] as const;
const TPL_RENAME_COL = 1;
const TPL_RENAME_PLAN = 1;
/** The plan rows of scene 12: the middle one is wider, because its new name is longer. */
const TPL_PLAN = [
  { key: 'planBraces', x: 18, w: 88 },
  { key: 'planAligners', x: 114, w: 118 },
  { key: 'planExpander', x: 240, w: 92 },
] as const;

function MyTemplates({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: 150, y: 32, t: 0.45 },
    { x: 150, y: 78, t: 0.95 },
    { x: 170, y: 240, t: 1.6 },
    { x: 270, y: 144, t: 2.15 },
    { x: 340, y: 280, t: 2.8 },
  ];
  return (
    <>
      {/* the Cases page's tabs: "My templates" gets picked, with the specialty beside it */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 6, width: 340, height: 40 }} {...enter(calm, { y: 8 }, 0, 0.35)}>
        {!calm && (
          <motion.span
            className="absolute rounded-lg bg-accent-soft"
            style={{ left: 8, top: 6, width: 70, height: 28 }}
            initial={{ opacity: 1 }}
            animate={{ opacity: [1, 1, 0] }}
            transition={{ delay: 0.45, duration: 0.3, times: [0, 0.01, 1] }}
          />
        )}
        <motion.span className="absolute rounded-lg bg-accent-soft" style={{ left: 82, top: 6, width: 118, height: 28 }} {...fadeIn(calm, calm ? 0.2 : 0.5, 0.3)} />
        <span dir="auto" className="absolute grid place-items-center text-[12.5px] font-bold text-ink-3" style={{ left: 8, top: 6, width: 70, height: 28 }}>
          {t('nav.cases')}
        </span>
        <span dir="auto" className="absolute grid place-items-center text-[12.5px] font-bold text-accent-text" style={{ left: 82, top: 6, width: 118, height: 28 }}>
          {t('nav.myTemplates')}
        </span>
        <div className="absolute flex items-center gap-1.5" style={{ left: 214, top: 6, width: 124, height: 28 }}>
          <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-[hsl(174_75%_94%)] text-[hsl(174_62%_30%)] dark:bg-[hsl(174_35%_17%)] dark:text-[hsl(174_70%_72%)]">
            <Smile className="size-3.5" aria-hidden />
          </span>
          <span dir="auto" className="truncate text-[12px] font-bold text-ink">
            {t('howItWorks.specialtyOrtho')}
          </span>
        </div>
      </motion.div>

      {/* the problem-list columns: one is renamed, one gets a chip */}
      {TPL_COLS.map((c, i) => (
        <motion.div key={c.key} className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: COL_X[i], top: 56, width: COL_W, height: 112 }} {...enter(calm, { y: 10 }, 0.1 + i * 0.07, 0.35)}>
          <div className="relative px-3 pt-2.5 text-[12.5px] font-bold text-ink">
            {i === TPL_RENAME_COL ? (
              <span className="relative inline-block">
                <Renamed calm={calm} from={t('howItWorks.colDental')} to={t('howItWorks.colTeeth')} at={1.1} />
                <EditRing calm={calm} at={1.0} until={1.8} className="-inset-x-1.5 -inset-y-0.5" />
              </span>
            ) : (
              <span dir="auto">{t(`howItWorks.${c.key}`)}</span>
            )}
          </div>
          {c.chip && (
            <span className={cx(pillBase, 'absolute justify-center bg-accent-soft text-accent-text')} style={{ left: 8, top: 38, width: 92 }}>
              <span className="truncate">{t(`howItWorks.${c.chip}`)}</span>
            </span>
          )}
          <motion.span
            className={cx(pillBase, 'absolute justify-center border border-dashed border-line-strong text-ink-3')}
            style={{ left: 8, top: 74, width: 92 }}
            animate={calm || i !== 2 ? undefined : { scale: [1, 0.92, 1] }}
            transition={{ delay: 2.0, duration: 0.3, ease: 'easeOut' }}
          >
            <Plus className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate" dir="auto">
              {t('howItWorks.addChip')}
            </span>
          </motion.span>
          {i === 2 && (
            <motion.span className={cx(pillBase, 'absolute justify-center bg-accent text-on-accent')} style={{ left: 8, top: 38, width: 92 }} {...enter(calm, { y: 36, scale: 0.8 }, 2.2, 0.4)}>
              <span className="truncate">{t('howItWorks.chipLips')}</span>
            </motion.span>
          )}
        </motion.div>
      ))}

      {/* the treatment plan: one row gets a new name */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 178, width: 340, height: 92 }} {...enter(calm, { y: 10 }, 0.3, 0.4)}>
        <CardHead icon={ClipboardList} title={t('steps.plan')} className="px-3.5 pt-3" />
        {TPL_PLAN.map((o, i) => (
          <div key={o.key} className="absolute" style={{ left: o.x, top: 50, width: o.w, height: 30 }}>
            <span className={cx(pillBase, 'absolute inset-0 justify-center border border-line-strong bg-surface text-ink-2')}>
              {i === TPL_RENAME_PLAN ? (
                calm ? (
                  <span className="truncate">{t('howItWorks.planClear')}</span>
                ) : (
                  <>
                    <motion.span className="truncate" animate={{ opacity: [1, 1, 0] }} transition={{ delay: 1.6, duration: 0.3, times: [0, 0.01, 1] }}>
                      {t('howItWorks.planAligners')}
                    </motion.span>
                    <motion.span className="absolute inset-x-2 grid place-items-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.7, duration: 0.35, ease: 'easeOut' }}>
                      <span className="max-w-full truncate">{t('howItWorks.planClear')}</span>
                    </motion.span>
                  </>
                )
              ) : (
                <span className="truncate">{t(`howItWorks.${o.key}`)}</span>
              )}
            </span>
            {i === TPL_RENAME_PLAN && <EditRing calm={calm} at={1.5} until={2.2} className="-inset-1 !rounded-full" />}
          </div>
        ))}
      </motion.div>
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 13: rewards as you go ------------------------------------ */

/** A number that counts up to `to` (written straight into the page, so nothing re-renders). Calm mode shows the final number. */
function Counter({ calm, to, delay, duration }: { calm: boolean; to: number; delay: number; duration: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || calm) return;
    el.textContent = '0';
    const run = animate(0, to, {
      delay,
      duration,
      ease: 'easeOut',
      onUpdate: (v) => {
        el.textContent = String(Math.round(v));
      },
    });
    return () => run.stop();
  }, [calm, to, delay, duration]);
  return (
    <span ref={ref} className="tnum">
      {calm ? to : 0}
    </span>
  );
}

const RING = 136;
const RING_STROKE = 12;
const RING_R = (RING - RING_STROKE) / 2;
const RING_SHARE = 12 / 25;

function Rewards({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      {/* the level ring filling to 12 of 25 */}
      <motion.div className="absolute" style={{ left: 22, top: 62, width: RING, height: RING }} {...fadeIn(calm, 0, 0.4)}>
        <svg viewBox={`0 0 ${RING} ${RING}`} className="absolute inset-0 -rotate-90" focusable="false">
          <circle cx={RING / 2} cy={RING / 2} r={RING_R} fill="none" strokeWidth={RING_STROKE} className="stroke-white/25" />
          <motion.circle
            cx={RING / 2}
            cy={RING / 2}
            r={RING_R}
            fill="none"
            strokeWidth={RING_STROKE}
            strokeLinecap="round"
            className="stroke-reward"
            style={{ filter: 'drop-shadow(0 0 6px var(--reward-glow))' }}
            initial={calm ? { opacity: 0, pathLength: RING_SHARE } : { opacity: 0, pathLength: 0 }}
            animate={calm ? { opacity: 1 } : { opacity: 1, pathLength: RING_SHARE }}
            transition={calm ? { delay: 0.4, duration: 0.5 } : { delay: 0.3, duration: 1.3, ease: 'easeOut', opacity: { delay: 0.3, duration: 0.1 } }}
          />
        </svg>
        <div className="absolute inset-0 grid place-content-center text-center text-white">
          <div className="text-[40px] font-bold leading-none tnum">
            <Counter calm={calm} to={12} delay={0.3} duration={1.3} />
          </div>
          <div className="mt-1 text-[14px] font-semibold text-white/80 tnum">/25</div>
        </div>
      </motion.div>
      <motion.div className="absolute flex justify-center" style={{ left: 4, top: 208, width: 172 }} {...enter(calm, { y: 8 }, 1.1, 0.4)}>
        <span className={cx(pillBase, 'bg-surface text-ink shadow-md')}>
          <Medal className="size-3.5 shrink-0 text-reward-text" aria-hidden />
          <span dir="auto" className="whitespace-nowrap">
            {t('howItWorks.toSilver')}
          </span>
        </span>
      </motion.div>

      {/* the streak: the flame lights and the weeks fill */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 188, top: 52, width: 162, height: 88 }} {...enter(calm, { y: 10 }, 0.1, 0.4)}>
        <div className="flex items-center gap-2.5 px-3 pt-3">
          <motion.span
            className="grid size-10 shrink-0 place-items-center rounded-xl bg-reward-soft"
            initial={calm ? { opacity: 0 } : { opacity: 0, scale: 0.3 }}
            animate={calm ? { opacity: 1 } : { opacity: 1, scale: [0.3, 1.18, 1], rotate: [0, -6, 4, 0] }}
            transition={calm ? { delay: 0.9, duration: 0.45 } : { delay: 1.2, duration: 0.6, times: [0, 0.5, 1], ease: EASE }}
          >
            <Flame className="size-5 fill-reward text-reward-text" aria-hidden />
          </motion.span>
          <span dir="auto" className="text-[13.5px] font-bold leading-tight text-ink">
            {t('howItWorks.streakWeeks')}
          </span>
        </div>
        <div className="flex gap-1.5 px-3 pt-3">
          {[0, 1, 2, 3].map((n) => (
            <span key={n} className="relative block h-[8px] flex-1 overflow-hidden rounded-full bg-surface-3">
              {n < 2 && <motion.span className="absolute inset-0 rounded-full bg-reward" {...fadeIn(calm, 1.4 + n * 0.2, 0.3)} />}
            </span>
          ))}
        </div>
      </motion.div>

      {/* the gift: free cases earned */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 188, top: 152, width: 162, height: 86 }} {...enter(calm, { y: 10 }, 1.7, 0.45)}>
        <div className="flex items-center gap-2.5 px-3 pt-3">
          <motion.span
            className="grid size-10 shrink-0 place-items-center rounded-xl bg-reward-soft"
            animate={calm ? undefined : { rotate: [0, -12, 10, -6, 0] }}
            transition={{ delay: 1.95, duration: 0.6, ease: 'easeInOut' }}
          >
            <Gift className="size-5 text-reward-text" aria-hidden />
          </motion.span>
          <span dir="auto" className="text-[16px] font-bold leading-tight text-reward-text">
            {t('howItWorks.giftCases')}
          </span>
        </div>
        <div className="mt-3 space-y-1.5 px-3">
          <Line w="86%" />
          <Line w="52%" />
        </div>
      </motion.div>
      {[
        { x: 332, y: 140, size: 17, at: 2.2 },
        { x: 174, y: 158, size: 12, at: 2.3 },
        { x: 334, y: 230, size: 15, at: 2.4 },
      ].map((s, i) => (
        <motion.span
          key={i}
          className="absolute text-reward"
          style={{ left: s.x, top: s.y }}
          initial={calm ? { opacity: 0 } : { opacity: 0, scale: 0 }}
          animate={calm ? { opacity: 1 } : { opacity: [0, 1, 1], scale: [0, 1.25, 1] }}
          transition={calm ? { delay: Math.min(s.at, 2.4) * 0.8, duration: 0.45 } : { delay: s.at, duration: 0.45, times: [0, 0.6, 1], ease: EASE }}
        >
          <Sparkles style={{ width: s.size, height: s.size }} aria-hidden />
        </motion.span>
      ))}
    </>
  );
}

/* ------------------------------------ shared by scenes 14 to 17 ------------------------------------ */

const CYCLE_FADE = 0.25;

/**
 * Things that take each other's place: `items[i]` appears at `at[i]` seconds and gives way to the next one (a cross-fade; `at[0]` should be 0).
 * All of them sit in the same place, so the box is as big as the biggest. Calm mode draws only the last one (the final state).
 */
function Cycle({ calm, items, at, className, style }: { calm: boolean; items: ReactNode[]; at: number[]; className?: string; style?: CSSProperties }) {
  const last = items.length - 1;
  if (calm) return <span className={cx('grid', className)} style={style}>{items[last]}</span>;
  return (
    <span className={cx('grid', className)} style={style}>
      {items.map((node, i) => {
        const pts: [number, number][] = [];
        if (i > 0) pts.push([at[i]!, 0], [at[i]! + CYCLE_FADE, 1]);
        else pts.push([0, 1]);
        if (i < last) pts.push([at[i + 1]!, 1], [at[i + 1]! + CYCLE_FADE, 0]);
        const start = pts[0]![0];
        const total = pts[pts.length - 1]![0] - start;
        return (
          <motion.span
            key={i}
            className="[grid-area:1/1]"
            initial={{ opacity: pts[0]![1] }}
            animate={total > 0 ? { opacity: pts.map((p) => p[1]) } : undefined}
            transition={{ delay: start, duration: total, times: pts.map((p) => (p[0] - start) / total), ease: 'linear' }}
          >
            {node}
          </motion.span>
        );
      })}
    </span>
  );
}

/** A bar that fills as a thin strip from the start of the line: `pts` are (seconds, share filled). Calm mode shows the final share. */
function FillBar({ calm, pts, className, fill, mirror }: { calm: boolean; pts: [number, number][]; className?: string; fill: string; mirror?: boolean }) {
  const last = pts[pts.length - 1]!;
  const total = last[0];
  return (
    <div className={cx('overflow-hidden rounded-full bg-surface-3', className)}>
      <motion.span
        className={cx('block size-full origin-left rounded-full', mirror && 'rtl:origin-right', fill)}
        initial={calm ? { opacity: 0, scaleX: last[1] } : { scaleX: pts[0]![1] }}
        animate={calm ? { opacity: 1 } : { scaleX: pts.map((p) => p[1]) }}
        transition={calm ? { delay: 0.5, duration: 0.45, ease: 'easeOut' } : { duration: total, times: pts.map((p) => p[0] / total), ease: 'easeOut' }}
      />
    </div>
  );
}

/** A small round tick, drawn in place (no entrance of its own: put it inside something that fades in). */
function TickDot({ className }: { className?: string }) {
  return (
    <span className={cx('grid size-4 place-items-center rounded-full bg-ok-fill text-white', className)}>
      <Check className="size-[11px]" strokeWidth={3} aria-hidden />
    </span>
  );
}

/** A small switch that turns on at `at` seconds: the knob travels (transform) and the accent colour fades in (opacity). Calm mode shows it on. */
function MiniSwitch({ calm, at, width, height }: { calm: boolean; at: number; width: number; height: number }) {
  const dx = width - height;
  return (
    <span className="relative block shrink-0 rounded-full bg-surface-3" style={{ width, height }}>
      <motion.span className="absolute inset-0 rounded-full bg-accent" {...fadeIn(calm, calm ? 0.5 : at, 0.2)} />
      <motion.span
        className="absolute rounded-full bg-white shadow-sm"
        style={{ left: 2, top: 2, width: height - 4, height: height - 4, ...(calm ? { x: dx } : {}) }}
        animate={calm ? undefined : { x: [0, dx] }}
        transition={{ delay: at, duration: 0.25, ease: EASE }}
      />
    </span>
  );
}

/* ------------------------------------ scene 14: the treatment journey ------------------------------------ */

const JOURNEY_STAGES = [
  { key: 'stagePhase1', state: 'done' },
  { key: 'stageReeval', state: 'done' },
  { key: 'stageSurgery', state: 'current' },
  { key: 'stageEndo', state: 'todo' },
] as const;
/** The five steps of the stage in progress (the stage card). */
const JOURNEY_STEPS = ['jStepXray', 'jStepExtraction', 'jStepGraft', 'jStepImplant', 'jStepSutures'] as const;
/** When the first three steps are ticked (seconds); the third is the one the pointer taps. */
const TICK_AT = [0.85, 1.1, 1.85] as const;
const J_CHIP_W = 104;
const jChipPos = (i: number) => ({ x: 8 + (i % 3) * (J_CHIP_W + 6), y: 58 + Math.floor(i / 3) * 36 });
/** The progress bar: (seconds, share filled): 1/5, 2/5, then 3/5 when the tapped step is done. */
const JOURNEY_BAR: [number, number][] = [[0, 0], [0.85, 0], [1.05, 0.2], [1.1, 0.2], [1.3, 0.4], [1.85, 0.4], [2.1, 0.6]];

/** A step chip: a ring that turns into a tick (the green chip fades in over the plain one). Calm mode shows it in its final state. */
function JourneyChip({ calm, index, label }: { calm: boolean; index: number; label: string }) {
  const tickAt = TICK_AT[index];
  const { x, y } = jChipPos(index);
  return (
    <motion.div className="absolute" style={{ left: x, top: y, width: J_CHIP_W, height: 30 }} {...enter(calm, { y: 8 }, 0.4 + index * 0.07, 0.35)}>
      <span className={cx(pillBase, 'absolute inset-0 w-full !px-2 border border-line-strong bg-surface text-ink-2')}>
        <Circle className="size-4 shrink-0 text-ink-3" aria-hidden />
        <span dir="auto" className="truncate">
          {label}
        </span>
      </span>
      {tickAt !== undefined && (
        <motion.span
          className={cx(pillBase, 'absolute inset-0 w-full !px-2 border border-transparent bg-ok-soft text-ok')}
          initial={calm ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
          animate={calm ? { opacity: 1 } : { opacity: 1, scale: 1 }}
          transition={{ delay: calm ? Math.min(tickAt, 2.4) * 0.8 : tickAt, duration: calm ? 0.45 : 0.25, ease: EASE }}
        >
          <TickDot />
          <span dir="auto" className="truncate">
            {label}
          </span>
        </motion.span>
      )}
    </motion.div>
  );
}

function Journey({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  const stepName = (i: number) => t(`howItWorks.${JOURNEY_STEPS[i]!}`);
  // "0/5" to "3/5" and "Next: X-ray" to "Next: Implant" change together with each tick.
  const changeAt = [0, TICK_AT[0] + 0.05, TICK_AT[1] + 0.05, TICK_AT[2] + 0.05];
  const tap = jChipPos(2);
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: 10 + tap.x + 60, y: 114 + tap.y + 10, t: 1.45 },
    { x: 10 + tap.x + 60, y: 114 + tap.y + 10, t: 1.8 },
    { x: 340, y: 280, t: 2.8 },
  ];
  return (
    <>
      {/* the timeline: two stages done, one in progress, one to come with its owner */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 8, width: 340, height: 98 }} {...enter(calm, { y: 8 }, 0, 0.35)}>
        {JOURNEY_STAGES.map((s, i) => {
          const left = 10 + i * 80;
          const at = 0.15 + i * 0.12;
          return (
            <div key={s.key}>
              {i < 3 && (
                <span className="absolute overflow-hidden rounded-full bg-surface-3" style={{ left: left + 54, top: 21, width: 52, height: 3 }}>
                  {i < 2 && (
                    <motion.span
                      className="absolute inset-0 origin-left rounded-full bg-ok-fill"
                      initial={calm ? { opacity: 0 } : { scaleX: 0 }}
                      animate={calm ? { opacity: 1 } : { scaleX: 1 }}
                      transition={{ delay: calm ? 0.4 + i * 0.2 : 0.35 + i * 0.25, duration: calm ? 0.45 : 0.3, ease: 'easeOut' }}
                    />
                  )}
                </span>
              )}
              {s.state === 'done' ? (
                <div className="absolute" style={{ left: left + 29, top: 11 }}>
                  <CheckBadge calm={calm} delay={at + 0.1} className="!size-[22px]" />
                </div>
              ) : (
                <motion.span
                  className={cx('absolute grid size-[22px] place-items-center rounded-full border-2 bg-surface', s.state === 'current' ? 'border-accent' : 'border-line-strong')}
                  style={{ left: left + 29, top: 11 }}
                  {...enter(calm, { scale: 0.3 }, at + 0.1, 0.3)}
                >
                  {s.state === 'current' && <span className="size-2.5 rounded-full bg-accent" />}
                </motion.span>
              )}
              <motion.span
                dir="auto"
                className={cx('absolute px-1 text-center text-[11.5px] leading-tight', s.state === 'current' ? 'font-bold text-ink' : 'font-semibold text-ink-2')}
                style={{ left, top: 40, width: 80 }}
                {...fadeIn(calm, at + 0.2, 0.3)}
              >
                {t(`howItWorks.${s.key}`)}
              </motion.span>
              {i === 3 && (
                <motion.div className="absolute flex justify-center" style={{ left, top: 70, width: 80 }} {...enter(calm, { y: 6 }, 0.95, 0.3)}>
                  <span className="inline-flex h-5 items-center gap-1 rounded-full bg-accent-soft px-2 text-[10.5px] font-bold text-accent-text">
                    <UserRound className="size-[11px] shrink-0" aria-hidden />
                    <span dir="auto" className="whitespace-nowrap">
                      {t('howItWorks.ownerSara')}
                    </span>
                  </span>
                </motion.div>
              )}
            </div>
          );
        })}
      </motion.div>

      {/* the stage in progress: its steps get ticked one by one, the bar fills, the next step is named */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 114, width: 340, height: 156 }} {...enter(calm, { y: 10 }, 0.3, 0.4)}>
        <CardHead icon={ListChecks} title={t('howItWorks.stageSurgery')} className="px-3 pt-2.5" />
        <Cycle
          calm={calm}
          at={changeAt}
          items={[0, 1, 2, 3].map((n) => (
            <span key={n} className="text-[13px] font-bold text-ink tnum">
              {t('journey.progress', { done: n, total: 5 })}
            </span>
          ))}
          className="absolute right-3 top-3"
        />
        <FillBar calm={calm} pts={JOURNEY_BAR} fill="bg-accent" className="absolute left-3 top-[44px] h-[6px] w-[316px]" />
        {JOURNEY_STEPS.map((k, i) => (
          <JourneyChip key={k} calm={calm} index={i} label={stepName(i)} />
        ))}
        <div className="absolute flex items-center gap-1.5" style={{ left: 12, top: 132, right: 12, height: 18 }}>
          <span className="size-1.5 shrink-0 rounded-full bg-accent" />
          <Cycle
            calm={calm}
            at={changeAt}
            items={[0, 1, 2, 3].map((n) => (
              <span key={n} dir="auto" className="whitespace-nowrap text-[12.5px] font-semibold text-ink-2">
                {t('journey.next', { step: stepName(n) })}
              </span>
            ))}
          />
        </div>
      </motion.div>
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 15: the patient's page ------------------------------------ */

/** The page updates (a step flips to a tick, the bar grows) at this second. */
const PAGE_UPDATE_AT = 1.6;
const PAGE_BAR: [number, number][] = [[0, 0], [0.5, 0], [0.9, 0.33], [1.55, 0.33], [2.05, 0.66]];

function StatePill({ tone, children }: { tone: 'now' | 'next'; children: ReactNode }) {
  return (
    <span className={cx('inline-flex h-[18px] items-center rounded-full px-2 text-[10px] font-bold', tone === 'now' ? 'bg-accent text-on-accent' : 'bg-surface-3 text-ink-3')}>
      <span dir="auto" className="whitespace-nowrap">
        {children}
      </span>
    </span>
  );
}

function PatientPage({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const now = <StatePill tone="now">{t('howItWorks.patientNow')}</StatePill>;
  const next = <StatePill tone="next">{t('howItWorks.patientNext')}</StatePill>;
  const rows: { key: string; badge: ReactNode }[] = [
    { key: 'stagePhase1', badge: <TickDot /> },
    { key: 'stageReeval', badge: <Cycle calm={calm} at={[0, PAGE_UPDATE_AT]} items={[now, <TickDot key="t" />]} /> },
    { key: 'stageSurgery', badge: <Cycle calm={calm} at={[0, PAGE_UPDATE_AT + 0.2]} items={[next, now]} /> },
  ];
  return (
    <>
      {/* the patient's phone: the page they open from the link */}
      <PhoneShell calm={calm} left={22} top={6} width={176} height={268} delay={0}>
        <motion.div className="flex items-center gap-1.5" {...fadeIn(calm, 0.25, 0.3)}>
          <span className="grid size-[18px] shrink-0 place-items-center rounded-md bg-accent-soft text-accent-text">
            <Smile className="size-[11px]" aria-hidden />
          </span>
          <span dir="auto" className="min-w-0 truncate text-[11px] font-bold text-ink">
            {t('howItWorks.patientClinic')}
          </span>
        </motion.div>
        <motion.div dir="auto" className="mt-2 text-[12px] font-bold leading-tight text-ink" {...fadeIn(calm, 0.35, 0.3)}>
          {t('howItWorks.patientTitle')}
        </motion.div>
        <FillBar calm={calm} pts={PAGE_BAR} fill="bg-ok-fill" className="mt-2 h-[6px]" />
        <div className="mt-2 space-y-1">
          {rows.map((r, i) => (
            <motion.div key={r.key} className="flex h-[28px] items-center gap-2 rounded-lg border border-line bg-surface-2 px-2" {...enter(calm, { y: 6 }, 0.4 + i * 0.12, 0.3)}>
              <span dir="auto" className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-ink">
                {t(`howItWorks.${r.key}`)}
              </span>
              {r.badge}
            </motion.div>
          ))}
        </div>
        <motion.div className="mt-2 flex h-[18px] items-center gap-1.5" {...fadeIn(calm, 0.85, 0.3)}>
          <CalendarDays className="size-3.5 shrink-0 text-ink-3" aria-hidden />
          <span dir="auto" className="whitespace-nowrap text-[11px] font-semibold text-ink-2">
            {t('journey.nextVisit')}
          </span>
          <Line w={30} className="ms-auto" />
        </motion.div>
        <motion.span className="mt-2.5 flex h-8 w-full items-center justify-center gap-1.5 rounded-full bg-ok-fill px-2 text-[11px] font-bold text-white" {...enter(calm, { y: 8 }, 1.0, 0.35)}>
          <MessageCircle className="size-[13px] shrink-0" aria-hidden />
          <span dir="auto" className="truncate">
            {t('howItWorks.patientAsk')}
          </span>
        </motion.span>
      </PhoneShell>

      {/* only people who have the link can open it, and it is the same link after each update */}
      <motion.div className="absolute flex items-center gap-2 rounded-2xl border border-line bg-surface p-3 shadow-md" style={{ left: 212, top: 66, width: 138 }} {...enter(calm, { x: 12 }, 0.5, 0.4)}>
        <span className="grid size-[26px] shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text">
          <Lock className="size-[14px]" aria-hidden />
        </span>
        <span dir="auto" className="min-w-0 text-[12px] font-bold leading-tight text-ink">
          {t('howItWorks.onlyLink')}
        </span>
      </motion.div>
      <motion.div className="absolute flex justify-center" style={{ left: 212, top: 150, width: 138 }} {...enter(calm, { scale: 0.8, y: 6 }, PAGE_UPDATE_AT + 0.4, 0.4)}>
        <span className={cx(pillBase, 'bg-surface text-ink shadow-md')}>
          <Link2 className="size-3.5 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto" className="whitespace-nowrap">
            {t('howItWorks.sameLink')}
          </span>
        </span>
      </motion.div>
    </>
  );
}

/* ------------------------------------ scene 16: your account on every device ------------------------------------ */

const ARC_T = [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 1];
/** The pulse leaves the laptop's edge (184,100) for the phone's (258,100) along a curve that peaks 30 above: x and y from where it starts. */
const ARC_X = ARC_T.map((p) => 74 * p);
const ARC_Y = ARC_T.map((p) => -60 * 2 * p * (1 - p));
const PULSE_AT = 0.95;
const PULSE_DUR = 0.6;
/** The phone's switch turns on as the pulse arrives. */
const PHONE_FLIP_AT = PULSE_AT + PULSE_DUR;
const TILE_AT = 1.65;
const TILE_DUR = 0.7;
const TILE_LANDS = TILE_AT + TILE_DUR;
const TILE_T = [0, 0.25, 0.5, 0.75, 1];
/** The template card from the laptop's list to the phone's empty slot: from (140,139) to (305,120), over the cloud. */
const TILE_X = TILE_T.map((p) => 165 * p);
const TILE_Y = TILE_T.map((p) => -19 * p - 58 * 4 * p * (1 - p));

/** A small template card (an icon and a line of text or a bar). */
function TemplateTile({ label, className }: { label?: string; className?: string }) {
  return (
    <div className={cx('flex items-center gap-1 rounded-md border border-line bg-surface-2 px-1.5', className)}>
      <span className="grid size-5 shrink-0 place-items-center rounded-md bg-accent-soft text-accent-text">
        <ClipboardList className="size-3" aria-hidden />
      </span>
      {label ? (
        <span dir="auto" className="min-w-0 truncate text-[10.5px] font-bold text-ink">
          {label}
        </span>
      ) : (
        <Line w={18} />
      )}
    </div>
  );
}

function Account({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      {/* the laptop: a setting is switched here */}
      <motion.div className="absolute" style={{ left: 10, top: 72, width: 170, height: 128 }} {...enter(calm, { y: 10 }, 0, 0.4)}>
        <div className="absolute inset-x-0 top-0 h-[116px] rounded-t-xl bg-stage p-[5px] shadow-lg">
          <div className="size-full overflow-hidden rounded-md bg-surface p-2">
            <div className="relative flex h-[28px] items-center gap-1.5 rounded-md border border-line bg-surface-2 px-1.5">
              <Moon className="size-3.5 shrink-0 text-ink-3" aria-hidden />
              <span dir="auto" className="min-w-0 flex-1 truncate text-[11px] font-bold text-ink">
                {t('settings.dark')}
              </span>
              <MiniSwitch calm={calm} at={0.8} width={28} height={16} />
              <EditRing calm={calm} at={0.65} until={1.45} className="-inset-0.5" />
            </div>
            <TemplateTile label={t('nav.myTemplates')} className="mt-2 h-[36px]" />
          </div>
        </div>
        <div className="absolute -inset-x-1.5 top-[116px] h-[7px] rounded-b-xl bg-stage" />
        <CheckBadge calm={calm} delay={2.45} className="!absolute -end-2 -top-2" />
      </motion.div>

      {/* the phone: it follows a moment later */}
      <PhoneShell calm={calm} left={262} top={52} width={86} height={156} delay={0.1} outside={<CheckBadge calm={calm} delay={2.6} className="!absolute -end-2 -top-2" />}>
        <div className="flex h-[28px] items-center justify-between gap-1">
          <Moon className="size-3.5 shrink-0 text-ink-3" aria-hidden />
          <MiniSwitch calm={calm} at={PHONE_FLIP_AT} width={26} height={16} />
        </div>
        <div className="relative mt-2 h-[36px] rounded-md border border-dashed border-line-strong">
          <motion.div className="absolute -inset-px" {...fadeIn(calm, calm ? 1.0 : TILE_LANDS, 0.3)}>
            <TemplateTile className="size-full" />
          </motion.div>
        </div>
        <div className="mt-2.5 space-y-1.5">
          <Line w="100%" />
          <Line w="60%" />
        </div>
      </PhoneShell>

      {/* the way between them: a dotted arc, with the account (a cloud) at its top */}
      <svg viewBox="0 0 360 280" className="pointer-events-none absolute inset-0 size-full" focusable="false">
        <motion.path
          d="M184 100 Q221 40 258 100"
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray="0.5 7"
          className="stroke-white/60"
          {...fadeIn(calm, 0.35, 0.4)}
        />
      </svg>
      <motion.span className="absolute grid size-[26px] place-items-center rounded-full bg-surface text-accent-text shadow-md" style={{ left: 208, top: 57 }} {...enter(calm, { scale: 0.3 }, 0.45, 0.35)}>
        <Cloud className="size-[14px]" aria-hidden />
      </motion.span>
      {!calm && (
        <>
          <motion.span
            className="absolute size-3 rounded-full bg-white shadow-md ring-4 ring-white/25"
            style={{ left: 178, top: 94 }}
            initial={{ opacity: 0, x: 0, y: 0 }}
            animate={{ opacity: [0, 1, 1, 1, 1, 1, 0], x: ARC_X, y: ARC_Y }}
            transition={{ delay: PULSE_AT, duration: PULSE_DUR, times: ARC_T, ease: 'easeInOut' }}
          />
          <motion.div
            className="absolute"
            style={{ left: 110, top: 123, width: 60, height: 32 }}
            initial={{ opacity: 0, x: 0, y: 0, scale: 0.9 }}
            animate={{ opacity: [0, 1, 1, 1, 0], x: TILE_X, y: TILE_Y, scale: [0.9, 1, 1, 1, 0.9] }}
            transition={{ delay: TILE_AT, duration: TILE_DUR, times: TILE_T, ease: 'easeInOut' }}
          >
            <TemplateTile className="size-full shadow-lg" />
          </motion.div>
        </>
      )}
    </>
  );
}

/* ------------------------------------ scene 17: always the latest version ------------------------------------ */

const UPDATE_BAR: [number, number][] = [[0, 0], [0.9, 0], [2.0, 1]];
const UPDATE_DONE_AT = 2.05;

function Updates({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      {/* the app, open on a page of cases */}
      <motion.div className="absolute overflow-hidden rounded-2xl border border-line bg-surface shadow-lg" style={{ left: 14, top: 12, width: 332, height: 250 }} {...enter(calm, { y: 12 }, 0, 0.45)}>
        <div className="flex h-7 items-center gap-2 border-b border-line bg-surface-2 px-3">
          <BrandLogo variant="mark" className="h-4 w-auto" />
          <Line w={64} />
        </div>
        {/* the page blinks once when the new version takes over (calm mode keeps it as it is) */}
        <motion.div
          className="grid grid-cols-3 gap-2 p-3"
          animate={calm ? undefined : { opacity: [1, 0.35, 1] }}
          transition={{ delay: UPDATE_DONE_AT, duration: 0.5, times: [0, 0.4, 1], ease: 'easeInOut' }}
        >
          {(['front', 'right', 'occlusal', 'opg', 'front', 'right'] as const).map((k, i) => (
            <motion.div key={i} className="rounded-lg border border-line bg-surface-2 p-1" {...fadeIn(calm, 0.2 + i * 0.07, 0.3)}>
              <Thumb kind={k} className="h-[42px] w-full" />
              <Line w="70%" className="mt-1.5" />
            </motion.div>
          ))}
        </motion.div>
      </motion.div>

      {/* the quiet status: the new version goes in by itself, no button to press and no waiting */}
      <motion.div className="absolute flex items-start gap-3 rounded-2xl border border-line-strong bg-surface p-3 shadow-lg" style={{ left: 22, top: 176, width: 316 }} {...enter(calm, { y: 24 }, 0.55, 0.45)}>
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text">
          <Cycle
            calm={calm}
            at={[0, UPDATE_DONE_AT]}
            items={[
              <motion.span
                key="spin"
                className="grid"
                animate={calm ? undefined : { rotate: [0, 720] }}
                transition={{ delay: 0.7, duration: 1.4, ease: 'easeInOut' }}
              >
                <RefreshCw className="size-4" aria-hidden />
              </motion.span>,
              <TickDot key="done" className="!size-6" />,
            ]}
          />
        </span>
        <div className="min-w-0 flex-1">
          <Cycle
            calm={calm}
            at={[0, UPDATE_DONE_AT]}
            items={[
              <span key="auto" dir="auto" className="block truncate text-[13px] font-semibold leading-snug text-ink">
                {t('howItWorks.updatingQuiet')}
              </span>,
              <span key="done" dir="auto" className="block truncate text-[13px] font-semibold leading-snug text-ink">
                {t('howItWorks.upToDate')}
              </span>,
            ]}
          />
          <div className="mt-2 flex items-center gap-2.5">
            <FillBar calm={calm} pts={UPDATE_BAR} fill="bg-accent" className="h-[5px] flex-1" />
          </div>
        </div>
      </motion.div>
    </>
  );
}

/* ------------------------------------ scene 18: every step, with its photos ------------------------------------ */

const SP_CHIPS = ['jStepExtraction', 'jStepGraft', 'jStepImplant'] as const;
/** The two photos of the step, and when their Before / After strip is written on (seconds). */
const SP_PHOTOS = [
  { kind: 'front', role: 'before', x: 12, at: 1.0 },
  { kind: 'right', role: 'after', x: 72, at: 1.35 },
] as const;
/** Where the step's photos show up besides the slide (the key is a `howItWorks.*` word). */
const SP_FILES = [
  { icon: Presentation, key: 'filePptx' },
  { icon: FileText, key: 'filePdf' },
  { icon: Globe, key: 'fileWeb' },
  { icon: Smile, key: 'label15' },
] as const;

function StepPhotosScene({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  const word = (role: 'before' | 'after') => t(`journey.photos.roles.${role}`);
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: 44, y: 104, t: 0.9 },
    { x: 44, y: 104, t: 1.1 },
    { x: 104, y: 104, t: 1.45 },
    { x: 104, y: 104, t: 1.6 },
    { x: 340, y: 280, t: 2.8 },
  ];
  return (
    <>
      {/* the stage card: the step chips, and under the chosen step its photos with their role written on them */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 6, width: 340, height: 128 }} {...enter(calm, { y: 8 }, 0, 0.35)}>
        <CardHead icon={ListChecks} title={t('howItWorks.stageSurgery')} className="px-3 pt-2.5" />
        {SP_CHIPS.map((k, i) => (
          <motion.span
            key={k}
            className={cx(pillBase, 'absolute !px-2 border', i === 0 ? 'border-accent bg-accent-soft text-accent-text' : 'border-line-strong bg-surface text-ink-2')}
            style={{ left: 12 + i * 106, top: 38, width: 100 }}
            {...enter(calm, { y: 6 }, 0.2 + i * 0.07, 0.3)}
          >
            <Circle className={cx('size-4 shrink-0', i === 0 ? 'text-accent-text' : 'text-ink-3')} aria-hidden />
            <span dir="auto" className="truncate">
              {t(`howItWorks.${k}`)}
            </span>
          </motion.span>
        ))}
        <motion.div className="absolute flex items-baseline gap-2" style={{ left: 12, top: 70, right: 12, height: 14 }} {...fadeIn(calm, 0.6, 0.3)}>
          <span dir="auto" className="min-w-0 truncate text-[11.5px] font-semibold text-ink-2">
            {t('howItWorks.jStepExtraction')}
          </span>
          <span dir="auto" className="shrink-0 whitespace-nowrap text-[11px] text-ink-3 tnum">
            {t('journey.photos.count', { count: 2 })}
          </span>
        </motion.div>
        {SP_PHOTOS.map((p, i) => (
          <motion.div key={p.role} className="absolute overflow-hidden rounded-lg border border-line bg-surface-2" style={{ left: p.x, top: 86, width: 52, height: 34 }} {...enter(calm, { y: 8, scale: 0.9 }, 0.6 + i * 0.12, 0.35)}>
            <Thumb kind={p.kind} className="size-full" />
            <motion.span
              dir="auto"
              className="absolute inset-x-0 bottom-0 truncate bg-rail/80 px-1 py-px text-center text-[10px] font-semibold leading-tight text-white"
              {...fadeIn(calm, p.at, 0.25)}
            >
              {word(p.role)}
            </motion.span>
          </motion.div>
        ))}
        <motion.span
          className="absolute inline-flex items-center justify-center gap-1 rounded-lg border border-dashed border-line-strong text-[11.5px] font-semibold text-ink-3"
          style={{ left: 134, top: 86, width: 100, height: 34 }}
          {...enter(calm, { y: 6 }, 0.85, 0.3)}
        >
          <ImagePlus className="size-3.5 shrink-0" aria-hidden />
          <span dir="auto" className="truncate">
            {t('journey.photos.add')}
          </span>
        </motion.span>
      </motion.div>

      {/* the slide the pair lands on, and the other places the photos show up */}
      <motion.div className="absolute overflow-hidden rounded-xl border border-line bg-surface shadow-md" style={{ left: 10, top: 142, width: 236, height: 132 }} {...enter(calm, { y: 14 }, 1.7, 0.45)}>
        <div className="p-3">
          <div className="flex items-center gap-1.5">
            <BrandLogo variant="mark" className="!h-4 w-auto shrink-0" />
            <span dir="auto" className="min-w-0 truncate text-[11px] font-bold text-ink">
              {t('howItWorks.slideTitle')}
            </span>
          </div>
          <div dir="auto" className="mt-0.5 truncate text-[10.5px] font-semibold text-ink-3">
            {t('howItWorks.jStepExtraction')}
          </div>
          <div className="mt-2 flex gap-2">
            {SP_PHOTOS.map((p) => (
              <div key={p.role} className="min-w-0 flex-1">
                <Thumb kind={p.kind} className="h-[46px] w-full" />
                <div dir="auto" className="mt-1 truncate text-center text-[10px] font-semibold text-ink-2">
                  {word(p.role)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </motion.div>
      {SP_FILES.map((f, i) => (
        <motion.span
          key={f.key}
          className="absolute inline-flex h-7 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 text-[11px] font-semibold text-ink shadow-sm"
          style={{ left: 256, top: 144 + i * 33, width: 94 }}
          {...enter(calm, { x: -10 }, 2.0 + i * 0.1, 0.3)}
        >
          <f.icon className="size-3.5 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto" className="truncate">
            {t(`howItWorks.${f.key}`)}
          </span>
        </motion.span>
      ))}
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 19: more detail on every tooth ------------------------------------ */

const OPT_W = 155;
const OPT_H = 30;
/** The option picker's chips sit in two columns (x) and two rows (y) under a 26 px header. */
const optPos = (i: number) => ({ x: 10 + (i % 2) * (OPT_W + 10), y: 40 + Math.floor(i / 2) * (OPT_H + 6) });
/** The three levels of the picker (a cross-fade takes the place of the tap, as the picker stays on the spot). `just:` is the "Just <name>" chip of a deeper level. */
const OPT_L0: readonly { key: string; branch?: boolean; tick?: boolean }[] = [{ key: 'jStepExtraction', branch: true }, { key: 'optFilling' }, { key: 'optCrown' }, { key: 'jStepImplant' }];
const OPT_L1: readonly { key: string; branch?: boolean; tick?: boolean }[] = [{ key: 'just:jStepExtraction' }, { key: 'optSimple' }, { key: 'optSurgical', branch: true }, { key: 'optRootTip' }];
const OPT_L2: readonly { key: string; branch?: boolean; tick?: boolean }[] = [{ key: 'just:optSurgical' }, { key: 'optCyst', tick: true }, { key: 'optBone' }, { key: 'optSection' }];
const OPT_SHOW_L1 = 1.25;
const OPT_SHOW_L2 = 1.9;
const OPT_TICK_AT = 2.3;

function OptChip({ calm, index, text, branch, tick }: { calm: boolean; index: number; text: string; branch?: boolean; tick?: boolean }) {
  const { x, y } = optPos(index);
  const base = 'absolute inset-0 flex items-center gap-1.5 rounded-lg border px-2 text-[12px] font-semibold';
  return (
    <div className="absolute" style={{ left: x, top: y, width: OPT_W, height: OPT_H }}>
      <span className={cx(base, 'border-line bg-surface text-ink')}>
        <span dir="auto" className="min-w-0 flex-1 truncate">
          {text}
        </span>
        {branch && <ChevronRight className="size-3.5 shrink-0 text-ink-3" aria-hidden />}
      </span>
      {tick && (
        <motion.span className={cx(base, 'border-accent bg-accent-soft text-accent-text')} {...fadeIn(calm, OPT_TICK_AT, 0.25)}>
          <Check className="size-3.5 shrink-0" strokeWidth={3} aria-hidden />
          <span dir="auto" className="min-w-0 flex-1 truncate">
            {text}
          </span>
        </motion.span>
      )}
    </div>
  );
}

/** One level of the picker: a header (the tooth, or Back and where we are), then four chips. */
function OptLevel({ calm, level }: { calm: boolean; level: 0 | 1 | 2 }) {
  const { t } = useTranslation();
  const chips = level === 0 ? OPT_L0 : level === 1 ? OPT_L1 : OPT_L2;
  const name = (key: string) => (key.startsWith('just:') ? t('toothOptions.justThis', { name: t(`howItWorks.${key.slice(5)}`) }) : t(`howItWorks.${key}`));
  const crumbs = level === 1 ? ['jStepExtraction'] : ['jStepExtraction', 'optSurgical'];
  return (
    <span className="relative block" style={{ width: 340, height: 116 }}>
      <span className="absolute flex items-center gap-2" style={{ left: 10, top: 8, right: 10, height: 26 }}>
        {level === 0 ? (
          <span dir="auto" className="text-[12.5px] font-bold text-ink">
            {t('howItWorks.toothNo')}
          </span>
        ) : (
          <>
            <span className="inline-flex h-[26px] shrink-0 items-center gap-0.5 pe-2 text-[12px] font-semibold text-ink-2">
              <ChevronLeft className="size-3.5" aria-hidden />
              <span dir="auto">{t('toothOptions.back')}</span>
            </span>
            <span className="flex min-w-0 items-center gap-1 text-[12px] font-bold text-ink">
              {crumbs.map((c, i) => (
                <span key={c} className="flex min-w-0 items-center gap-1">
                  {i > 0 && <ChevronRight className="size-3 shrink-0 text-ink-3" aria-hidden />}
                  <span dir="auto" className="truncate">
                    {t(`howItWorks.${c}`)}
                  </span>
                </span>
              ))}
            </span>
          </>
        )}
      </span>
      {chips.map((c, i) => (
        <OptChip key={c.key} calm={calm} index={i} text={name(c.key)} branch={c.branch} tick={c.tick} />
      ))}
    </span>
  );
}

function ToothOptions({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  // Teeth 31 to 38 of the lower arch, left to right; the last one (38) is the one that gets tapped and marked.
  const teeth = [31, 32, 33, 34, 35, 36, 37, 38];
  // The picker card sits at (10, 86): chip centres are at the card's offset plus the chip's own.
  const tip = (i: number) => ({ x: 10 + optPos(i).x + 60, y: 86 + optPos(i).y + 6 });
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: 306, y: 44, t: 0.65 },
    { x: 306, y: 44, t: 0.8 },
    { ...tip(0), t: 1.05 },
    { ...tip(0), t: 1.2 },
    { ...tip(2), t: 1.7 },
    { ...tip(2), t: 1.85 },
    { ...tip(1), t: 2.2 },
    { ...tip(1), t: 2.32 },
    { x: 340, y: 280, t: 2.85 },
  ];
  return (
    <>
      {/* the tooth chart: tooth 38 is tapped, and carries its mark at the end */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 6, width: 340, height: 72 }} {...enter(calm, { y: 8 }, 0, 0.35)}>
        <CardHead icon={Smile} title={t('howItWorks.toothChart')} className="px-3 pt-2.5" />
        {teeth.map((n, i) => (
          <motion.span
            key={n}
            className="absolute grid size-[30px] place-items-center rounded-[10px] border border-line-strong bg-surface text-[10px] font-semibold text-ink-3 tnum"
            style={{ left: 14 + i * 40, top: 34 }}
            {...enter(calm, { y: 6 }, 0.1 + i * 0.04, 0.3)}
          >
            {n === 38 && (
              <>
                <motion.span className="absolute inset-0 rounded-[10px] border-2 border-accent bg-accent-soft" {...fadeIn(calm, calm ? 0.2 : 0.7, 0.2)} />
                <motion.span className="absolute inset-0 rounded-[10px] border-2 border-dashed border-ink-3 bg-surface-3" {...fadeIn(calm, calm ? 0.6 : OPT_TICK_AT + 0.1, 0.3)} />
              </>
            )}
            <span className={cx('relative', n === 38 && 'font-bold text-ink')}>{n}</span>
          </motion.span>
        ))}
      </motion.div>

      {/* the picker: Extraction, then Surgical, then a ticked With cyst removal */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 86, width: 340, height: 118 }} {...enter(calm, { y: 10 }, 0.4, 0.4)}>
        <Cycle calm={calm} at={[0, OPT_SHOW_L1, OPT_SHOW_L2]} items={([0, 1, 2] as const).map((l) => <OptLevel key={l} calm={calm} level={l} />)} className="absolute left-0 top-0" />
      </motion.div>

      {/* what the tooth now says, and where the dentist adds options of their own */}
      <motion.div
        className="absolute flex items-center gap-2 rounded-2xl border border-line bg-surface px-3 shadow-md"
        style={{ left: 10, top: 212, width: 232, height: 58 }}
        {...enter(calm, { y: 8 }, OPT_TICK_AT + 0.05, 0.4)}
      >
        <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-text">
          <ListChecks className="size-3.5" aria-hidden />
        </span>
        <span dir="auto" className="min-w-0 text-[12px] font-bold leading-snug text-ink">
          {t('howItWorks.toothSummary')}
        </span>
      </motion.div>
      <motion.span
        className="absolute flex flex-col items-center justify-center gap-0.5 rounded-2xl border border-dashed border-line-strong bg-surface text-center text-[11px] font-semibold text-ink-2 shadow-md"
        style={{ left: 250, top: 212, width: 100, height: 58 }}
        {...enter(calm, { y: 8 }, OPT_TICK_AT + 0.2, 0.4)}
      >
        <Plus className="size-3.5 text-accent-text" aria-hidden />
        <span dir="auto" className="px-1">
          {t('nav.myTemplates')}
        </span>
      </motion.span>
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 20: name the specialist for each stage ------------------------------------ */

const SPEC_PICK_AT = 1.5;
const SPEC_NOTIFIED_AT = 2.15;
const SPEC_FIELD_W = 232;

/** The coloured circle with the specialist's initials. */
function Initials({ text }: { text: string }) {
  return (
    <span aria-hidden className="grid size-[26px] shrink-0 place-items-center rounded-full bg-accent-soft text-[10px] font-bold text-accent-text">
      <span dir="auto">{text}</span>
    </span>
  );
}

/** The colleague, picked: a chip with their name and "On CaseCapture", and a small close button. */
function PickedChip() {
  const { t } = useTranslation();
  return (
    <span className="absolute flex items-center gap-2 rounded-[10px] border border-accent/40 bg-accent-soft/40 pe-1.5 ps-1.5" style={{ left: 0, top: 0, width: SPEC_FIELD_W, height: 36 }}>
      <Initials text={t('howItWorks.specialistInitials')} />
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span dir="auto" className="truncate text-[12.5px] font-semibold text-ink">
          {t('howItWorks.specialistName')}
        </span>
        <span dir="auto" className="truncate text-[10.5px] text-ink-3">
          {t('journey.specialist.onPlatform')}
        </span>
      </span>
      <X className="size-3.5 shrink-0 text-ink-3" aria-hidden />
    </span>
  );
}

const specBtn = 'absolute inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] border border-line bg-surface text-[12.5px] font-semibold text-ink';

function Specialist({ calm }: { calm: boolean }) {
  const { t, i18n } = useTranslation();
  const rtl = i18n.dir() === 'rtl';
  const D = 2.9;
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: 110, y: 138, t: 1.1 },
    { x: 110, y: 138, t: 1.3 },
    { x: 282, y: 92, t: 1.85 },
    { x: 282, y: 92, t: 2.0 },
    { x: 340, y: 280, t: 2.85 },
  ];
  const fieldItems = [
    // typing a name, with Invite beside it
    <span key="typing" className="relative block" style={{ width: 316, height: 36 }}>
      <span className="absolute flex items-center rounded-[10px] border border-accent bg-surface px-3" style={{ left: 0, top: 0, width: SPEC_FIELD_W, height: 36 }}>
        <motion.span
          dir="auto"
          className="text-[13px] font-semibold text-ink"
          initial={{ clipPath: rtl ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' }}
          animate={{ clipPath: 'inset(0 0% 0 0%)' }}
          transition={{ delay: 0.3, duration: 0.5, ease: 'linear' }}
        >
          {t('howItWorks.typedName')}
        </motion.span>
      </span>
      <motion.span className={specBtn} style={{ left: 238, top: 0, width: 78, height: 36 }} {...fadeIn(calm, 0.75, 0.25)}>
        <MessageCircle className="size-3.5 shrink-0" aria-hidden />
        <span dir="auto">{t('journey.specialist.invite')}</span>
      </motion.span>
    </span>,
    // the colleague is picked, and can be notified in the app
    <span key="picked" className="relative block" style={{ width: 316, height: 36 }}>
      <PickedChip />
      <span className={specBtn} style={{ left: 238, top: 0, width: 78, height: 36 }}>
        <Bell className="size-3.5 shrink-0" aria-hidden />
        <span dir="auto">{t('journey.specialist.notify')}</span>
      </span>
    </span>,
    // notified
    <span key="notified" className="relative block" style={{ width: 316, height: 36 }}>
      <PickedChip />
      <span className="absolute inline-flex items-center justify-center gap-1 whitespace-nowrap text-[12px] font-semibold text-ink-3" style={{ left: 238, top: 0, width: 78, height: 36 }}>
        <Check className="size-3.5 shrink-0 text-ok" aria-hidden />
        <span dir="auto">{t('journey.specialist.notified')}</span>
      </span>
    </span>,
  ];
  return (
    <>
      {/* the stage's Specialist field */}
      <motion.div className="absolute z-10 rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 24, width: 340, height: 108 }} {...enter(calm, { y: 8 }, 0, 0.35)}>
        <CardHead icon={ListChecks} title={t('howItWorks.stageSurgery')} className="px-3 pt-2.5" />
        <span dir="auto" className="absolute text-[11.5px] font-semibold text-ink-3" style={{ left: 12, top: 38 }}>
          {t('journey.owner')}
        </span>
        <Cycle calm={calm} at={[0, SPEC_PICK_AT, SPEC_NOTIFIED_AT]} items={fieldItems} className="absolute left-3 top-[58px]" />
        {/* the colleagues who are on CaseCapture, while the name is typed */}
        {!calm && (
          <motion.div
            className="absolute rounded-xl border border-line bg-surface p-1 shadow-lg"
            style={{ left: 12, top: 98, width: SPEC_FIELD_W, height: 44 }}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: [0, 1, 1, 0], y: [-4, 0, 0, 0] }}
            transition={{ delay: 0.9, duration: SPEC_PICK_AT - 0.9 + 0.1, times: [0, 0.2, 0.85, 1], ease: 'easeOut' }}
          >
            <span className="flex size-full items-center gap-2 rounded-lg bg-surface-2 px-1.5">
              <Initials text={t('howItWorks.specialistInitials')} />
              <span dir="auto" className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-ink">
                {t('howItWorks.specialistName')}
              </span>
              <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-accent-soft px-2 text-[10px] font-bold text-accent-text">
                <span dir="auto" className="whitespace-nowrap">
                  {t('journey.specialist.onPlatform')}
                </span>
              </span>
            </span>
          </motion.div>
        )}
      </motion.div>

      {/* where it shows: the stage in the files, and a stage the dentist names herself */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 142, width: 340, height: 112 }} {...enter(calm, { y: 10 }, 0.35, 0.4)}>
        <div className="absolute flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5" style={{ left: 12, top: 14, width: 316, height: 34 }}>
          <span className="size-1.5 shrink-0 rounded-full bg-accent" />
          <span dir="auto" className="shrink-0 text-[12.5px] font-bold text-ink">
            {t('howItWorks.stageSurgery')}
          </span>
          <Cycle
            calm={calm}
            at={[0, SPEC_NOTIFIED_AT + 0.15]}
            items={[
              <span key="none" className="block" />,
              <span key="with" dir="auto" className="block whitespace-nowrap text-[12.5px] font-semibold text-ink-2">
                {t('howItWorks.withDr')}
              </span>,
            ]}
            className="min-w-0"
          />
          <span className="ms-auto flex shrink-0 items-center gap-1.5 text-ink-3">
            <Presentation className="size-3.5" aria-hidden />
            <FileText className="size-3.5" aria-hidden />
            <Globe className="size-3.5" aria-hidden />
            <Smile className="size-3.5" aria-hidden />
          </span>
        </div>
        <motion.span
          className="absolute inline-flex items-center gap-1.5 rounded-lg border border-dashed border-line-strong px-2.5 text-[12px] font-semibold text-ink-2"
          style={{ left: 12, top: 66, width: 134, height: 30 }}
          {...enter(calm, { y: 6 }, 2.45, 0.3)}
        >
          <Pencil className="size-3.5 shrink-0" aria-hidden />
          <span dir="auto" className="truncate">
            {t('journey.ownStage')}
          </span>
        </motion.span>
        <motion.span className="absolute grid size-[30px] place-items-center text-ink-3" style={{ left: 148, top: 66 }} {...fadeIn(calm, 2.6, 0.25)}>
          <ArrowRight className="size-3.5" aria-hidden />
        </motion.span>
        <motion.span
          className="absolute inline-flex items-center rounded-lg border border-accent bg-accent-soft px-2.5 text-[12px] font-bold text-accent-text"
          style={{ left: 180, top: 66, width: 148, height: 30 }}
          {...enter(calm, { y: 6 }, 2.7, 0.3)}
        >
          <span dir="auto" className="truncate">
            {t('howItWorks.ownStageName')}
          </span>
        </motion.span>
      </motion.div>
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 21: your own templates, and a new specialty ------------------------------------ */

const TPL_NEW_AT = 1.1;
const FULL_AT = 2.0;

/** One line of the "My own templates" list: an icon tile, the name, and the "Own template" badge. */
function TemplateRow({ icon: Icon, name }: { icon: LucideIcon; name: string }) {
  const { t } = useTranslation();
  return (
    <span className="flex size-full items-center gap-2 rounded-xl border border-line bg-surface-2 px-2">
      <span className="grid size-[22px] shrink-0 place-items-center rounded-md bg-accent-soft text-accent-text">
        <Icon className="size-3.5" aria-hidden />
      </span>
      <span dir="auto" className="min-w-0 flex-1 truncate text-[12px] font-bold text-ink">
        {name}
      </span>
      <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-accent-soft px-2 text-[10px] font-bold text-accent-text">
        <span dir="auto" className="whitespace-nowrap">
          {t('specialtyTemplates.ownBadge')}
        </span>
      </span>
    </span>
  );
}

function OwnTemplates({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 2.9;
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: 276, y: 22, t: 0.85 },
    { x: 276, y: 22, t: 1.0 },
    { x: 150, y: 228, t: 2.0 },
    { x: 150, y: 228, t: 2.3 },
    { x: 340, y: 280, t: 2.85 },
  ];
  const specialty = (key: string, x: number) => (
    <motion.span key={key} className="absolute flex items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2 text-[12px] font-semibold text-ink-2" style={{ left: x, top: 40, width: 156, height: 30 }} {...enter(calm, { y: 6 }, 0.6, 0.3)}>
      <Smile className="size-3.5 shrink-0 text-ink-3" aria-hidden />
      <span dir="auto" className="truncate">
        {t(`howItWorks.${key}`)}
      </span>
    </motion.span>
  );
  return (
    <>
      {/* "My own templates": the list gets a new card after "New template" is tapped */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 6, width: 340, height: 130 }} {...enter(calm, { y: 8 }, 0, 0.35)}>
        <CardHead icon={ClipboardList} title={t('specialtyTemplates.ownTitle')} className="px-3 pt-2.5" />
        <motion.span
          className="absolute inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 text-[12px] font-bold text-on-accent"
          style={{ right: 10, top: 8, height: 28 }}
          animate={calm ? undefined : { scale: [1, 0.92, 1] }}
          transition={{ delay: 0.95, duration: 0.3, ease: 'easeOut' }}
        >
          <Plus className="size-3.5 shrink-0" aria-hidden />
          <span dir="auto" className="whitespace-nowrap">
            {t('specialtyTemplates.newTemplate')}
          </span>
        </motion.span>
        <motion.div className="absolute" style={{ left: 10, top: 44, width: 320, height: 34 }} {...enter(calm, { y: 6 }, 0.3, 0.3)}>
          <TemplateRow icon={Smile} name={t('howItWorks.tplOne')} />
        </motion.div>
        <motion.div className="absolute" style={{ left: 10, top: 84, width: 320, height: 34 }} {...enter(calm, { y: -10, scale: 0.96 }, TPL_NEW_AT, 0.4)}>
          <TemplateRow icon={Stethoscope} name={t('howItWorks.tplNew')} />
          <EditRing calm={calm} at={TPL_NEW_AT + 0.2} until={TPL_NEW_AT + 1.0} className="-inset-px !rounded-xl" />
        </motion.div>
      </motion.div>

      {/* the specialty picker: a new built-in specialty with six phases */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 144, width: 340, height: 126 }} {...enter(calm, { y: 10 }, 0.3, 0.4)}>
        <CardHead icon={Stethoscope} title={t('howItWorks.pickSpecialty')} className="px-3 pt-2.5" />
        {specialty('specialtyOrtho', 10)}
        {specialty('specialtyProstho', 174)}
        <motion.span
          className="absolute flex items-center gap-2 rounded-xl border border-accent bg-accent-soft px-2.5 shadow-sm"
          style={{ left: 10, top: 78, width: 320, height: 38 }}
          {...enter(calm, { y: 8, scale: 0.96 }, FULL_AT, 0.4)}
        >
          <Sparkles className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto" className="min-w-0 flex-1 truncate text-[12.5px] font-bold text-accent-text">
            {t('howItWorks.specialtyFullRehab')}
          </span>
          <span className="inline-flex h-[20px] shrink-0 items-center rounded-full bg-surface px-2 text-[10.5px] font-bold text-ink-2">
            <span dir="auto" className="whitespace-nowrap">
              {t('howItWorks.sixPhases')}
            </span>
          </span>
        </motion.span>
      </motion.div>
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 22: work on a case together ------------------------------------ */

const TEAM_JOIN_AT = 0.85;
const TEAM_COMMENT_AT = 1.1;
const TEAM_TICK_AT = 1.55;
const TEAM_PHOTO_AT = 1.85;
const TEAM_SUGGEST_AT = 2.05;
const TEAM_ACCEPT_AT = 2.65;

function Together({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 3.05;
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: 296, y: 36, t: 0.5 },
    { x: 296, y: 36, t: 0.75 },
    { x: 296, y: 244, t: 2.45 },
    { x: 296, y: 244, t: 2.75 },
    { x: 340, y: 280, t: 3.05 },
  ];
  return (
    <>
      {/* the case, locked, and the colleague who joins by the link */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 10, width: 340, height: 62 }} {...enter(calm, { y: 8 }, 0, 0.35)}>
        <div className="absolute" style={{ left: 10, top: 9, width: 50, height: 44 }}>
          <Thumb kind="front" className="size-full" />
        </div>
        <span dir="auto" className="absolute truncate text-[13px] font-bold text-ink" style={{ left: 70, top: 9, width: 160 }}>
          {t('howItWorks.teamCaseName')}
        </span>
        <span className="absolute flex items-center gap-1 text-ink-3" style={{ left: 70, top: 32, width: 164 }}>
          <Lock className="size-3 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto" className="truncate text-[11px] font-semibold">
            {t('howItWorks.teamLocked')}
          </span>
        </span>
        <Cycle
          calm={calm}
          at={[0, TEAM_JOIN_AT]}
          className="absolute w-[94px]"
          items={[
            <span key="invite" className={cx(pillBase, 'w-full justify-center bg-accent text-on-accent')}>
              <Link2 className="size-3.5 shrink-0" aria-hidden />
              <span dir="auto">{t('howItWorks.teamInvite')}</span>
            </span>,
            <span key="joined" className="flex w-full items-center gap-1.5">
              <Initials text={t('howItWorks.specialistInitials')} />
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span dir="auto" className="truncate text-[11.5px] font-bold text-ink">
                  {t('howItWorks.ownerSara')}
                </span>
                <span className="flex items-center gap-0.5 text-[10.5px] font-semibold text-ok">
                  <Check className="size-3 shrink-0" strokeWidth={3} aria-hidden />
                  <span dir="auto" className="truncate">
                    {t('howItWorks.teamJoined')}
                  </span>
                </span>
              </span>
            </span>,
          ]}
          style={{ left: 240, top: 16 }}
        />
      </motion.div>

      {/* the colleague works on one stage: a comment, a step of her own ticked, a photo */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 80, width: 340, height: 108 }} {...enter(calm, { y: 10 }, 0.3, 0.4)}>
        <CardHead icon={ListChecks} title={t('howItWorks.stageSurgery')} className="px-3 pt-2.5" />
        <span dir="auto" className="absolute text-[11px] font-semibold text-ink-3" style={{ right: 12, top: 12 }}>
          {t('howItWorks.withDr')}
        </span>
        <motion.span className="absolute flex items-center gap-2" style={{ left: 12, top: 38, width: 316, height: 26 }} {...enter(calm, { x: -8 }, TEAM_COMMENT_AT, 0.35)}>
          <Initials text={t('howItWorks.specialistInitials')} />
          <span className="flex h-[26px] min-w-0 flex-1 items-center gap-1.5 rounded-xl bg-surface-2 px-2.5 text-ink-2">
            <MessageCircle className="size-3 shrink-0 text-ink-3" aria-hidden />
            <span dir="auto" className="truncate text-[11.5px] font-semibold">
              {t('howItWorks.teamComment')}
            </span>
          </span>
        </motion.span>
        <div className="absolute flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5" style={{ left: 12, top: 70, width: 316, height: 30 }}>
          <Cycle
            calm={calm}
            at={[0, TEAM_TICK_AT]}
            items={[
              <Circle key="open" className="block size-4 text-ink-3" aria-hidden />,
              <TickDot key="done" />,
            ]}
          />
          <span dir="auto" className="shrink-0 text-[12.5px] font-semibold text-ink">
            {t('howItWorks.jStepSutures')}
          </span>
          <motion.span className="relative ms-auto shrink-0" style={{ width: 36, height: 22 }} {...enter(calm, { scale: 0.6 }, TEAM_PHOTO_AT, 0.3)}>
            <Thumb kind="right" className="size-full" />
            <span className="absolute -end-1.5 -top-1.5 grid size-[15px] place-items-center rounded-full bg-accent text-on-accent shadow-sm">
              <ImagePlus className="size-2.5" aria-hidden />
            </span>
          </motion.span>
        </div>
      </motion.div>

      {/* her suggested change, and the dentist accepts it */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 198, width: 340, height: 70 }} {...enter(calm, { y: 10 }, TEAM_SUGGEST_AT, 0.4)}>
        <div className="absolute" style={{ left: 12, top: 22 }}>
          <Initials text={t('howItWorks.specialistInitials')} />
        </div>
        <span className="absolute flex flex-col leading-tight" style={{ left: 46, top: 16, width: 180 }}>
          <span dir="auto" className="truncate text-[10.5px] font-semibold text-ink-3">
            {t('howItWorks.teamSuggested')}
          </span>
          <span dir="auto" className="truncate text-[12.5px] font-bold text-ink">
            {t('howItWorks.teamAddStep')}
          </span>
        </span>
        <Cycle
          calm={calm}
          at={[0, TEAM_ACCEPT_AT]}
          className="absolute w-[92px]"
          style={{ left: 236, top: 19 }}
          items={[
            <span key="accept" className={cx(pillBase, 'h-[32px] w-full justify-center border border-line bg-surface text-ink')}>
              <Check className="size-3.5 shrink-0" aria-hidden />
              <span dir="auto">{t('howItWorks.teamAccept')}</span>
            </span>,
            <span key="accepted" className={cx(pillBase, 'h-[32px] w-full justify-center bg-ok-soft text-ok')}>
              <Check className="size-3.5 shrink-0" strokeWidth={3} aria-hidden />
              <span dir="auto">{t('howItWorks.teamAccepted')}</span>
            </span>,
          ]}
        />
      </motion.div>
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ shared by scenes 23 and 24: the mouth seen from above ------------------------------------ */

/** The real mouth map of the app (the arches and the shape of every tooth, see mouthMap.ts), drawn small on a white card at the start side of the artboard. */
const MOUTH = mouthLayout('permanent');
const MOUTH_TEETH = Object.entries(MOUTH.teeth).map(([fdi, p]) => ({ fdi, ...p, d: outlineOf(fdi, p.arch === 'lower' ? 1 : -1, true) }));
const MOUTH_VIEW = (() => {
  const xs = MOUTH_TEETH.map((p) => p.x);
  const ys = MOUTH_TEETH.map((p) => p.y);
  const pad = 20;
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y };
})();
const MOUTH_BOX = { left: 8, top: 8, w: 190, h: 264, pad: 8 };
const MOUTH_SCALE = Math.min((MOUTH_BOX.w - 2 * MOUTH_BOX.pad) / MOUTH_VIEW.w, (MOUTH_BOX.h - 2 * MOUTH_BOX.pad) / MOUTH_VIEW.h);
/** Where a tooth of the mouth map lands on the artboard (for the pointer). */
const mouthToArt = (fdi: string) => {
  const p = MOUTH.teeth[fdi]!;
  return {
    x: MOUTH_BOX.left + MOUTH_BOX.w / 2 + (p.x - (MOUTH_VIEW.x + MOUTH_VIEW.w / 2)) * MOUTH_SCALE,
    y: MOUTH_BOX.top + MOUTH_BOX.h / 2 + (p.y - (MOUTH_VIEW.y + MOUTH_VIEW.h / 2)) * MOUTH_SCALE,
  };
};

/** The card with the mouth map; `children` are drawn on top of the teeth, in the map's own units (use `ToothAt`). */
function MouthCard({ calm, children }: { calm: boolean; children?: ReactNode }) {
  return (
    <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: MOUTH_BOX.left, top: MOUTH_BOX.top, width: MOUTH_BOX.w, height: MOUTH_BOX.h }} {...enter(calm, { y: 10 }, 0, 0.4)}>
      <svg
        viewBox={`${MOUTH_VIEW.x} ${MOUTH_VIEW.y} ${MOUTH_VIEW.w} ${MOUTH_VIEW.h}`}
        className="absolute"
        style={{ left: MOUTH_BOX.pad, top: MOUTH_BOX.pad, width: MOUTH_BOX.w - 2 * MOUTH_BOX.pad, height: MOUTH_BOX.h - 2 * MOUTH_BOX.pad }}
        focusable="false"
      >
        {MOUTH_TEETH.map((p) => (
          <path key={p.fdi} transform={`translate(${p.x} ${p.y}) rotate(${p.angle})`} d={p.d} fill="var(--surface-2)" stroke="var(--line-strong)" strokeWidth={1.4} />
        ))}
        {children}
      </svg>
    </motion.div>
  );
}

/** One tooth of the mouth map drawn again on top, in the given look. */
function ToothAt({ fdi, fill, stroke, strokeWidth = 2 }: { fdi: string; fill: string; stroke: string; strokeWidth?: number }) {
  const p = MOUTH_TEETH.find((x) => x.fdi === fdi)!;
  return <path transform={`translate(${p.x} ${p.y}) rotate(${p.angle})`} d={p.d} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />;
}

/* ------------------------------------ scene 23: the new tooth charts ------------------------------------ */

/** The tooth the dentist taps, the moments of the story, and the card with the suggestions beside the mouth. */
const SMART_TOOTH = '36';
const SMART_PICK_AT = 1.0;
const SMART_CHOOSE_AT = 2.05;
const SMART_CARD = { left: 206, top: 40, width: 146, height: 150 };
const SMART_CHIP_Y = [64, 100] as const;

function SmartChart({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const D = 3.1;
  const tooth = mouthToArt(SMART_TOOTH);
  const place = MOUTH.teeth[SMART_TOOTH]!;
  const path = [
    { x: 330, y: 276, t: 0.05 },
    { x: tooth.x, y: tooth.y, t: 0.65 },
    { x: tooth.x, y: tooth.y, t: 0.9 },
    { x: SMART_CARD.left + 60, y: SMART_CARD.top + SMART_CHIP_Y[0] + 15, t: 1.95 },
    { x: SMART_CARD.left + 60, y: SMART_CARD.top + SMART_CHIP_Y[0] + 15, t: 2.15 },
    { x: 340, y: 280, t: 3.0 },
  ];
  const chip = (key: string, chosen: boolean) =>
    chosen ? (
      <span className={cx(pillBase, 'h-[30px] w-full justify-start gap-1.5 bg-accent text-on-accent')}>
        <Check className="size-3.5 shrink-0" strokeWidth={3} aria-hidden />
        <span dir="auto" className="truncate">
          {t(`howItWorks.${key}`)}
        </span>
      </span>
    ) : (
      <span className={cx(pillBase, 'h-[30px] w-full justify-start gap-1.5 border border-line-strong bg-surface-2 text-ink')}>
        <Plus className="size-3.5 shrink-0 text-ink-3" aria-hidden />
        <span dir="auto" className="truncate">
          {t(`howItWorks.${key}`)}
        </span>
      </span>
    );
  return (
    <>
      <MouthCard calm={calm}>
        {/* the tapped tooth is picked out, then filled once a treatment is chosen */}
        <motion.g {...fadeIn(calm, SMART_PICK_AT - 0.2, 0.25)}>
          <ToothAt fdi={SMART_TOOTH} fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth={3} />
        </motion.g>
        {!calm && (
          <motion.circle
            cx={place.x}
            cy={place.y}
            r={20}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={3}
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: [0, 1, 0], scale: [0.6, 1.1, 1.6] }}
            transition={{ delay: 0.7, duration: 0.8, times: [0, 0.3, 1], ease: 'easeOut' }}
          />
        )}
        <motion.g {...fadeIn(calm, SMART_CHOOSE_AT + 0.15, 0.3)}>
          <ToothAt fdi={SMART_TOOTH} fill="var(--accent)" stroke="var(--accent)" strokeWidth={2} />
        </motion.g>
      </MouthCard>

      {/* the suggestions for that tooth slide in beside the mouth */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={SMART_CARD} {...enter(calm, { x: 24 }, SMART_PICK_AT, 0.4)}>
        <CardHead icon={Stethoscope} title={t('howItWorks.toothNo36')} className="px-3 pt-2.5" />
        <span className="absolute flex items-center gap-1 text-ink-3" style={{ left: 12, top: 40 }}>
          <Sparkles className="size-3 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto" className="text-[11px] font-semibold">
            {t('howItWorks.suggested')}
          </span>
        </span>
        {(['optRootCanal', 'optRestoration'] as const).map((key, i) => (
          <motion.div key={key} className="absolute" style={{ left: 10, top: SMART_CHIP_Y[i], width: 126 }} {...enter(calm, { y: 8 }, SMART_PICK_AT + 0.3 + i * 0.12, 0.3)}>
            {i === 0 ? <Cycle calm={calm} at={[0, SMART_CHOOSE_AT]} className="w-full" items={[chip(key, false), chip(key, true)]} /> : chip(key, false)}
          </motion.div>
        ))}
      </motion.div>

      {/* search and browse by specialty */}
      <motion.div className="absolute flex flex-col gap-1.5" style={{ left: SMART_CARD.left, top: SMART_CARD.top + SMART_CARD.height + 12, width: SMART_CARD.width }} {...enter(calm, { y: 8 }, 2.3, 0.35)}>
        <span className={cx(pillBase, 'w-full justify-start gap-1.5 border border-line bg-surface text-ink-2')}>
          <Search className="size-3.5 shrink-0 text-ink-3" aria-hidden />
          <span dir="auto" className="truncate">
            {t('howItWorks.searchWord')}
          </span>
        </span>
        <span className={cx(pillBase, 'w-full justify-start gap-1.5 border border-line bg-surface text-ink-2')}>
          <Stethoscope className="size-3.5 shrink-0 text-ink-3" aria-hidden />
          <span dir="auto" className="truncate">
            {t('howItWorks.bySpecialty')}
          </span>
        </span>
      </motion.div>
      <Pointer calm={calm} path={path} total={D} />
    </>
  );
}

/* ------------------------------------ scene 24: progress in the mouth ------------------------------------ */

/** Eight teeth of the plan: the first five are finished one after another (a dot turns into a tick), the last three are still to come. */
const PROGRESS_TEETH = ['16', '14', '13', '24', '26', '36', '34', '43'] as const;
const PROGRESS_DONE = 5;
const PROGRESS_AT = [0.9, 1.25, 1.6, 1.95, 2.3] as const;
const PROGRESS_BAR: [number, number][] = [[0, 0], [0.9, 0], [0.95, 1 / 8], [1.25, 1 / 8], [1.3, 2 / 8], [1.6, 2 / 8], [1.65, 3 / 8], [1.95, 3 / 8], [2.0, 4 / 8], [2.3, 4 / 8], [2.35, PROGRESS_DONE / 8]];
const PROGRESS_CARD = { left: 206, top: 52, width: 146, height: 118 };

function MouthProgress({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const changeAt = [0, ...PROGRESS_AT.map((a) => a + 0.05)];
  return (
    <>
      <MouthCard calm={calm}>
        {PROGRESS_TEETH.map((fdi, i) => {
          const p = MOUTH.teeth[fdi]!;
          const doneAt = PROGRESS_AT[i];
          return (
            <g key={fdi}>
              <motion.circle cx={p.x} cy={p.y} r={6.5} fill="var(--accent)" {...fadeIn(calm, 0.4 + i * 0.05, 0.3)} />
              {doneAt !== undefined && (
                <motion.g
                  {...(calm ? fadeIn(calm, doneAt, 0.3) : { initial: { opacity: 0, scale: 0.6 }, animate: { opacity: 1, scale: 1 }, transition: { delay: doneAt, duration: 0.25, ease: EASE } })}
                  style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                >
                  <ToothAt fdi={fdi} fill="var(--ok-soft)" stroke="var(--ok-fill)" strokeWidth={2.2} />
                  <circle cx={p.x} cy={p.y} r={10.5} fill="var(--ok-fill)" />
                  <path transform={`translate(${p.x} ${p.y})`} d="M-4.5 0.5l3.2 3.2 6-6.8" fill="none" stroke="#fff" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
                </motion.g>
              )}
            </g>
          );
        })}
      </MouthCard>

      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={PROGRESS_CARD} {...enter(calm, { x: 24 }, 0.5, 0.4)}>
        <CardHead icon={ListChecks} title={t('howItWorks.mouthProgress')} className="px-3 pt-2.5" />
        <Cycle
          calm={calm}
          at={changeAt}
          className="absolute"
          style={{ left: 12, top: 42, width: 122 }}
          items={Array.from({ length: PROGRESS_DONE + 1 }, (_, n) => (
            <span key={n} dir="auto" className="block text-[14px] font-bold leading-tight text-ink">
              {t('howItWorks.teethFinished', { done: n, total: PROGRESS_TEETH.length })}
            </span>
          ))}
        />
        <FillBar calm={calm} pts={PROGRESS_BAR} fill="bg-ok-fill" className="absolute left-3 top-[92px] h-[6px] w-[122px]" />
      </motion.div>
      <motion.div className="absolute" style={{ left: PROGRESS_CARD.left, top: PROGRESS_CARD.top + PROGRESS_CARD.height + 12, width: PROGRESS_CARD.width }} {...enter(calm, { y: 8 }, 2.5, 0.35)}>
        <span className={cx(pillBase, 'h-auto min-h-[30px] w-full justify-start gap-1.5 whitespace-normal bg-ok-soft py-1 text-ok')}>
          <Smile className="size-3.5 shrink-0" aria-hidden />
          <span dir="auto" className="text-[11.5px] leading-tight">
            {t('howItWorks.patientMapNote')}
          </span>
        </span>
      </motion.div>
    </>
  );
}

/* ------------------------------------ scene 25: photos, draw and zoom ------------------------------------ */

const PHOTO_FRAME = { left: 12, top: 30, width: 232, height: 200 };
/** The pen draws a loop round a tooth, then two fingers pinch and the photo grows about the middle of that loop. */
const PEN_AT = 0.7;
const PEN_DUR = 0.9;
const PINCH_AT = 1.9;
const PINCH_DUR = 0.7;
const PHOTO_ZOOM = 1.45;
const ZOOM_ORIGIN = { x: 110, y: 76 };
const PEN_PATH = 'M72 58 C98 40 142 44 152 70 C160 96 122 112 92 104 C64 96 58 72 72 58';

function PhotoPenZoom({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const pill = (Icon: LucideIcon, key: string, tone: 'accent' | 'plain') => (
    <span className={cx(pillBase, 'w-full justify-start gap-1.5', tone === 'accent' ? 'bg-accent text-on-accent' : 'border border-line bg-surface text-ink')}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span dir="auto" className="truncate">
        {t(`howItWorks.${key}`)}
      </span>
    </span>
  );
  return (
    <>
      <motion.div className="absolute overflow-hidden rounded-2xl border border-line bg-surface shadow-md" style={PHOTO_FRAME} {...enter(calm, { y: 10 }, 0, 0.4)}>
        <motion.div
          className="absolute inset-0"
          style={{ transformOrigin: `${ZOOM_ORIGIN.x}px ${ZOOM_ORIGIN.y}px`, ...(calm ? { scale: PHOTO_ZOOM } : {}) }}
          animate={calm ? undefined : { scale: [1, PHOTO_ZOOM] }}
          transition={{ delay: PINCH_AT, duration: PINCH_DUR, ease: EASE }}
        >
          <Thumb kind="front" className="!rounded-none size-full" />
          <svg viewBox={`0 0 ${PHOTO_FRAME.width} ${PHOTO_FRAME.height}`} className="absolute inset-0 size-full" focusable="false">
            <motion.path
              d={PEN_PATH}
              fill="none"
              stroke="var(--reward)"
              strokeWidth={4}
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={calm ? { opacity: 0 } : { pathLength: 0 }}
              animate={calm ? { opacity: 1 } : { pathLength: 1 }}
              transition={calm ? { delay: 0.9, duration: 0.5 } : { delay: PEN_AT, duration: PEN_DUR, ease: 'easeInOut' }}
            />
          </svg>
        </motion.div>
        {/* the two fingers that pinch (not drawn when motion is reduced) */}
        {!calm &&
          [-1, 1].map((side) => (
            <motion.span
              key={side}
              className="pointer-events-none absolute size-6 rounded-full border-2 border-white bg-white/35 shadow-md"
              style={{ left: ZOOM_ORIGIN.x - 12, top: ZOOM_ORIGIN.y - 12 }}
              initial={{ opacity: 0, x: side * 10, y: side * -10 }}
              animate={{ opacity: [0, 1, 1, 0], x: [side * 10, side * 10, side * 46, side * 46], y: [side * -10, side * -10, side * -46, side * -46] }}
              transition={{ delay: PINCH_AT - 0.35, duration: PINCH_DUR + 0.7, times: [0, 0.3, 0.75, 1], ease: 'easeInOut' }}
            />
          ))}
      </motion.div>

      <div className="absolute flex flex-col gap-2" style={{ left: 254, top: 54, width: 98 }}>
        <motion.div {...enter(calm, { x: 12 }, 0.35, 0.35)}>{pill(Pencil, 'penWord', 'accent')}</motion.div>
        <motion.div {...enter(calm, { x: 12 }, PINCH_AT - 0.1, 0.35)}>{pill(ZoomIn, 'zoomWord', 'plain')}</motion.div>
        <motion.div {...enter(calm, { x: 12 }, 2.6, 0.35)}>{pill(ShieldCheck, 'protectedWord', 'plain')}</motion.div>
      </div>
    </>
  );
}

/* ------------------------------------ scene 26: never miss your turn ------------------------------------ */

const NOTIFY_AT = 0.8;
const BELL_AT = 1.8;

function NotifyPhone({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const rows = [
    { Icon: MessageCircle, key: 'notifyComment', at: 2.05 },
    { Icon: AtSign, key: 'notifyMention', at: 2.3 },
    { Icon: ListChecks, key: 'notifyTurn', at: 2.55 },
  ] as const;
  return (
    <>
      <PhoneShell calm={calm} left={14} top={10} width={166} height={260} delay={0}>
        {/* the lock screen: CaseCapture is closed */}
        <div className="flex flex-col items-center pt-2 text-ink">
          <Lock className="size-3 text-ink-3" aria-hidden />
          <span className="mt-0.5 text-[26px] font-bold leading-none tnum" dir="ltr">
            9:41
          </span>
        </div>
        <motion.div
          className="absolute inset-x-2 rounded-xl border border-line bg-surface-2 p-2 shadow-md"
          style={{ top: 66 }}
          {...(calm ? fadeIn(calm, NOTIFY_AT, 0.4) : { initial: { opacity: 0, y: -46 }, animate: { opacity: 1, y: 0 }, transition: { delay: NOTIFY_AT, duration: 0.5, ease: EASE } })}
        >
          <div className="flex items-start gap-2">
            <span className="grid size-6 shrink-0 place-items-center rounded-md bg-accent-soft">
              <BrandLogo variant="mark" className="!h-4 !w-auto" />
            </span>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block text-[10.5px] font-bold text-ink-3">CaseCapture</span>
              <span dir="auto" className="mt-0.5 block text-[11.5px] font-semibold text-ink">
                {t('howItWorks.notifyText')}
              </span>
            </span>
          </div>
        </motion.div>
        <div className="absolute inset-x-2 flex flex-col gap-1.5" style={{ top: 154 }}>
          <Line w="86%" />
          <Line w="64%" />
          <Line w="74%" />
        </div>
      </PhoneShell>

      <motion.div className="absolute grid size-[84px] place-items-center rounded-full border border-line bg-surface shadow-md" style={{ left: 244, top: 28 }} {...enter(calm, { scale: 0.6 }, BELL_AT, 0.4)}>
        <motion.span
          className="grid place-items-center text-accent-text"
          style={{ transformOrigin: '50% 10%' }}
          animate={calm ? undefined : { rotate: [0, -16, 14, -10, 6, 0] }}
          transition={{ delay: BELL_AT + 0.35, duration: 0.8, ease: 'easeInOut' }}
        >
          <Bell className="size-9" aria-hidden />
        </motion.span>
        <motion.span
          className="absolute right-[14px] top-[12px] size-4 rounded-full border-2 border-surface bg-danger"
          {...(calm ? fadeIn(calm, BELL_AT + 0.2, 0.3) : { initial: { opacity: 0, scale: 0 }, animate: { opacity: 1, scale: 1 }, transition: { delay: BELL_AT + 0.3, duration: 0.25, ease: EASE } })}
        />
      </motion.div>

      <div className="absolute flex flex-col gap-2" style={{ left: 200, top: 128, width: 152 }}>
        {rows.map(({ Icon, key, at }) => (
          <motion.span key={key} className={cx(pillBase, 'h-[34px] w-full justify-start gap-2 border border-line bg-surface px-3 text-ink')} {...enter(calm, { x: 12 }, at, 0.35)}>
            <Icon className="size-4 shrink-0 text-accent-text" aria-hidden />
            <span dir="auto" className="truncate">
              {t(`howItWorks.${key}`)}
            </span>
          </motion.span>
        ))}
      </div>
    </>
  );
}

/* ------------------------------------ scene 27: recharge by screenshot ------------------------------------ */

/** The beats (seconds): the phone's screen is photographed, the picture flies to the card, Send is tapped, the payment is checked, it is approved. */
const PAY_SHOT_AT = 0.8;
const PAY_FLY_AT = 0.95;
const PAY_FLY_DUR = 0.6;
const PAY_LANDS = PAY_FLY_AT + PAY_FLY_DUR;
const PAY_SEND_AT = 1.75;
const PAY_CHECK_AT = 1.9;
const PAY_DONE_AT = 2.5;
/** The screenshot leaves the middle of the payment phone's screen (60,140) for the card's slot (156,124): five points on the way. */
const PAY_FLY_X = TILE_T.map((p) => 96 * p);
const PAY_FLY_Y = TILE_T.map((p) => -16 * p - 34 * 4 * p * (1 - p));

/** A payment screenshot in small: the green tick of a successful transfer and a few lines. */
function ShotMini({ className }: { className?: string }) {
  return (
    <div className={cx('flex flex-col items-center gap-[3px] rounded-md border border-line bg-surface px-[3px] pt-[5px]', className)}>
      <span className="grid size-[10px] place-items-center rounded-full bg-ok-fill text-white">
        <Check className="size-[7px]" strokeWidth={3.5} aria-hidden />
      </span>
      <Line w="70%" className="!h-[3px]" />
      <Line w="50%" className="!h-[3px]" />
      <Line w="60%" className="!h-[3px]" />
    </div>
  );
}

function RechargeShot({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const method = 'inline-flex h-[28px] min-w-0 flex-1 items-center justify-center rounded-full px-2 text-[11.5px] font-semibold';
  return (
    <>
      {/* the payment app on the dentist's phone: the success screen, which gets photographed */}
      <PhoneShell calm={calm} left={10} top={22} width={100} height={236} delay={0}>
        <div dir="auto" className="text-[10.5px] font-bold text-accent-text">
          {t('checkout.instapay')}
        </div>
        <div className="mt-6 flex flex-col items-center">
          <span className="grid size-10 place-items-center rounded-full bg-ok-fill text-white">
            <Check className="size-6" strokeWidth={3} aria-hidden />
          </span>
          <span dir="auto" className="mt-2 text-center text-[10.5px] font-semibold leading-tight text-ink">
            {t('howItWorks.transferDone')}
          </span>
          <span dir="auto" className="mt-1 text-[16px] font-bold text-ink tnum">
            {t('howItWorks.payAmount')}
          </span>
        </div>
        <div className="mt-5 space-y-2">
          <Line w="100%" />
          <Line w="70%" />
          <Line w="85%" />
        </div>
        {!calm && (
          <motion.span
            className="pointer-events-none absolute inset-0 bg-white"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0.85, 0] }}
            transition={{ delay: PAY_SHOT_AT, duration: 0.35, times: [0, 0.25, 1], ease: 'easeOut' }}
          />
        )}
      </PhoneShell>

      {/* the recharge card in the app: pick the way you paid, attach the screenshot, Send */}
      <motion.div
        className="absolute flex flex-col gap-2 rounded-2xl border border-line bg-surface p-2.5 shadow-lg"
        style={{ left: 124, top: 20, width: 226, height: 240 }}
        {...enter(calm, { y: 12 }, 0.15, 0.45)}
      >
        <CardHead icon={Wallet} title={t('howItWorks.rechargeWord')} className="h-6" />
        <div className="flex gap-1.5">
          <span className={cx(method, 'bg-accent text-on-accent')}>
            <span dir="auto" className="truncate">
              {t('checkout.instapay')}
            </span>
          </span>
          <span className={cx(method, 'border border-line bg-surface-2 text-ink-2')}>
            <span dir="auto" className="truncate">
              {t('checkout.vodafone')}
            </span>
          </span>
        </div>
        <div className="relative h-[52px] rounded-xl border border-dashed border-line-strong">
          <Cycle
            calm={calm}
            at={[0, PAY_LANDS - 0.15]}
            className="size-full"
            items={[
              <div key="empty" className="flex size-full items-center gap-2 px-2.5 text-ink-3">
                <ImagePlus className="size-5 shrink-0" aria-hidden />
                <span dir="auto" className="text-[11.5px] font-semibold leading-tight">
                  {t('checkout.read.attach')}
                </span>
              </div>,
              <div key="attached" className="flex size-full items-center gap-2 px-2">
                <ShotMini className="h-[36px] w-[26px] shrink-0" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Line w="75%" />
                  <Line w="45%" />
                </div>
                <TickDot className="shrink-0" />
              </div>,
            ]}
          />
        </div>
        <motion.span
          className="flex h-8 items-center justify-center rounded-xl bg-accent text-[13px] font-bold text-on-accent"
          animate={calm ? undefined : { scale: [1, 0.94, 1] }}
          transition={{ delay: PAY_SEND_AT, duration: 0.3, ease: 'easeOut' }}
        >
          <span dir="auto">{t('checkout.send')}</span>
        </motion.span>
        <Cycle
          calm={calm}
          at={[0, PAY_CHECK_AT, PAY_DONE_AT]}
          items={[
            <span key="idle" className="block h-[48px]" />,
            <div key="checking" className="flex h-[48px] items-center gap-2 rounded-xl border border-line bg-surface-2 px-2.5">
              <motion.span className="grid shrink-0 text-accent-text" animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}>
                <LoaderCircle className="size-5" aria-hidden />
              </motion.span>
              <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-semibold leading-tight text-ink">
                {t('checkout.read.checking')}
              </span>
            </div>,
            <div key="approved" className="flex h-[48px] items-center gap-2 rounded-xl border border-ok/40 bg-ok-soft px-2.5">
              <CircleCheck className="size-5 shrink-0 text-ok" aria-hidden />
              <span dir="auto" className="min-w-0 flex-1 text-[12px] font-bold leading-tight text-ink">
                {t('howItWorks.approvedCredits')}
              </span>
            </div>,
          ]}
        />
      </motion.div>

      {/* the screenshot itself, on its way from the phone to the card (calm mode shows it already attached) */}
      {!calm && (
        <motion.div
          className="absolute shadow-lg"
          style={{ left: 42, top: 116, width: 36, height: 48 }}
          initial={{ opacity: 0, x: 0, y: 0, scale: 1 }}
          animate={{ opacity: [0, 1, 1, 1, 0], x: PAY_FLY_X, y: PAY_FLY_Y, scale: [1, 0.95, 0.85, 0.77, 0.72] }}
          transition={{ delay: PAY_FLY_AT, duration: PAY_FLY_DUR, times: TILE_T, ease: 'easeInOut' }}
        >
          <ShotMini className="size-full" />
        </motion.div>
      )}
    </>
  );
}

/* ------------------------------------ scene 28: your devices stay in step ------------------------------------ */

/** The beats (seconds): a step is ticked on the left device, a small locked dot crosses over, the same tick appears on the right device. */
const MIRROR_TICK_AT = 0.95;
const MIRROR_SEND_AT = 1.2;
const MIRROR_SEND_DUR = 0.7;
const MIRROR_LANDS = MIRROR_SEND_AT + MIRROR_SEND_DUR;
/** The dot leaves the left device's second row (146,99) for the right one's (216,99) along a curve that peaks 25 above: x and y from where it starts. */
const MIRROR_X = ARC_T.map((p) => 70 * p);
const MIRROR_Y = ARC_T.map((p) => -100 * p * (1 - p));

/** One step of the case on a device: an empty circle that becomes a tick at `tickAt` seconds ('done' and 'open' are fixed). A thin ring marks the tick being made. */
function MirrorRow({ calm, label, tickAt }: { calm: boolean; label: string; tickAt: 'done' | 'open' | number }) {
  const open = <span key="open" className="block size-4 rounded-full border-2 border-line-strong" />;
  const done = <TickDot key="done" />;
  return (
    <div className="relative flex h-[30px] items-center gap-1.5 rounded-md border border-line bg-surface-2 px-1.5">
      {typeof tickAt === 'number' ? <Cycle calm={calm} at={[0, tickAt]} items={[open, done]} className="shrink-0" /> : tickAt === 'done' ? <TickDot className="shrink-0" /> : open}
      <span dir="auto" className="min-w-0 flex-1 truncate text-[10.5px] font-bold text-ink">
        {label}
      </span>
      {typeof tickAt === 'number' && <EditRing calm={calm} at={tickAt - 0.3} until={tickAt + 0.55} className="-inset-0.5" />}
    </div>
  );
}

/** A device showing the case's steps and, under them, the step's photo (on the receiving device the photo is still on its way: a dashed slot with a cloud). */
function MirrorDevice({ calm, left, delay, tickAt, photoHere }: { calm: boolean; left: number; delay: number; tickAt: number; photoHere: boolean }) {
  const { t } = useTranslation();
  return (
    <PhoneShell calm={calm} left={left} top={34} width={132} height={196} delay={delay}>
      <div className="space-y-1.5">
        <MirrorRow calm={calm} label={t('howItWorks.jStepXray')} tickAt="done" />
        <MirrorRow calm={calm} label={t('howItWorks.jStepExtraction')} tickAt={tickAt} />
        <MirrorRow calm={calm} label={t('howItWorks.jStepGraft')} tickAt="open" />
      </div>
      <div className="mt-2.5">
        {photoHere ? (
          <Thumb kind="front" className="h-[44px] w-full" />
        ) : (
          <div className="grid h-[44px] place-items-center rounded-lg border border-dashed border-line-strong text-ink-3">
            <motion.span
              className="grid"
              animate={calm ? undefined : { opacity: [0.4, 1, 0.4] }}
              transition={{ repeat: Infinity, duration: 1.6, ease: 'easeInOut' }}
            >
              <Cloud className="size-5" aria-hidden />
            </motion.span>
          </div>
        )}
      </div>
    </PhoneShell>
  );
}

function DevicesInStep({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <MirrorDevice calm={calm} left={12} delay={0} tickAt={MIRROR_TICK_AT} photoHere />
      <MirrorDevice calm={calm} left={216} delay={0.1} tickAt={MIRROR_LANDS} photoHere={false} />

      {/* the way between them: a dotted arc, with "Locked" under it */}
      <svg viewBox="0 0 360 280" className="pointer-events-none absolute inset-0 size-full" focusable="false">
        <motion.path d="M146 99 Q181 49 216 99" fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray="0.5 7" className="stroke-white/60" {...fadeIn(calm, 0.35, 0.4)} />
      </svg>
      <motion.span dir="auto" className="absolute text-center text-[10.5px] font-bold text-white/85" style={{ left: 146, top: 108, width: 70 }} {...fadeIn(calm, 0.9, 0.4)}>
        {t('howItWorks.lockedWord')}
      </motion.span>
      {calm ? (
        // Nothing travels in calm mode: the lock rests on the way, between the two ticks.
        <motion.span className="absolute grid size-[22px] place-items-center rounded-full bg-surface text-accent-text shadow-md" style={{ left: 170, top: 63 }} {...fadeIn(calm, 0.6, 0.4)}>
          <Lock className="size-3" aria-hidden />
        </motion.span>
      ) : (
        <motion.span
          className="absolute grid size-[22px] place-items-center rounded-full bg-surface text-accent-text shadow-md ring-4 ring-white/25"
          style={{ left: 135, top: 88 }}
          initial={{ opacity: 0, x: 0, y: 0 }}
          animate={{ opacity: [0, 1, 1, 1, 1, 1, 0], x: MIRROR_X, y: MIRROR_Y }}
          transition={{ delay: MIRROR_SEND_AT, duration: MIRROR_SEND_DUR, times: ARC_T, ease: 'easeInOut' }}
        >
          <Lock className="size-3" aria-hidden />
        </motion.span>
      )}

      <div className="absolute inset-x-0 flex justify-center" style={{ top: 244 }}>
        <motion.span
          className="inline-flex h-[30px] items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink shadow-md"
          {...enter(calm, { y: 8 }, 2.2, 0.4)}
        >
          <Cloud className="size-3.5 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto">{t('howItWorks.picturesFollow')}</span>
        </motion.span>
      </div>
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

/** The picture on the end card of a part: the finale's rings, with the number and the name of the part that comes next. */
export function PartEndArt({ calm, partNo, title }: { calm: boolean; partNo: number; title: string }) {
  const { t } = useTranslation();
  return (
    <>
      <motion.div className="absolute rounded-full border border-white/25" style={{ left: 80, top: 20, width: 200, height: 200 }} {...enter(calm, { scale: 0.6 }, 0, 0.7)} />
      <motion.div className="absolute rounded-full border border-white/15" style={{ left: 40, top: -20, width: 280, height: 280 }} {...enter(calm, { scale: 0.6 }, 0.1, 0.8)} />
      <motion.div
        className="absolute grid place-items-center rounded-full border border-white/30 bg-white/10 text-[44px] font-bold leading-none text-white tnum"
        style={{ left: 132, top: 62, width: 96, height: 96 }}
        {...enter(calm, { y: 12, scale: 0.9 }, 0.15, 0.6)}
      >
        {partNo}
      </motion.div>
      <motion.p className="absolute inset-x-0 text-center text-[13px] font-medium text-white/80" style={{ top: 172 }} {...enter(calm, { y: 8 }, 0.45, 0.5)}>
        {t('howItWorks.partWord', { n: partNo })}
      </motion.p>
      <motion.p className="absolute inset-x-6 text-center text-[17px] font-bold leading-tight text-white" style={{ top: 194 }} {...enter(calm, { y: 8 }, 0.55, 0.5)} dir="auto">
        {title}
      </motion.p>
    </>
  );
}


/* ------------------------------------ scene 29: your public portfolio ------------------------------------ */

/** A before / after card of the public page: two halves (dull, then bright teeth) and a title line. */
function PortfolioCard({ calm, top, delay }: { calm: boolean; top: number; delay: number }) {
  return (
    <motion.div className="absolute overflow-hidden rounded-lg border border-line bg-surface" style={{ left: 8, top, width: 134, height: 62 }} {...enter(calm, { y: 8 }, delay, 0.4)}>
      <div className="flex h-[42px]">
        <span className="grid flex-1 place-items-center bg-[#e9d9a8]" aria-hidden>
          <Smile className="size-5 text-[#a8893a]" />
        </span>
        <span className="grid flex-1 place-items-center bg-[#eaf6f2]" aria-hidden>
          <Smile className="size-5 text-ok" />
        </span>
      </div>
      <div className="px-1.5 pt-1.5">
        <Line w="62%" />
      </div>
    </motion.div>
  );
}

function PortfolioScene({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      {/* the public page on a visitor's phone */}
      <PhoneShell calm={calm} left={10} top={18} width={156} height={244} delay={0}>
        <div className="flex items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-[11px] font-bold text-on-accent" aria-hidden>
            SH
          </span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <Line w="85%" />
            <Line w="55%" />
          </div>
        </div>
        <PortfolioCard calm={calm} top={52} delay={0.5} />
        <PortfolioCard calm={calm} top={122} delay={0.75} />
      </PhoneShell>

      {/* the dentist's side: the patient agreed, then the page opens */}
      <motion.div className="absolute flex flex-col gap-2.5 rounded-2xl border border-line bg-surface p-2.5 shadow-lg" style={{ left: 178, top: 30, width: 172, height: 218 }} {...enter(calm, { y: 12 }, 0.2, 0.45)}>
        <CardHead icon={Images} title={t('howItWorks.portfolioHead')} className="h-6" />
        <div className="flex items-center gap-2 rounded-xl bg-surface-2 p-2">
          <ShieldCheck className="size-4 shrink-0 text-ok" aria-hidden />
          <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-semibold leading-tight text-ink">
            {t('howItWorks.portfolioAgreed')}
          </span>
          <motion.span className="shrink-0" {...enter(calm, { scale: 0.4 }, 1.3, 0.35)}>
            <TickDot />
          </motion.span>
        </div>
        <div className="flex items-center gap-2 rounded-xl bg-surface-2 p-2">
          <Images className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-semibold leading-tight text-ink">
            {t('howItWorks.portfolioFinished')}
          </span>
        </div>
        <motion.div className="mt-auto flex items-center gap-2 rounded-xl border border-dashed border-line-strong p-2" {...enter(calm, { y: 8 }, 1.9, 0.4)}>
          <Link2 className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span dir="ltr" className="min-w-0 flex-1 truncate text-[11px] font-semibold text-ink">
            casecapture.pro/dr/sara
          </span>
        </motion.div>
      </motion.div>
    </>
  );
}

/* ------------------------------------ scene 30: turn a case into a video ------------------------------------ */

/** The film on a phone: the clinic card, then the before and after with a bright edge that wipes across, and a thin line that fills as the film plays. */
function VideoScene({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <PhoneShell calm={calm} left={10} top={18} width={156} height={244} delay={0}>
        <motion.div className="flex items-center gap-2 rounded-xl bg-brand-navy p-2" {...enter(calm, { y: 8 }, 0.35, 0.4)}>
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-white text-brand-navy" aria-hidden>
            <Smile className="size-4" />
          </span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="h-[7px] w-[80%] rounded-full bg-white/80" />
            <div className="h-[6px] w-[50%] rounded-full bg-white/40" />
          </div>
        </motion.div>
        <motion.div className="relative mt-2 h-[96px] overflow-hidden rounded-xl border border-line" {...enter(calm, { y: 10 }, 0.8, 0.45)}>
          <span className="absolute inset-0 grid place-items-center bg-[#e9d9a8]" aria-hidden>
            <Smile className="size-9 text-[#a8893a]" />
          </span>
          <motion.span
            className="absolute inset-y-0 start-0 grid w-full place-items-center overflow-hidden bg-[#eaf6f2]"
            initial={calm ? { opacity: 0 } : { clipPath: 'inset(0 100% 0 0)' }}
            animate={calm ? { opacity: 1 } : { clipPath: 'inset(0 0% 0 0)' }}
            transition={{ delay: calm ? 1.4 : 1.6, duration: calm ? 0.45 : 1.3, ease: 'easeInOut' }}
            aria-hidden
          >
            <Smile className="size-9 text-ok" />
          </motion.span>
        </motion.div>
        <div className="mt-2 space-y-1.5">
          <Line w="88%" />
          <Line w="60%" />
        </div>
        <div className="absolute inset-x-2 bottom-2 h-[5px] overflow-hidden rounded-full bg-surface-3">
          <motion.div
            className="h-full w-full origin-left rounded-full bg-accent rtl:origin-right"
            initial={calm ? { opacity: 0 } : { scaleX: 0 }}
            animate={calm ? { opacity: 1 } : { scaleX: 1 }}
            transition={{ delay: calm ? 0.8 : 0.4, duration: calm ? 0.45 : 2.6, ease: 'linear' }}
          />
        </div>
      </PhoneShell>

      <motion.div className="absolute flex flex-col gap-2.5 rounded-2xl border border-line bg-surface p-2.5 shadow-lg" style={{ left: 178, top: 30, width: 172, height: 218 }} {...enter(calm, { y: 12 }, 0.2, 0.45)}>
        <CardHead icon={Clapperboard} title={t('howItWorks.videoHead')} className="h-6" />
        <div className="flex items-center gap-2 rounded-xl bg-surface-2 p-2">
          <ShieldCheck className="size-4 shrink-0 text-ok" aria-hidden />
          <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-semibold leading-tight text-ink">
            {t('howItWorks.videoDevice')}
          </span>
          <motion.span className="shrink-0" {...enter(calm, { scale: 0.4 }, 1.2, 0.35)}>
            <TickDot />
          </motion.span>
        </div>
        <div className="flex items-center gap-2 rounded-xl bg-surface-2 p-2">
          <Music2 className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-semibold leading-tight text-ink">
            {t('howItWorks.videoMusic')}
          </span>
        </div>
        <motion.div className="mt-auto flex items-center gap-2 rounded-xl border border-dashed border-line-strong p-2" {...enter(calm, { y: 8 }, 1.9, 0.4)}>
          <Share2 className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-semibold leading-tight text-ink">
            {t('howItWorks.videoShare')}
          </span>
        </motion.div>
      </motion.div>
    </>
  );
}

/* ------------------------------------ scene 31: patients come back on time ------------------------------------ */

/** The beats (seconds): the phone buzzes, the patient taps "Yes, I will come", the answer arrives locked on the dentist's card, a second answer asks for a call. */
const REM_NOTIFY_AT = 0.5;
const REM_TAP_AT = 1.6;
const REM_ANSWER_AT = 2.1;
const REM_CALL_AT = 2.7;

/** The patient's phone with "News about your treatment" and, inside the page, the visit card with the answer being tapped; beside it the dentist's list where the answers arrive locked. */
function RemindersScene({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <PhoneShell calm={calm} left={10} top={16} width={160} height={248} delay={0}>
        <motion.div
          className="rounded-xl border border-line bg-surface-2 p-2 shadow-md"
          {...(calm ? fadeIn(calm, REM_NOTIFY_AT, 0.4) : { initial: { opacity: 0, y: -30 }, animate: { opacity: 1, y: 0 }, transition: { delay: REM_NOTIFY_AT, duration: 0.5, ease: EASE } })}
        >
          <div className="flex items-start gap-2">
            <span className="grid size-6 shrink-0 place-items-center rounded-md bg-accent-soft text-accent-text">
              <Bell className="size-3.5" aria-hidden />
            </span>
            <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-semibold leading-tight text-ink">
              {t('howItWorks.remindersNotify')}
            </span>
          </div>
        </motion.div>
        <motion.div className="mt-2.5 rounded-xl border border-line p-2" {...enter(calm, { y: 10 }, 1.0, 0.4)}>
          <div className="flex items-center gap-1.5">
            <CalendarDays className="size-4 shrink-0 text-accent-text" aria-hidden />
            <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-bold leading-tight text-ink">
              {t('howItWorks.remindersVisit')}
            </span>
          </div>
          <div className="relative mt-2 h-[30px]">
            <span dir="auto" className={cx(pillBase, 'absolute inset-0 justify-center whitespace-nowrap !px-1.5 !text-[11.5px] border border-line-strong bg-surface text-ink-2')}>
              {t('howItWorks.remindersYes')}
            </span>
            <motion.span
              dir="auto"
              className={cx(pillBase, 'absolute inset-0 justify-center whitespace-nowrap !px-1.5 !text-[11.5px] bg-ok-fill text-white')}
              {...(calm ? fadeIn(calm, REM_TAP_AT, 0.35) : { initial: { opacity: 0, scale: 0.92 }, animate: { opacity: 1, scale: 1 }, transition: { delay: REM_TAP_AT, duration: 0.3, ease: EASE } })}
            >
              <Check className="size-3.5" strokeWidth={3} aria-hidden />
              {t('howItWorks.remindersYes')}
            </motion.span>
          </div>
        </motion.div>
        <div className="mt-3 space-y-1.5">
          <Line w="88%" />
          <Line w="62%" />
        </div>
      </PhoneShell>

      <motion.div className="absolute flex flex-col gap-2 rounded-2xl border border-line bg-surface p-2.5 shadow-lg" style={{ left: 182, top: 30, width: 170, height: 218 }} {...enter(calm, { y: 12 }, 0.2, 0.45)}>
        <CardHead icon={MessageCircle} title={t('howItWorks.remindersHead')} className="h-6" />
        <motion.div className="flex items-center gap-2 rounded-xl bg-surface-2 p-2" {...enter(calm, { x: 12 }, REM_ANSWER_AT, 0.4)}>
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-bold text-accent-text" aria-hidden>
            N
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <span dir="auto" className="block truncate text-[11.5px] font-bold text-ink">
              {t('howItWorks.remindersName')}
            </span>
            <span dir="auto" className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-ok">
              <Check className="size-3 shrink-0" strokeWidth={3} aria-hidden />
              <span className="truncate">{t('howItWorks.remindersYes')}</span>
            </span>
          </div>
        </motion.div>
        <motion.div className="flex items-center gap-2 rounded-xl bg-danger-soft p-2" {...enter(calm, { x: 12 }, REM_CALL_AT, 0.4)}>
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface text-danger" aria-hidden>
            <Phone className="size-3.5" />
          </span>
          <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-bold leading-tight text-danger">
            {t('howItWorks.remindersCall')}
          </span>
        </motion.div>
        <motion.div className="mt-auto flex items-center gap-2 rounded-xl border border-dashed border-line-strong p-2" {...enter(calm, { y: 8 }, REM_ANSWER_AT + 0.2, 0.4)}>
          <Lock className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-semibold leading-tight text-ink">
            {t('howItWorks.remindersLocked')}
          </span>
        </motion.div>
      </motion.div>
    </>
  );
}

/* ------------------------------------ scene 32: which problem each step is for ------------------------------------ */

/** The beats (seconds): the switch flips from "By stage" to "By problem", the progress bar of the first problem fills. */
const SF_FLIP_AT = 1.9;
const SF_SWITCH_W = 76;
/** The problem dots are the app's own eight problem colours (`--pdot-N`), by the problem's place in the list. */
const pdot = (n: number): CSSProperties => ({ backgroundColor: `var(--pdot-${n})` });

/** A step row of the "By stage" view: the problem's dot, the step, and the quiet "for ..." line under it. */
function StepForRow({ calm, index, dot, step, problem }: { calm: boolean; index: number; dot: number; step: string; problem: string }) {
  const { t, i18n } = useTranslation();
  return (
    <motion.div dir={i18n.dir()} className="mb-2 flex h-[46px] items-center gap-2.5 rounded-xl border border-line bg-surface-2 px-2.5" {...enter(calm, { y: 8 }, 0.25 + index * 0.18, 0.4)}>
      <span className="size-3 shrink-0 rounded-full" style={pdot(dot)} aria-hidden />
      <div className="min-w-0 flex-1 leading-tight">
        <span dir="auto" className="block truncate text-[13px] font-bold text-ink">
          {step}
        </span>
        <span dir="auto" className="mt-0.5 block truncate text-[11.5px] font-semibold text-ink-3">
          {t('howItWorks.sfFor', { problem })}
        </span>
      </div>
    </motion.div>
  );
}

/** A problem card of the "By problem" view: its dot and name, how many steps are done, a progress bar and (when open) its steps. */
function ProblemCard({ calm, dot, name, done, total, open }: { calm: boolean; dot: number; name: string; done: number; total: number; open?: { label: string; ticked: boolean }[] }) {
  const { t, i18n } = useTranslation();
  return (
    <div dir={i18n.dir()} className="mb-2 rounded-xl border border-line bg-surface-2 p-2.5">
      <div className="flex items-center gap-2">
        <span className="size-3 shrink-0 rounded-full" style={pdot(dot)} aria-hidden />
        <span dir="auto" className="min-w-0 flex-1 truncate text-[13px] font-bold text-ink">
          {name}
        </span>
        <span dir="auto" className="shrink-0 text-[11.5px] font-semibold text-ink-3 tnum">
          {t('howItWorks.sfDone', { done, total })}
        </span>
      </div>
      <FillBar calm={calm} mirror className="mt-2 h-[6px]" fill="bg-ok-fill" pts={[[0, 0], [SF_FLIP_AT, 0], [SF_FLIP_AT + 0.9, done / total]]} />
      {open && (
        <div className="mt-2 space-y-1.5">
          {open.map((s) => (
            <div key={s.label} className="flex items-center gap-2 text-[12px] font-semibold text-ink">
              {s.ticked ? <TickDot /> : <Circle className="size-4 shrink-0 text-ink-3" aria-hidden />}
              <span dir="auto" className="truncate">
                {s.label}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function StepForScene({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const p1 = t('howItWorks.sfProb1');
  const p2 = t('howItWorks.sfProb2');
  const braces = t('howItWorks.stepBraces');
  const retainers = t('howItWorks.stepRetainers');
  const stageView = (
    <div style={{ width: 316 }}>
      <StepForRow calm={calm} index={0} dot={1} step={braces} problem={p1} />
      <StepForRow calm={calm} index={1} dot={4} step={t('howItWorks.sfScale')} problem={p2} />
      <StepForRow calm={calm} index={2} dot={1} step={retainers} problem={p1} />
    </div>
  );
  const problemView = (
    <div style={{ width: 316 }}>
      <ProblemCard calm={calm} dot={1} name={p1} done={2} total={3} open={[{ label: braces, ticked: true }, { label: retainers, ticked: false }]} />
      <ProblemCard calm={calm} dot={4} name={p2} done={1} total={2} />
    </div>
  );
  return (
    <>
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 8, width: 340, height: 262 }} {...enter(calm, { y: 10 }, 0, 0.4)}>
        <CardHead icon={ListChecks} title={t('steps.steps')} className="px-3.5 pt-3" />
      </motion.div>
      {/* the switch: the pill travels from "By stage" to "By problem" */}
      <motion.div className="absolute flex h-[30px] rounded-full bg-surface-3 p-[3px]" style={{ left: 182, top: 17, width: SF_SWITCH_W * 2 + 6 }} {...fadeIn(calm, 0.2, 0.3)}>
        <motion.span
          className="absolute rounded-full bg-surface shadow-sm"
          style={{ left: 3, top: 3, width: SF_SWITCH_W, height: 24, ...(calm ? { x: SF_SWITCH_W } : {}) }}
          animate={calm ? undefined : { x: [0, 0, SF_SWITCH_W] }}
          transition={{ duration: SF_FLIP_AT + 0.3, times: [0, SF_FLIP_AT / (SF_FLIP_AT + 0.3), 1], ease: 'easeInOut' }}
        />
        {(['sfByStage', 'sfByProblem'] as const).map((k) => (
          <span key={k} dir="auto" className="relative grid place-items-center text-[11.5px] font-bold text-ink" style={{ width: SF_SWITCH_W }}>
            {t(`howItWorks.${k}`)}
          </span>
        ))}
      </motion.div>
      <Cycle calm={calm} className="absolute" style={{ left: 22, top: 56 }} items={[stageView, problemView]} at={[0, SF_FLIP_AT]} />
    </>
  );
}

/* ------------------------------------ scene 33: photos sort themselves by visit ------------------------------------ */

const PV_BOX_TOP = 10;
const PV_BOX_H = 112;
const PV_PHOTO_W = 90;
const PV_PHOTO_H = 34;
const PV_PHASES = ['pvStart', 'pvVisit', 'pvFinal'] as const;
/** The photos that fall into the boxes: `box` is the column (0 start, 1 visit, 2 final), `slot` the place in it (0 or 1), `at` the second it lands. */
const PV_PHOTOS = [
  { box: 0, slot: 0, kind: 'front', at: 0.35 },
  { box: 0, slot: 1, kind: 'right', at: 0.5 },
  { box: 1, slot: 0, kind: 'occlusal', at: 0.65 },
  { box: 2, slot: 0, kind: 'front', at: 0.8 },
  { box: 2, slot: 1, kind: 'right', at: 0.95 },
] as const;
const PV_TAP_AT = 1.6;
const PV_PLACED_AT = 1.85;
const PV_CONFIRM_AT = 2.65;

const pvPhotoPos = (box: number, slot: number) => ({ left: COL_X[box]! + 9, top: PV_BOX_TOP + 28 + slot * (PV_PHOTO_H + 6) });

function PhotosByVisit({ calm }: { calm: boolean }) {
  const { t } = useTranslation();
  const photo = (kind: PhotoKind, box: number, slot: number, at: number, key: string) => (
    <motion.div
      key={key}
      className="absolute overflow-hidden rounded-lg border border-line bg-surface p-[2px] shadow-sm"
      style={{ ...pvPhotoPos(box, slot), width: PV_PHOTO_W, height: PV_PHOTO_H + 2 }}
      {...enter(calm, { y: -34 }, at, 0.5)}
    >
      <Thumb kind={kind} className="size-full" />
    </motion.div>
  );
  return (
    <>
      {PV_PHASES.map((k, i) => (
        <motion.div key={k} className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: COL_X[i], top: PV_BOX_TOP, width: COL_W, height: PV_BOX_H }} {...enter(calm, { y: 10 }, 0.05 + i * 0.07, 0.4)}>
          <span dir="auto" className="block px-3 pt-2.5 text-[12.5px] font-bold text-ink">
            {t(`howItWorks.${k}`)}
          </span>
        </motion.div>
      ))}
      {PV_PHOTOS.map((p) => photo(p.kind, p.box, p.slot, p.at, `${p.box}-${p.slot}`))}
      {/* the one photo that was asked about lands in the visit once the bar is tapped */}
      {photo('front', 1, 1, PV_PLACED_AT, 'placed')}

      {/* "When were these taken?": a photo with no date, and one tap */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 130, width: 340, height: 60 }} {...enter(calm, { y: 10 }, 1.1, 0.4)}>
        <span className="absolute grid place-items-center rounded-md bg-surface-3 text-ink-3" style={{ left: 10, top: 10, width: 40, height: 40 }} aria-hidden>
          <Clock className="size-5" />
        </span>
        <span dir="auto" className="absolute text-[12.5px] font-bold text-ink" style={{ left: 60, top: 8, width: 270 }}>
          {t('howItWorks.pvWhen')}
        </span>
        <div className="absolute flex gap-1.5" style={{ left: 60, top: 28 }}>
          {PV_PHASES.map((k, i) => (
            <span key={k} className={cx(pillBase, '!h-[24px] relative justify-center border border-line-strong bg-surface-2 !px-2 !text-[11.5px] text-ink-2')} style={{ width: 82 }}>
              <span dir="auto" className="truncate">
                {t(`howItWorks.${k}`)}
              </span>
              {i === 1 && (
                <motion.span
                  className={cx(pillBase, '!h-[24px] absolute inset-0 justify-center bg-accent !px-2 !text-[11.5px] text-on-accent')}
                  {...(calm ? fadeIn(calm, PV_TAP_AT, 0.3) : { initial: { opacity: 0, scale: 0.92 }, animate: { opacity: 1, scale: 1 }, transition: { delay: PV_TAP_AT, duration: 0.25, ease: EASE } })}
                >
                  <span dir="auto" className="truncate">
                    {t(`howItWorks.${k}`)}
                  </span>
                </motion.span>
              )}
            </span>
          ))}
        </div>
      </motion.div>

      {/* a suggested before / after pair, confirmed with a tap */}
      <motion.div className="absolute rounded-2xl border border-line bg-surface shadow-md" style={{ left: 10, top: 198, width: 340, height: 68 }} {...enter(calm, { y: 10 }, 1.9, 0.4)}>
        <span dir="auto" className="absolute text-[12.5px] font-bold text-ink" style={{ left: 12, top: 8 }}>
          {t('howItWorks.pvPair')}
        </span>
        <div className="absolute flex items-center gap-1.5" style={{ left: 12, top: 28 }}>
          <Thumb kind="front" className="h-[32px] w-[44px]" />
          <ArrowRight className="size-3.5 text-ink-3" aria-hidden />
          <Thumb kind="front" className="h-[32px] w-[44px] opacity-90" />
        </div>
        <div className="absolute" style={{ right: 12, top: 22, width: 104, height: 30 }}>
          <span className={cx(pillBase, 'absolute inset-0 justify-center bg-accent text-on-accent')}>
            <span dir="auto" className="truncate">
              {t('howItWorks.pvConfirm')}
            </span>
          </span>
          <motion.span className={cx(pillBase, 'absolute inset-0 justify-center bg-ok-fill text-white')} {...fadeIn(calm, PV_CONFIRM_AT, 0.3)}>
            <Check className="size-3.5 shrink-0" strokeWidth={3} aria-hidden />
            <span dir="auto" className="truncate">
              {t('howItWorks.pvConfirmed')}
            </span>
          </motion.span>
        </div>
      </motion.div>
      <Pointer calm={calm} path={[{ x: 330, y: 276, t: 0.05 }, { x: 190, y: 163, t: PV_TAP_AT - 0.35 }, { x: 190, y: 163, t: PV_TAP_AT }, { x: 276, y: 230, t: PV_CONFIRM_AT - 0.1 }, { x: 340, y: 280, t: 3.1 }]} total={3.2} />
    </>
  );
}

/* ------------------------------------ scene 34: the app learns how you sort photos ------------------------------------ */

const LS_BOX_TOP = 10;
const LS_BOX_H = 164;
const LS_PHOTO_W = 90;
const LS_PHOTO_H = 38;
const lsSlot = (box: number, slot: number) => ({ left: COL_X[box]! + 9, top: LS_BOX_TOP + 32 + slot * (LS_PHOTO_H + 5) });
const LS_B_MOVE_AT = 1.65;
const LS_NEXT_AT = 2.35;

/** A made-up face photo: a head and shoulders on a soft background (no real person). */
function FaceShot({ className }: { className?: string }) {
  return (
    <span className={cx('grid place-items-center overflow-hidden rounded-md bg-accent-soft text-accent-text', className)} aria-hidden>
      <UserRound className="size-6" />
    </span>
  );
}

function SortLearns({ calm }: { calm: boolean }) {
  const { t, i18n } = useTranslation();
  const box = (i: number, key: string, dashed?: boolean) => (
    <motion.div
      key={key}
      className={cx('absolute rounded-2xl border bg-surface shadow-md', dashed ? 'border-dashed border-line-strong' : 'border-line')}
      style={{ left: COL_X[i], top: LS_BOX_TOP, width: COL_W, height: LS_BOX_H }}
      {...enter(calm, { y: 10 }, 0.05 + i * 0.07, 0.4)}
    >
      <span dir="auto" className="block truncate px-2.5 pt-2.5 text-[12px] font-bold text-ink">
        {t(`howItWorks.${key}`)}
      </span>
    </motion.div>
  );
  const frame = 'absolute overflow-hidden rounded-lg border border-line bg-surface p-[2px] shadow-sm';
  const frameStyle = (box_: number, slot: number) => ({ ...lsSlot(box_, slot), width: LS_PHOTO_W, height: LS_PHOTO_H + 2 });
  // The second face photo waits in "Not sorted yet" (box 2, slot 0), then the dentist moves it to Face (box 0, slot 1).
  const from = lsSlot(2, 0);
  const to = lsSlot(0, 1);
  const fx = from.left - to.left;
  const fy = from.top - to.top;
  const D = 2.3;
  const times = [0, 0.6, 0.85, LS_B_MOVE_AT, LS_B_MOVE_AT + 0.55, D].map((x) => x / D);
  return (
    <>
      {box(0, 'lsFace')}
      {box(1, 'lsSmile')}
      {box(2, 'lsUnsure', true)}

      {/* the first face photo and a smile photo are sorted right away */}
      <motion.div className={frame} style={frameStyle(0, 0)} {...enter(calm, { y: -34 }, 0.35, 0.5)}>
        <FaceShot className="size-full" />
      </motion.div>
      <motion.div className={frame} style={frameStyle(1, 0)} {...enter(calm, { y: -34 }, 0.5, 0.5)}>
        <Thumb kind="front" className="size-full" />
      </motion.div>

      {/* the second face photo: the app is not sure, so it waits; then the dentist moves it */}
      {calm ? (
        <>
          <motion.div className={frame} style={frameStyle(2, 0)} initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 1, 0] }} transition={{ delay: 0.6, duration: 1.2, times: [0, 0.3, 0.8, 1], ease: 'easeOut' }}>
            <FaceShot className="size-full" />
          </motion.div>
          <motion.div className={frame} style={frameStyle(0, 1)} {...fadeIn(calm, LS_B_MOVE_AT + 0.2, 0.4)}>
            <FaceShot className="size-full" />
          </motion.div>
        </>
      ) : (
        <motion.div
          className={frame}
          style={frameStyle(0, 1)}
          initial={{ opacity: 0, x: fx, y: fy - 34 }}
          animate={{ opacity: [0, 0, 1, 1, 1, 1], x: [fx, fx, fx, fx, 0, 0], y: [fy - 34, fy - 34, fy, fy, 0, 0] }}
          transition={{ duration: D, times, ease: EASE }}
        >
          <FaceShot className="size-full" />
        </motion.div>
      )}
      {/* the two one-tap choices under the waiting photo; they go once it is placed */}
      <motion.div
        className="absolute flex flex-col gap-1.5"
        style={{ left: COL_X[2]! + 9, top: LS_BOX_TOP + 32 + LS_PHOTO_H + 8, width: LS_PHOTO_W }}
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 1, 1, 0] }}
        transition={{ delay: 1.0, duration: 0.95, times: [0, 0.25, 0.8, 1], ease: 'easeOut' }}
      >
        {(['lsFace', 'lsSmile'] as const).map((k, i) => (
          <span key={k} className={cx(pillBase, '!h-[24px] justify-center !px-2 !text-[11.5px]', i === 0 ? 'bg-accent text-on-accent' : 'border border-line-strong bg-surface-2 text-ink-2')}>
            <span dir="auto" className="truncate">
              {t(`howItWorks.${k}`)}
            </span>
          </span>
        ))}
      </motion.div>
      {/* the next similar photo goes straight to Face */}
      <motion.div className={frame} style={frameStyle(0, 2)} {...enter(calm, { y: -34 }, LS_NEXT_AT, 0.5)}>
        <FaceShot className="size-full" />
      </motion.div>

      <motion.span className={cx(pillBase, 'absolute bg-reward-soft text-reward-text')} style={{ left: 12, top: 182 }} {...enter(calm, { y: 8, scale: 0.9 }, LS_NEXT_AT + 0.25, 0.4)}>
        <Sparkles className="size-3.5 shrink-0" aria-hidden />
        <span dir="auto">{t('howItWorks.lsLearned')}</span>
      </motion.span>

      <motion.div dir={i18n.dir()} className="absolute flex items-center gap-2 rounded-2xl border border-dashed border-line-strong bg-surface p-2.5" style={{ left: 10, top: 222, width: 340, height: 46 }} {...enter(calm, { y: 8 }, 1.4, 0.4)}>
        <ShieldCheck className="size-4 shrink-0 text-ok" aria-hidden />
        <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-semibold leading-tight text-ink">
          {t('howItWorks.lsPrivate')}
        </span>
      </motion.div>
      <Pointer calm={calm} path={[{ x: 330, y: 276, t: 0.05 }, { x: COL_X[2]! + 45, y: 100, t: LS_B_MOVE_AT - 0.45 }, { x: COL_X[2]! + 45, y: 100, t: LS_B_MOVE_AT - 0.05 }, { x: 340, y: 280, t: 3.1 }]} total={3.2} />
    </>
  );
}

/* ------------------------------------ scene 35: your shared links can earn (Pro) ------------------------------------ */

const SL_ASK_AT = 1.4;
const SL_BUBBLE_DUR = 0.6;
const SL_QUESTION_AT = SL_ASK_AT + SL_BUBBLE_DUR + 0.05;
/** The question bubble leaves the phone's "Ask" button and arrives at the bell card: five points on an arc. */
const SL_BX = [0, 18, 36, 54, 72];
const SL_BY = [0, -18, -30, -40, -50];

function ShareEarnScene({ calm }: { calm: boolean }) {
  const { t, i18n } = useTranslation();
  return (
    <>
      {/* the shared page on a patient's phone: your clinic's bar, the case, and "Ask Dr..." */}
      <PhoneShell calm={calm} left={10} top={18} width={156} height={244} delay={0}>
        <motion.div className="flex items-center gap-2 rounded-xl bg-brand-navy p-2" {...enter(calm, { y: 8 }, 0.35, 0.4)}>
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-white text-brand-navy" aria-hidden>
            <Smile className="size-4" />
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <span dir="auto" className="block truncate text-[11.5px] font-bold text-white">
              {t('howItWorks.slClinic')}
            </span>
            <div className="mt-1 h-[5px] w-[50%] rounded-full bg-white/40" />
          </div>
        </motion.div>
        <motion.div className="mt-2 rounded-lg border border-line bg-surface-2 p-1" {...enter(calm, { y: 10 }, 0.7, 0.4)}>
          <Thumb kind="front" className="h-[84px] w-full" />
        </motion.div>
        <div className="mt-2 space-y-1.5">
          <Line w="88%" />
          <Line w="60%" />
        </div>
        <motion.span
          className={cx(pillBase, 'absolute inset-x-2 bottom-2 justify-center bg-accent text-on-accent')}
          {...(calm ? fadeIn(calm, 1.0, 0.4) : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0, scale: [1, 1, 0.93, 1] }, transition: { delay: 0.9, duration: 0.5, ease: EASE, scale: { delay: SL_ASK_AT - 0.05, duration: 0.5, times: [0, 0.3, 0.5, 1] } } })}
        >
          <MessageCircle className="size-3.5 shrink-0" aria-hidden />
          <span dir="auto" className="truncate">
            {t('howItWorks.slAsk')}
          </span>
        </motion.span>
      </PhoneShell>

      {/* the question flies from the button to your bell */}
      {!calm && (
        <motion.span
          className="absolute grid size-6 place-items-center rounded-full bg-accent text-on-accent shadow-md"
          style={{ left: 122, top: 224 }}
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 1, 1, 1, 0], x: SL_BX, y: SL_BY }}
          transition={{ delay: SL_ASK_AT, duration: SL_BUBBLE_DUR, times: [0, 0.2, 0.5, 0.8, 1], ease: 'easeInOut' }}
        >
          <MessageCircle className="size-3.5" aria-hidden />
        </motion.span>
      )}

      <motion.div dir={i18n.dir()} className="absolute flex flex-col gap-2 rounded-2xl border border-line bg-surface p-2.5 shadow-lg" style={{ left: 178, top: 22, width: 172, height: 236 }} {...enter(calm, { y: 12 }, 0.2, 0.45)}>
        <div className="flex items-center gap-2">
          <CardHead icon={Eye} title={t('howItWorks.slInsights')} className="min-w-0 flex-1" />
          <span className="shrink-0 rounded-full bg-reward-soft px-1.5 py-0.5 text-[10.5px] font-bold text-reward-text" dir="auto">
            {t('howItWorks.slPro')}
          </span>
        </div>
        <div className="flex items-center gap-2 rounded-xl bg-surface-2 p-2">
          <Eye className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto" className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-ink">
            {t('howItWorks.slOpened')}
          </span>
          <span className="shrink-0 text-[13px] font-bold text-ink">
            <Counter calm={calm} to={24} delay={0.8} duration={0.9} />
          </span>
        </div>
        <motion.div className="flex items-center gap-2 rounded-xl bg-surface-2 p-2" {...enter(calm, { y: 6 }, 1.0, 0.4)}>
          <MapPin className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span dir="auto" className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-ink">
            {t('howItWorks.slCities')}
          </span>
        </motion.div>
        <motion.div className="flex items-center gap-2 rounded-xl bg-accent-soft p-2" {...enter(calm, { y: 8, scale: 0.94 }, SL_QUESTION_AT, 0.4)}>
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-on-accent" aria-hidden>
            <Bell className="size-3.5" />
          </span>
          <span dir="auto" className="min-w-0 flex-1 text-[11.5px] font-bold leading-tight text-ink">
            {t('howItWorks.slQuestion')}
          </span>
        </motion.div>
        <motion.div className="mt-auto flex items-center gap-2 rounded-xl border border-dashed border-line-strong p-2" {...enter(calm, { y: 8 }, 0.6, 0.4)}>
          <Link2 className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span dir="ltr" className="min-w-0 flex-1 text-[11px] font-bold leading-tight text-ink">
            <span className="block truncate text-[10px] font-semibold text-ink-3">casecapture.pro</span>
            <span className="block truncate">/dr/sara/smile</span>
          </span>
        </motion.div>
      </motion.div>
    </>
  );
}

/* ------------------------------------ scene 36: your case inside your clinic's system ------------------------------------ */

const AF_TICK_AT = 1.0;
const AF_PHOTO_AT = 1.9;

function AppFrameScene({ calm }: { calm: boolean }) {
  const { t, i18n } = useTranslation();
  const dir = i18n.dir();
  return (
    <>
      {/* another company's system, with the shared case page open inside it */}
      <motion.div className="absolute overflow-hidden rounded-2xl border border-line bg-surface shadow-lg" style={{ left: 8, top: 22, width: 214, height: 236 }} {...enter(calm, { y: 12 }, 0, 0.45)}>
        <div className="flex h-[24px] items-center gap-1.5 bg-surface-3 px-2.5">
          {[0, 1, 2].map((i) => (
            <span key={i} className="size-2 rounded-full bg-line-strong" />
          ))}
          <span dir="auto" className="ms-1 truncate text-[10.5px] font-semibold text-ink-3">
            {t('howItWorks.afSystem')}
          </span>
        </div>
        <motion.div className="relative m-2 rounded-xl border-2 border-dashed border-accent p-2" {...enter(calm, { y: 8 }, 0.4, 0.4)}>
          <Thumb kind="front" className="h-[76px] w-full" />
          <div dir={dir} className="mt-2 flex h-[30px] items-center gap-2 rounded-lg bg-surface-2 px-2">
            <span className="relative grid size-4 shrink-0 place-items-center">
              <Circle className="size-4 text-ink-3" aria-hidden />
              <motion.span className="absolute inset-0" {...enter(calm, { scale: 0.3 }, AF_TICK_AT, 0.3)}>
                <TickDot />
              </motion.span>
            </span>
            <span dir="auto" className="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink">
              {t('howItWorks.afStep')}
            </span>
          </div>
          <div dir={dir} className="mt-2 flex items-center gap-2">
            <span className={cx(pillBase, '!h-[28px] !px-2 !text-[11.5px] bg-accent text-on-accent')}>
              <ImagePlus className="size-3.5 shrink-0" aria-hidden />
              <span dir="auto" className="truncate">
                {t('howItWorks.afAdd')}
              </span>
            </span>
            <motion.span className="shrink-0 overflow-hidden rounded-md border border-line bg-surface p-[2px]" {...enter(calm, { scale: 0.6 }, AF_PHOTO_AT, 0.35)}>
              <Thumb kind="right" className="h-[24px] w-[34px]" />
            </motion.span>
          </div>
          <span className="absolute -top-2.5 start-3 inline-flex items-center gap-1 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold text-on-accent">
            <Link2 className="size-3 shrink-0" aria-hidden />
            <span dir="auto">{t('howItWorks.afCase')}</span>
          </span>
        </motion.div>
      </motion.div>

      <motion.span className="absolute grid size-[22px] place-items-center text-white" style={{ left: 223, top: 128 }} {...fadeIn(calm, 1.2, 0.3)}>
        <ArrowRight className="size-[14px]" strokeWidth={3} aria-hidden />
      </motion.span>

      {/* the dentist's own case: the same change appears there */}
      <PhoneShell calm={calm} left={246} top={36} width={104} height={208} delay={0.15}>
        <div dir="auto" className="text-[11px] font-bold text-ink">
          {t('howItWorks.afCase')}
        </div>
        <div className="mt-2 rounded-lg border border-line bg-surface-2 p-1">
          <Thumb kind="front" className="h-[46px] w-full" />
        </div>
        <div dir={dir} className="relative mt-2 flex min-h-[32px] items-center gap-1.5 rounded-lg bg-surface-2 px-1.5 py-1">
          <span className="relative grid size-4 shrink-0 place-items-center">
            <Circle className="size-4 text-ink-3" aria-hidden />
            <motion.span className="absolute inset-0" {...enter(calm, { scale: 0.3 }, AF_TICK_AT + 0.35, 0.3)}>
              <TickDot />
            </motion.span>
          </span>
          <span dir="auto" className="min-w-0 flex-1 text-[10.5px] font-semibold leading-[1.15] text-ink">
            {t('howItWorks.afStep')}
          </span>
          <EditRing calm={calm} at={AF_TICK_AT + 0.25} until={AF_TICK_AT + 1.0} className="-inset-px" />
        </div>
        <div className="mt-2 flex gap-1.5">
          <Thumb kind="front" className="h-[26px] w-[34px]" />
          <motion.span className="overflow-hidden rounded-lg" {...enter(calm, { scale: 0.6 }, AF_PHOTO_AT + 0.35, 0.35)}>
            <Thumb kind="right" className="h-[26px] w-[34px]" />
          </motion.span>
        </div>
      </PhoneShell>
      <Pointer calm={calm} path={[{ x: 330, y: 276, t: 0.05 }, { x: 40, y: 158, t: AF_TICK_AT - 0.3 }, { x: 40, y: 158, t: AF_TICK_AT }, { x: 58, y: 198, t: AF_PHOTO_AT - 0.1 }, { x: 340, y: 280, t: 3.1 }]} total={3.2} />
    </>
  );
}

/** The thirty-six scenes (22 and 26 are only played for a dentist whose Team cases switch is on, see `scenesFor` in logic.ts): 1 to 8 follow the case editor's steps (3 diagnose, 4 plan, 5 track, 6 and 7 closer looks at the plan; the play order is in STORY_PARTS; see `SCENE_STEPS` in logic.ts), then the end of a case and the app around the editor. */
export const SCENES = [
  Photos, Patient, Diagnose, PlanChain, TrackTick, PlanJustify, StepsScene, Export, Present,
  ShareLink, Everywhere, MyTemplates, Rewards,
  Journey, PatientPage, Account, Updates,
  StepPhotosScene, ToothOptions, Specialist, OwnTemplates,
  Together,
  SmartChart, MouthProgress, PhotoPenZoom, NotifyPhone,
  RechargeShot, DevicesInStep,
  PortfolioScene,
  VideoScene,
  RemindersScene,
  StepForScene, PhotosByVisit, SortLearns, ShareEarnScene, AppFrameScene,
] as const;

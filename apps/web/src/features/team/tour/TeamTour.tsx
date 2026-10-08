import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Check, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import { Button, IconButton, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { CARD_WIDTH, PHONE_MAX, boxOf, findAnchor, placeCard, sameBox, type Box } from './anchors';
import { WELCOME_POINTS, tourStepsFor, type TourRole, type TourTab } from './steps';

export type { TourRole, TourTab } from './steps';
export type TourCloseReason = 'done' | 'skip';

export interface TeamTourProps {
  role: TourRole;
  open: boolean;
  /** The tour ended: `done` = the last step was finished, `skip` = Skip, the close button, Escape. */
  onClose(reason: TourCloseReason): void;
  /** The viewer's name as it is said to them ("Dr Nour": see `drName`). */
  viewerName: string;
  /** The lead's name as it is said ("Dr Yousef Samy"). */
  leadName: string;
  /** Titles of the stages the viewer may edit (empty for a viewer or the lead). */
  myStages: string[];
  /** The tour needs this tab on the page: the page switches to it (safe to call when it is already shown). */
  goTab(tab: TourTab): void;
  /** The colleague may edit the tooth charts: the tour has a step for them. */
  charts?: boolean;
}

/** How long a step waits for its anchor to show up (after asking the page to switch tab) before it is skipped. */
export const ANCHOR_WAIT_MS = 1000;
const POLL_MS = 50;
/** Space between the spotlighted element and the edge of its cut-out. */
const PAD = 6;
const DIM = 'rgb(8 12 18 / 0.6)';
const SPOT_SHADOW = `0 0 0 3px color-mix(in srgb, var(--accent) 60%, transparent), 0 0 0 9999px ${DIM}`;

const prefersReducedMotion = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A short fade (opacity and a few pixels of movement only), skipped under reduced motion and where the browser cannot animate. */
function fadeIn(el: HTMLElement | null, lift: number) {
  if (!el || prefersReducedMotion() || typeof el.animate !== 'function') return;
  el.animate([{ opacity: 0, transform: `translateY(${lift}px)` }, { opacity: 1, transform: 'translateY(0)' }], { duration: 160, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
}

/** The next step in that direction that was not skipped, or null when there is none. */
function nextIndex(from: number, dir: 1 | -1, total: number, skipped: readonly number[]): number | null {
  let i = from + dir;
  while (i >= 0 && i < total && skipped.includes(i)) i += dir;
  return i >= 0 && i < total ? i : null;
}

function joinList(items: string[], lang: string): string {
  try {
    return new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).format(items);
  } catch {
    return items.join(lang === 'ar' ? '، ' : ', ');
  }
}

/**
 * The quick tour of a shared team case: first a welcome pop-up (what this page is for, in a few points), then, on "Show me on the page", small
 * cards that point at the real parts of the page (anything on the page marked `data-tour="..."`, see `tourAnchor`). A step whose part is not on
 * the page is skipped; a step that needs another tab asks the page to switch (`goTab`) and waits a moment for the part to appear.
 * The page does not wire anything but the props: it keeps the `open` flag (see `useTeamTour`).
 */
export function TeamTour({ role, open, onClose, viewerName, leadName, myStages, goTab, charts = false }: TeamTourProps) {
  const { t, i18n } = useTranslation();
  const [phase, setPhase] = useState<'welcome' | 'tour'>('welcome');
  // What had focus when the tour opened (the "How this page works" button, say): it gets focus back when the pointing ends.
  const opener = useRef<HTMLElement | null>(null);
  if (open && !opener.current && typeof document !== 'undefined') {
    const a = document.activeElement;
    if (a instanceof HTMLElement && a !== document.body) opener.current = a;
  }
  useEffect(() => {
    if (!open) opener.current = null;
  }, [open]);

  const end = useCallback(
    (reason: TourCloseReason, fromPointing: boolean) => {
      const back = opener.current;
      opener.current = null;
      setPhase('welcome');
      onClose(reason);
      if (fromPointing && back) window.setTimeout(() => back.isConnected && back.focus({ preventScroll: true }), 0);
    },
    [onClose],
  );

  const isLead = role === 'lead';
  const params = { name: viewerName, lead: leadName, stages: joinList(myStages, i18n.language) };

  return (
    <>
      <Dialog
        open={open && phase === 'welcome'}
        onOpenChange={(o) => !o && end('skip', false)}
        title={isLead ? t('teamTour.welcome.titleLead') : t('teamTour.welcome.titleColleague', params)}
        description={isLead ? t('teamTour.welcome.introLead') : t('teamTour.welcome.introColleague', params)}
        size="md"
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => end('skip', false)} data-tour-skip>
              {t('teamTour.welcome.skip')}
            </Button>
            <Button variant="primary" size="lg" onClick={() => setPhase('tour')} data-tour-show>
              {t('teamTour.welcome.show')}
            </Button>
          </>
        }
      >
        <div className="pt-1" data-tour-welcome={role}>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-1 text-[12px] font-semibold text-accent-text">
            <Clock aria-hidden className="size-3.5" />
            {t('teamTour.badge')}
          </span>
          <ul aria-label={t('teamTour.welcome.pointsLabel')} className="mt-4 flex flex-col gap-3.5">
            {WELCOME_POINTS[role].map(({ id, icon: Icon }) => (
              <li key={id} className="flex items-start gap-3" data-tour-point={id}>
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
                  <Icon className="size-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-ink">{t(`teamTour.point.${id}.title`, params)}</p>
                  <p className="mt-0.5 text-[14px] leading-relaxed text-ink-3">
                    {id === 'stage' && myStages.length === 0 ? t('teamTour.point.stage.bodyNone', params) : t(`teamTour.point.${id}.body`, params)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-5 text-[13px] leading-relaxed text-ink-3">{t('teamTour.welcome.reopen')}</p>
        </div>
      </Dialog>
      {open && phase === 'tour' && <CoachMarks role={role} charts={charts} leadName={leadName} goTab={goTab} onEnd={(reason) => end(reason, true)} />}
    </>
  );
}

/* ---------------- Pointing at the page ---------------- */

function CoachMarks({ role, charts, leadName, goTab, onEnd }: { role: TourRole; charts: boolean; leadName: string; goTab: (tab: TourTab) => void; onEnd: (reason: TourCloseReason) => void }) {
  const { t, i18n } = useTranslation();
  const rtl = i18n.dir() === 'rtl';
  const steps = useMemo(() => tourStepsFor(role, { charts }), [role, charts]);
  const ids = { title: useId(), body: useId() };

  // Where the tour is going (`pending`) and what it shows now (`shown`: the step and the real element it points at).
  const [pending, setPending] = useState<{ index: number; dir: 1 | -1 }>({ index: 0, dir: 1 });
  const [shown, setShown] = useState<{ index: number; el: HTMLElement } | null>(null);
  const [skipped, setSkipped] = useState<number[]>([]);
  const skippedRef = useRef<number[]>([]);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const goTabRef = useRef(goTab);
  goTabRef.current = goTab;
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  const [box, setBox] = useState<Box | null>(null);
  const [view, setView] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const docked = view.width < PHONE_MAX;
  const [cardSize, setCardSize] = useState({ width: CARD_WIDTH, height: 190 });
  const cardRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const elRef = useRef<HTMLElement | null>(null);

  // The layer lives straight under <body>, and everything else on the page is inert while it is there: no clicks, no Tab into the page behind.
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.setAttribute('data-team-tour', '');
    return el;
  });
  useLayoutEffect(() => {
    document.body.appendChild(host);
    const changed: Element[] = [];
    for (const child of Array.from(document.body.children)) {
      if (child === host || child.hasAttribute('inert')) continue;
      child.setAttribute('inert', '');
      changed.push(child);
    }
    return () => {
      for (const child of changed) child.removeAttribute('inert');
      host.remove();
    };
  }, [host]);

  // Find the element of the step we are going to (asking the page for its tab first), or skip the step when it never shows up.
  useEffect(() => {
    const step = steps[pending.index];
    if (!step) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    if (step.tab) goTabRef.current(step.tab);
    const attempt = () => {
      if (cancelled) return;
      const el = findAnchor(step.anchor);
      if (el) {
        setShown({ index: pending.index, el });
        return;
      }
      if (Date.now() - started < ANCHOR_WAIT_MS) {
        timer = setTimeout(attempt, POLL_MS);
        return;
      }
      const list = [...skippedRef.current, pending.index];
      skippedRef.current = list;
      setSkipped(list);
      const next = nextIndex(pending.index, pending.dir, steps.length, list);
      if (next !== null) setPending({ index: next, dir: pending.dir });
      else if (pending.dir === 1) onEndRef.current('done');
      else if (shownRef.current) setPending({ index: shownRef.current.index, dir: 1 });
    };
    attempt();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [pending, steps]);

  // Keep the cut-out and the card on the element: after any scroll, resize or change of the page under it.
  const measure = useCallback(() => {
    const s = shownRef.current;
    if (!s) return;
    let el = elRef.current;
    if (!el || !el.isConnected) {
      el = findAnchor(steps[s.index]!.anchor);
      elRef.current = el;
    }
    if (el) {
      const b = boxOf(el);
      setBox((prev) => (sameBox(prev, b) ? prev : b));
    }
    setView((prev) => (prev.width === window.innerWidth && prev.height === window.innerHeight ? prev : { width: window.innerWidth, height: window.innerHeight }));
  }, [steps]);

  useEffect(() => {
    if (!shown) return;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(shown.el);
    const slow = window.setInterval(schedule, 500);
    return () => {
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      observer?.disconnect();
      window.clearInterval(slow);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [shown, measure]);

  // A new step: bring the element into view (the user asked for the tour, so moving the page is fine), measure, move focus to the card, fade it in.
  useLayoutEffect(() => {
    if (!shown) return;
    const el = shown.el;
    elRef.current = el;
    const phone = window.innerWidth < PHONE_MAX;
    // On a phone the card is docked at the bottom: keep the element above it.
    const before = { top: el.style.scrollMarginTop, bottom: el.style.scrollMarginBottom };
    if (phone) {
      el.style.scrollMarginTop = '16px';
      el.style.scrollMarginBottom = `${(cardRef.current?.offsetHeight ?? 220) + 20}px`;
    }
    el.scrollIntoView?.({ block: phone ? 'nearest' : 'center', inline: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    el.style.scrollMarginTop = before.top;
    el.style.scrollMarginBottom = before.bottom;
    setBox(boxOf(el));
    setView({ width: window.innerWidth, height: window.innerHeight });
  }, [shown]);
  useEffect(() => {
    if (!shown) return;
    cardRef.current?.focus({ preventScroll: true });
    fadeIn(cardRef.current, 6);
  }, [shown?.index]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    fadeIn(layerRef.current, 0);
  }, []);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const next = { width: card.offsetWidth, height: card.offsetHeight };
    setCardSize((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
  }, [shown, docked, view.width, i18n.language]);

  const go = (dir: 1 | -1) => {
    const s = shownRef.current;
    if (!s || pending.index !== s.index) return;
    const next = nextIndex(s.index, dir, steps.length, skippedRef.current);
    if (next === null) {
      if (dir === 1) onEndRef.current('done');
      return;
    }
    setPending({ index: next, dir });
  };
  const goRef = useRef(go);
  goRef.current = go;

  // Keys: Escape ends the tour, the arrows go back and forth (mirrored in Arabic), Tab stays on the card.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onEndRef.current('skip');
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        goRef.current((e.key === 'ArrowRight') !== rtl ? 1 : -1);
      } else if (e.key === 'Tab') {
        const card = cardRef.current;
        const items = card ? Array.from(card.querySelectorAll<HTMLElement>('button:not(:disabled)')) : [];
        if (!card || items.length === 0) {
          e.preventDefault();
          card?.focus();
          return;
        }
        const first = items[0]!;
        const last = items[items.length - 1]!;
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === card || !card.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !card.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [rtl]);

  const step = shown ? steps[shown.index] : undefined;
  const visible = steps.map((_, i) => i).filter((i) => !skipped.includes(i));
  const n = shown ? visible.indexOf(shown.index) + 1 : 0;
  const hasNext = shown ? nextIndex(shown.index, 1, steps.length, skipped) !== null : false;
  const hasPrev = shown ? nextIndex(shown.index, -1, steps.length, skipped) !== null : false;
  const busy = !shown || pending.index !== shown.index;
  const pos = useMemo(() => (box && !docked ? placeCard(box, cardSize, view, rtl) : null), [box, docked, cardSize, view, rtl]);

  const text = step ? { title: t(`teamTour.step.${step.id}.title`, { lead: leadName }), body: t(`teamTour.step.${step.id}.body`, { lead: leadName }) } : null;
  const swallow = (e: { preventDefault(): void; stopPropagation(): void }) => {
    e.preventDefault();
    e.stopPropagation();
  };

  return createPortal(
    <div ref={layerRef} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {/* Catches every click and tap, so nothing behind the tour (not even the element it points at) can be pressed. */}
      <div aria-hidden className="pointer-events-auto fixed inset-0 z-[var(--z-modal)]" onClick={swallow} onPointerDown={swallow} data-tour-backdrop />
      {box ? (
        <div
          aria-hidden
          className="pointer-events-none fixed z-[var(--z-modal)] rounded-xl"
          style={{ left: box.left - PAD, top: box.top - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2, boxShadow: SPOT_SHADOW }}
          data-tour-spot
        />
      ) : (
        <div aria-hidden className="pointer-events-none fixed inset-0 z-[var(--z-modal)]" style={{ backgroundColor: DIM }} />
      )}
      <div role="status" aria-live="polite" className="sr-only" data-tour-live>
        {text && step ? t('teamTour.nav.announce', { n, total: visible.length, title: text.title, body: text.body }) : ''}
      </div>
      {text && step && (
        <div
          ref={cardRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={ids.title}
          aria-describedby={ids.body}
          aria-busy={busy}
          tabIndex={-1}
          className={cx('pointer-events-auto fixed z-[var(--z-modal)] flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-lg outline-none', docked && 'inset-x-3')}
          style={
            docked
              ? { bottom: 'max(12px, env(safe-area-inset-bottom))' }
              : { left: pos?.left ?? EDGE_FALLBACK, top: pos?.top ?? EDGE_FALLBACK, width: CARD_WIDTH, maxWidth: 'calc(100vw - 24px)' }
          }
          data-tour-card={step.id}
          data-tour-placement={docked ? 'docked' : (pos?.placement ?? 'none')}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold tabular-nums text-accent-text" data-tour-count>
              {t('teamTour.nav.count', { n, total: visible.length })}
            </span>
            <IconButton label={t('teamTour.nav.close')} size="sm" className="-me-2 -mt-1" onClick={() => onEnd('skip')}>
              <X className="size-[18px]" aria-hidden />
            </IconButton>
          </div>
          <div className="min-w-0">
            <h2 id={ids.title} className="text-[16px] font-bold tracking-[-0.01em] text-ink">
              {text.title}
            </h2>
            <p id={ids.body} className="mt-1 text-[14px] leading-relaxed text-ink-3">
              {text.body}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Button variant="ghost" onClick={() => go(-1)} disabled={!hasPrev || busy} icon={<ChevronLeft aria-hidden className="size-4 rtl:rotate-180" />} data-tour-back>
              {t('teamTour.nav.back')}
            </Button>
            <Button
              variant="primary"
              onClick={() => go(1)}
              disabled={busy}
              icon={hasNext ? undefined : <Check aria-hidden className="size-4" />}
              data-tour-next
            >
              {hasNext ? t('teamTour.nav.next') : t('teamTour.nav.done')}
              {hasNext && <ChevronRight aria-hidden className="size-4 rtl:rotate-180" />}
            </Button>
          </div>
        </div>
      )}
    </div>,
    host,
  );
}

const EDGE_FALLBACK = 12;

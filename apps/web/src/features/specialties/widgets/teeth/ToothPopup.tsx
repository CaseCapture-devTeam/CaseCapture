/**
 * The pop-up of a tooth chart (the findings chart and the planning chart share it): it opens at once when a tooth is tapped and holds
 * everything about the selected teeth (see ChartPanel.tsx), so the page never has to move to show it.
 *
 * - Wherever the page has its two columns (map | controls, 1024 px and wider): a NON-modal popover on the END side of the map, over the column
 *   of controls, so it never hides the mouth. Taps on other teeth do not close it, they switch it to that tooth. Escape or Done close it and
 *   the keyboard goes back to the tooth.
 * - Phones and tablets (one column): a bottom sheet (the app's Dialog, full width on a phone, centred and 640 px wide at most on a tablet) that
 *   scrolls inside itself. The sheet is roomy and cannot be squeezed into a corner of the page.
 * - "Add more teeth": the next taps on the map add or take out teeth until Done. The popover stays open with a hint line; the sheet folds
 *   into a slim bar at the bottom of the screen meanwhile.
 * Choosing an option keeps the pop-up open (a second option may go on the same teeth); the map behind it updates at once.
 */
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import * as Popover from '@radix-ui/react-popover';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { Button, IconButton, cx } from '@/ui/primitives';
import { readDiagnoseProto, readProtoCalm } from '@/app/diagnoseProto';
import { Dialog } from '@/ui/overlays';
import { pointSheetIsOpen } from '@/features/cases/editor/pointSheetFlag';
import { ChartPanel, usePanelHeading, type ChartPanelProps } from './ChartPanel';
import { toothText, type NumberingSystem } from './numbering';
import { groupInRows, type QuickScope } from './toothGroups';
import { neighbourInRow } from './useToothSelection';

export interface ToothPopupProps {
  /** What is inside: the story, the choices, the note and the clear button (the chart fills them in). */
  panel: Omit<ChartPanelProps, 'labelledBy'>;
  system: NumberingSystem;
  /** The quick-select button that matches the selection exactly (kept for the callers; the heading works the group out from `rows`: Full mouth, an arch or a quarter). */
  scope: QuickScope | null;
  /** The rows of the map in viewer order: the arrows walk along the row of the tooth. */
  rows: readonly (readonly string[])[];
  open: boolean;
  /** "Add more teeth" is on. */
  adding: boolean;
  /** The pop-up was opened with the keyboard: the focus then moves into it. */
  keyboard: boolean;
  /** One column page (phone or tablet): the pop-up is a bottom sheet. */
  sheet: boolean;
  /** The map's box: the popover sits next to it, and taps inside it do not close the popover. */
  anchor: RefObject<HTMLElement | null>;
  /** Done, Escape, or a tap outside: closes the pop-up; the teeth stay selected. */
  onClose: () => void;
  onGo: (fdi: string) => void;
  onAddMore: () => void;
  onDoneAdding: () => void;
  /** The pop-up closed: put the keyboard back on the tooth that opened it (without scrolling the page). */
  returnFocus: () => void;
  /** The teeth are given (Plan → "Choose another treatment": the problem's teeth): no arrows to other teeth and no "Add teeth". */
  fixedTeeth?: boolean;
}

/**
 * Whether the pop-up has something that takes Escape before the pop-up does: the option picker on a deeper level (it goes back one level), or the field a reason is being typed in
 * (it stops the typing).
 */
const pickerIsDeep = (inside: HTMLElement | null): boolean => {
  const at = document.activeElement;
  if (inside && at instanceof HTMLElement && at.matches('[data-reason-input]') && inside.contains(at)) return true;
  return !!inside && (!at || at === document.body || inside.contains(at)) && !!inside.querySelector('[data-picker-depth]:not([data-picker-depth="0"])');
};

/** Teeth named in the slim bar before "+n". */
const LIST_MAX = 4;

export function ToothPopup({ panel, system, rows, open, adding, keyboard, sheet, anchor, onClose, onGo, onAddMore, onDoneAdding, returnFocus, fixedTeeth = false }: ToothPopupProps) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const sheetBody = useRef<HTMLDivElement>(null);
  const closedByOutside = useRef(false);
  const rtl = i18n.dir() === 'rtl';
  const { teeth } = panel;
  const one = teeth.length === 1 ? teeth[0]! : null;
  const title = usePanelHeading(teeth, groupInRows(rows, new Set(teeth)), system, panel.lang);

  const sheetOpen = sheet && open && !adding;
  // The sheet went away (Done, Escape, or folded into the bar): the keyboard goes back to the map.
  const sheetWas = useRef(false);
  useEffect(() => {
    if (sheetWas.current && !sheetOpen) returnFocus();
    sheetWas.current = sheetOpen;
  }, [sheetOpen, returnFocus]);

  // The arrows: the neighbour along the arch, wrapping round within the row (the map is never mirrored, so left is left in Arabic too).
  const nav: ReactNode = one && !fixedTeeth && (
    <div dir="ltr" className="flex shrink-0 items-center" role="group" aria-label={t('widgets.teeth.popup.walk')} data-tooth-walk>
      {([-1, 1] as const).map((step) => {
        const to = neighbourInRow(rows, one, step);
        return (
          <IconButton
            key={step}
            label={t(step < 0 ? 'widgets.teeth.popup.prev' : 'widgets.teeth.popup.next', { n: toothText(to, system) })}
            data-walk={step < 0 ? 'prev' : 'next'}
            className="!size-11"
            onClick={() => onGo(to)}
          >
            {step < 0 ? <ChevronLeft className="size-5" aria-hidden /> : <ChevronRight className="size-5" aria-hidden />}
          </IconButton>
        );
      })}
    </div>
  );

  const body = <ChartPanel {...panel} system={system} labelledBy={headingId} />;
  // New design: ONE small chip right after the tooth name adds teeth to this pop-up (the next taps on the chart add or take out teeth until Done).
  // It sits on the title's own line, so it costs no height; where the line is short (a phone, beside the arrows) it says "+ Tooth", else "+ Add teeth".
  const addChip: ReactNode = readDiagnoseProto() && !panel.host && !adding && !fixedTeeth && (
    <button
      type="button"
      onClick={onAddMore}
      data-add-more
      aria-label={t('widgets.teeth.popup.addMore')}
      className="relative -my-0.5 ms-1 inline-flex h-6 items-center gap-0.5 whitespace-nowrap rounded-full bg-accent-soft pe-2 ps-1.5 align-middle text-[12px] font-semibold leading-none rtl:text-[13px] tracking-normal text-accent-text outline-none transition-colors after:absolute after:-inset-x-1 after:-inset-y-2.5 hover:bg-accent hover:text-on-accent focus-visible:ring-[3px] focus-visible:ring-accent/50"
    >
      <Plus className="size-3" strokeWidth={2.5} aria-hidden />
      <span className="@[232px]:hidden">{t('widgets.teeth.popup.addTiny')}</span>
      <span className="hidden @[232px]:inline">{t('widgets.teeth.popup.addShort')}</span>
    </button>
  );
  // A host (the team page) can add one quiet line above the buttons; it never depends on what is tapped, so nothing moves.
  const footnote = panel.host?.footnote;
  const next = panel.nextProblem;
  const footer = (
    <>
      {footnote && (
        <p className="basis-full text-start text-[12.5px] leading-snug text-ink-3" data-popup-footnote>
          {footnote}
        </p>
      )}
      {/* PROTOTYPE (branch proto/diagnose-simple): the findings pop-up has one button, Done (tap another tooth on the chart, or use the arrows, to go on) */}
      {!(readDiagnoseProto() && !panel.host) && !fixedTeeth && (
        <Button variant="secondary" icon={<Plus className="size-4" aria-hidden />} onClick={onAddMore} data-add-more className="pointer-coarse:min-h-11">
          {t('widgets.teeth.popup.addMore')}
        </Button>
      )}
      {/* the planning chart's "Next problem". On a phone it has a row of its own that is there whether or not there is a next problem, so the footer never changes height under a finger. */}
      {panel.nextProblem !== undefined || panel.decide ? (
        <div className={cx('max-sm:min-h-11 sm:contents', readDiagnoseProto() && !panel.host ? 'max-sm:min-w-0 max-sm:flex-1' : 'max-sm:basis-full')} data-next-slot>
          {next && (
            <Button
              variant="secondary"
              icon={<ChevronRight className="size-4 rtl:rotate-180" aria-hidden />}
              data-next-problem
              onClick={(e) => {
                next.onGo(e.detail === 0);
                if (e.detail === 0) heading.current?.focus({ preventScroll: true });
              }}
              className="max-w-full pointer-coarse:min-h-11 max-sm:w-full sm:max-w-[16rem]"
            >
              <span className="min-w-0 truncate">{next.label}</span>
            </Button>
          )}
        </div>
      ) : null}
      <Button variant="primary" onClick={onClose} data-popup-done>
        {t('common.done')}
      </Button>
    </>
  );

  // ---- phone and tablet: the bottom sheet, and the slim bar while adding
  if (sheet) {
    const named = teeth.slice(0, LIST_MAX).map((f) => toothText(f, system)).join(', ') + (teeth.length > LIST_MAX ? ` +${teeth.length - LIST_MAX}` : '');
    // A chart inside a dialog (Plan -> "Choose another treatment"): the bar goes INSIDE that dialog, over its footer. On the page behind the dialog it would
    // be dimmed and could not be pressed, so "Done" would never be reachable.
    const barHost = anchor.current?.closest<HTMLElement>('[role="dialog"]') ?? null;
    return (
      <>
        <Dialog
          open={sheetOpen}
          onOpenChange={(o) => !o && onClose()}
          title={
            addChip ? (
              <span className="block @container">
                <span id={headingId}>{title}</span>
                {addChip}
              </span>
            ) : (
              <span id={headingId}>{title}</span>
            )
          }
          description={<span className="sr-only">{t('widgets.teeth.popup.describe')}</span>}
          size="sm"
          sheet
          maxHeight="max-h-[75dvh]"
          // with the chip on the title line, the arrows give it the 12 px of their own inner margin (a phone 360 px wide still fits "Upper right 5 + Tooth")
          actions={nav && addChip ? <div className="-ms-3">{nav}</div> : nav}
          footer={footer}
          onEscapeKeyDown={(e) => {
            if (pickerIsDeep(sheetBody.current)) e.preventDefault();
          }}
        >
          <div ref={sheetBody} data-tooth-sheet>
            {body}
          </div>
        </Dialog>
        {open &&
          adding &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="region"
              aria-label={t('widgets.teeth.popup.barLabel')}
              data-add-bar
              data-in-dialog={barHost ? true : undefined}
              className={cx(
                barHost ? 'absolute rounded-b-[inherit]' : 'fixed',
                'safe-bottom inset-x-0 bottom-0 z-[var(--z-popover)] flex items-center gap-3 border-t border-line bg-surface px-4 py-2 shadow-lg',
              )}
            >
              <p className="min-w-0 flex-1 text-[14px] text-ink-2">
                <bdi dir="ltr" className="font-bold tabular-nums text-ink">
                  {named}
                </bdi>{' '}
                · {t('widgets.teeth.popup.tapMore')}
              </p>
              <Button variant="primary" size="lg" onClick={onDoneAdding} data-add-done>
                {t('common.done')}
              </Button>
            </div>,
            barHost ?? document.body,
          )}
      </>
    );
  }

  // ---- two columns: the popover
  // A chart inside a dialog (Plan → "Choose another treatment"): the popover goes to the page's top layer, so it must sit ABOVE that dialog and its dark
  // overlay, or its choices are hidden behind them.
  const inDialog = !!anchor.current?.closest('[role="dialog"]');
  return (
    <Popover.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Popover.Anchor virtualRef={anchor as unknown as RefObject<{ getBoundingClientRect(): DOMRect }>} />
      <Popover.Portal>
        <Popover.Content
          ref={content}
          side={rtl ? 'left' : 'right'}
          align="start"
          sideOffset={12}
          collisionPadding={12}
          aria-labelledby={headingId}
          dir={rtl ? 'rtl' : 'ltr'}
          data-tooth-popup
          onOpenAutoFocus={(e) => {
            // A tap keeps the focus on the tooth (nothing scrolls); the keyboard moves in, to the heading.
            e.preventDefault();
            closedByOutside.current = false;
            if (keyboard) heading.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (!closedByOutside.current) returnFocus();
          }}
          onInteractOutside={(e) => {
            // Taps on the map switch the pop-up to that tooth; only something else closes it.
            const target = e.target instanceof Node ? e.target : null;
            // The "Add a photo to…" sheet of a finding opens from inside the pop-up: a tap on it is outside the popover, but is not leaving it.
            if (pointSheetIsOpen()) e.preventDefault();
            else if (target && anchor.current?.contains(target)) e.preventDefault();
            else closedByOutside.current = true;
          }}
          onEscapeKeyDown={(e) => {
            if (pickerIsDeep(content.current)) e.preventDefault();
          }}
          className={cx(
            inDialog ? 'z-[calc(var(--z-modal)+1)]' : 'z-[var(--z-popover)]',
            'flex max-h-[var(--radix-popover-content-available-height)] w-[min(92vw,400px)] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-lg outline-none',
          )}
          data-in-dialog={inDialog || undefined}
        >
          <div className="flex items-start gap-2 px-4 pb-1 pt-2">
            <div className="min-w-0 flex-1 py-2.5 text-[14.5px] leading-snug @container">
              <h2 id={headingId} ref={heading} tabIndex={-1} aria-live="polite" className="inline text-[14.5px] font-bold leading-snug text-ink outline-none">
                {title}
              </h2>
              {addChip}
            </div>
            {nav}
          </div>
          {adding && (
            <div className="mx-4 mb-2 flex items-center justify-between gap-3 rounded-lg bg-accent-soft py-1 pe-1 ps-3 text-[13px] font-semibold text-accent-text" data-add-hint>
              <span>{t('widgets.teeth.popup.tapMoreHint')}</span>
              <Button variant="primary" size="sm" onClick={onDoneAdding} data-add-done>
                {t('common.done')}
              </Button>
            </div>
          )}
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3" data-tooth-popup-body>
            {body}
          </div>
          {!adding && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * The same pop-up for a PROBLEM that is not on a tooth (Plan > Other problems > Choose a treatment): a bottom sheet on a phone, a dialog from the tablet width, with the very same
 * choices inside (`OptionPicker` in problem mode). It has no tooth to walk along and no teeth to add, so its header is the problem (its name, and below it the line that says where it
 * comes from) and its footer is Done. Escape goes back one level of the picker before it closes the pop-up. `compact`: the shorter body of the "Which teeth?" question, so the sheet fits a phone without scrolling the question away.
 */
export function ProblemPopup({ title, description, body, onClose, compact, onEscape }: { title: ReactNode; description: ReactNode; body: ReactNode; onClose: () => void; compact?: boolean; onEscape?: () => void }) {
  const { t } = useTranslation();
  const inside = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && onEscape) {
          onEscape();
          return;
        }
        if (!o) onClose();
      }}
      title={title}
      description={description}
      size="sm"
      footer={
        <Button variant="primary" onClick={onClose} data-popup-done data-other-done className="min-h-11">
          {t('common.done')}
        </Button>
      }
      onEscapeKeyDown={(e) => {
        if (pickerIsDeep(inside.current)) {
          e.preventDefault();
          return;
        }
        if (onEscape) {
          e.preventDefault();
          onEscape();
        }
      }}
    >
      <div ref={inside} data-problem-popup data-other-dialog className={cx('flex flex-col gap-3 pt-1', readProtoCalm() && !compact ? 'min-h-[min(60dvh,30rem)]' : compact ? 'h-[min(60dvh,38rem)]' : 'h-[min(76dvh,42rem)]')}>
        {body}
      </div>
    </Dialog>
  );
}

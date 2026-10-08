/**
 * The note of the "Other" option. It belongs to the held "Other" chip, so the picker draws it right after that chip (full width, wherever the
 * chip is: "On this tooth", a block of the first screen where the chip was tapped and stays, or the Other group of Browse).
 *
 * - `focusAndReveal`: after the dentist CHOSE Other, the keyboard goes into the field (it follows their own tap) and the field is brought into
 *   view inside the scrolling body of the pop-up (`scrollIntoView` on the field only, never a page scroll). With the on-screen keyboard open the
 *   visible area shrinks a moment later: the field is brought into view again once it settles, and kept in view while it has the focus.
 * - The text is typed into a local copy: the chart's data trims a note when it is read, which would swallow a space typed at the end of a word.
 */
import { useId, useRef, useState, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/ui/primitives';
import { isObscured } from '@/app/keyboardSafe';

export interface PickerNote {
  /** The note the selected teeth hold (empty when they hold different notes: `mixed`). */
  value: string;
  max: number;
  mixed?: boolean;
  /** Visible label ("Note") and the example inside the empty field, in the chart's words. */
  label: string;
  placeholder: string;
  /** The text the dentist typed; the chart writes it onto every selected tooth that holds "other". */
  onChange: (text: string) => void;
}

const SETTLE_MS = 160;

/** Focus the field without scrolling the page, show it inside its scrolling parent, and keep it visible while the keyboard opens. Returns a stop function. */
export function focusAndReveal(el: HTMLElement): () => void {
  el.focus({ preventScroll: true });
  const show = (block: ScrollLogicalPosition) => {
    try {
      el.scrollIntoView({ block });
    } catch {
      /* no layout (a test) */
    }
  };
  show('nearest');
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!vv) return () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (document.activeElement !== el || !el.isConnected) return;
      show(isObscured(el.getBoundingClientRect(), vv) ? 'center' : 'nearest');
    }, SETTLE_MS);
  };
  const stop = () => {
    clearTimeout(timer);
    vv.removeEventListener('resize', settle);
    el.removeEventListener('blur', stop);
  };
  vv.addEventListener('resize', settle);
  el.addEventListener('blur', stop);
  settle();
  return stop;
}

export function NoteField({ note, inputRef }: { note: PickerNote; inputRef?: Ref<HTMLInputElement> }) {
  const { t } = useTranslation();
  const id = useId();
  const { value, max, mixed } = note;
  const [text, setText] = useState(value);
  const seen = useRef(value);
  // A change that did not come from typing (undo, another tooth) replaces the text; the chart echoing the typed text back (trimmed) does not.
  if (value !== seen.current) {
    seen.current = value;
    if (value !== text.trim()) setText(value);
  }
  return (
    <div className="col-span-full flex flex-col gap-1" data-note-field="">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-[13px] font-semibold text-ink-2">
          {note.label}
        </label>
        <span aria-hidden className="text-[11.5px] font-medium tabular-nums text-ink-3">
          <bdi dir="ltr">{text.length}/{max}</bdi>
        </span>
      </div>
      <Input
        id={id}
        ref={inputRef}
        data-tooth-note=""
        value={text}
        maxLength={max}
        placeholder={note.placeholder}
        autoComplete="off"
        enterKeyHint="done"
        aria-describedby={`${id}-d`}
        onChange={(e) => {
          setText(e.target.value);
          note.onChange(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <p id={`${id}-d`} className={mixed ? 'text-[12px] leading-snug text-ink-3' : 'sr-only'}>
        {mixed ? t('toothOptions.noteMixed') : t('toothOptions.noteLimit', { max })}
      </p>
    </div>
  );
}

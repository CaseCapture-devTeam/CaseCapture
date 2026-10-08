import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Send } from 'lucide-react';
import { Avatar, DaySeparator } from '@/features/support/parts';
import { localDayKey } from '@/features/support/logic';
import { Button, Textarea, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { COMMENT_MAX, type CommentView, type TeamMember } from './journal';
import { insertMention, mentionCandidates, mentionQueryAt, mentionToken, mentionsStillIn, splitMentions } from './mentions';
import { drName } from './names';

const timeOf = (at: number, lang: string) => new Date(at).toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' });

/** A comment's words, with every "@Name" of a member of the case shown as a soft accent chip (nothing else is ever turned into a chip). */
export function CommentText({ text, members }: { text: string; members: readonly Pick<TeamMember, 'userId' | 'name'>[] }) {
  const parts = useMemo(() => splitMentions(text, members), [text, members]);
  return (
    <>
      {parts.map((p, i) =>
        p.userId ? (
          <span key={i} data-mention={p.userId} className="rounded-md bg-accent/15 px-1 font-semibold text-accent-text">
            {p.text}
          </span>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        ),
      )}
    </>
  );
}

/** The thread of one stage, oldest first, grouped by day (the day separators and avatars are the support chat's own). */
function Thread({ comments, viewerId, members }: { comments: readonly CommentView[]; viewerId: string; members: readonly TeamMember[] }) {
  const { t, i18n } = useTranslation();
  const days = useMemo(() => {
    const out: { key: string; items: CommentView[] }[] = [];
    for (const c of comments) {
      const key = localDayKey(new Date(c.at).toISOString());
      const last = out[out.length - 1];
      if (last && last.key === key) last.items.push(c);
      else out.push({ key, items: [c] });
    }
    return out;
  }, [comments]);
  if (!comments.length) return <p className="py-8 text-center text-[14px] text-ink-3">{t('team.comments.empty')}</p>;
  return (
    <div className="flex flex-col" data-thread>
      {days.map((d) => (
        <section key={d.key} aria-label={d.key}>
          <DaySeparator dayKey={d.key} />
          <ul className="flex flex-col gap-3">
            {d.items.map((c) => {
              const mine = c.by.userId === viewerId;
              return (
                <li key={c.id} className={cx('flex items-end gap-2', mine && 'flex-row-reverse')}>
                  <Avatar kind="person" name={c.by.name} />
                  <div className={cx('flex min-w-0 max-w-[82%] flex-col gap-1', mine ? 'items-end' : 'items-start')}>
                    <span className="text-[12px] text-ink-3">
                      <span className="font-semibold text-ink-2">{mine ? t('team.comments.you') : c.by.name}</span> · {timeOf(c.at, i18n.language)}
                    </span>
                    <p
                      dir="auto"
                      className={cx('whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-[14.5px] leading-relaxed text-ink', mine ? 'rounded-ee-md border border-accent/25 bg-accent-soft' : 'rounded-es-md bg-surface-2')}
                    >
                      <CommentText text={c.text} members={members} />
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * A stage's comments: the thread and, for the lead and the contributors, a box to write in (at most 500 characters). With `members` given, typing "@" (at the
 * start or after a space) opens a small picker of the colleagues on the case (the lead included, the writer left out): arrow keys, Enter or Tab, Escape, or a tap.
 * The chosen name ("@Dr Sara Adel ") goes into the text; `onSend` hands over the ids of the colleagues whose "@Name" is still in the text when the comment is sent.
 */
export function CommentsSheet({
  open,
  onOpenChange,
  stageTitle,
  comments,
  viewerId,
  canWrite,
  onSend,
  members,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  stageTitle: string;
  comments: readonly CommentView[];
  viewerId: string;
  canWrite: boolean;
  onSend: (text: string, mentions?: string[]) => Promise<boolean>;
  /** The team (`view.members`): enables the @ picker and the chips. Without it comments work exactly as before. */
  members?: readonly TeamMember[];
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<ReadonlyMap<string, string>>(new Map());
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const id = useId();
  const end = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const putCaret = useRef<number | null>(null);
  const trimmed = text.trim();
  const ok = trimmed.length > 0 && text.length <= COMMENT_MAX;
  const team = useMemo(() => members ?? [], [members]);

  // A name that was just put in is not a search any more (the caret sits right after "@Dr Sara Adel ").
  const rawQuery = members ? mentionQueryAt(text, caret) : null;
  const query = rawQuery && [...picked.values()].some((tok) => text.slice(rawQuery.start, caret).trimEnd() === tok) ? null : rawQuery;
  const list = useMemo(() => (query && dismissedAt !== query.start ? mentionCandidates(team, viewerId, query.query).slice(0, 8) : []), [query, dismissedAt, team, viewerId]);
  const showing = list.length > 0;
  const showingRef = useRef(false);
  showingRef.current = showing;
  const none = !!query && dismissedAt !== query.start && query.query.length > 0 && list.length === 0;
  const listId = `${id}-mentions`;
  const optionId = (i: number) => `${id}-mention-${i}`;
  const activeIndex = Math.min(active, Math.max(0, list.length - 1));

  // What was typed after the "@" changed: the first match is the one to take.
  const typed = query?.query ?? null;
  useEffect(() => setActive(0), [typed]);
  // The newest message is the one to see when the sheet opens or a message is added.
  useEffect(() => {
    if (open) end.current?.scrollIntoView?.({ block: 'end' });
  }, [open, comments.length]);
  // After a name is put in, the caret sits after it.
  useEffect(() => {
    if (putCaret.current === null) return;
    const at = putCaret.current;
    putCaret.current = null;
    area.current?.focus();
    area.current?.setSelectionRange(at, at);
  }, [text]);

  const send = async () => {
    if (!ok) return;
    const sent = trimmed;
    const ids = mentionsStillIn(sent, picked);
    setText('');
    setPicked(new Map());
    setCaret(0);
    // Optimistic: the box is already empty; if saving fails the words come back so nothing typed is lost.
    if (!(await onSend(sent, ids.length ? ids : undefined))) setText((cur) => cur || sent);
  };

  const choose = (m: TeamMember) => {
    if (!query) return;
    const token = mentionToken(m.name, lang);
    const r = insertMention(text, query.start, caret, token);
    putCaret.current = r.caret;
    setText(r.text);
    setCaret(r.caret);
    setPicked((cur) => new Map(cur).set(m.userId, token));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!showing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (Math.min(a, list.length - 1) + step + list.length) % list.length);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const m = list[activeIndex];
      if (m) choose(m);
    } else if (e.key === 'Escape' && query) {
      // Closes the picker first; the sheet stays open (see onEscapeKeyDown).
      e.preventDefault();
      e.stopPropagation();
      setDismissedAt(query.start);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('team.comments.title', { stage: stageTitle })}
      size="md"
      onEscapeKeyDown={(e) => {
        if (showingRef.current) e.preventDefault();
      }}
    >
      <div className="flex flex-col gap-3 pt-1">
        <Thread comments={comments} viewerId={viewerId} members={team} />
        <div ref={end} />
        {canWrite ? (
          <form
            className="flex flex-col gap-2 border-t border-line pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <label htmlFor={id} className="sr-only">
              {t('team.comments.write')}
            </label>
            <div className="relative">
              {showing && (
                <ul
                  id={listId}
                  role="listbox"
                  aria-label={t('team.net.mention.picker')}
                  data-testid="team-mention-list"
                  className="absolute inset-x-0 bottom-full z-10 mb-1 flex max-h-52 flex-col overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-lg"
                >
                  {list.map((m, i) => {
                    const on = i === activeIndex;
                    return (
                      <li
                        key={m.userId}
                        id={optionId(i)}
                        role="option"
                        aria-selected={on}
                        data-mention-option={m.userId}
                        // The textarea keeps its focus (and its caret) while a finger or the mouse picks.
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => choose(m)}
                        onMouseEnter={() => setActive(i)}
                        className={cx('flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5', on ? 'bg-surface-2' : 'hover:bg-surface-2')}
                      >
                        <Avatar kind="person" name={m.name} />
                        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">{drName(m.name, lang)}</span>
                        {m.role === 'lead' && <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11.5px] font-semibold text-accent-text">{t('team.net.mention.leadTag')}</span>}
                      </li>
                    );
                  })}
                </ul>
              )}
              <Textarea
                ref={area}
                id={id}
                value={text}
                maxLength={COMMENT_MAX}
                placeholder={t('team.comments.placeholder')}
                {...(members
                  ? {
                      role: 'combobox' as const,
                      'aria-autocomplete': 'list' as const,
                      'aria-haspopup': 'listbox' as const,
                      'aria-expanded': showing,
                      'aria-controls': showing ? listId : undefined,
                      'aria-activedescendant': showing ? optionId(activeIndex) : undefined,
                      'aria-describedby': `${id}-hint`,
                    }
                  : {})}
                onChange={(e) => {
                  setText(e.target.value);
                  setCaret(e.target.selectionStart ?? e.target.value.length);
                  setDismissedAt(null);
                }}
                onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
                onKeyDown={onKeyDown}
              />
              {members && (
                <span id={`${id}-hint`} className="sr-only">
                  {t('team.net.mention.hint')}
                </span>
              )}
              {none && (
                <p role="status" className="mt-1 text-[12.5px] text-ink-3">
                  {t('team.net.mention.none')}
                </p>
              )}
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[12.5px] text-ink-3 tnum" aria-live="polite">
                {t('team.counter', { n: text.length, max: COMMENT_MAX })}
              </span>
              <Button type="submit" variant="primary" icon={<Send className="size-4 rtl:-scale-x-100" />} disabled={!ok}>
                {t('team.comments.send')}
              </Button>
            </div>
          </form>
        ) : (
          <p className="border-t border-line pt-3 text-[13.5px] text-ink-3">{t('team.comments.readOnly')}</p>
        )}
      </div>
    </Dialog>
  );
}

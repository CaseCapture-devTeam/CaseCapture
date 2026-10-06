import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Send } from 'lucide-react';
import { Avatar, DaySeparator } from '@/features/support/parts';
import { localDayKey } from '@/features/support/logic';
import { Button, Textarea, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { COMMENT_MAX, type CommentView } from './journal';

const timeOf = (at: number, lang: string) => new Date(at).toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' });

/** The thread of one stage, oldest first, grouped by day (the day separators and avatars are the support chat's own). */
function Thread({ comments, viewerId }: { comments: readonly CommentView[]; viewerId: string }) {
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
                      {c.text}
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

/** A stage's comments: the thread and, for the lead and the contributors, a box to write in (at most 500 characters). */
export function CommentsSheet({
  open,
  onOpenChange,
  stageTitle,
  comments,
  viewerId,
  canWrite,
  onSend,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  stageTitle: string;
  comments: readonly CommentView[];
  viewerId: string;
  canWrite: boolean;
  onSend: (text: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const id = useId();
  const end = useRef<HTMLDivElement>(null);
  const trimmed = text.trim();
  const ok = trimmed.length > 0 && text.length <= COMMENT_MAX;
  // The newest message is the one to see when the sheet opens or a message is added.
  useEffect(() => {
    if (open) end.current?.scrollIntoView?.({ block: 'end' });
  }, [open, comments.length]);

  const send = async () => {
    if (!ok) return;
    const sent = trimmed;
    setText('');
    // Optimistic: the box is already empty; if saving fails the words come back so nothing typed is lost.
    if (!(await onSend(sent))) setText((cur) => cur || sent);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('team.comments.title', { stage: stageTitle })} size="md">
      <div className="flex flex-col gap-3 pt-1">
        <Thread comments={comments} viewerId={viewerId} />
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
            <Textarea id={id} value={text} maxLength={COMMENT_MAX} placeholder={t('team.comments.placeholder')} onChange={(e) => setText(e.target.value)} />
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

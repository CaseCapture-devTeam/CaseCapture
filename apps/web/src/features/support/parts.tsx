import { timeText } from '@/lib/dates';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Bot, ChevronDown, RotateCw } from 'lucide-react';
import type { QuickOption, QuickReplyId, SupportMessageDto } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { dayLabelOf, groupMessages, type Cluster } from './logic';
import { ChatImage, ContextLine, type ImageSource } from './ChatImage';

/** Message bubbles, day separators, typing dots and quick-question chips, shared by the dentist's chat and the console's inbox (which mirrors it). */

/** A message on screen: a real one, or one the dentist wrote that the server has not confirmed yet. */
export type ChatMessage = Omit<SupportMessageDto, 'id'> & { id: number | string; local?: 'sending' | 'failed'; /** A picture still being sent (a local address). */ imageUrl?: string };

export type Viewer = 'user' | 'staff';

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('');

export function Avatar({ kind, name }: { kind: 'bot' | 'person'; name?: string }) {
  return (
    <span aria-hidden className={cx('mt-auto grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold', kind === 'bot' ? 'bg-accent-soft text-accent-text' : 'bg-surface-3 text-ink-2')}>
      {kind === 'bot' ? <Bot className="size-4" /> : initials(name ?? '') || '·'}
    </span>
  );
}

export function TypingBubble({ label }: { label: string }) {
  return (
    <div className="msg-in flex items-end gap-2" role="status" aria-label={label}>
      <Avatar kind="bot" />
      <span className="inline-flex h-9 items-center gap-1 rounded-2xl rounded-es-md bg-surface-2 px-3.5" aria-hidden>
        <span className="typing-dot size-1.5 rounded-full bg-ink-3" />
        <span className="typing-dot size-1.5 rounded-full bg-ink-3" />
        <span className="typing-dot size-1.5 rounded-full bg-ink-3" />
      </span>
    </div>
  );
}

export function DaySeparator({ dayKey }: { dayKey: string }) {
  const { t, i18n } = useTranslation();
  const label = dayLabelOf(dayKey);
  const text = label.kind === 'today' ? t('support.today') : label.kind === 'yesterday' ? t('support.yesterday') : label.date.toLocaleDateString(i18n.language, { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="my-3 flex items-center gap-3" role="separator" aria-label={text}>
      <span className="h-px flex-1 bg-line" aria-hidden />
      <span className="text-[12px] font-semibold text-ink-3">{text}</span>
      <span className="h-px flex-1 bg-line" aria-hidden />
    </div>
  );
}

export function QuickChips({ options, onPick, disabled }: { options: QuickOption[]; onPick: (id: QuickReplyId) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-2 ps-9">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          disabled={disabled}
          onClick={() => onPick(o.id)}
          className="min-h-11 rounded-full border border-line bg-surface px-3.5 text-start text-[13.5px] font-semibold text-accent-text transition-[background-color,border-color] duration-150 hover:border-accent hover:bg-accent-soft disabled:pointer-events-none disabled:opacity-50"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const timeOf = (iso: string, lang: string) => timeText(iso, lang);

function Bubble({
  m,
  mine,
  images,
  showContext,
  onRetry,
  onDiscard,
}: {
  m: ChatMessage;
  mine: boolean;
  images?: ImageSource;
  showContext?: boolean;
  onRetry?: (clientId: string) => void;
  onDiscard?: (clientId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const hasImage = Boolean(m.imageUrl || m.attachment);
  return (
    <div className={cx('flex min-w-0 max-w-[82%] flex-col gap-1', mine ? 'items-end' : 'items-start')}>
      {hasImage && (
        <div className={cx(m.local === 'sending' && 'opacity-70', m.local === 'failed' && 'rounded-xl ring-2 ring-danger/50')}>
          <ChatImage attachment={m.attachment} localUrl={m.imageUrl} source={images} />
        </div>
      )}
      {m.body.trim() !== '' && (
        <p
          dir="auto"
          className={cx(
            'whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-[14.5px] leading-relaxed',
            mine ? 'rounded-ee-md border border-accent/25 bg-accent-soft text-ink' : 'rounded-es-md bg-surface-2 text-ink',
            m.local === 'sending' && 'opacity-70',
            m.local === 'failed' && '!border-danger/50 !bg-danger-soft',
          )}
        >
          {m.body}
        </p>
      )}
      {showContext && m.meta && <ContextLine meta={m.meta} />}
      {m.local === 'failed' && m.clientId ? (
        <span className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] font-medium text-danger">
          <span className="inline-flex items-center gap-1">
            <AlertCircle className="size-3.5" aria-hidden />
            {t('support.sendFailed')}
          </span>
          <button type="button" onClick={() => onRetry?.(m.clientId!)} className="inline-flex min-h-11 items-center gap-1 rounded-md px-1.5 font-semibold underline underline-offset-2">
            <RotateCw className="size-3.5" aria-hidden />
            {t('support.retry')}
          </button>
          <button type="button" onClick={() => onDiscard?.(m.clientId!)} className="min-h-11 rounded-md px-1.5 text-ink-3 underline underline-offset-2">
            {t('support.discard')}
          </button>
        </span>
      ) : (
        <span className="mt-0.5 px-1 text-xs text-ink-3 tnum">{m.local === 'sending' ? t('support.sending') : timeOf(m.createdAt, i18n.language)}</span>
      )}
    </div>
  );
}

function ClusterView({
  cluster,
  viewer,
  userName,
  images,
  onRetry,
  onDiscard,
}: {
  cluster: Cluster<ChatMessage>;
  viewer: Viewer;
  userName?: string;
  images?: ImageSource;
  onRetry?: (clientId: string) => void;
  onDiscard?: (clientId: string) => void;
}) {
  const { t } = useTranslation();
  const mine = cluster.sender === viewer;
  const name = cluster.sender === 'staff' ? (cluster.authorName ?? '') : (userName ?? '');
  const label =
    cluster.sender === 'bot'
      ? t('support.assistant')
      : cluster.sender === 'staff'
        ? // a dentist talks to CaseCapture, never to a named person; the person's name is for the staff who share the inbox
          viewer === 'staff' && cluster.authorName
          ? `${cluster.authorName} · ${t('support.team')}`
          : t('support.team')
        : viewer === 'user'
          ? t('support.you')
          : name;
  return (
    <div className={cx('flex flex-col gap-1', mine ? 'items-end' : 'items-start')}>
      <span className={cx('text-[12px] font-semibold text-ink-3', !mine && 'ps-9')}>{label}</span>
      {cluster.messages.map((m, i) => (
        <div key={m.id} className={cx('msg-in flex w-full items-end gap-2', mine && 'flex-row-reverse')}>
          {!mine && (i === cluster.messages.length - 1 ? <Avatar kind={cluster.sender === 'bot' ? 'bot' : 'person'} name={name} /> : <span className="size-7 shrink-0" aria-hidden />)}
          <Bubble m={m} mine={mine} images={images} showContext={viewer === 'staff'} onRetry={onRetry} onDiscard={onDiscard} />
        </div>
      ))}
    </div>
  );
}

/**
 * Keeps a chat scrolled to the newest message unless the reader scrolled up to read; then a "New messages" pill appears instead.
 * `changeKey` changes whenever something was added.
 */
export function useStickyScroll(changeKey: unknown): { ref: RefObject<HTMLDivElement>; newBelow: boolean; toBottom: () => void; onScroll: () => void } {
  const ref = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const first = useRef(true);
  const [newBelow, setNewBelow] = useState(false);

  const toBottom = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: first.current ? 'auto' : 'smooth' });
    stuck.current = true;
    setNewBelow(false);
  }, []);

  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (stuck.current) setNewBelow(false);
  }, []);

  useLayoutEffect(() => {
    if (stuck.current) toBottom();
    else setNewBelow(true);
    first.current = false;
  }, [changeKey, toBottom]);

  return { ref, newBelow, toBottom, onScroll };
}

/** The conversation itself: day separators, clusters, chips, typing dots, and the scroll behaviour. */
export function Conversation({
  messages,
  viewer,
  userName,
  typing,
  leading,
  quickChips,
  onQuick,
  lastBotOffer,
  images,
  onRetry,
  onDiscard,
  empty,
}: {
  messages: ChatMessage[];
  viewer: Viewer;
  userName?: string;
  typing?: boolean;
  /** Shown above everything (the assistant's greeting before anything was sent). */
  leading?: ReactNode;
  /** Chips under the newest message that offers them (dentist side only). */
  quickChips?: boolean;
  onQuick?: (id: QuickReplyId) => void;
  /** Chips for the "anything else?" row after an assistant answer. */
  lastBotOffer?: QuickOption[];
  /** Where pictures in this conversation are downloaded from. */
  images?: ImageSource;
  onRetry?: (clientId: string) => void;
  onDiscard?: (clientId: string) => void;
  empty?: ReactNode;
}) {
  const { t } = useTranslation();
  const days = useMemo(() => groupMessages(messages), [messages]);
  const last = messages[messages.length - 1];
  const changeKey = `${messages.length}:${last?.id ?? ''}:${last?.local ?? ''}:${typing ? 1 : 0}:${last?.attachment ? 1 : 0}`;
  const { ref, newBelow, toBottom, onScroll } = useStickyScroll(changeKey);

  // The newest quick_replies message keeps its chips; older ones lose them so the screen does not fill with buttons.
  const chipMessageId = useMemo(() => [...messages].reverse().find((m) => m.kind === 'quick_replies' && m.options)?.id, [messages]);
  const offerAfter = last && last.sender === 'bot' && last.botKey?.startsWith('qa:') && last.botKey !== 'qa:talk_to_human' ? last.id : undefined;

  // Keep the newest message in view when the panel's size changes (keyboard, rotation).
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={ref} onScroll={onScroll} role="log" aria-live="polite" aria-relevant="additions" aria-label={t('support.log')} className="scroll-thin absolute inset-0 flex flex-col gap-3 overflow-y-auto overscroll-contain px-3 py-3 sm:px-4">
        {leading}
        {messages.length === 0 && !leading && empty}
        {days.map((day) => (
          <div key={day.key} className="flex flex-col gap-3">
            <DaySeparator dayKey={day.key} />
            {day.clusters.map((cluster, i) => (
              <div key={`${cluster.messages[0]!.id}:${i}`} className="flex flex-col gap-2">
                <ClusterView cluster={cluster} viewer={viewer} userName={userName} images={images} onRetry={onRetry} onDiscard={onDiscard} />
                {quickChips && viewer === 'user' &&
                  cluster.messages.map((m) =>
                    m.id === chipMessageId && m.options ? <QuickChips key={`chips-${m.id}`} options={m.options} onPick={(id) => onQuick?.(id)} /> : null,
                  )}
                {quickChips && viewer === 'user' && lastBotOffer && cluster.messages.some((m) => m.id === offerAfter) && (
                  <div className="flex flex-col gap-1.5">
                    <span className="ps-9 text-[12px] font-semibold text-ink-3">{t('support.anythingElse')}</span>
                    <QuickChips options={lastBotOffer} onPick={(id) => onQuick?.(id)} />
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
        {typing && <TypingBubble label={t('support.typing')} />}
      </div>
      {newBelow && (
        <button
          type="button"
          onClick={toBottom}
          className="absolute bottom-3 start-1/2 inline-flex h-9 -translate-x-1/2 items-center gap-1.5 rounded-full bg-ink px-3.5 text-[12.5px] font-semibold text-surface shadow-md rtl:translate-x-1/2"
        >
          <ChevronDown className="size-4" aria-hidden />
          {t('support.newMessages')}
        </button>
      )}
    </div>
  );
}

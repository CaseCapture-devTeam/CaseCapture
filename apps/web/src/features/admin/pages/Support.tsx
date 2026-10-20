import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, CheckCheck, ExternalLink, Image as ImageIcon, Inbox, MessageCircleMore, Phone, RotateCcw, Search, Send, ShieldCheck, Volume2, VolumeX } from 'lucide-react';
import { SUPPORT_BODY_MAX, SUPPORT_POLL_ACTIVE_MS, SUPPORT_POLL_IDLE_AFTER_MS, SUPPORT_POLL_IDLE_MS, type AdminSupportThreadItem, type AdminSupportThreadResponse, type SupportLang, type SupportMessageDto } from '@casecapture/shared';
import { Badge, Button, Card, EmptyState, IconButton, Input, PageHeader, Segmented, cx, inputCls } from '@/ui/primitives';
import { Menu, toast } from '@/ui/overlays';
import { useMediaQuery } from '@/lib/hooks';
import { Conversation, type ChatMessage } from '@/features/support/parts';
import type { ImageSource } from '@/features/support/ChatImage';
import { canSend, mergeMessages, showCounter, visiblePending, type LocalMessage } from '@/features/support/logic';
import { adminApi } from '../api';
import { errorText } from '../errors';
import { can, useAdmin } from '../access';
import { formatShortDay, formatTime, initials, whatsappLink } from '../format';
import { CANNED_REPLIES, fillCanned, guessLang, insertCanned, isInboxFilter, mergeRefresh, filterQuery, type InboxFilter, INBOX_FILTERS } from '../supportLogic';
import { useSupportBadge } from '../supportStore';
import { useSetCrumb } from '../crumb';
import { PlanBadge } from '../ui/badges';
import { ErrorState, LoadingBlock } from '../ui/States';
import { useDebounced } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';

const LIST_POLL_MS = 10_000;

/** Runs `tick` every `ms` while the tab is visible (and once right away when it becomes visible again). */
function useVisibleInterval(tick: () => void, ms: number | (() => number)) {
  const ref = useRef(tick);
  ref.current = tick;
  useEffect(() => {
    let timer: number | undefined;
    const next = () => (typeof ms === 'function' ? ms() : ms);
    const loop = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      timer = window.setTimeout(() => {
        ref.current();
        loop();
      }, next());
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        ref.current();
        loop();
      } else window.clearTimeout(timer);
    };
    loop();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ms]);
}

/** Two panes on wide screens (list | conversation); on phones the list, then the conversation with a back button. */
export default function Support() {
  const { t } = useTranslation();
  const { id } = useParams();
  const isLg = useMediaQuery('(min-width: 1024px)');
  return (
    <div className="flex flex-col gap-4">
      {(isLg || !id) && <PageHeader title={t('console.support.title')} subtitle={t('console.support.subtitle')} />}
      <div className={cx('grid min-h-[480px] gap-4 lg:h-[calc(100dvh-11rem)] lg:grid-cols-[minmax(320px,380px)_minmax(0,1fr)]', id ? 'h-[calc(100dvh-7rem)]' : 'h-[calc(100dvh-13rem)]')}>
        {(isLg || !id) && <InboxList activeId={id} />}
        {(isLg || id) && (id ? <ThreadView key={id} id={id} /> : <Card className="hidden place-items-center lg:grid"><EmptyState icon={<MessageCircleMore className="size-6" aria-hidden />} title={t('console.support.selectTitle')} body={t('console.support.selectBody')} /></Card>)}
      </div>
    </div>
  );
}

/* ------------------------------ the list ------------------------------ */

function InboxList({ activeId }: { activeId?: string }) {
  const showBilling = can(useAdmin((s) => s.me?.permissions), 'users.billing');
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const loc = useLocation();
  const [f, patch] = useUrlState({ f: 'all', q: '' });
  const filter: InboxFilter = isInboxFilter(f.f) ? f.f : 'all';
  const [search, setSearch] = useState(f.q);
  const q = useDebounced(search.trim(), 300);
  const soundOn = useSupportBadge((s) => s.soundOn);
  const setSound = useSupportBadge((s) => s.setSound);
  const [items, setItems] = useState<AdminSupportThreadItem[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [more, setMore] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (q !== f.q) patch({ q });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const fetchFirst = useCallback(
    async (opts: { silent: boolean }) => {
      const mine = ++seq.current;
      try {
        const res = await adminApi.support.threads({ ...filterQuery(filter), q: f.q || undefined, limit: 30 });
        if (mine !== seq.current) return;
        setItems((cur) => (opts.silent && cur ? mergeRefresh(cur, res.items) : res.items));
        setNext((cur) => (opts.silent && cur !== null ? cur : res.nextCursor));
        setError(null);
      } catch (e) {
        if (mine === seq.current && !opts.silent) setError(e);
      }
    },
    [filter, f.q],
  );

  useEffect(() => {
    setItems(null);
    setError(null);
    void fetchFirst({ silent: false });
  }, [fetchFirst]);
  useVisibleInterval(() => void fetchFirst({ silent: true }), LIST_POLL_MS);

  const loadMore = async () => {
    if (!next || more) return;
    setMore(true);
    try {
      const res = await adminApi.support.threads({ ...filterQuery(filter), q: f.q || undefined, limit: 30, cursor: next });
      setItems((cur) => [...(cur ?? []), ...res.items.filter((r) => !(cur ?? []).some((x) => x.id === r.id))]);
      setNext(res.nextCursor);
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setMore(false);
    }
  };

  const when = (iso: string) => {
    const d = new Date(iso);
    return d.toDateString() === new Date().toDateString() ? formatTime(iso, lang) : formatShortDay(iso, lang);
  };

  return (
    <Card className="flex min-h-0 flex-col overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-line p-3">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
            <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('console.support.searchLabel')} placeholder={t('console.support.searchPlaceholder')} className="ps-9" />
          </div>
          <IconButton
            label={soundOn ? t('console.support.soundTurnOff') : t('console.support.soundTurnOn')}
            aria-pressed={soundOn}
            onClick={() => setSound(!soundOn)}
            className={cx('!size-11 shrink-0', soundOn && '!bg-accent-soft !text-accent-text')}
          >
            {soundOn ? <Volume2 className="size-[18px]" /> : <VolumeX className="size-[18px]" />}
          </IconButton>
        </div>
        <div className="no-scrollbar -mx-1 overflow-x-auto px-1" role="group" aria-label={t('console.support.filtersLabel')}>
          <Segmented value={filter} onChange={(v) => patch({ f: v })} size="lg" options={INBOX_FILTERS.map((k) => ({ value: k, label: t(`console.support.filters.${k}`) }))} className="flex-nowrap" />
        </div>
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto" aria-label={t('console.support.listLabel')}>
        {error && !items ? (
          <ErrorState error={error} onRetry={() => void fetchFirst({ silent: false })} className="m-3" />
        ) : items === null ? (
          <div className="p-3">
            <LoadingBlock rows={5} />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Inbox className="size-6" aria-hidden />}
            title={filter === 'all' && !f.q ? t('console.support.emptyTitle') : t('console.support.emptyFilteredTitle')}
            body={filter === 'all' && !f.q ? t('console.support.emptyBody') : t('console.support.emptyFilteredBody')}
            className="py-12"
          />
        ) : (
          <ul className="flex flex-col p-1.5">
            {items.map((it) => (
              <li key={it.id}>
                <Link
                  to={{ pathname: `/admin/support/${it.id}`, search: loc.search }}
                  aria-current={it.id === activeId ? 'page' : undefined}
                  className={cx(
                    'flex min-h-[72px] items-start gap-3 rounded-xl px-3 py-2.5 transition-colors duration-150',
                    it.id === activeId ? 'bg-accent-soft' : 'hover:bg-surface-2',
                  )}
                >
                  <span aria-hidden className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-full bg-surface-3 text-[13px] font-bold text-ink-2">
                    {initials(it.user.name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={cx('truncate text-[14.5px] text-ink', it.unread > 0 ? 'font-bold' : 'font-semibold')}>{it.user.name}</span>
                      <span className="shrink-0 text-[12px] text-ink-3 tnum">{when(it.lastMessageAt)}</span>
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      {showBilling && <PlanBadge planCode={it.user.planCode} name={it.user.planName[lang === 'ar' ? 'ar' : 'en']} />}
                      {it.needsHuman && it.status === 'open' && <Badge tone="danger">{t('console.support.needsYou')}</Badge>}
                      {it.status === 'resolved' && <Badge tone="ok">{t('console.support.resolvedTag')}</Badge>}
                    </span>
                    <span className="mt-1 flex items-center gap-2">
                      <span className={cx('min-w-0 flex-1 truncate text-[13px]', it.unread > 0 ? 'font-medium text-ink' : 'text-ink-3')}>
                        {it.lastSender === 'staff' ? t('console.support.you') : it.lastSender === 'bot' ? t('console.support.assistantPrefix') : ''}
                        {it.previewImage && (
                          <span className="inline-flex items-center gap-1 align-middle font-medium text-ink-2">
                            <ImageIcon className="size-3.5" aria-hidden />
                            {t('console.support.photo')}
                            {it.preview ? ' · ' : ''}
                          </span>
                        )}
                        <bdi>{it.preview}</bdi>
                      </span>
                      {it.unread > 0 && (
                        <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-bold leading-none text-on-accent tnum" aria-label={t('console.support.unreadCount', { count: it.unread })}>
                          {it.unread > 99 ? '99+' : it.unread}
                        </span>
                      )}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
            {next && (
              <li className="p-2">
                <Button variant="secondary" className="w-full" loading={more} onClick={() => void loadMore()}>
                  {t('console.support.loadMore')}
                </Button>
              </li>
            )}
          </ul>
        )}
      </div>
    </Card>
  );
}

/* ------------------------------ one conversation ------------------------------ */

function ThreadView({ id }: { id: string }) {
  // A role without `users.contact` / `users.billing` (the Developer) sees the dentist's name and the conversation, not the phone, e-mail or plan (the server leaves them out too).
  const adminPermissions = useAdmin((s) => s.me?.permissions);
  const showContact = can(adminPermissions, 'users.contact');
  const showBilling = can(adminPermissions, 'users.billing');
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [data, setData] = useState<AdminSupportThreadResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState<LocalMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [lastActivity, setLastActivity] = useState(() => Date.now());
  const refreshBadge = useSupportBadge((s) => s.refresh);
  useSetCrumb(data?.thread.user.name);

  const lastId = useRef<number | undefined>(undefined);
  lastId.current = data && data.messages.length > 0 ? data.messages[data.messages.length - 1]!.id : undefined;
  const polling = useRef(false);

  const load = useCallback(
    async (initial: boolean) => {
      if (polling.current) return;
      polling.current = true;
      try {
        const res = await adminApi.support.thread(id, { after: initial ? undefined : lastId.current, markRead: document.visibilityState === 'visible' });
        setData((cur) => {
          if (initial || !cur) return res;
          if (res.messages.length > 0) setLastActivity(Date.now());
          return { thread: res.thread, messages: mergeMessages(cur.messages as SupportMessageDto[], res.messages) };
        });
        setError(null);
        void refreshBadge();
      } catch (e) {
        if (initial) setError(e);
      } finally {
        polling.current = false;
      }
    },
    [id, refreshBadge],
  );

  useEffect(() => {
    setData(null);
    setError(null);
    setPending([]);
    void load(true);
  }, [load]);
  useVisibleInterval(
    () => void load(false),
    () => (Date.now() - lastActivity >= SUPPORT_POLL_IDLE_AFTER_MS ? SUPPORT_POLL_IDLE_MS : SUPPORT_POLL_ACTIVE_MS),
  );

  const user = data?.thread.user;
  const messages = useMemo(() => data?.messages ?? [], [data?.messages]);
  // Pictures are downloaded with the sign-in header into local addresses, kept per conversation and released when it closes.
  // A new conversation gets a fresh cache (the id is the trigger, not an input).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const imageCache = useMemo(() => new Map<string, string>(), [id]);
  useEffect(
    () => () => {
      for (const url of imageCache.values()) URL.revokeObjectURL(url);
      imageCache.clear();
    },
    [imageCache],
  );
  const images = useMemo<ImageSource>(() => ({ load: (attachmentId) => adminApi.support.attachment(attachmentId), cache: imageCache }), [imageCache]);
  const all: ChatMessage[] = useMemo(() => {
    const local: ChatMessage[] = visiblePending(pending, messages).map((p) => ({
      id: `local:${p.clientId}`,
      sender: 'staff',
      authorName: null,
      body: p.body,
      kind: 'text',
      options: null,
      botKey: null,
      clientId: p.clientId,
      createdAt: p.createdAt,
      local: p.status,
    }));
    return [...messages, ...local];
  }, [messages, pending]);

  const send = async (body: string, clientId: string) => {
    try {
      const created = await adminApi.support.reply(id, body, clientId);
      setData((cur) => (cur ? { ...cur, messages: mergeMessages(cur.messages as SupportMessageDto[], created) } : cur));
      setPending((p) => p.filter((x) => x.clientId !== clientId));
      setLastActivity(Date.now());
    } catch {
      setPending((p) => p.map((x) => (x.clientId === clientId ? { ...x, status: 'failed' as const } : x)));
    }
  };
  const submit = (body: string) => {
    const clientId = crypto.randomUUID();
    setPending((p) => [...p, { clientId, body, createdAt: new Date().toISOString(), status: 'sending' }]);
    void send(body, clientId);
  };
  const retry = (clientId: string) => {
    const p = pending.find((x) => x.clientId === clientId);
    if (!p) return;
    setPending((list) => list.map((x) => (x.clientId === clientId ? { ...x, status: 'sending' as const } : x)));
    void send(p.body, clientId);
  };

  const setStatus = async (status: 'open' | 'resolved') => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await adminApi.support.setStatus(id, status);
      setData((cur) => (cur ? { ...cur, thread: { ...cur.thread, status: res.status, needsHuman: res.needsHuman } } : cur));
      toast(t(status === 'resolved' ? 'console.support.resolvedToast' : 'console.support.reopenedToast'), { tone: 'ok' });
      void refreshBadge();
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) {
    return (
      <Card className="flex min-h-0 flex-col">
        <BackBar />
        <ErrorState error={error} onRetry={() => void load(true)} className="m-3 border-0" />
      </Card>
    );
  }
  if (!data || !user) {
    return (
      <Card className="flex min-h-0 flex-col p-4">
        <BackBar />
        <LoadingBlock rows={4} />
      </Card>
    );
  }
  const resolved = data.thread.status === 'resolved';
  const guess: SupportLang = guessLang(messages.filter((m) => m.sender === 'user').slice(-3).map((m) => m.body));

  return (
    <Card className="flex min-h-0 flex-col overflow-hidden">
      <BackBar />
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-3 text-[13px] font-bold text-ink-2">
          {initials(user.name)}
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="flex flex-wrap items-center gap-2 text-[16px] font-bold leading-tight text-ink">
            <Link to={`/admin/users/${user.id}`} className="inline-flex min-w-0 items-center gap-1 truncate hover:underline" title={t('console.support.openProfile')}>
              <span className="truncate">{user.name}</span>
              <ExternalLink className="size-3.5 shrink-0 text-ink-3" aria-label={t('console.support.openProfile')} />
            </Link>
            {showBilling && <PlanBadge planCode={user.planCode} name={user.planName[lang === 'ar' ? 'ar' : 'en']} />}
            {data.thread.needsHuman && !resolved && <Badge tone="danger">{t('console.support.needsYou')}</Badge>}
            {resolved && <Badge tone="ok">{t('console.support.resolvedTag')}</Badge>}
          </h2>
          {showContact && (
            <p className="mt-0.5 flex flex-wrap gap-x-3 text-[12.5px] text-ink-3">
              <span dir="ltr" className="tnum">{user.phone}</span>
              <span dir="ltr" className="truncate">{user.email}</span>
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {showContact && (
            <a
              href={whatsappLink(user.phone)}
              target="_blank"
              rel="noopener noreferrer"
              title={t('console.support.whatsappOpen')}
              aria-label={t('console.support.whatsappOpen')}
              className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3 text-[13px] font-semibold text-ink-2 transition-colors duration-150 hover:border-line-strong hover:bg-surface-2 hover:text-ink"
            >
              <Phone className="size-4" aria-hidden />
              {t('console.support.whatsapp')}
            </a>
          )}
          {resolved ? (
            <Button size="md" variant="secondary" loading={busy} icon={<RotateCcw className="size-4" aria-hidden />} onClick={() => void setStatus('open')}>
              {t('console.support.reopen')}
            </Button>
          ) : (
            <Button size="md" variant="secondary" loading={busy} icon={<CheckCheck className="size-4" aria-hidden />} onClick={() => void setStatus('resolved')}>
              {t('console.support.resolve')}
            </Button>
          )}
        </div>
      </header>

      <Conversation messages={all} viewer="staff" userName={user.name} images={images} onRetry={retry} onDiscard={(c) => setPending((p) => p.filter((x) => x.clientId !== c))} />

      <ReplyBox key={id} userName={user.name} guess={guess} onSubmit={submit} />
    </Card>
  );
}

function BackBar() {
  const { t } = useTranslation();
  const loc = useLocation();
  return (
    <div className="border-b border-line px-2 py-1.5 lg:hidden">
      <Link to={{ pathname: '/admin/support', search: loc.search }} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-[14px] font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
        {t('console.support.back')}
      </Link>
    </div>
  );
}

function ReplyBox({ userName, guess, onSubmit }: { userName: string; guess: SupportLang; onSubmit: (body: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [cannedLang, setCannedLang] = useState<SupportLang | null>(null);
  const lang = cannedLang ?? guess;
  const ref = useRef<HTMLTextAreaElement>(null);
  const ok = canSend(text, { online: true });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (text === '') {
      el.style.height = '';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const submit = () => {
    if (!canSend(text, { online: true })) return;
    onSubmit(text.trim());
    setText('');
    ref.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="border-t border-line bg-surface px-3 pb-3 pt-2.5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Menu
          align="start"
          trigger={
            <Button size="md" variant="secondary" icon={<MessageCircleMore className="size-4" aria-hidden />}>
              {t('console.support.canned')}
            </Button>
          }
          items={CANNED_REPLIES.map((c) => ({
            label: t(`console.support.templates.${c.id}`),
            onSelect: () => {
              setText((cur) => insertCanned(cur, fillCanned(c, lang, userName)));
              window.setTimeout(() => ref.current?.focus(), 0);
            },
          }))}
        />
        <Segmented<SupportLang> value={lang} onChange={setCannedLang} size="md" options={[{ value: 'en', label: 'EN' }, { value: 'ar', label: 'ع' }]} />
        <span className="sr-only">{t('console.support.cannedLanguage')}</span>
        <p className="ms-auto hidden items-center gap-1.5 text-[12px] text-ink-3 xl:flex">
          <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
          {t('console.support.privacy')}
        </p>
      </div>
      <div className="flex items-end gap-2">
        <textarea
          ref={ref}
          value={text}
          rows={1}
          maxLength={SUPPORT_BODY_MAX}
          dir="auto"
          aria-label={t('console.support.replyLabel')}
          placeholder={t('console.support.replyPlaceholder')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          className={cx(inputCls, 'max-h-40 min-h-11 resize-none py-2.5 leading-snug')}
        />
        <Button variant="primary" className="!size-11 !rounded-xl !px-0" onClick={submit} disabled={!ok} aria-label={t('console.support.send')} title={t('console.support.send')}>
          <Send className="size-[18px] rtl:-scale-x-100" aria-hidden />
        </Button>
      </div>
      {showCounter(text.length) && (
        <p className={cx('mt-1 text-end text-[12px] tnum', text.length >= SUPPORT_BODY_MAX ? 'font-semibold text-danger' : 'text-ink-3')} aria-live="polite">
          {text.length} / {SUPPORT_BODY_MAX}
        </p>
      )}
      <p className="mt-2 flex items-start gap-1.5 text-[12px] text-ink-3 xl:hidden">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t('console.support.privacy')}
      </p>
    </div>
  );
}


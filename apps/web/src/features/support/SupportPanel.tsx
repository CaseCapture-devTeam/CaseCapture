import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import * as RDialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'motion/react';
import { useMotionMode } from '@/features/motion/motion';
import { Camera, ImagePlus, LifeBuoy, Loader2, Phone, Send, ShieldCheck, WifiOff, X } from 'lucide-react';
import { DEFAULT_SUPPORT_CHAT, SUPPORT_BODY_MAX, expectedReplyLine, firstNameOf, greetingText, quickOptions, supportHours, whatsappUrl, clockIn, type SupportLang } from '@casecapture/shared';
import { Button, IconButton, cx, inputCls } from '@/ui/primitives';
import { useLightbox } from '@/ui/Lightbox';
import { supportApi } from './api';
import { useMediaQuery } from '@/lib/hooks';
import { useSession } from '@/features/auth/session';
import { Conversation, QuickChips, Avatar, type ChatMessage } from './parts';
import { canSend, shouldShowLocalGreeting, showCounter, visiblePending } from './logic';
import { askQuick, attachmentCache, closeSupport, dismissFailed, reloadSupport, retryMessage, sendMessage, sendPicture, touch, useSupport } from './store';
import { PicturePreview, usePictureDraft } from './Preview';
import { readContext } from './context';
import { SUPPORT_UI_ATTR, canCaptureScreen, markGuideSeen, needsGuide } from './screenshot';
import { AttachGuide } from './AttachGuide';
import type { ImageSource } from './ChatImage';

/** Pictures in the dentist's chat are downloaded with the sign-in header and kept (as local addresses) until the chat is reset. */
const dentistImages: ImageSource = { load: (id) => supportApi.attachment(id), cache: attachmentCache };

/**
 * The support chat panel: full screen on phones, an anchored card on tablets and desktops (the page stays usable next to it).
 * Esc closes; focus goes to the message box (phones: to the title, so the keyboard does not cover the conversation) and back to the bubble.
 */
export function SupportPanel() {
  const { i18n } = useTranslation();
  const lang: SupportLang = i18n.language === 'ar' ? 'ar' : 'en';
  const m = useMotionMode();
  const isPhone = !useMediaQuery('(min-width: 640px)');
  const open = useSupport((s) => s.open);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  return (
    <RDialog.Root open={open} onOpenChange={(o) => !o && closeSupport()} modal={isPhone}>
      <AnimatePresence>
        {open && (
          <RDialog.Portal forceMount>
            {isPhone && (
              <RDialog.Overlay asChild forceMount>
                <motion.div {...{ [SUPPORT_UI_ATTR]: '' }} className="fixed inset-0 z-[var(--z-popover)] bg-[rgb(8_12_18/0.55)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: m.d(0.16) }} />
              </RDialog.Overlay>
            )}
            <RDialog.Content
              asChild
              forceMount
              aria-describedby={undefined}
              dir={lang === 'ar' ? 'rtl' : 'ltr'}
              onOpenAutoFocus={(e) => {
                e.preventDefault();
                (isPhone ? titleRef.current : composerRef.current)?.focus();
              }}
              onCloseAutoFocus={(e) => {
                const bubble = document.querySelector<HTMLElement>('[data-support-bubble]');
                if (bubble) {
                  e.preventDefault();
                  bubble.focus();
                }
              }}
              // A floating chat stays open while the dentist works in the page next to it; a picture opened full screen is not "outside" either.
              onInteractOutside={(e) => {
                if (!isPhone || useLightbox.getState().index >= 0) e.preventDefault();
              }}
              onEscapeKeyDown={(e) => {
                if (useLightbox.getState().index >= 0) e.preventDefault();
              }}
            >
              <motion.section
                {...{ [SUPPORT_UI_ATTR]: '' }}
                className={cx(
                  'fixed z-[var(--z-popover)] flex flex-col overflow-hidden bg-surface shadow-lg outline-none',
                  'inset-0 pt-[env(safe-area-inset-top)]',
                  'sm:inset-auto sm:bottom-6 sm:end-6 sm:h-[min(640px,calc(100dvh-3rem))] sm:w-[400px] sm:rounded-2xl sm:border sm:border-line sm:pt-0',
                )}
                initial={{ opacity: 0, y: m.y(24) }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: m.y(16), transition: { duration: m.d(0.14), ease: 'easeIn' } }}
                transition={{ duration: m.d(0.22), ease: [0.2, 0.8, 0.2, 1] }}
              >
                <PanelBody lang={lang} titleRef={titleRef} composerRef={composerRef} focusComposer={!isPhone} />
              </motion.section>
            </RDialog.Content>
          </RDialog.Portal>
        )}
      </AnimatePresence>
    </RDialog.Root>
  );
}

function PanelBody({ lang, titleRef, composerRef, focusComposer }: { lang: SupportLang; titleRef: RefObject<HTMLHeadingElement>; composerRef: RefObject<HTMLTextAreaElement>; focusComposer: boolean }) {
  const { t } = useTranslation();
  const user = useSession((s) => s.user);
  const messages = useSupport((s) => s.messages);
  const pending = useSupport((s) => s.pending);
  const typing = useSupport((s) => s.typing);
  const loaded = useSupport((s) => s.loaded);
  const loadFailed = useSupport((s) => s.loadFailed);
  const complete = useSupport((s) => s.complete);
  const hours = useSupport((s) => s.hours);
  const whatsapp = useSupport((s) => s.whatsapp);
  const enabled = useSupport((s) => s.enabled);
  const online = useSupport((s) => s.online);
  const status = useSupport((s) => s.status);
  const name = firstNameOf(user?.name ?? '');
  const { draft, capture, attach, clear } = usePictureDraft();
  const fileRef = useRef<HTMLInputElement>(null);
  const openPicker = () => fileRef.current?.click();
  // Computers capture the real screen; phones and tablets cannot, so their first Attach shows a short how-to.
  const canCapture = useMemo(() => canCaptureScreen(), []);
  const [guide, setGuide] = useState(false);
  const closeGuide = () => {
    markGuideSeen();
    setGuide(false);
  };
  const onAttachTap = () => {
    if (needsGuide(canCapture)) setGuide(true);
    else openPicker();
  };
  const pickFile = (file: File | undefined) => {
    if (file) void attach(file);
  };

  const all: ChatMessage[] = useMemo(() => {
    const local: ChatMessage[] = visiblePending(pending, messages).map((p) => ({
      id: `local:${p.clientId}`,
      sender: 'user',
      authorName: null,
      body: p.body,
      kind: 'text',
      options: null,
      botKey: null,
      clientId: p.clientId,
      createdAt: p.createdAt,
      local: p.status,
      imageUrl: p.image?.url,
    }));
    return [...messages, ...local];
  }, [messages, pending]);

  const showGreeting = all.length === 0 ? (loaded ? shouldShowLocalGreeting(messages, complete) : loadFailed) : loaded && shouldShowLocalGreeting(messages, complete);
  const greeting = useMemo(() => {
    // Before the first answer from the server (or when it cannot be reached) the default working hours stand in.
    const h = hours ?? supportHours(DEFAULT_SUPPORT_CHAT, Date.now());
    return greetingText(lang, { name, hour: clockIn(Date.now(), 'Africa/Cairo').hour, hours: h });
    // the greeting is built once per language and name; the hours arrive with the first poll
  }, [lang, name, hours]);

  const statusLine = hours ? expectedReplyLine(hours, lang) : '';
  const waHref = whatsapp ? whatsappUrl(whatsapp) : null;

  const leading = showGreeting ? (
    <div className="flex flex-col gap-2">
      <span className="text-[12px] font-semibold text-ink-3 ps-9">{t('support.assistant')}</span>
      <div className="flex items-end gap-2">
        <Avatar kind="bot" />
        <p dir="auto" className="max-w-[82%] whitespace-pre-wrap break-words rounded-2xl rounded-es-md bg-surface-2 px-3.5 py-2 text-[14.5px] leading-relaxed text-ink">
          {greeting}
        </p>
      </div>
      <QuickChips options={quickOptions(lang)} onPick={askQuick} />
    </div>
  ) : null;

  return (
    <>
      <header className="flex items-start gap-2 border-b border-line px-4 py-3">
        <span aria-hidden className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text">
          <LifeBuoy className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <RDialog.Title ref={titleRef} tabIndex={-1} className="text-[16px] font-bold leading-tight text-ink outline-none">
            {t('support.title')}
          </RDialog.Title>
          {statusLine && (
            <p className="mt-0.5 flex items-start gap-1.5 text-[12.5px] leading-snug text-ink-3">
              <span aria-hidden className={cx('mt-[5px] size-2 shrink-0 rounded-full', hours?.openNow ? 'bg-ok' : 'bg-ink-3')} />
              <span>{statusLine}</span>
            </p>
          )}
        </div>
        {waHref && (
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            title={t('support.whatsappOpen')}
            aria-label={t('support.whatsappOpen')}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-line px-3 text-[13px] font-semibold text-ink-2 transition-colors duration-150 hover:border-line-strong hover:bg-surface-2 hover:text-ink sm:h-10"
          >
            <Phone className="size-4" aria-hidden />
            {t('support.whatsapp')}
          </a>
        )}
        <RDialog.Close asChild>
          <IconButton label={t('support.close')} className="!size-11 sm:!size-10">
            <X className="size-5" />
          </IconButton>
        </RDialog.Close>
      </header>

      {!enabled ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <h3 className="text-[16px] font-bold text-ink">{t('support.chatOffTitle')}</h3>
          <p className="max-w-xs text-[13.5px] text-ink-3">{t('support.chatOffBody')}</p>
          {waHref && (
            <a href={waHref} target="_blank" rel="noopener noreferrer" className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-5 text-[14px] font-semibold text-on-accent hover:bg-accent-hover">
              <Phone className="size-4" aria-hidden />
              {t('support.whatsapp')}
            </a>
          )}
        </div>
      ) : !loaded && !loadFailed && all.length === 0 ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-[13.5px] text-ink-3" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t('support.loading')}
        </div>
      ) : (
        <>
          {loadFailed && !loaded && (
            <div role="alert" className="mx-3 mt-3 flex items-center justify-between gap-3 rounded-xl bg-warn-soft px-3.5 py-2.5 text-[13px] text-warn">
              <span>{t('support.loadFailed')}</span>
              <button type="button" onClick={reloadSupport} className="min-h-9 rounded-lg px-2 font-semibold underline underline-offset-2">
                {t('support.retry')}
              </button>
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            tabIndex={-1}
            aria-label={t('support.attach')}
            onChange={(e) => {
              pickFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {guide && !draft ? (
            <AttachGuide
              onAttach={() => {
                closeGuide();
                openPicker();
              }}
              onLater={closeGuide}
            />
          ) : draft ? (
            <PicturePreview
              draft={draft}
              online={online}
              onSend={(picture, note) => {
                sendPicture({ blob: picture.blob, width: picture.width, height: picture.height, note, context: readContext(lang) });
                clear();
              }}
              onRetake={() => {
                if (draft.kind === 'attached' || (draft.kind === 'error' && draft.source === 'attached') || (draft.kind === 'busy' && draft.source === 'attached')) openPicker();
                else void capture();
              }}
              onCancel={clear}
            />
          ) : (
            <>
              <Conversation
                messages={all}
                viewer="user"
                typing={typing}
                leading={leading}
                quickChips
                onQuick={askQuick}
                lastBotOffer={quickOptions(lang, ['talk_to_human'])}
                images={dentistImages}
                onRetry={retryMessage}
                onDiscard={dismissFailed}
              />
              <Composer composerRef={composerRef} focusOnMount={focusComposer} online={online} resolved={status === 'resolved'} waHref={waHref} onCapture={canCapture ? () => void capture() : null} onPick={onAttachTap} />
            </>
          )}
        </>
      )}
    </>
  );
}

function Composer({
  composerRef,
  focusOnMount,
  online,
  resolved,
  waHref,
  onCapture,
  onPick,
}: {
  composerRef: RefObject<HTMLTextAreaElement>;
  focusOnMount: boolean;
  online: boolean;
  resolved: boolean;
  waHref: string | null;
  onCapture: (() => void) | null;
  onPick: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const ok = canSend(text, { online });

  // Grow with the text, up to about five lines.
  useLayoutEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    // An empty box keeps its one-line height from the styles (measuring it while the panel is still sliding in gave a wrong size).
    if (text === '') {
      el.style.height = '';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [text, composerRef]);

  useEffect(() => {
    // On a phone the keyboard would cover the conversation, so the box is not focused for the reader there.
    if (online && focusOnMount) composerRef.current?.focus({ preventScroll: true });
  }, [online, focusOnMount, composerRef]);

  const submit = () => {
    if (!canSend(text, { online })) return;
    sendMessage(text);
    setText('');
    composerRef.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="border-t border-line bg-surface px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5">
      {!online && (
        <div role="alert" className="mb-2 flex items-start gap-2 rounded-xl bg-warn-soft px-3 py-2 text-[12.5px] leading-snug text-warn">
          <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {t('support.offline')}
            {waHref && (
              <>
                {' '}
                <a href={waHref} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">
                  {t('support.offlineWhatsapp')}
                </a>
              </>
            )}
          </span>
        </div>
      )}
      {resolved && <p className="mb-2 text-[12.5px] text-ink-3">{t('support.resolved')}</p>}
      <p className="mb-2 flex items-center gap-1.5 text-[12px] text-ink-3">
        <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
        {t('support.privacy')}
      </p>
      <div className="flex items-end gap-1.5">
        {onCapture && (
          <IconButton label={t('support.capture')} className="!size-11 shrink-0" onClick={onCapture} disabled={!online}>
            <Camera className="size-5" aria-hidden />
          </IconButton>
        )}
        <IconButton label={t('support.attach')} className="!size-11 shrink-0" onClick={onPick} disabled={!online}>
          <ImagePlus className="size-5" aria-hidden />
        </IconButton>
        <textarea
          ref={composerRef}
          value={text}
          rows={1}
          maxLength={SUPPORT_BODY_MAX}
          disabled={!online}
          dir="auto"
          aria-label={t('support.composerLabel')}
          placeholder={t('support.placeholder')}
          onChange={(e) => {
            setText(e.target.value);
            touch();
          }}
          onKeyDown={onKeyDown}
          className={cx(inputCls, 'max-h-[132px] min-h-11 resize-none py-2.5 leading-snug')}
        />
        <Button variant="primary" className="!size-11 !rounded-xl !px-0" onClick={submit} disabled={!ok} aria-label={t('support.send')} title={t('support.send')}>
          <Send className="size-[18px] rtl:-scale-x-100" aria-hidden />
        </Button>
      </div>
      {showCounter(text.length) && (
        <p className={cx('mt-1 text-end text-[12px] tnum', text.length >= SUPPORT_BODY_MAX ? 'font-semibold text-danger' : 'text-ink-3')} aria-live="polite">
          {t('support.counter', { count: text.length, max: SUPPORT_BODY_MAX })}
        </p>
      )}
    </div>
  );
}

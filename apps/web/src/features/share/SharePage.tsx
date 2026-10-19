import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BellPlus, BellRing, Link2Off, LoaderCircle, Lock, Share2, ShieldAlert, WifiOff, X } from 'lucide-react';
import { SHARE_ID_RE, type ShareCta } from '@casecapture/shared';
import { BrandLogo } from '@/ui/BrandLogo';
import { Button, cx } from '@/ui/primitives';
import { formatDoctor } from '@/lib/text';
import { useSession } from '@/features/auth/session';
import { ShareDecryptError, ShareFormatError, ShareKeyError, decryptHtml, hasWebCrypto, importKey } from './crypto';
import { fetchPublicShare, postShareVisit, sendShareBeacon } from './api';
import { useNoPageZoom } from './useNoPageZoom';
import { LOADER_APP_PCT, LOADER_DOWNLOAD_END, LOADER_UNLOCK_END, afterPaint, downloadMeter, loaderDone, loaderFail, loaderSet } from '@/lib/bootLoader';
import { ForwardSheet } from './ForwardSheet';
import { forwardLink, recallKey, rememberKey } from './forward';
import { stashFollow } from './followStash';
import { HowItWorksGlyph, HowItWorksRing } from './HowItWorksGlyph';
import { BEACON_EVERY_MS, beaconBody, ctaPlaceFromMessage, doctorFromHtml, endCardFromMessage, getVisitorId, injectShareFrame, lightboxFromMessage, scrollFromMessage, titleFromHtml } from './visit';

/** A page that was opened stays readable for this long after, even when the link has died in the meantime (a refresh, a return from another app). */
export const SHARE_VIEW_KEEP_MS = 24 * 60 * 60 * 1000;
export const shareViewKey = (id: string): string => `share.view.${id}`;

/** The slide-up invitation comes once per link and browser (this key marks it as shown), after this long on the page and when this much of the case was read. */
export const shareNudgeKey = (id: string): string => `share.nudge.${id}`;
export const NUDGE_AFTER_MS = 20_000;
export const NUDGE_AT_PCT = 50;
function nudgeSeen(id: string): boolean {
  try {
    return localStorage.getItem(shareNudgeKey(id)) !== null;
  } catch {
    return false;
  }
}
function markNudgeSeen(id: string): void {
  try {
    localStorage.setItem(shareNudgeKey(id), '1');
  } catch {
    /* storage blocked: the bar may come again on another visit, never twice in the same page view */
  }
}

/** What the "Follow this case" button is doing: `hidden` = it is the dentist's own case (or no key), `on` = this dentist follows it. */
type FollowUi = { kind: 'idle' } | { kind: 'busy' } | { kind: 'on' } | { kind: 'hidden' } | { kind: 'error'; why: 'failed' | 'followersFull' | 'followsFull' | 'gone' };

type View = { kind: 'loading' } | { kind: 'noKey' } | { kind: 'noCrypto' } | { kind: 'offline' } | { kind: 'gone' } | { kind: 'badKey' } | { kind: 'ready'; html: string };

function readKept(id: string): string | null {
  try {
    const raw = sessionStorage.getItem(shareViewKey(id));
    if (!raw) return null;
    const v = JSON.parse(raw) as { t?: unknown; html?: unknown };
    if (typeof v.t !== 'number' || typeof v.html !== 'string') return null;
    return Date.now() - v.t < SHARE_VIEW_KEEP_MS ? v.html : null;
  } catch {
    return null;
  }
}
function keep(id: string, html: string): void {
  try {
    sessionStorage.setItem(shareViewKey(id), JSON.stringify({ t: Date.now(), html }));
  } catch {
    /* storage blocked or full: the page simply is not kept */
  }
}

/**
 * One download per link while the page is open (React may run the effect twice in development, and the first open of a link starts its count:
 * a second request would only inflate the open count).
 */
const inflight = new Map<string, Promise<View>>();
function open(id: string, keyB64: string): Promise<View> {
  const k = `${id}#${keyB64}`;
  let p = inflight.get(k);
  if (!p) {
    p = (async (): Promise<View> => {
      // Everything that can be checked on this device comes BEFORE the download: a link that cannot be opened must not use up its first open.
      let key: CryptoKey;
      try {
        key = await importKey(keyB64);
      } catch (e) {
        return e instanceof ShareKeyError ? { kind: 'noKey' } : { kind: 'noCrypto' };
      }
      let bytes: Uint8Array | 'gone';
      // the loading screen of the link (index.html) follows the download: real bytes when the server says the size, else a slow creep
      const meter = downloadMeter();
      try {
        bytes = await fetchPublicShare(id, meter.onProgress);
      } catch {
        return { kind: 'offline' };
      } finally {
        meter.stop();
      }
      if (bytes === 'gone') return { kind: 'gone' };
      loaderSet(LOADER_DOWNLOAD_END, 'unlock');
      try {
        const html = await decryptHtml(bytes, key);
        loaderSet(LOADER_UNLOCK_END, 'almost');
        keep(id, html);
        return { kind: 'ready', html };
      } catch (e) {
        return e instanceof ShareDecryptError || e instanceof ShareFormatError ? { kind: 'badKey' } : { kind: 'offline' };
      }
    })().finally(() => inflight.delete(k));
    inflight.set(k, p);
  }
  return p;
}

/**
 * Counts the visit of a person who opened a link and shows what they did, anonymously (see visit.ts): ONE "opened" call when the page is shown, then
 * a progress beacon every 15 seconds while the tab is on screen and again whenever it is hidden or left. A beacon holds only the browser's random
 * visit id, the seconds the tab was visible (the clock stops while it is hidden), the furthest scroll the frame reported and, when a button was
 * tapped, which one. Never the key, never the page. `tapped` sends the beacon NOW (before the browser moves on), for the two sign-up buttons.
 */
function useVisitMeter(id: string, ready: boolean, frame: RefObject<HTMLIFrameElement | null>): { tapped: (cta: ShareCta) => void } {
  const m = useRef({ visitor: '', visibleMs: 0, since: null as number | null, scroll: 0, last: '' });
  /** The link whose visit was already announced (a ref, so React's second run of the effect in development does not announce it twice). */
  const announced = useRef<string | null>(null);
  const send = useRef<(cta?: ShareCta) => void>(() => undefined);

  useEffect(() => {
    if (!ready) return;
    const s = m.current;
    s.visitor = getVisitorId();
    s.visibleMs = 0;
    s.scroll = 0;
    s.last = '';
    s.since = document.hidden ? null : Date.now();
    if (announced.current !== id) {
      announced.current = id;
      void postShareVisit(id, s.visitor);
    }
    const seconds = () => Math.floor((s.visibleMs + (s.since !== null ? Date.now() - s.since : 0)) / 1000);
    const flush = (cta?: ShareCta) => {
      const body = beaconBody(s.visitor, seconds(), s.scroll, cta);
      const key = JSON.stringify(body);
      if (!cta && key === s.last) return; // nothing new since the last one (hidden and pagehide often arrive together)
      s.last = key;
      sendShareBeacon(id, body);
    };
    send.current = flush;
    const pause = () => {
      if (s.since !== null) {
        s.visibleMs += Date.now() - s.since;
        s.since = null;
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        pause();
        flush();
      } else if (s.since === null) s.since = Date.now();
    };
    const onPageHide = () => {
      pause();
      flush();
    };
    const onPageShow = () => {
      if (!document.hidden && s.since === null) s.since = Date.now();
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return; // only our own frame
      const pct = scrollFromMessage(e.data);
      if (pct !== null && pct > s.scroll) s.scroll = pct;
    };
    const timer = window.setInterval(() => {
      if (!document.hidden) flush();
    }, BEACON_EVERY_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('message', onMessage);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('message', onMessage);
      send.current = () => undefined;
    };
  }, [id, ready, frame]);

  return { tapped: (cta) => send.current(cta) };
}

/**
 * The buttons of the see-through bar. `primary` is the one a visitor should notice: "Make a case like this, free", with a halo that is always there and breathes gently
 * (`cta-glow`; for people who asked for less motion it keeps breathing, slower: `cue-gentle`). `glass` is "How it works": an outline on the same glass, with a small picture in it that draws a frame, plan lines and a tick (HowItWorksGlyph) and a thin golden line of light that travels round its edge (HowItWorksRing; it never glows, so the sign-up button stays the only glowing one). `quiet` is "Log in", for someone who already has an account.
 */
const linkBtn = (variant: 'primary' | 'glass' | 'quiet') =>
  cx(
    'inline-flex h-11 shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 max-sm:px-3 text-sm font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50',
    'transition-[background-color,border-color,color] duration-150 ease-out motion-reduce:transition-none',
    variant === 'primary' && 'cta-glow cue-gentle bg-accent text-on-accent hover:bg-accent-hover',
    variant === 'glass' && 'relative border border-white/25 bg-white/10 text-ink hover:bg-white/20',
    variant === 'quiet' && 'text-ink-2 hover:bg-white/10 hover:text-ink',
  );

function StateScreen({ icon, title, body, action }: { icon: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 pb-10 pt-24">
      <div className="flex max-w-sm flex-col items-center text-center">
        <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent-text">{icon}</span>
        <h1 className="text-[19px] font-bold leading-snug text-ink">{title}</h1>
        {body && <p className="mt-2 text-[14.5px] leading-relaxed text-ink-3">{body}</p>}
        {action && <div className="mt-5">{action}</div>}
      </div>
    </div>
  );
}

/**
 * The page a share link opens (`/s/<id>#<key>`). Public: no sign-in, no app around it. The encrypted page is downloaded, opened here with the
 * key from the address after the `#` (which no request ever carries), and shown in a sandboxed frame like the in-app web-page viewer: its own
 * scripts work, but it can never reach this app or anything else on the device. Under a slim bar that invites the viewer to create an account.
 */
export default function SharePage() {
  const { id = '' } = useParams();
  const { hash } = useLocation();
  const { t, i18n } = useTranslation();
  const key = hash.replace(/^#/, '');
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const meter = useVisitMeter(id, view.kind === 'ready', frame);
  const probed = useMemo(() => (view.kind === 'ready' ? injectShareFrame(view.html, id) : ''), [view, id]);
  // Forward: the whole link this page was opened with (the key is the address's `#` part, kept in this tab for a view whose address lost it); never sent anywhere by this page itself.
  const linkKey = view.kind === 'ready' ? key || recallKey(id) : '';
  const fwdUrl = useMemo(() => (linkKey ? forwardLink(window.location.origin, id, linkKey) : null), [id, linkKey]);
  useEffect(() => {
    if (view.kind === 'ready' && key) rememberKey(id, key);
  }, [view.kind, id, key]);
  const [forwardOpen, setForwardOpen] = useState(false);
  const forwardBtn = useRef<HTMLButtonElement>(null);
  // The doctor's name is read from the decrypted page, here in the browser, and goes nowhere else (the beacons never carry it).
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const doctor = useMemo(() => (view.kind === 'ready' ? formatDoctor(doctorFromHtml(view.html), lang) : ''), [view, lang]);
  // "Follow this case": the title is read from the decrypted page, here in the browser, and kept only on the dentist's own device.
  const sessionStatus = useSession((s) => s.status);
  const nav = useNavigate();
  const [followUi, setFollowUi] = useState<FollowUi>({ kind: 'idle' });
  const caseTitle = useMemo(() => (view.kind === 'ready' ? titleFromHtml(view.html) : ''), [view]);
  useEffect(() => {
    setFollowUi({ kind: 'idle' });
    if (view.kind !== 'ready' || sessionStatus !== 'signedIn') return;
    let live = true;
    void import('./follow').then(async (m) => {
      const mine = await m.loadFollow(id);
      if (live && mine) setFollowUi({ kind: 'on' });
    });
    return () => {
      live = false;
    };
  }, [view.kind, sessionStatus, id]);
  const onFollow = async () => {
    if (!linkKey || followUi.kind === 'busy') return;
    if (sessionStatus !== 'signedIn') {
      // Signed out: the link (with its key) waits on this browser for up to a day while the visitor signs up or logs in, then the follow is made (FollowBridge).
      if (stashFollow(id, linkKey, caseTitle, doctor)) nav(`/register?src=share&sh=${id}&follow=${id}`);
      else setFollowUi({ kind: 'error', why: 'failed' });
      return;
    }
    setFollowUi({ kind: 'busy' });
    const m = await import('./follow');
    if (followUi.kind === 'on') {
      try {
        await m.unfollowCase(id);
        setFollowUi({ kind: 'idle' });
      } catch {
        setFollowUi({ kind: 'on' });
      }
      return;
    }
    const out = await m.followCase({ shareId: id, key: linkKey, title: caseTitle, doctor });
    if (out.kind === 'followed') setFollowUi({ kind: 'on' });
    else if (out.reason === 'own') setFollowUi({ kind: 'hidden' });
    else setFollowUi({ kind: 'error', why: out.reason === 'followers_full' ? 'followersFull' : out.reason === 'follows_full' ? 'followsFull' : out.reason === 'gone' ? 'gone' : 'failed' });
  };
  // A picture opened full screen inside the case has its own toolbar at the top: the bar steps aside until it is closed.
  const [pictureOpen, setPictureOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useNoPageZoom(pictureOpen, root, frame); // an open picture owns the pinch: this page must not zoom behind it
  // What the frame tells us about the reading: how far (for the slide-up bar), and whether the closing card is on screen.
  const [readPct, setReadPct] = useState(0);
  const [endInView, setEndInView] = useState(false);
  const tappedRef = useRef(meter.tapped);
  tappedRef.current = meter.tapped;
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const on = lightboxFromMessage(e.data);
      if (on !== null) setPictureOpen(on);
      const pct = scrollFromMessage(e.data);
      if (pct !== null) setReadPct((p) => Math.max(p, pct));
      const end = endCardFromMessage(e.data);
      if (end !== null) setEndInView(end);
      // the closing card's main link was tapped inside the frame, which cannot reach the meter itself
      if (ctaPlaceFromMessage(e.data) === 'end') tappedRef.current('signup_end');
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  useEffect(() => {
    if (view.kind !== 'ready') setForwardOpen(false);
  }, [view.kind]);
  useEffect(() => {
    if (pictureOpen) setForwardOpen(false); // never together with an open picture
  }, [pictureOpen]);
  useEffect(() => {
    if (view.kind !== 'ready') {
      setPictureOpen(false);
      setEndInView(false);
      setReadPct(0);
    }
  }, [view.kind]);

  // The slide-up invitation: once per link and browser, after 20 s on the page and half of the case read; never over an open picture or the closing card.
  const [waited, setWaited] = useState(false);
  const [nudge, setNudge] = useState<'idle' | 'shown' | 'closed'>('idle');
  useEffect(() => {
    setWaited(false);
    setNudge('idle');
    if (view.kind !== 'ready') return;
    const timer = window.setTimeout(() => setWaited(true), NUDGE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [view.kind, id]);
  useEffect(() => {
    if (nudge !== 'idle' || !waited || readPct < NUDGE_AT_PCT || pictureOpen || endInView) return;
    if (nudgeSeen(id)) {
      setNudge('closed');
      return;
    }
    markNudgeSeen(id);
    setNudge('shown');
  }, [nudge, waited, readPct, pictureOpen, endInView, id]);
  const nudgeOn = nudge === 'shown' && !pictureOpen && !endInView;
  useEffect(() => {
    if (!nudgeOn) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNudge('closed');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nudgeOn]);

  // The tab says what this is, never who the patient is; search engines are asked to keep the page out.
  useEffect(() => {
    const prev = document.title;
    document.title = t('share.page.docTitle');
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      document.title = prev;
      meta.remove();
    };
  }, [t]);

  // The loading screen of the link (index.html): this route is on screen (45), then the case is drawn (100, it fades out) or something went wrong (it steps aside).
  useEffect(() => {
    loaderSet(LOADER_APP_PCT, 'app');
  }, []);
  useEffect(() => {
    if (view.kind === 'ready') return afterPaint(loaderDone);
    if (view.kind !== 'loading') loaderFail();
    return undefined;
  }, [view.kind]);

  useEffect(() => {
    let live = true;
    const done = (v: View) => live && setView(v);
    setView({ kind: 'loading' });
    if (!SHARE_ID_RE.test(id)) done({ kind: 'gone' });
    else {
      const kept = readKept(id);
      if (kept !== null) done({ kind: 'ready', html: kept });
      else if (!key) done({ kind: 'noKey' });
      else if (!hasWebCrypto()) done({ kind: 'noCrypto' });
      else void open(id, key).then(done);
    }
    return () => {
      live = false;
    };
  }, [id, key, attempt]);

  return (
    <div ref={root} className="relative flex h-dvh flex-col overflow-x-clip bg-bg" data-share-view={view.kind}>
      {/* A see-through bar that floats over the case: the case fills the whole screen, and the two things a visitor can do next stay in reach. */}
      <header
        data-share-bar
        data-hidden={pictureOpen ? '' : undefined}
        className={cx(
          // always the dark tokens: the bar sits on the case (dark by design), so a dark see-through glass with light words reads on any case page
          'dark safe-top absolute inset-x-0 top-0 z-10 border-b border-white/10 bg-surface/85 supports-[backdrop-filter]:bg-surface/35 supports-[backdrop-filter]:backdrop-blur-md',
          'transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none',
          pictureOpen && 'pointer-events-none -translate-y-full opacity-0',
        )}
      >
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-2.5 sm:gap-3 sm:px-4">
          {/* the small mark gives way on narrow phones (under 380 px): the three buttons keep their room, and the sign-up button is never pushed out of the screen */}
          <BrandLogo variant="mark" className="h-8 w-auto shrink-0 sm:hidden max-[379px]:hidden" />
          <BrandLogo variant="full" className="h-7 w-auto shrink-0 max-sm:hidden" />
          {/* On a phone the bar has no room for a line, and one under it would cover the case's own top row: there the doctor's name is on the closing card. */}
          <p className="min-w-0 flex-1 truncate text-[13px] text-ink-2 max-md:hidden" data-share-banner>
            {doctor ? t('share.page.bannerDoctor', { doctor }) : t('share.page.banner')}
          </p>
          <div className="ms-auto flex min-w-0 items-center gap-1 sm:gap-1.5">
            <Link to="/login" className={cx(linkBtn('quiet'), 'max-sm:hidden')} onClick={() => meter.tapped('login')}>
              {t('share.page.login')}
            </Link>
            {/* Quiet on purpose: an icon, no glow. Kept in the layout (just invisible) until the case is shown, so nothing in the bar moves when it opens. */}
            <button
              ref={forwardBtn}
              type="button"
              onClick={() => setForwardOpen(true)}
              disabled={pictureOpen}
              aria-label={t('share.page.forward')}
              aria-haspopup="dialog"
              title={t('share.page.forward')}
              data-share-forward
              className={cx(
                'grid size-11 shrink-0 place-items-center rounded-full text-ink-2 outline-none transition-[background-color,color] duration-150 hover:bg-white/10 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none',
                !fwdUrl && 'invisible',
              )}
            >
              <Share2 className="size-5" aria-hidden />
            </button>
            <Link to="/how-it-works" target="_blank" rel="noopener" className={linkBtn('glass')} data-share-how>
              <HowItWorksRing />
              <HowItWorksGlyph />
              {t('share.page.how')}
            </Link>
            <Link to={`/register?src=share&sh=${id}`} className={linkBtn('primary')} onClick={() => meter.tapped('signup')} data-share-cta>
              <span className="sm:hidden">{t('share.page.ctaShort')}</span>
              <span className="max-sm:hidden">{t('share.page.cta')}</span>
            </Link>
          </div>
        </div>
      </header>

      {view.kind === 'loading' && (
        <div className="grid min-h-0 flex-1 place-items-center px-6 pt-14" role="status" aria-live="polite">
          <p className="flex items-center gap-2.5 text-[14.5px] text-ink-2">
            <LoaderCircle className="size-5 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
            {t('share.page.loading')}
          </p>
        </div>
      )}
      {view.kind === 'noKey' && <StateScreen icon={<Link2Off className="size-7" aria-hidden />} title={t('share.page.noKeyTitle')} body={t('share.page.noKeyBody')} />}
      {view.kind === 'noCrypto' && <StateScreen icon={<ShieldAlert className="size-7" aria-hidden />} title={t('share.page.noCryptoTitle')} body={t('share.page.noCryptoBody')} />}
      {view.kind === 'offline' && (
        <StateScreen
          icon={<WifiOff className="size-7" aria-hidden />}
          title={t('share.page.offlineTitle')}
          body={t('share.page.offlineBody')}
          action={<Button variant="primary" onClick={() => setAttempt((n) => n + 1)}>{t('share.page.retry')}</Button>}
        />
      )}
      {view.kind === 'gone' && <StateScreen icon={<Link2Off className="size-7" aria-hidden />} title={t('share.page.goneTitle')} body={t('share.page.goneBody')} />}
      {view.kind === 'badKey' && <StateScreen icon={<Lock className="size-7" aria-hidden />} title={t('share.page.badKeyTitle')} body={t('share.page.badKeyBody')} />}
      {fwdUrl && (
        <ForwardSheet
          open={forwardOpen}
          onOpenChange={(o) => {
            setForwardOpen(o);
            if (!o) window.setTimeout(() => forwardBtn.current?.focus({ preventScroll: true }), 0); // focus goes back to the button (a tap does not focus a button on every phone)
          }}
          url={fwdUrl}
          doctor={doctor}
          lang={lang}
          onForwarded={() => meter.tapped('forward')}
        />
      )}
      {nudgeOn && (
        // Above the case page's own fixed "Made with CaseCapture" line (about 44 px from the bottom); the wrapper lets taps through beside the bar.
        <div className="pointer-events-none absolute inset-x-0 bottom-[calc(2.75rem+env(safe-area-inset-bottom,0px))] z-10 flex justify-center px-3">
          <div
            role="region"
            aria-label={t('share.page.nudgeLabel')}
            data-share-nudge
            className="share-nudge pointer-events-auto flex w-full max-w-xl items-center gap-2 rounded-2xl border border-line bg-surface py-2 ps-4 pe-2 text-ink shadow-lg"
          >
            <p className="min-w-0 flex-1 text-[13.5px] leading-snug text-ink-2">{t('share.page.nudgeLine')}</p>
            <Link to={`/register?src=share&sh=${id}&via=nudge`} className={linkBtn('primary')} onClick={() => meter.tapped('signup_nudge')} data-share-nudge-cta>
              <span className="sm:hidden">{t('share.page.ctaShort')}</span>
              <span className="max-sm:hidden">{t('share.page.cta')}</span>
            </Link>
            <button
              type="button"
              onClick={() => setNudge('closed')}
              aria-label={t('share.page.nudgeClose')}
              data-share-nudge-close
              className="grid size-11 shrink-0 place-items-center rounded-full text-ink-3 outline-none transition-[background-color,color] duration-150 hover:bg-surface-2 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
        </div>
      )}
      {view.kind === 'ready' && !!linkKey && followUi.kind !== 'hidden' && !pictureOpen && !nudgeOn && (
        // Bottom corner, above the case page's own fixed "Made with CaseCapture" line; the wrapper lets taps through beside the button.
        <div className="pointer-events-none absolute inset-x-0 bottom-[calc(2.75rem+env(safe-area-inset-bottom,0px))] z-10 flex flex-col items-start gap-2 px-3" data-share-follow-wrap>
          {followUi.kind === 'error' && (
            <p role="alert" className="pointer-events-auto max-w-xs rounded-xl border border-danger/30 bg-surface px-3 py-2 text-[13px] leading-snug text-ink shadow-lg" data-share-follow-error>
              {t(`share.follow.${followUi.why}`)}
            </p>
          )}
          <button
            type="button"
            onClick={() => void onFollow()}
            disabled={followUi.kind === 'busy' || sessionStatus === 'booting'}
            aria-pressed={followUi.kind === 'on'}
            title={followUi.kind === 'on' ? t('share.follow.followingHint') : t('share.follow.hint')}
            data-share-follow
            data-following={followUi.kind === 'on' ? '' : undefined}
            className={cx(
              'pointer-events-auto inline-flex h-11 select-none items-center gap-2 rounded-full border px-4 text-sm font-semibold shadow-lg outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50',
              'transition-[background-color,border-color,color] duration-150 ease-out motion-reduce:transition-none disabled:opacity-70',
              followUi.kind === 'on' ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2',
            )}
          >
            {followUi.kind === 'busy' ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : followUi.kind === 'on' ? <BellRing className="size-4" aria-hidden /> : <BellPlus className="size-4" aria-hidden />}
            {followUi.kind === 'busy' ? t('share.page.followBusy') : followUi.kind === 'on' ? t('share.follow.following') : t('share.follow.cta')}
          </button>
        </div>
      )}
      {/* allow-popups: the "Made with CaseCapture" link inside the page opens a new tab; the page still cannot reach this app or its origin. */}
      {view.kind === 'ready' && <iframe ref={frame} title={t('share.page.frame')} sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" srcDoc={probed} className="min-h-0 w-full flex-1 border-0 bg-white" />}
    </div>
  );
}

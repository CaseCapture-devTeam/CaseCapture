import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BellPlus, BellRing, Link2Off, LoaderCircle, Lock, Share2, ShieldAlert, WifiOff, X } from 'lucide-react';
import { PORTFOLIO_HANDLE_RE, SHARE_ID_RE, SHARE_SLUG_RE, type ShareCta, type ShareDevice } from '@casecapture/shared';
import { BrandLogo } from '@/ui/BrandLogo';
import { pageInLanguage, pageLanguages } from '@/features/export/html/langPair';
import { LinkLangGate, LinkLangSwitch, chooseLinkLang } from '@/features/linkLang/LinkLangUi';
import { applyLinkLang } from '@/features/linkLang/linkLang';
import { Button, cx } from '@/ui/primitives';
import { formatDoctor } from '@/lib/text';
import { useSession } from '@/features/auth/session';
import { readShareAddress } from './address';
import { ShareDecryptError, ShareFormatError, ShareKeyError, hasWebCrypto, importKey } from './crypto';
import { useLivePage } from './liveMeta';
import { UpdatedNote } from './UpdatedNote';
import { fetchPublicShare, postShareVisit, sendShareBeacon, type PublicShareInfo, type ShareRef } from './api';
import { unwrapKeyWithPassword } from './pwLock';
import { AskDoctor, ClinicIdentity, ClinicIdentityPhone, DownloadPdf, PasswordForm } from './ViewerParts';
import { BottomBar, dockBtn } from './ActionDock';
import { useNoPageZoom } from './useNoPageZoom';
import { LOADER_APP_PCT, LOADER_DOWNLOAD_END, LOADER_UNLOCK_END, afterPaint, downloadMeter, loaderDone, loaderFail, loaderSet } from '@/lib/bootLoader';
import { ForwardSheet } from './ForwardSheet';
import { forwardLink, isLinkKey, recallKey, rememberKey } from './forward';
import { stashFollow } from './followStash';
import { HowItWorksGhost, HowItWorksGlyph, HowItWorksRing } from './HowItWorksGlyph';
import { BEACON_EVERY_MS, beaconBody, clinicFromHtml, ctaPlaceFromMessage, deviceKind, doctorFromHtml, endCardFromMessage, getVisitorId, injectShareFrame, lightboxFromMessage, lightboxLabelFromMessage, pageLang, positionFromMessage, scrollFromMessage, titleFromHtml } from './visit';
import { decryptHtml as decryptPageHtml } from './crypto';

/** A page that was opened stays readable for this long after, even when the link has died in the meantime (a refresh, a return from another app). */
export const SHARE_VIEW_KEEP_MS = 24 * 60 * 60 * 1000;
export const shareViewKey = (id: string): string => `share.view.${id}`;

/** The slide-up invitation comes once per link and browser (this key marks it as shown), after this long on the page and when this much of the case was read. */
export const shareNudgeKey = (id: string): string => `share.nudge.${id}`;
export const NUDGE_AFTER_MS = 20_000;
export const NUDGE_AT_PCT = 50;
/** The invitation takes the bottom bar's place for this long, then the dock comes back (it stays while the visitor hovers it or has the keyboard on it). */
export const NUDGE_SHOWN_MS = 8_000;
/** The bottom bar (the action dock) slides in once the visitor has read this much of the case, or has been on the page this long, whichever comes first (so the first screen is clean). */
export const DOCK_AT_PCT = 40;
export const DOCK_AFTER_MS = 4_000;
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

/**
 * What the page is showing. `ready` carries the link's id (a readable address names it differently: the server tells it in a header), the page's key (from the address, or opened by the password; '' when the view was
 * kept by a refresh and the key was not), whether a PDF can be downloaded and whether the link asks for a password (`pw`). `password` = the page is downloaded, its key is sealed by a password the viewer has to type.
 */
type View =
  | { kind: 'loading' }
  | { kind: 'noKey' }
  | { kind: 'noCrypto' }
  | { kind: 'offline' }
  | { kind: 'gone' }
  | { kind: 'badKey' }
  | { kind: 'password'; shareId: string; pwBox: string; bytes: Uint8Array; hasPdf: boolean; rev: number | null }
  | { kind: 'ready'; html: string; shareId: string; pageKey: string; hasPdf: boolean; pw: boolean; rev: number | null };

/** The page kept for a refresh: its text and, for a readable address, the link's id. */
function readKept(refKey: string): { html: string; shareId: string | null } | null {
  try {
    const raw = sessionStorage.getItem(shareViewKey(refKey));
    if (!raw) return null;
    const v = JSON.parse(raw) as { t?: unknown; html?: unknown; sid?: unknown };
    if (typeof v.t !== 'number' || typeof v.html !== 'string') return null;
    return Date.now() - v.t < SHARE_VIEW_KEEP_MS ? { html: v.html, shareId: typeof v.sid === 'string' && SHARE_ID_RE.test(v.sid) ? v.sid : null } : null;
  } catch {
    return null;
  }
}
function keep(refKey: string, html: string, shareId: string): void {
  try {
    sessionStorage.setItem(shareViewKey(refKey), JSON.stringify({ t: Date.now(), html, sid: shareId }));
  } catch {
    /* storage blocked or full: the page simply is not kept */
  }
}

/**
 * One download per link while the page is open (React may run the effect twice in development, and the first open of a link starts its count:
 * a second request would only inflate the open count).
 */
const inflight = new Map<string, Promise<View>>();
function open(ref: ShareRef, refKey: string, keyB64: string): Promise<View> {
  const k = `${refKey}#${keyB64}`;
  let p = inflight.get(k);
  if (!p) {
    p = (async (): Promise<View> => {
      // A key that is in the address is checked BEFORE the download: a link that cannot be opened must not use up its first open.
      let key: CryptoKey | null = null;
      if (keyB64) {
        try {
          key = await importKey(keyB64);
        } catch (e) {
          return e instanceof ShareKeyError ? { kind: 'noKey' } : { kind: 'noCrypto' };
        }
      }
      let bytes: Uint8Array | 'gone';
      let info: PublicShareInfo = { id: null, pwBox: null, hasPdf: false };
      // the loading screen of the link (index.html) follows the download: real bytes when the server says the size, else a slow creep
      const meter = downloadMeter();
      try {
        bytes = await fetchPublicShare('id' in ref ? ref.id : ref, meter.onProgress, (i) => {
          info = i;
        });
      } catch {
        return { kind: 'offline' };
      } finally {
        meter.stop();
      }
      if (bytes === 'gone') return { kind: 'gone' };
      const shareId = info.id ?? ('id' in ref ? ref.id : '');
      if (!shareId) return { kind: 'offline' };
      loaderSet(LOADER_DOWNLOAD_END, 'unlock');
      // No key in the address: a link that asks for a password says so (the page then asks for it); any other link is incomplete.
      if (!key) return info.pwBox ? { kind: 'password', shareId, pwBox: info.pwBox, bytes, hasPdf: info.hasPdf, rev: info.rev ?? null } : { kind: 'noKey' };
      try {
        const html = await decryptPageHtml(bytes, key);
        loaderSet(LOADER_UNLOCK_END, 'almost');
        keep(refKey, html, shareId);
        return { kind: 'ready', html, shareId, pageKey: keyB64, hasPdf: info.hasPdf, pw: !!info.pwBox, rev: info.rev ?? null };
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
  const m = useRef({ visitor: '', visibleMs: 0, since: null as number | null, scroll: 0, last: '', device: null as ShareDevice | null, zoomed: [] as string[] });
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
    s.device = deviceKind();
    s.zoomed = [];
    s.since = document.hidden ? null : Date.now();
    if (announced.current !== id) {
      announced.current = id;
      void postShareVisit(id, s.visitor);
    }
    const seconds = () => Math.floor((s.visibleMs + (s.since !== null ? Date.now() - s.since : 0)) / 1000);
    const flush = (cta?: ShareCta) => {
      const body = beaconBody(s.visitor, seconds(), s.scroll, cta, { device: s.device, zoomed: s.zoomed });
      const key = JSON.stringify(body);
      if (!cta && key === s.last) return; // nothing new since the last one (hidden and pagehide often arrive together)
      s.last = key;
      s.zoomed = []; // the pictures opened full screen are told once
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
      const zoom = lightboxLabelFromMessage(e.data);
      if (zoom && s.zoomed.length < 3) s.zoomed.push(zoom);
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
    'inline-flex h-11 shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50',
    'transition-[background-color,border-color,color] duration-150 ease-out motion-reduce:transition-none',
    variant === 'primary' && 'cta-glow cue-gentle bg-accent text-on-accent hover:bg-accent-hover max-sm:px-3 max-[379px]:px-2.5',
    // (under 768 px it is the little picture alone, a 44 px round button: its words are still there for screen readers)
    variant === 'glass' && 'relative border border-white/35 bg-white/15 text-white hover:bg-white/25 max-md:w-11 max-md:px-0',
    variant === 'quiet' && 'text-ink-2 hover:bg-white/10 hover:text-ink max-sm:px-3',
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
  return (
    <LinkLangGate>
      <SharedCasePage />
    </LinkLangGate>
  );
}

function SharedCasePage() {
  const { id: idRaw = '', handle, slug } = useParams();
  const { hash } = useLocation();
  const { t, i18n } = useTranslation();
  // The address as it arrived: another program may have added or changed something after the key (see address.ts), the id and key are read forgivingly.
  const { id: idParam, key } = readShareAddress(idRaw, hash);
  // The page is opened by its id (`/s/<id>`) or, for a Pro link, by its readable address (`/dr/<handle>/<name>`): then the link's id is only known once the server has answered.
  const isSlug = !!handle && !!slug;
  const ref: ShareRef = useMemo(() => (isSlug ? { handle: handle!, slug: slug! } : { id: idParam }), [isSlug, handle, slug, idParam]);
  const refKey = isSlug ? `dr/${handle}/${slug}` : idParam;
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwWrong, setPwWrong] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const id = view.kind === 'ready' || view.kind === 'password' ? view.shareId : isSlug ? '' : idParam;
  const meter = useVisitMeter(id, view.kind === 'ready', frame);
  // The page holds one language or two (pages made before links came in two languages hold one): with two, the visitor's language picks the copy and the switch shows; with one, the page speaks for itself.
  const languages = useMemo(() => (view.kind === 'ready' ? pageLanguages(view.html) : null), [view]);
  const single = view.kind === 'ready' && !languages;
  // (a one-language page that says which language it is in speaks for the whole page; one that does not leaves the visitor's choice alone)
  const onlyLang = single && /<html\b[^>]*\blang\s*=/i.test(view.html.slice(0, 1500)) ? pageLang(view.html) : null;
  const lang = onlyLang ?? (i18n.language === 'ar' ? 'ar' : 'en');
  useEffect(() => {
    if (onlyLang) void applyLinkLang(onlyLang);
  }, [onlyLang]);
  // The clinic of a Pro link (and its "Ask Dr ..." flag): read from the decrypted page, here in the browser. It is shown INSIDE CaseCapture's own bar, never instead of it.
  const clinic = useMemo(() => (view.kind === 'ready' ? clinicFromHtml(view.html) : null), [view]);
  // Whether the bottom bar (the action dock) can have anything to offer: it decides whether the case leaves room for it (the room is reserved for good, never only while the bar is on screen, so the case never moves under the reader).
  const dockRoom = view.kind === 'ready' && (!!(key || view.pageKey || recallKey(view.shareId)) || !!clinic?.ask || view.hasPdf);
  const probed = useMemo(() => (view.kind === 'ready' ? injectShareFrame(pageInLanguage(view.html, lang), view.shareId, { card: !!clinic, dock: dockRoom }) : ''), [view, lang, clinic, dockRoom]);
  // Forward: the whole link this page was opened with (the key is the address's `#` part, kept in this tab for a view whose address lost it); never sent anywhere by this page itself.
  // A link that asks for a password is forwarded WITHOUT its key: the friend types the password too.
  const pageKey = view.kind === 'ready' ? key || view.pageKey || recallKey(id) : '';
  const pwLink = view.kind === 'ready' && view.pw;
  const linkKey = pageKey;
  const fwdUrl = useMemo(() => {
    if (view.kind !== 'ready') return null;
    const origin = window.location.origin;
    const head = isSlug ? `${origin}/dr/${handle}/${slug}` : `${origin}/s/${id}`;
    if (pwLink) return head;
    if (isSlug) return isLinkKey(linkKey) ? `${head}#${linkKey}` : null;
    return linkKey ? forwardLink(origin, id, linkKey) : null;
  }, [view.kind, isSlug, handle, slug, id, linkKey, pwLink]);
  useEffect(() => {
    if (view.kind === 'ready' && key && id) rememberKey(id, key);
  }, [view.kind, id, key]);
  // The language switch (EN | العربية): shown unless the page is one that holds a single language.
  // (one small button on a phone, the two-segment switch from 768 px up, 36 px tall there)
  const langSwitchEl = single ? null : <LinkLangSwitch lang={lang} onChange={(l) => void chooseLinkLang(l)} collapse="tablet" compact />;
  const [forwardOpen, setForwardOpen] = useState(false);
  const forwardBtn = useRef<HTMLButtonElement>(null);
  // The doctor's name is read from the decrypted page, here in the browser, and goes nowhere else (the beacons never carry it).
  const doctor = useMemo(() => (view.kind === 'ready' ? formatDoctor(doctorFromHtml(view.html, lang), lang) : ''), [view, lang]);
  // (the dentist's name in both languages: the clinic's name is never written under it when it is the same name)
  const doctorNames = useMemo(() => (view.kind === 'ready' ? [doctorFromHtml(view.html, 'en'), doctorFromHtml(view.html, 'ar')].filter(Boolean) : []), [view]);
  // "Follow this case": the title is read from the decrypted page, here in the browser, and kept only on the dentist's own device.
  const sessionStatus = useSession((s) => s.status);
  const nav = useNavigate();
  const [followUi, setFollowUi] = useState<FollowUi>({ kind: 'idle' });
  const caseTitle = useMemo(() => (view.kind === 'ready' ? titleFromHtml(view.html, lang) : ''), [view, lang]);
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

  // The page on screen asks, every half minute while it is visible, whether a newer copy exists (see liveMeta.ts) and swaps it in at the same place, with a quiet "Updated just now".
  const viewRef = useRef(view);
  viewRef.current = view;
  const position = useRef<{ x: number; y: number } | null>(null);
  const restore = useRef<{ x: number; y: number } | null>(null);
  const [updatedNote, setUpdatedNote] = useState(false);
  const doneNote = useCallback(() => setUpdatedNote(false), []);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const pos = positionFromMessage(e.data);
      if (pos) position.current = pos;
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  const refreshing = useRef(false);
  const refresh = useCallback(async () => {
    const cur = viewRef.current;
    if (refreshing.current || cur.kind !== 'ready') return;
    const pageKeyNow = cur.pageKey || key || recallKey(cur.shareId);
    if (!pageKeyNow) return;
    refreshing.current = true;
    try {
      let info: PublicShareInfo = { id: null, pwBox: null, hasPdf: false };
      const bytes = await fetchPublicShare('id' in ref ? ref.id : ref, undefined, (i) => {
        info = i;
      });
      if (bytes === 'gone') return; // an ended link stays readable on this screen
      const html = await decryptPageHtml(bytes, await importKey(pageKeyNow));
      const latest = viewRef.current;
      if (latest.kind !== 'ready') return;
      if (html === latest.html) {
        setView({ ...latest, rev: info.rev ?? latest.rev });
        return;
      }
      keep(refKey, html, latest.shareId);
      restore.current = position.current;
      setUpdatedNote(true);
      setView({ ...latest, html, rev: info.rev ?? null, hasPdf: info.hasPdf, pw: !!info.pwBox });
    } catch {
      /* the page on screen stays as it is; the next look tries again */
    } finally {
      refreshing.current = false;
    }
  }, [ref, refKey, key]);
  useLivePage({
    metaUrl: view.kind === 'ready' && (view.pageKey || key || recallKey(view.shareId)) ? (isSlug ? `/v1/public/share/by/${handle}/${slug}/meta` : `/v1/public/share/${view.shareId}/meta`) : null,
    rev: view.kind === 'ready' ? view.rev : null,
    onChange: () => void refresh(),
  });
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

  // The slide-up invitation: once per link and browser, after 20 s on the page and half of the case read; never over an open picture, a form or the closing card. It takes the bottom bar's place for a few seconds (NUDGE_SHOWN_MS), then the dock comes back.
  const [waited, setWaited] = useState(false);
  const [nudge, setNudge] = useState<'idle' | 'shown' | 'closed'>('idle');
  // What else decides the bottom of the screen: a question form (or the forward sheet) that is open, whether the dock has anything to offer, and how long / far the visitor has read.
  const [askOpen, setAskOpen] = useState(false);
  const [askOk, setAskOk] = useState<boolean | null>(null);
  const [pdfFailed, setPdfFailed] = useState(false);
  const [hold, setHold] = useState(false);
  const [glanced, setGlanced] = useState(false);
  useEffect(() => {
    setWaited(false);
    setGlanced(false);
    setNudge('idle');
    setAskOpen(false);
    setAskOk(null);
    setPdfFailed(false);
    if (view.kind !== 'ready') return;
    const timer = window.setTimeout(() => setWaited(true), NUDGE_AFTER_MS);
    const glance = window.setTimeout(() => setGlanced(true), DOCK_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(glance);
    };
  }, [view.kind, id]);
  const covered = pictureOpen || askOpen || forwardOpen;
  useEffect(() => {
    if (nudge !== 'idle' || !waited || readPct < NUDGE_AT_PCT || covered || endInView) return;
    if (nudgeSeen(id)) {
      setNudge('closed');
      return;
    }
    markNudgeSeen(id);
    setNudge('shown');
  }, [nudge, waited, readPct, covered, endInView, id]);
  const nudgeOn = nudge === 'shown' && !covered && !endInView;
  useEffect(() => {
    if (!nudgeOn) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNudge('closed');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nudgeOn]);
  // (the invitation steps aside by itself: it is a nudge, not a notice, and it never waits while the visitor reads)
  useEffect(() => {
    if (!nudgeOn || hold) return;
    const timer = window.setTimeout(() => setNudge('closed'), NUDGE_SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [nudgeOn, hold]);
  // THE OVERLAY GOVERNOR: exactly one thing is on the bottom of the screen at any time. The invitation wins, then the quiet "Updated" note, then the dock; nothing at all while a picture, a form or the forward sheet is open.
  const followOffered = !!linkKey && followUi.kind !== 'hidden';
  const pdfOffered = view.kind === 'ready' && view.hasPdf && !!pageKey;
  const dockHas = followOffered || (!!clinic?.ask && askOk !== false) || pdfOffered;
  const dockReady = glanced || readPct >= DOCK_AT_PCT;
  const noteOn = updatedNote && view.kind === 'ready' && !nudgeOn && !covered;
  const bottom: 'nudge' | 'note' | 'dock' | null = covered ? null : nudgeOn ? 'nudge' : noteOn ? 'note' : dockReady && dockHas ? 'dock' : null;
  const barMounted = dockHas || nudge !== 'idle';
  useEffect(() => {
    if (nudgeOn && updatedNote) setUpdatedNote(false);
  }, [nudgeOn, updatedNote]);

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
    if (view.kind === 'ready' || view.kind === 'password') return afterPaint(loaderDone);
    if (view.kind !== 'loading') loaderFail();
    return undefined;
  }, [view.kind]);

  useEffect(() => {
    let live = true;
    const done = (v: View) => live && setView(v);
    setView({ kind: 'loading' });
    setPwWrong(false);
    const malformed = isSlug ? !(PORTFOLIO_HANDLE_RE.test(handle!) && SHARE_SLUG_RE.test(slug!)) : !SHARE_ID_RE.test(idParam);
    if (malformed) done({ kind: 'gone' });
    else {
      const kept = readKept(refKey);
      const keptId = kept ? kept.shareId ?? (isSlug ? null : idParam) : null;
      if (kept && keptId) done({ kind: 'ready', html: kept.html, shareId: keptId, pageKey: '', hasPdf: false, pw: false, rev: null });
      else if (!hasWebCrypto()) done({ kind: 'noCrypto' });
      else void open(ref, refKey, key).then(done);
    }
    return () => {
      live = false;
    };
  }, [ref, refKey, isSlug, handle, slug, idParam, key, attempt]);

  // The password of a locked link: the page key is opened from the sealed one with it, then the page.
  const onPassword = async (password: string) => {
    if (view.kind !== 'password') return;
    setPwBusy(true);
    setPwWrong(false);
    const opened = await unwrapKeyWithPassword(view.pwBox, password);
    let ok: View | null = null;
    if (opened) {
      try {
        const html = await decryptPageHtml(view.bytes, await importKey(opened));
        keep(refKey, html, view.shareId);
        ok = { kind: 'ready', html, shareId: view.shareId, pageKey: opened, hasPdf: view.hasPdf, pw: true, rev: view.rev };
      } catch {
        ok = null;
      }
    }
    setPwBusy(false);
    if (ok) setView(ok);
    else setPwWrong(true);
  };

  return (
    <div ref={root} className="relative flex h-dvh flex-col overflow-clip bg-bg" data-share-view={view.kind}>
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
        {/* ONE row, 56 px, on every screen: the dentist is named ONCE (the card of a Pro link, else the case page's own header row), and nothing here wraps or stacks. */}
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-0.5 px-2 sm:gap-2 sm:px-4">
          {/* CaseCapture's own mark, always first. A Pro link has the dentist's card beside it, so the card gets the room: the small mark up to 1024 px (and not at all under 380 px), the full name from there; a link with no card shows the full name from 640 px */}
          <BrandLogo variant="mark" className={cx('h-8 w-auto shrink-0', clinic ? 'max-[379px]:hidden lg:hidden' : 'sm:hidden')} />
          <BrandLogo variant="full" className={cx('h-7 w-auto shrink-0', clinic ? 'max-lg:hidden' : 'max-sm:hidden')} />
          {clinic ? (
            // A Pro link: the dentist's identity card takes the banner's place. A phone shows it as one line (logo with a Pro badge, the name; a tap opens the whole card); from 768 px up it is the card with its second line.
            <>
              <div className="min-w-0 flex-1 max-md:hidden" data-share-clinic-slot>
                <ClinicIdentity clinic={clinic} doctor={doctor} lang={lang} sameAs={doctorNames} className="max-w-[26rem]" />
              </div>
              <div className="flex min-w-0 flex-1 md:hidden" data-share-clinic-slot-phone>
                <ClinicIdentityPhone clinic={clinic} doctor={doctor} lang={lang} sameAs={doctorNames} />
              </div>
            </>
          ) : (
            // A link with no card (Basic): the case page's own top row names the dentist, so this line never does. On a phone there is no room for a line at all.
            <p className="min-w-0 flex-1 truncate text-[13px] text-ink-2 max-md:hidden" data-share-banner>
              {t('share.page.banner')}
            </p>
          )}
          <div className="ms-auto flex min-w-0 shrink-0 items-center gap-0.5 sm:gap-1.5">
            {langSwitchEl}
            <Link to="/login" className={cx(linkBtn('quiet'), clinic ? 'max-lg:hidden' : 'max-md:hidden')} onClick={() => meter.tapped('login')}>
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
            {/* "How it works": a 44 px round button with the small animated picture on a phone (its words are for screen readers and the tooltip), the picture and the words from 768 px up */}
            <Link to="/how-it-works" target="_blank" rel="noopener" className={linkBtn('glass')} data-share-how aria-label={t('share.page.how')} title={t('share.page.how')}>
              <HowItWorksRing />
              <HowItWorksGhost className="pointer-events-none absolute inset-0 m-auto size-6 opacity-40 md:hidden" size={24} />
              <HowItWorksGlyph className="max-md:size-6" />
              <span className="max-md:sr-only">{t('share.page.how')}</span>
            </Link>
            <Link to={`/register?src=share&sh=${id}`} className={linkBtn('primary')} onClick={() => meter.tapped('signup')} data-share-cta>
              <span className="lg:hidden">{t('share.page.ctaShort')}</span>
              <span className="max-lg:hidden">{t('share.page.cta')}</span>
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
      {view.kind === 'password' && <PasswordForm onSubmit={(pw) => void onPassword(pw)} busy={pwBusy} wrong={pwWrong} />}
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
      {/* THE ONE BOTTOM BAR (see ActionDock.tsx): the invitation to try CaseCapture, else the quiet "Updated" note (its own pill, same place), else the dock (Discuss, Follow, Save PDF). Never two of them at once. */}
      {view.kind === 'ready' && barMounted && (
        <BottomBar
          mode={bottom === 'nudge' ? 'nudge' : bottom === 'dock' ? 'dock' : 'off'}
          label={bottom === 'nudge' ? t('share.page.nudgeLabel') : t('share.page.dockLabel')}
          onHoldChange={setHold}
          nudge={
            <div role="region" aria-label={t('share.page.nudgeLabel')} data-share-nudge className="share-nudge flex items-center gap-2 ps-3 pe-0.5">
              <p className="min-w-0 flex-1 text-[13px] leading-snug text-ink-2">{t('share.page.nudgeLine')}</p>
              <Link to={`/register?src=share&sh=${id}&via=nudge`} className={linkBtn('primary')} onClick={() => meter.tapped('signup_nudge')} data-share-nudge-cta>
                <span className="sm:hidden">{t('share.page.ctaShort')}</span>
                <span className="max-sm:hidden">{t('share.page.cta')}</span>
              </Link>
              <button
                type="button"
                onClick={() => setNudge('closed')}
                aria-label={t('share.page.nudgeClose')}
                data-share-nudge-close
                className="grid size-11 shrink-0 place-items-center rounded-full text-ink-3 outline-none transition-[background-color,color] duration-150 hover:bg-white/10 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none"
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>
          }
          message={
            followUi.kind === 'error' || pdfFailed ? (
              <p role="alert" className="px-2 pb-1.5 pt-1 text-[12.5px] leading-snug text-ink" data-share-follow-error={followUi.kind === 'error' ? '' : undefined} data-share-download-error={pdfFailed ? '' : undefined}>
                {followUi.kind === 'error' ? t(`share.follow.${followUi.why}`) : t('share.page.downloadFailed')}
              </p>
            ) : null
          }
          buttons={
            <>
              {clinic?.ask && askOk !== false && <AskDoctor shareId={id} doctor={doctor} onSent={() => meter.tapped('ask')} onOpenChange={setAskOpen} onAvailable={setAskOk} />}
              {view.hasPdf && !!pageKey && <DownloadPdf shareId={id} pageKey={pageKey} onTapped={() => meter.tapped('download')} onFailed={setPdfFailed} />}
              {!!linkKey && followUi.kind !== 'hidden' && (
                <button
                  type="button"
                  onClick={() => void onFollow()}
                  disabled={followUi.kind === 'busy' || sessionStatus === 'booting'}
                  aria-pressed={followUi.kind === 'on'}
                  title={followUi.kind === 'on' ? t('share.follow.followingHint') : t('share.follow.hint')}
                  aria-label={followUi.kind === 'on' ? t('share.follow.following') : t('share.follow.cta')}
                  data-share-follow
                  data-following={followUi.kind === 'on' ? '' : undefined}
                  className={dockBtn(followUi.kind === 'on' ? 'on' : 'plain')}
                >
                  {followUi.kind === 'busy' ? <LoaderCircle className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden /> : followUi.kind === 'on' ? <BellRing className="size-4 shrink-0" aria-hidden /> : <BellPlus className="size-4 shrink-0" aria-hidden />}
                  <span className="truncate">{followUi.kind === 'on' ? t('share.follow.following') : t('share.page.followShort')}</span>
                </button>
              )}
            </>
          }
        />
      )}
      {/* allow-popups: the "Made with CaseCapture" link inside the page opens a new tab; the page still cannot reach this app or its origin. */}
      {view.kind === 'ready' && (
        <iframe
          ref={frame}
          title={t('share.page.frame')}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          srcDoc={probed}
          className="min-h-0 w-full flex-1 border-0 bg-white"
          onLoad={() => {
            // A newer copy was just swapped in: the page goes back to where the reader was.
            const at = restore.current;
            restore.current = null;
            if (at && (at.x !== 0 || at.y !== 0)) frame.current?.contentWindow?.postMessage({ t: 'cc-restore', x: at.x, y: at.y }, '*');
          }}
        />
      )}
      {/* the quiet note takes the bottom bar's place for a few seconds (the bar steps aside while it shows) */}
      <div className="pointer-events-none absolute inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] z-10 flex justify-center px-3">
        <UpdatedNote show={bottom === 'note'} onDone={doneNote}>
          {t('share.page.updated')}
        </UpdatedNote>
      </div>
    </div>
  );
}

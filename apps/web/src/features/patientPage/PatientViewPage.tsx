import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { Link2Off, LoaderCircle, Lock, ShieldAlert, WifiOff } from 'lucide-react';
import { PATIENT_PAGE_ID_RE } from '@casecapture/shared';
import { Button } from '@/ui/primitives';
import { ShareDecryptError, ShareFormatError, ShareKeyError, decryptHtml, hasWebCrypto, importKey } from '@/features/share/crypto';
import { fetchPublicPatientPage } from './api';
import { VIEW_WORDS } from './viewWords';
import { parseViewHash, phoneLanguage, pickLanguage, withLanguage } from './viewLang';
import { TranslateControl } from './TranslateControl';
import { downloadText, handleFrameMessage } from './retention/actions';
import type { CardName } from './retention/cards';
import { parseFrameMessage, parseFramePosition, type FramePosition } from './retention/messages';
import { useLivePage } from '@/features/share/liveMeta';
import { UpdatedNote } from '@/features/share/UpdatedNote';
import { readMemory, writeMemory } from './retention/memory';
import { prepare, resolveRetention, type Retention } from './retention/open';
import { startVisit, tapOf, type VisitTracker } from './retention/visits';
import { scrollFromMessage } from '@/features/share/visit';
import { postAnswer } from './retention/patientApi';
import { sealAnswer } from './retention/answerBox';
import { disableNotifications, enableNotifications, isIos, readEnv, refreshRecord, swapManifest } from './retention/patientPush';
import { LOADER_APP_PCT, LOADER_DOWNLOAD_END, LOADER_UNLOCK_END, afterPaint, downloadMeter, loaderDone, loaderFail, loaderSet } from '@/lib/bootLoader';

type View = { kind: 'loading' } | { kind: 'noKey' } | { kind: 'noCrypto' } | { kind: 'offline' } | { kind: 'gone' } | { kind: 'badKey' } | { kind: 'ready'; html: string; retention: Retention | null; rev: number | null };

/** Download the page, open it with the key and learn what the phone can do for its cards: the same steps for the first open and for a newer copy swapped in later. */
async function fetchReady(id: string, key: CryptoKey, onProgress?: (fraction: number | null) => void): Promise<View> {
  let bytes: Uint8Array | 'gone';
  let rev: number | null = null;
  try {
    bytes = await fetchPublicPatientPage(id, onProgress, (i) => {
      rev = i.rev;
    });
  } catch {
    return { kind: 'offline' };
  }
  if (bytes === 'gone') return { kind: 'gone' };
  loaderSet(LOADER_DOWNLOAD_END, 'unlock');
  try {
    const html = await decryptHtml(bytes, key);
    loaderSet(LOADER_UNLOCK_END, 'almost');
    // The cards that bring the patient back (only a page that carries them): what this phone can do is learned BEFORE the page is drawn, so nothing jumps afterwards.
    return { kind: 'ready', html, retention: await resolveRetention(id, html), rev };
  } catch (e) {
    return e instanceof ShareDecryptError || e instanceof ShareFormatError ? { kind: 'badKey' } : { kind: 'offline' };
  }
}

/**
 * One download per open while the page is on screen (React may run the effect twice in development, and the server counts every download as an
 * open: a second request would only inflate the number the dentist sees). Nothing is kept afterwards: the next open asks the server again, so the
 * patient always sees the latest update.
 */
const inflight = new Map<string, Promise<View>>();
function open(id: string, keyB64: string): Promise<View> {
  const k = `${id}#${keyB64}`;
  let p = inflight.get(k);
  if (!p) {
    p = (async (): Promise<View> => {
      // Everything that can be checked on this device comes BEFORE the download.
      let key: CryptoKey;
      try {
        key = await importKey(keyB64);
      } catch (e) {
        return e instanceof ShareKeyError ? { kind: 'noKey' } : { kind: 'noCrypto' };
      }
      // the loading screen of the link (index.html) follows the download: real bytes when the server says the size, else a slow creep
      const meter = downloadMeter();
      try {
        return await fetchReady(id, key, meter.onProgress);
      } finally {
        meter.stop();
      }
    })().finally(() => inflight.delete(k));
    inflight.set(k, p);
  }
  return p;
}

/** A message written in Arabic and in English on the same screen: the viewer cannot know the page's language before it has decrypted it. */
function StateScreen({ icon, words, action }: { icon: ReactNode; words: { ar: { title: string; body?: string }; en: { title: string; body?: string } }; action?: ReactNode }) {
  return (
    <main className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 py-10">
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent-text">{icon}</span>
        <section lang="ar" dir="rtl" className="w-full" data-lang="ar">
          <h1 className="text-[19px] font-bold leading-snug text-ink">{words.ar.title}</h1>
          {words.ar.body && <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{words.ar.body}</p>}
        </section>
        <hr className="my-4 w-16 border-line" />
        <section lang="en" dir="ltr" className="w-full" data-lang="en">
          <h2 className="text-[17px] font-bold leading-snug text-ink">{words.en.title}</h2>
          {words.en.body && <p className="mt-1.5 text-[14.5px] leading-relaxed text-ink-2">{words.en.body}</p>}
        </section>
        {action && <div className="mt-5">{action}</div>}
      </div>
    </main>
  );
}

/**
 * The page a patient's link opens (`/p/<id>#<key>`, or `#<key>&l=en|ar` when the dentist's language travels with it). Public, and nothing else: no app around it, no sign-up bar, and only anonymous counts of the visit
 * (how long, how far, what kind of screen, which card was tapped; `retention/visits.ts`: a random id the phone made up, never a word the patient typed). The encrypted
 * page is downloaded fresh, opened with the key from the address after the `#` (which no request carries) and shown in a frame that can never reach this app: the page is plain HTML and CSS, and the sandbox has
 * no `allow-same-origin`. A page that carries the cards that bring the patient back (visit, care, rating, notifications) is shown with ONE small script this parent adds, which only reports taps with `postMessage`
 * (`retention/`): the sandbox then has `allow-scripts` (and still no `allow-same-origin`), every message is validated here, and an answer leaves this phone locked for the dentist.
 */
export default function PatientViewPage() {
  const { id = '' } = useParams();
  const { hash } = useLocation();
  // The part after the `#` is the key, then (optionally) the language the dentist sent the page in. No server ever sees either.
  const { key, lang: sentLang } = useMemo(() => parseViewHash(hash), [hash]);
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // The phone's own translation of the copy being read (the patient's choice, never automatic); null = the page as it was sent.
  const [translated, setTranslated] = useState<string | null>(null);
  // A newer copy swapped in while the page is open: where the frame was scrolled and which language it showed are kept (the frame's script reports them), and the quiet note says it happened.
  const [swapLang, setSwapLang] = useState<'en' | 'ar' | null>(null);
  const position = useRef<FramePosition | null>(null);
  const restore = useRef<FramePosition | null>(null);
  const [updatedNote, setUpdatedNote] = useState(false);
  const language = pickLanguage(sentLang, phoneLanguage());
  const prepared = useMemo(() => (view.kind === 'ready' ? (view.retention ? prepare(view.html, view.retention, id) : { html: view.html, decision: null }) : null), [view, id]);
  const original = useMemo(() => (prepared ? withLanguage(prepared.html, swapLang ?? language) : ''), [prepared, language, swapLang]);
  const retention = view.kind === 'ready' ? view.retention : null;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The anonymous counts of this visit (started once the page is on screen).
  const tracker = useRef<VisitTracker | null>(null);
  const lastDecision = useRef(prepared?.decision ?? null);
  lastDecision.current = prepared?.decision ?? null;
  const langRef = useRef(language);
  langRef.current = language;

  // The tab says what this is, never who the patient is; search engines are asked to keep the page out.
  useEffect(() => {
    const prev = document.title;
    document.title = VIEW_WORDS.docTitle;
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      document.title = prev;
      meta.remove();
    };
  }, []);

  // The loading screen of the link (index.html): this route is on screen (45), then the page is drawn (100, it fades out) or something went wrong (it steps aside).
  useEffect(() => {
    loaderSet(LOADER_APP_PCT, 'app');
  }, []);
  useEffect(() => {
    if (view.kind === 'ready') return afterPaint(loaderDone);
    if (view.kind !== 'loading') loaderFail();
    return undefined;
  }, [view.kind]);

  // The taps the page's frame reports (cards of the visit, care, rating, notifications). Every message is checked: it must come from this frame's own window and have exactly the shape `messages.ts` allows.
  const show = useCallback((card: CardName, state: string) => frameRef.current?.contentWindow?.postMessage({ cc: 2, card, s: state }, '*'), []);
  useEffect(() => {
    if (!retention) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const say = (text: string) => {
      setNotice(text);
      clearTimeout(timer);
      timer = setTimeout(() => setNotice(null), 6000);
    };
    const onMessage = (e: MessageEvent) => {
      const msg = parseFrameMessage(e.data, e.source, frameRef.current?.contentWindow);
      const decision = lastDecision.current;
      if (!msg || !decision) return;
      const tapped = tapOf(msg);
      if (tapped) tracker.current?.tap(tapped);
      void handleFrameMessage(msg, {
        pageId: id,
        facts: retention.facts,
        decision,
        lang: langRef.current,
        now: () => Date.now(),
        memory: () => readMemory(id),
        remember: (patch) => void writeMemory(id, patch),
        send: async (answer, urgent, low) => {
          if (!retention.ownerKey) return false;
          try {
            return await postAnswer(id, await sealAnswer(retention.ownerKey, answer), urgent, low === true);
          } catch {
            return false;
          }
        },
        copy: async (text) => {
          try {
            await navigator.clipboard.writeText(text);
            return true;
          } catch {
            return false;
          }
        },
        show,
        say,
        download: (name, text) => downloadText(name, text),
        enable: async (pageId, rec) => {
          const r = await enableNotifications(pageId, rec);
          if (r === 'on') tracker.current?.tap('notify');
          return r;
        },
        disable: async (pageId) => {
          await disableNotifications(pageId);
          tracker.current?.tap('notify_off');
        },
        url: window.location.href,
      });
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
    };
  }, [retention, id, show]);

  // The anonymous counts of this visit: once the page is on screen. How far it was read comes from the frame's scroll probe (only a page that carries the cards runs a script; the others cannot say).
  useEffect(() => {
    if (view.kind !== 'ready') return undefined;
    const t = startVisit(id);
    tracker.current = t;
    if (view.retention?.support === 'on') t.tap('notify');
    const onScroll = (e: MessageEvent) => {
      if (!e.source || e.source !== frameRef.current?.contentWindow) return;
      const pct = scrollFromMessage(e.data);
      if (pct !== null) t.scroll(pct);
    };
    window.addEventListener('message', onScroll);
    return () => {
      window.removeEventListener('message', onScroll);
      t.stop();
      if (tracker.current === t) tracker.current = null;
    };
  }, [view, id]);

  // iPhone: the Home Screen icon of this page carries the clinic's name and opens THIS page; with notifications on, the phone's own record (for the service worker) is kept fresh.
  useEffect(() => {
    if (!retention?.facts.on.notify) return undefined;
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const before = link?.getAttribute('href') ?? null;
    const env = readEnv();
    if (isIos(env.ua)) swapManifest(document, retention.facts.clinic, window.location.href, window.location.origin);
    if (retention.support === 'on') void refreshRecord(id, { clinic: retention.facts.clinic, url: window.location.href, lang: langRef.current });
    return () => {
      const now = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
      if (before !== null && now) now.setAttribute('href', before);
    };
  }, [retention, id]);

  // Where the page's frame is scrolled and which language it shows (only a page that carries the cards' script can say).
  useEffect(() => {
    const onPosition = (e: MessageEvent) => {
      const pos = parseFramePosition(e.data, e.source, frameRef.current?.contentWindow);
      if (pos) position.current = pos;
    };
    window.addEventListener('message', onPosition);
    return () => window.removeEventListener('message', onPosition);
  }, []);

  // The page on screen asks, every half minute while it is visible, whether a newer copy exists (see features/share/liveMeta.ts) and swaps it in without reloading anything.
  const viewRef = useRef(view);
  viewRef.current = view;
  const viewRev = view.kind === 'ready' ? view.rev : null;
  const refreshing = useRef(false);
  const refresh = useCallback(async () => {
    if (refreshing.current || !key || !PATIENT_PAGE_ID_RE.test(id)) return;
    refreshing.current = true;
    try {
      const next = await fetchReady(id, await importKey(key));
      if (next.kind !== 'ready') return; // a hiccup, or the page has gone: the page on screen stays as it is, readable
      const cur = viewRef.current;
      if (cur.kind !== 'ready') return;
      // The same page again (the dentist's device sent it twice): only the version moves.
      if (cur.html === next.html) {
        setView({ ...cur, rev: next.rev });
        return;
      }
      restore.current = position.current;
      setSwapLang(position.current?.lg ?? null);
      setTranslated(null);
      setUpdatedNote(true);
      setView(next);
    } catch {
      /* the page on screen stays as it is; the next look tries again */
    } finally {
      refreshing.current = false;
    }
  }, [id, key]);
  useLivePage({ metaUrl: view.kind === 'ready' && key ? `/v1/public/patient-page/${id}/meta` : null, rev: viewRev, pageId: id, onChange: () => void refresh() });
  const doneNote = useCallback(() => setUpdatedNote(false), []);

  useEffect(() => {
    let live = true;
    const done = (v: View) => live && setView(v);
    setView({ kind: 'loading' });
    setTranslated(null);
    setSwapLang(null);
    restore.current = null;
    position.current = null;
    if (!PATIENT_PAGE_ID_RE.test(id)) done({ kind: 'gone' });
    else if (!key) done({ kind: 'noKey' });
    else if (!hasWebCrypto()) done({ kind: 'noCrypto' });
    else void open(id, key).then(done);
    return () => {
      live = false;
    };
  }, [id, key, attempt]);

  return (
    <div className="flex h-dvh flex-col bg-bg" data-patient-view={view.kind}>
      {view.kind === 'loading' && (
        <main className="grid min-h-0 flex-1 place-items-center px-6" role="status" aria-live="polite">
          <div className="flex flex-col items-center gap-1 text-center text-ink-2">
            <LoaderCircle className="mb-2 size-6 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
            <p lang="ar" dir="rtl" className="text-[15px]">
              {VIEW_WORDS.loading.ar.title}
            </p>
            <p lang="en" dir="ltr" className="text-[14px]">
              {VIEW_WORDS.loading.en.title}
            </p>
          </div>
        </main>
      )}
      {view.kind === 'noKey' && <StateScreen icon={<Link2Off className="size-7" aria-hidden />} words={VIEW_WORDS.noKey} />}
      {view.kind === 'noCrypto' && <StateScreen icon={<ShieldAlert className="size-7" aria-hidden />} words={VIEW_WORDS.noCrypto} />}
      {view.kind === 'gone' && <StateScreen icon={<Link2Off className="size-7" aria-hidden />} words={VIEW_WORDS.gone} />}
      {view.kind === 'badKey' && <StateScreen icon={<Lock className="size-7" aria-hidden />} words={VIEW_WORDS.badKey} />}
      {view.kind === 'offline' && (
        <StateScreen
          icon={<WifiOff className="size-7" aria-hidden />}
          words={VIEW_WORDS.offline}
          action={
            <Button variant="primary" onClick={() => setAttempt((n) => n + 1)} data-testid="pv-retry">
              {VIEW_WORDS.retry.ar} · {VIEW_WORDS.retry.en}
            </Button>
          }
        />
      )}
      {/* No allow-same-origin, ever. A page without cards has no allow-scripts either: it is plain HTML and CSS. A page with cards gets ONE script (added by this parent, `retention/frameScript.ts`) that only reports taps. allow-popups lets its links (WhatsApp, Google, "Made with CaseCapture") open in a new tab. */}
      {view.kind === 'ready' && (
        <div className="relative min-h-0 flex-1">
          <iframe
            title={VIEW_WORDS.frame}
            ref={frameRef}
            sandbox={retention ? 'allow-scripts allow-popups allow-popups-to-escape-sandbox' : 'allow-popups allow-popups-to-escape-sandbox'}
            srcDoc={translated ?? original}
            referrerPolicy="no-referrer"
            className="size-full border-0 bg-bg"
            data-testid="pv-frame"
            onLoad={() => {
              // A newer copy was just swapped in: the page goes back to where the patient was reading.
              const at = restore.current;
              restore.current = null;
              if (at && at.y > 0) frameRef.current?.contentWindow?.postMessage({ cc: 4, y: at.y }, '*');
            }}
          />
          <UpdatedNote show={updatedNote} onDone={doneNote} className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] start-4 z-10">
            <span lang="ar" dir="rtl">
              {VIEW_WORDS.updated.ar}
            </span>
            {' · '}
            <span lang="en" dir="ltr">
              {VIEW_WORDS.updated.en}
            </span>
          </UpdatedNote>
          <TranslateControl html={original} source={language} translated={translated !== null} onTranslated={setTranslated} onRestore={() => setTranslated(null)} />
          {notice && (
            <p role="status" className="pointer-events-none absolute inset-x-4 bottom-4 mx-auto max-w-sm rounded-xl bg-ink px-4 py-3 text-center text-[15px] font-semibold text-bg shadow-lg" data-testid="pv-notice">
              {notice}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { Link2Off, LoaderCircle, Lock, ShieldAlert, WifiOff } from 'lucide-react';
import { PATIENT_PAGE_ID_RE } from '@casecapture/shared';
import { Button } from '@/ui/primitives';
import { ShareDecryptError, ShareFormatError, ShareKeyError, decryptHtml, hasWebCrypto, importKey } from '@/features/share/crypto';
import { fetchPublicPatientPage } from './api';
import { VIEW_WORDS } from './viewWords';
import { parseViewHash, phoneLanguage, pickLanguage, withLanguage } from './viewLang';
import { TranslateControl } from './TranslateControl';
import { LOADER_APP_PCT, LOADER_DOWNLOAD_END, LOADER_UNLOCK_END, afterPaint, downloadMeter, loaderDone, loaderFail, loaderSet } from '@/lib/bootLoader';

type View = { kind: 'loading' } | { kind: 'noKey' } | { kind: 'noCrypto' } | { kind: 'offline' } | { kind: 'gone' } | { kind: 'badKey' } | { kind: 'ready'; html: string };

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
      let bytes: Uint8Array | 'gone';
      // the loading screen of the link (index.html) follows the download: real bytes when the server says the size, else a slow creep
      const meter = downloadMeter();
      try {
        bytes = await fetchPublicPatientPage(id, meter.onProgress);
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
        return { kind: 'ready', html };
      } catch (e) {
        return e instanceof ShareDecryptError || e instanceof ShareFormatError ? { kind: 'badKey' } : { kind: 'offline' };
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
 * The page a patient's link opens (`/p/<id>#<key>`, or `#<key>&l=en|ar` when the dentist's language travels with it). Public, and nothing else: no app around it, no sign-up bar, no counting of any kind. The encrypted
 * page is downloaded fresh, opened with the key from the address after the `#` (which no request carries) and shown in a frame that can neither run
 * scripts nor reach this app: the page is plain HTML and CSS, and the sandbox has no `allow-scripts` and no `allow-same-origin`.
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
  const language = pickLanguage(sentLang, phoneLanguage());
  const original = useMemo(() => (view.kind === 'ready' ? withLanguage(view.html, language) : ''), [view, language]);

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

  useEffect(() => {
    let live = true;
    const done = (v: View) => live && setView(v);
    setView({ kind: 'loading' });
    setTranslated(null);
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
      {/* No allow-scripts and no allow-same-origin: the page is plain HTML and CSS. allow-popups only lets its two links ("I have a question" and "Made with CaseCapture") open in a new tab. */}
      {view.kind === 'ready' && (
        <div className="relative min-h-0 flex-1">
          <iframe
            title={VIEW_WORDS.frame}
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            srcDoc={translated ?? original}
            referrerPolicy="no-referrer"
            className="size-full border-0 bg-bg"
            data-testid="pv-frame"
          />
          <TranslateControl html={original} source={language} translated={translated !== null} onTranslated={setTranslated} onRestore={() => setTranslated(null)} />
        </div>
      )}
    </div>
  );
}

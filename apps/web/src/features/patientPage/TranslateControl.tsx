import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { Check, Languages, LoaderCircle, RotateCcw } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { useMotionMode } from '@/features/motion/motion';
import { VIEW_WORDS } from './viewWords';
import { phoneLanguage, type PageLang } from './viewLang';
import { TranslationCancelled, getEngine, offerFor, phoneTags, translatePage, type Offer } from './viewTranslate';

const W = VIEW_WORDS.translate;

/** The name of a language, written in that language ("español"); the country part of the phone's setting is left out to keep it short. */
function languageName(tag: string): string {
  const base = tag.split('-')[0]!;
  try {
    return new Intl.DisplayNames([base], { type: 'language' }).of(base) ?? base;
  } catch {
    return base;
  }
}

/** A button's words in both languages, the phone's first, on two lines so that a long language name never gets cut. */
function TwoLines({ first, a, b }: { first: PageLang; a: string; b: string }) {
  return (
    <span className="flex min-w-0 flex-col items-center gap-0.5 py-0.5 text-center leading-snug">
      <span lang={first} dir={first === 'ar' ? 'rtl' : 'ltr'}>
        {a}
      </span>
      <span lang={first === 'ar' ? 'en' : 'ar'} dir={first === 'ar' ? 'ltr' : 'rtl'} className="text-[12.5px] font-normal opacity-90">
        {b}
      </span>
    </span>
  );
}

const wideButton = '!h-auto min-h-11 w-full whitespace-normal !px-4 py-2';

/** One message in both languages, the phone's first: the viewer cannot know which one the patient reads best, so it shows both like the error screens do. */
function Both({ first, children }: { first: PageLang; children: (lang: PageLang) => ReactNode }) {
  const order: PageLang[] = first === 'ar' ? ['ar', 'en'] : ['en', 'ar'];
  return (
    <div className="flex flex-col gap-2.5">
      {order.map((l, i) => (
        <div key={l} lang={l} dir={l === 'ar' ? 'rtl' : 'ltr'} data-lang={l} className={i === 0 ? '' : 'border-t border-line pt-2.5'}>
          {children(l)}
        </div>
      ))}
    </div>
  );
}

const p1 = 'text-[15px] leading-relaxed text-ink';
const p2 = 'text-[13.5px] leading-relaxed text-ink-2';

/**
 * The patient's own "Read in your language": one round globe button over the page, and a bottom sheet behind it. Only the patient's tap starts anything.
 *   - A phone whose browser has its own translator (Chrome 138 and newer): the text of the copy being read is translated there, on the phone, and the
 *     page is shown again with it; "Show original" brings the first page back. Nothing is sent to anyone.
 *   - Any other phone: two plain steps for the browser's own Translate, and the honest line that the browser then sends the text to its maker's service.
 * `html` is the page as it opens (the language already chosen), `source` the copy being read.
 */
export function TranslateControl({ html, source, translated, onTranslated, onRestore }: { html: string; source: PageLang; translated: boolean; onTranslated: (html: string) => void; onRestore: () => void }) {
  const m = useMotionMode();
  const [open, setOpen] = useState(false);
  const first = useMemo(() => phoneLanguage(), []);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [phase, setPhase] = useState<'idle' | 'working' | 'failed'>('idle');
  const [download, setDownload] = useState<number | null>(null);
  const [share, setShare] = useState(0);
  const run = useRef(0);

  // Looking at what the phone can do costs nothing and sends nothing; it happens when the sheet opens.
  useEffect(() => {
    if (!open || translated) return;
    let live = true;
    setOffer(null);
    void offerFor(source, phoneTags(), getEngine()).then((o) => live && setOffer(o));
    return () => {
      live = false;
    };
  }, [open, translated, source]);

  const close = (o: boolean) => {
    setOpen(o);
    if (!o && phase === 'working') {
      run.current++;
      setPhase('idle');
      setDownload(null);
    }
  };

  const translate = async () => {
    const engine = getEngine();
    if (!engine || offer?.kind !== 'device') return;
    const mine = ++run.current;
    const stale = () => run.current !== mine;
    setPhase('working');
    setShare(0);
    setDownload(null);
    try {
      // the first call must come straight from the tap: the browser asks for it before it starts a download
      const translator = await engine.create(source, offer.target, (f) => !stale() && setDownload(f));
      if (stale()) return translator.destroy?.();
      setDownload(null);
      let out: string;
      try {
        out = await translatePage(html, source, offer.target, translator, { onProgress: (f) => !stale() && setShare(f), cancelled: stale });
      } finally {
        translator.destroy?.();
      }
      if (stale()) return;
      setPhase('idle');
      onTranslated(out);
    } catch (e) {
      if (e instanceof TranslationCancelled || stale()) return;
      setPhase('failed');
    }
  };

  const other: PageLang = first === 'ar' ? 'en' : 'ar';
  const label = `${W[first].label} · ${W[other].label}`;
  const downloading = phase === 'working' && download !== null;

  return (
    <>
      <motion.button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        data-testid="pv-translate"
        data-translated={translated ? 'true' : undefined}
        className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] end-4 z-10 grid size-11 place-items-center rounded-full border border-line bg-surface text-ink shadow-lg transition-colors duration-150 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40 data-[translated=true]:border-accent data-[translated=true]:text-accent-text"
        initial={{ opacity: 0, y: m.y(8), scale: m.s(0.92) }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: m.d(0.2), ease: [0.2, 0.8, 0.2, 1] }}
      >
        <Languages className="size-5" aria-hidden />
      </motion.button>
      <Dialog open={open} onOpenChange={close} sheet size="sm" title={label}>
        <div className="flex flex-col gap-4 pb-1" data-testid="pv-translate-sheet" data-state={translated ? 'translated' : phase === 'working' ? 'working' : (offer?.kind ?? 'checking')}>
          {translated ? (
            <>
              <p className="flex items-center gap-2 text-[15px] font-semibold text-ink" role="status">
                <Check className="size-5 shrink-0 text-ok" aria-hidden />
                <span>
                  {W[first].done} · {W[other].done}
                </span>
              </p>
              <Button variant="secondary" className={wideButton} icon={<RotateCcw className="size-4 shrink-0" aria-hidden />} onClick={onRestore} data-testid="pv-original">
                <TwoLines first={first} a={W[first].showOriginal} b={W[other].showOriginal} />
              </Button>
            </>
          ) : offer === null ? (
            <p className="flex items-center gap-2 text-[14px] text-ink-2" role="status">
              <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
              {W[first].checking}
            </p>
          ) : offer.kind === 'device' ? (
            <>
              <Both first={first}>
                {(l) => (
                  <>
                    <p className={p1}>{W[l].device}</p>
                    {offer.availability !== 'available' && <p className={`mt-1.5 ${p2}`}>{W[l].download}</p>}
                  </>
                )}
              </Both>
              {phase === 'working' ? (
                <div className="flex flex-col gap-2" role="status" aria-live="polite" data-testid="pv-working">
                  <p className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                    <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                    {downloading ? W[first].downloading(Math.round((download ?? 0) * 100)) : W[first].working}
                  </p>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                    <div className="h-full rounded-full bg-accent transition-[width] duration-200 ease-out" style={{ width: `${Math.round((downloading ? (download ?? 0) : share) * 100)}%` }} />
                  </div>
                </div>
              ) : (
                <>
                  {phase === 'failed' && (
                    <p className="text-[14px] font-semibold text-danger" role="alert">
                      {W[first].failed}
                    </p>
                  )}
                  <Button variant="primary" className={wideButton} icon={<Languages className="size-4 shrink-0" aria-hidden />} onClick={() => void translate()} data-testid="pv-translate-go">
                    <TwoLines first={first} a={W[first].go(languageName(offer.target))} b={W[other].go(languageName(offer.target))} />
                  </Button>
                </>
              )}
            </>
          ) : (
            <Both first={first}>
              {(l) => (
                <>
                  <p className={p1}>{W[l].browser}</p>
                  <ul className={`mt-1.5 list-disc ps-5 ${p1}`}>
                    <li>{W[l].chrome}</li>
                    <li>{W[l].safari}</li>
                  </ul>
                  <p className={`mt-2 ${p2}`}>{W[l].honest}</p>
                </>
              )}
            </Both>
          )}
        </div>
      </Dialog>
    </>
  );
}

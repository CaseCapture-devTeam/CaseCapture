/**
 * "Read in your language" on the patient's own phone. The browser of some phones (Chrome 138 and newer) can translate text by itself, with a small language
 * pack kept on the device: nothing is sent anywhere, least of all to CaseCapture. This file finds that translator, and translates the TEXT of the page
 * the patient is reading; it is only ever started by the patient tapping the button.
 *
 * Names, tooth numbers and counts carry `translate="no"` in the page and are left exactly as written. No network call is made here: the translator is the
 * browser's, and this code has no `fetch`.
 */
import type { PageLang } from './viewLang';

export type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

export interface TranslatorLike {
  translate(text: string): Promise<string>;
  destroy?(): void;
}

/** What the page needs of a translator, whichever shape the browser has (the current `Translator`, or the older `translation.createTranslator`). */
export interface TranslationEngine {
  availability(source: string, target: string): Promise<Availability>;
  create(source: string, target: string, onProgress?: (fraction: number) => void): Promise<TranslatorLike>;
}

interface NewApi {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
  create(o: { sourceLanguage: string; targetLanguage: string; monitor?: (m: EventTarget) => void }): Promise<TranslatorLike>;
}
interface OldApi {
  canTranslate(o: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
  createTranslator(o: { sourceLanguage: string; targetLanguage: string; monitor?: (m: EventTarget) => void }): Promise<TranslatorLike>;
}
interface Scope {
  Translator?: NewApi;
  translation?: OldApi;
}

const NEW_ANSWERS: readonly Availability[] = ['unavailable', 'downloadable', 'downloading', 'available'];

function monitorOf(onProgress?: (fraction: number) => void): ((m: EventTarget) => void) | undefined {
  if (!onProgress) return undefined;
  return (m) =>
    m.addEventListener('downloadprogress', (e) => {
      const loaded = (e as Event & { loaded?: number }).loaded;
      if (typeof loaded === 'number' && Number.isFinite(loaded)) onProgress(Math.min(1, Math.max(0, loaded)));
    });
}

/** The browser's own translator, or null when it has none (most browsers today). `scope` is only for tests. */
export function getEngine(scope: Scope = globalThis as unknown as Scope): TranslationEngine | null {
  const t = scope.Translator;
  if (t && typeof t.availability === 'function' && typeof t.create === 'function') {
    return {
      async availability(source, target) {
        const a = await t.availability({ sourceLanguage: source, targetLanguage: target });
        return (NEW_ANSWERS as readonly string[]).includes(a) ? (a as Availability) : 'unavailable';
      },
      create: (source, target, onProgress) => t.create({ sourceLanguage: source, targetLanguage: target, monitor: monitorOf(onProgress) }),
    };
  }
  const o = scope.translation;
  if (o && typeof o.canTranslate === 'function' && typeof o.createTranslator === 'function') {
    return {
      async availability(source, target) {
        const a = await o.canTranslate({ sourceLanguage: source, targetLanguage: target });
        return a === 'readily' ? 'available' : a === 'after-download' ? 'downloadable' : 'unavailable';
      },
      create: (source, target, onProgress) => o.createTranslator({ sourceLanguage: source, targetLanguage: target, monitor: monitorOf(onProgress) }),
    };
  }
  return null;
}

/** The phone's language tags, most wanted first: the full tag ("es-419"), then its main part ("es"), without repeats. */
export function targetCandidates(languages: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of languages) {
    const tag = raw.trim().replace(/_/g, '-');
    if (!tag) continue;
    for (const c of [tag, tag.split('-')[0]!]) if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

/** The phone's own languages, as the browser lists them. */
export function phoneTags(nav: Pick<Navigator, 'language' | 'languages'> | undefined = typeof navigator !== 'undefined' ? navigator : undefined): string[] {
  if (!nav) return [];
  return targetCandidates([nav.language, ...(nav.languages ?? [])].filter((x): x is string => typeof x === 'string'));
}

/** What the translator can do for this page: nothing, or from the copy shown into the phone's language (`target`), which may need a download first. */
export type Offer = { kind: 'none'; reason: 'no-translator' | 'same-language' | 'no-pair' } | { kind: 'device'; target: string; availability: Exclude<Availability, 'unavailable'> };

export async function offerFor(source: PageLang, tags: readonly string[], engine: TranslationEngine | null): Promise<Offer> {
  const wanted = tags[0] ?? '';
  if (!wanted || wanted.split('-')[0] === source) return { kind: 'none', reason: 'same-language' };
  if (!engine) return { kind: 'none', reason: 'no-translator' };
  for (const tag of tags) {
    if (tag.split('-')[0] === source) continue;
    try {
      const a = await engine.availability(source, tag);
      if (a !== 'unavailable') return { kind: 'device', target: tag, availability: a };
    } catch {
      /* a tag this translator does not understand: try the next */
    }
  }
  return { kind: 'none', reason: 'no-pair' };
}

/* ---------------------------------------------- the page's text ---------------------------------------------- */

const SKIP_TAGS = new Set(['svg', 'script', 'style', 'noscript', 'textarea', 'title']);
const RTL = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'sd', 'ug', 'yi']);

/** The text nodes of one copy of the page that may be translated: no node inside `translate="no"`, an image drawing, a script or a style, and no blank one. */
export function translatableNodes(root: Element): Text[] {
  const out: Text[] = [];
  const walk = (el: Element) => {
    if (el.getAttribute('translate') === 'no' || SKIP_TAGS.has(el.localName.toLowerCase())) return;
    for (const n of Array.from(el.childNodes)) {
      if (n.nodeType === 3) {
        if ((n.nodeValue ?? '').trim()) out.push(n as Text);
      } else if (n.nodeType === 1) walk(n as Element);
    }
  };
  walk(root);
  return out;
}

const WS = /^(\s*)([\s\S]*?)(\s*)$/;

export interface TranslateOptions {
  /** How many strings are with the translator at the same time. */
  concurrency?: number;
  /** Called after each string, with the share done (0..1). */
  onProgress?: (fraction: number) => void;
  /** Return true to stop (the patient closed the window or went back to the original). */
  cancelled?: () => boolean;
}

export class TranslationCancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

/**
 * Translates the text of the `source` copy of a decrypted page and gives the page back as HTML (to be set as the frame's `srcdoc`). Equal strings are translated
 * once, the spaces around every string are kept, a string the translator fails on stays as it was; if it fails on every string the whole call fails.
 * Only text nodes change: attributes (labels read aloud, picture descriptions) and everything outside the copy stay as they are.
 */
export async function translatePage(html: string, source: PageLang, target: string, translator: TranslatorLike, opts: TranslateOptions = {}): Promise<string> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const root = doc.querySelector(`.L-${source}`);
  if (!root) throw new Error('no copy to translate');
  const nodes = translatableNodes(root);
  const parts = nodes.map((n) => WS.exec(n.nodeValue ?? '')!);
  const unique = [...new Set(parts.map((p) => p[2]!))];
  const done = new Map<string, string>();
  let failed = 0;
  let finished = 0;
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      if (opts.cancelled?.()) throw new TranslationCancelled();
      const text = unique[next++]!;
      try {
        const out = await translator.translate(text);
        done.set(text, typeof out === 'string' && out.trim() ? out.trim() : text);
      } catch {
        failed++;
        done.set(text, text);
      }
      opts.onProgress?.(++finished / unique.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 4, unique.length)) }, worker));
  if (opts.cancelled?.()) throw new TranslationCancelled();
  if (unique.length && failed === unique.length) throw new Error('the translator failed on every string');
  nodes.forEach((n, i) => {
    const p = parts[i]!;
    n.nodeValue = `${p[1]}${done.get(p[2]!) ?? p[2]}${p[3]}`;
  });
  const base = target.split('-')[0]!.toLowerCase();
  root.setAttribute('lang', target);
  root.setAttribute('dir', RTL.has(base) ? 'rtl' : 'ltr');
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

import { SHARE_ID_RE, SHARE_VISITOR_RE, SHARE_VISIT_MAX_SECONDS, SHARE_ZOOM_LABEL_MAX, type ShareBeaconBody, type ShareCta, type ShareDevice } from '@casecapture/shared';
import { FIT_CSS } from '@/features/export/html/fitCss';
import { SHARE_HIDE_BRAND_CSS, WIDE_CSS } from '@/features/export/html/wideCss';
import { CUE_GENTLE_STYLE, HOW_GLYPH_STYLE, HOW_GLYPH_SVG, HOW_RING_HTML, HOW_RING_STYLE } from './howGlyph';

/**
 * What the PUBLIC share page tells the server about a visit, and how it measures it. The owner learns how many outsiders opened a link, for how
 * long, how far down they read and whether they tapped "Create your free account" or "Log in" - and nothing else: no case, no key, no text of the
 * shared page, nothing from inside the frame except one number (how far it was scrolled). The browser makes up a random visit id and keeps it in
 * its own storage; the id names nobody.
 */

export const VISITOR_STORAGE_KEY = 'share.visitor';
/** A beacon is sent this often while the page is on screen. */
export const BEACON_EVERY_MS = 15_000;

const b64url = (bytes: Uint8Array): string => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** 22 random URL-safe characters (16 random bytes, base64url). */
export function makeVisitorId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}

/** Used when storage is blocked: the same id for the life of this page, never written anywhere. */
let pageVisitor: string | null = null;

/** This browser's visit id; made on first use. A blocked or damaged store falls back to an id for this page view only. */
export function getVisitorId(): string {
  try {
    const kept = localStorage.getItem(VISITOR_STORAGE_KEY);
    if (kept && SHARE_VISITOR_RE.test(kept)) return kept;
    const fresh = makeVisitorId();
    localStorage.setItem(VISITOR_STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return (pageVisitor ??= makeVisitorId());
  }
}

/** The id this browser already carries, or null (never makes one: the sign-up page only passes on what a shared page left). */
export function readVisitorId(): string | null {
  try {
    const kept = localStorage.getItem(VISITOR_STORAGE_KEY);
    return kept && SHARE_VISITOR_RE.test(kept) ? kept : null;
  } catch {
    return null;
  }
}

/**
 * Exactly the fields the server accepts, and nothing else. `cta` is left out unless a button was tapped. `device` (what kind of screen this is) and `zoomed` (the picture groups opened full screen since the
 * last beacon) are the two things a Pro dentist's link insights add: plain words and one small word, never the page's text.
 */
export function beaconBody(visitor: string, seconds: number, scroll: number, cta?: ShareCta, extra: { device?: ShareDevice | null; zoomed?: readonly string[] } = {}): ShareBeaconBody {
  const body: ShareBeaconBody = {
    visitor,
    seconds: Math.min(SHARE_VISIT_MAX_SECONDS, Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))),
    scroll: Math.min(100, Math.max(0, Math.round(Number.isFinite(scroll) ? scroll : 0))),
  };
  if (cta) body.cta = cta;
  if (extra.device) body.device = extra.device;
  const zoomed = (extra.zoomed ?? []).map((z) => z.replace(/\s+/g, ' ').trim().slice(0, SHARE_ZOOM_LABEL_MAX)).filter(Boolean).slice(0, 3);
  if (zoomed.length > 0) body.zoomed = zoomed;
  return body;
}

/**
 * What kind of screen the visitor has, from the browser's own report: touch + a narrow screen = phone, touch + a wide one = tablet, otherwise a computer (PC / laptop). Read here, in the visitor's browser; only the
 * word goes in the beacon. null when the browser says nothing usable.
 */
export function deviceKind(env: { width?: number; touch?: boolean } = {}): ShareDevice | null {
  const width = env.width ?? (typeof window !== 'undefined' ? Math.min(window.screen?.width || window.innerWidth, window.innerWidth || window.screen?.width || 0) : 0);
  const touch = env.touch ?? (typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0);
  if (!Number.isFinite(width) || width <= 0) return null;
  if (touch) return width < 700 ? 'phone' : 'tablet';
  return 'pc';
}

/* ------------------------------ how far down the page was read ------------------------------ */

/**
 * HOW SCROLL DEPTH IS MEASURED. The shared page runs in a sandboxed frame without `allow-same-origin`, so this app can neither read the frame's
 * scroll position nor reach into its document. Instead a tiny script is added at the end of the decrypted page just before it is shown. It only
 * READS the layout (it changes no style, no element, no text) and posts `{ t: 'cc-scroll', pct }` to its parent, at most about 5 times a second and
 * only when the furthest point reached grows. The page lays itself out in one of three ways, and the script looks at the right place for each:
 *  - a vertical list or a horizontal deck: the page's own `.scroller` (scroll position + visible height over the total; in the horizontal deck, `.m-slides`,
 *    the width instead, and the sign of `scrollLeft` is ignored so right-to-left decks work). A vertical list is measured vertically ONLY: its width can
 *    be wider than the screen (a soft glow sticking out) without anything being left to read there;
 *  - the one-section-at-a-time layout (`.m-cinematic`): the position of the active section among all sections;
 *  - a page that fits on one screen (nothing to scroll): 100.
 * Nothing is measured until the frame has loaded and had a moment to lay out, so a page still being drawn is never mistaken for a short one.
 * The parent listens only to messages from its own frame's window, accepts only that exact shape, and clamps the number to 0..100.
 */
export const SCROLL_PROBE = `(function(){try{var max=-1,ready=false,w=0;function r(p,v,t){return t>v+2?(p+v)/t:null}function m(){var c=document.querySelector('.m-cinematic');if(c){var s=c.querySelectorAll('.sec');if(s.length>1){for(var i=0;i<s.length;i++)if(s[i].classList.contains('active'))return(i+1)/s.length;return 0}}var e=document.querySelector('.scroller'),x=null,y=null;if(e){y=r(e.scrollTop,e.clientHeight,e.scrollHeight);if(document.querySelector('.m-slides'))x=r(Math.abs(e.scrollLeft),e.clientWidth,e.scrollWidth)}if(x===null&&y===null){var d=document.scrollingElement||document.documentElement;y=r(d.scrollTop,d.clientHeight,d.scrollHeight)}if(x===null&&y===null)return 1;return Math.max(x||0,y||0)}function s(){if(!ready)return;var p=Math.max(0,Math.min(100,Math.round(m()*100)));if(p>max){max=p;parent.postMessage({t:'cc-scroll',pct:p},'*')}}function t(){var n=Date.now();if(n-w>200){w=n;s()}}function go(){setTimeout(function(){ready=true;s()},1500)}addEventListener('scroll',t,true);addEventListener('keyup',t,true);addEventListener('click',t,true);setInterval(s,1000);if(document.readyState==='complete')go();else addEventListener('load',go)}catch(e){}})();`;

/**
 * Lets the viewer swap a NEWER copy of the page in without the reader losing their place (the page keeps itself up to date while it is open): the frame tells the parent where it is scrolled
 * ({t:'cc-pos', x, y}, after the reader stopped scrolling), and when the new copy has loaded the parent sends {t:'cc-restore', x, y} and the frame scrolls back. Plain ES5; only the parent's own window is believed.
 */
export const POSITION_KEEP = `(function(){try{var P=parent,tm=0;function el(){return document.querySelector('.scroller')||document.scrollingElement||document.documentElement}function say(){var e=el();P.postMessage({t:'cc-pos',x:Math.round(e.scrollLeft),y:Math.round(e.scrollTop)},'*')}addEventListener('scroll',function(){clearTimeout(tm);tm=setTimeout(say,200)},true);addEventListener('message',function(ev){var d=ev.data;if(ev.source!==P||!d||d.t!=='cc-restore')return;var x=+d.x||0,y=+d.y||0;function go(){var e=el();e.scrollLeft=x;e.scrollTop=y}go();setTimeout(go,150);setTimeout(go,600)},false)}catch(e){}})();`;

/** Where the shared page's frame is scrolled, from a message of the frame ({t:'cc-pos', x, y}); null when the message is anything else. */
export function positionFromMessage(data: unknown): { x: number; y: number } | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { t?: unknown; x?: unknown; y?: unknown };
  if (d.t !== 'cc-pos' || typeof d.x !== 'number' || typeof d.y !== 'number' || !Number.isFinite(d.x) || !Number.isFinite(d.y)) return null;
  return { x: Math.min(10_000_000, Math.max(-10_000_000, Math.round(d.x))), y: Math.min(10_000_000, Math.max(0, Math.round(d.y))) };
}

/** The decrypted page with the scroll probe added just before its closing body tag (at the very end when it has none). */
export function injectScrollProbe(html: string): string {
  const tag = `<script>${SCROLL_PROBE}</script>`;
  const tailLen = Math.min(html.length, 4000);
  const at = html.slice(html.length - tailLen).toLowerCase().lastIndexOf('</body');
  if (at < 0) return html + tag;
  const cut = html.length - tailLen + at;
  return html.slice(0, cut) + tag + html.slice(cut);
}

/** The height of the share page's see-through top bar, in px: the case page's own top row starts below it. */
export const SHARE_BAR_PX = 56;

/**
 * A double tap on the shared case must not zoom the page (it jumps the case about and shows it off centre); a pinch still zooms. `manipulation` allows scrolling and pinch
 * zoom and nothing else. The picture viewer keeps its own touch rules (they are narrower still, and a narrower rule wins).
 */
const SHARE_TOUCH_STYLE = '.js .scroller{touch-action:manipulation}';

/**
 * The share page's bar floats over the case, so the case page's own fixed top row (clinic logo, language) moves down by the bar's height, and the frame says when
 * a picture is opened full screen (the viewer's toolbar sits at the top: the bar gets out of its way). Both are for OUR exported page; another page simply has
 * neither `.topbar` nor `#lb` and nothing happens. The text of `FIT_CSS` is added too: a link shared before the page learned to fit a phone holds the older style (stored
 * encrypted, so it cannot be rewritten), and the same rules put it right when it is viewed.
 */
/**
 * The case page's sections leave room at the top for the page's own top row (clinic and "Presented by") when it sits at the top of the screen. The bar above moves that row down by
 * SHARE_BAR_PX, so every section leaves that much more room: without it "Presented by Dr ..." sat over the top of a cover photo. Same numbers as the page's own rules (56 px wide
 * screens, 76 px phones), plus the bar; screen only (print is untouched).
 */
export const SHARE_SECTION_TOP_STYLE = `@media screen{.sec{padding-top:max(8vh,calc(env(safe-area-inset-top,0px) + ${56 + SHARE_BAR_PX}px))!important}}@media screen and (max-width:820px){.sec{padding-top:max(8vh,calc(env(safe-area-inset-top,0px) + ${76 + SHARE_BAR_PX}px))!important}}`;
/**
 * The case page's fixed top row (or, on a Pro link, the viewer's card) names the dentist on every screen, so the closing page does not name them again: its signature line ("Presented by Dr ...") and the clinic's name under the logo are
 * hidden in a shared view; the logo stays. (The page itself, as a file, keeps both.)
 */
export const SHARE_ONE_NAME_CSS = '.presedby,.cl-closing b{display:none!important}';
export const SHARE_BAR_STYLE = `.topbar{top:calc(${SHARE_BAR_PX}px + env(safe-area-inset-top,0px))!important}` + SHARE_SECTION_TOP_STYLE + SHARE_TOUCH_STYLE + FIT_CSS + WIDE_CSS + SHARE_HIDE_BRAND_CSS + SHARE_ONE_NAME_CSS;
/**
 * A link that carries the dentist's identity card (Pro): the viewer's own top bar names the dentist ONCE (logo, name, Pro chip, specialty and city), so the case page's own top row (the clinic's logo and name on one side,
 * "Presented by Dr ..." on the other) is taken away, and the sections need to leave room for the bar only. A Basic link has no card: its page keeps that row, the only place its dentist is named.
 * Screen only (print is untouched: the page prints its own header).
 */
export const SHARE_CARD_STYLE = `@media screen{.topbar{display:none!important}.sec{padding-top:max(8vh,calc(env(safe-area-inset-top,0px) + ${SHARE_BAR_PX + 28}px))!important}}`;
/**
 * The viewer's one bottom bar (the action dock, see ActionDock.tsx) floats over the case, so every section keeps its text clear of it: the room is reserved for good (not only while the bar is on screen), so nothing
 * moves when the bar slides in and nothing is ever covered. The "Scroll" cue of the first screen stands above it too. Screen only.
 */
export const SHARE_DOCK_ROOM_PX = 76;
export const SHARE_DOCK_STYLE = `@media screen{.sec{padding-bottom:max(8vh,calc(env(safe-area-inset-bottom,0px) + ${SHARE_DOCK_ROOM_PX}px))!important}.scrollcue{bottom:calc(env(safe-area-inset-bottom,0px) + ${SHARE_DOCK_ROOM_PX}px)!important}}`;
/**
 * The dentist is named once: a link with no identity card (Basic) keeps the case page's own top row, which can say the same name twice when the clinic is called what the dentist is called (the clinic's name on one side, "Presented by Dr ..."
 * on the other). This small script, added to every shared page (older ones too), hides the clinic's NAME when it is the presenter's name (a title like "Dr." and punctuation do not count), on the top row; the clinic's logo stays. A clinic with a different
 * name keeps both. It only reads two text lines and may set one style; plain ES5.
 */
export const SAME_NAME_PROBE = String.raw`(function(){try{function k(t){return String(t||'').toLowerCase().replace(/^\s*(dr\.?|doctor|د\.?|الدكتورة?|دكتورة?)\s+/,'').replace(/[^a-z0-9؀-ۿ]+/g,'')}var c=document.querySelector('.topbar .clinic b'),p=document.querySelector('.topbar .presenter b');if(c&&p&&k(c.textContent)&&k(c.textContent)===k(p.textContent))c.style.display='none'}catch(e){}})();`;
export const LIGHTBOX_PROBE = `(function(){try{var lb=document.getElementById('lb');if(!lb||!window.MutationObserver)return;var was=null;function lab(){var t='';try{var l=window.__lbList&&window.__lbList();if(l&&l.at>=0)t=l.labels[l.at]||''}catch(e){}return String(t).replace(/\\s+/g,' ').trim().slice(0,${SHARE_ZOOM_LABEL_MAX})}function say(){var on=lb.classList.contains('on');if(on===was)return;was=on;var m={t:'cc-lb',on:on};if(on){var l=lab();if(l)m.label=l}parent.postMessage(m,'*');}new MutationObserver(say).observe(lb,{attributes:true,attributeFilter:['class']});say();}catch(e){}})();`;

/* ------------------------------ the doctor's name, read only here in the browser ------------------------------ */

/**
 * The page the dentist shares names its doctor in a `<meta name="cc-doctor" content="…">` that the share build writes (only when the doctor's name is on the page
 * anyway). It is read HERE, from the decrypted text, to greet the visitor ("Dr … shared this case with you") and to sign the end card. It is never put in a
 * request: the beacons hold only the fields of `beaconBody`.
 */
export const DOCTOR_META = 'cc-doctor';
const DOCTOR_MAX = 80;

const escAttr = (x: string): string => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const unescAttr = (x: string): string => x.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** The meta tag for a doctor's name (`lang` 'ar': the Arabic form of it, for a page that exists in both languages), or '' when there is none. */
export function doctorMeta(name: string, lang?: 'ar'): string {
  const n = name.replace(/\s+/g, ' ').trim().slice(0, DOCTOR_MAX);
  return n ? `<meta name="${DOCTOR_META}${lang === 'ar' ? '-ar' : ''}" content="${escAttr(n)}">` : '';
}

/**
 * A short plain title for the case ("Orthodontics · Crowding": the specialty and the case type, never the patient), in a `<meta name="cc-title">`. A dentist who FOLLOWS the case keeps it on their own
 * device to name the case in their "Followed cases" list; it is read from the decrypted text, here in the browser, and never sent anywhere.
 */
export const TITLE_META = 'cc-title';
const TITLE_MAX = 80;
export function titleMeta(title: string, lang?: 'ar'): string {
  const n = title.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
  return n ? `<meta name="${TITLE_META}${lang === 'ar' ? '-ar' : ''}" content="${escAttr(n)}">` : '';
}
/** The case's short title in the language asked for (the Arabic form when the page has one), else the main one. */
export function titleFromHtml(html: string, lang: 'en' | 'ar' = 'en'): string {
  const head = html.slice(0, 3000);
  const m = (lang === 'ar' ? /<meta\s+name="cc-title-ar"\s+content="([^"]*)"/i.exec(head) : null) ?? /<meta\s+name="cc-title"\s+content="([^"]*)"/i.exec(head);
  return m ? unescAttr(m[1]!).trim().slice(0, TITLE_MAX) : '';
}

/* ------------------------------ the clinic's own bar (Pro), read only here in the browser ------------------------------ */

/**
 * A Pro dentist's link carries the dentist's identity card for a colleague (clinic logo, name, specialty, city) next to CaseCapture's own bar; it is a dentist-to-dentist tool, so there is no booking button. All of it is written by the dentist's device into small
 * `<meta>` tags INSIDE the encrypted page (`cc-clinic`, `cc-logo`, `cc-brand`, `cc-spec`, `cc-spec-ar`, `cc-city`, `cc-pro` (the small "CaseCapture Pro" chip: the card exists for Pro links only) and `cc-ask` when the dentist can take questions), so it reaches us only as part of the ciphertext and is read
 * here, from the decrypted text, in the browser. Nothing of it is ever put in a request.
 */
export interface ClinicMeta {
  name: string;
  /** A small data URL (png / jpeg / webp), '' = none. */
  logo: string;
  /** Two colours, `#rrggbb`: the bar and its button. */
  primary: string;
  accent: string;
  /** The dentist's specialty in English and in Arabic, '' = none. */
  specialty: string;
  specialtyAr: string;
  /** The dentist's city, '' = none. */
  city: string;
  /** The page was made by a Pro dentist: the card shows the small "CaseCapture Pro" chip (a membership mark, never a claim of credentials). */
  pro: boolean;
  /** The page offers "Ask Dr ... about this case". */
  ask: boolean;
}
const CLINIC_NAME_MAX = 60;
const LOGO_MAX_CHARS = 60_000;
const HEX = /^#[0-9a-fA-F]{6}$/;
const LOGO_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function clinicMetas(m: Partial<ClinicMeta>): string {
  const name = (m.name ?? '').replace(/\s+/g, ' ').trim().slice(0, CLINIC_NAME_MAX);
  const tag = (n: string, v: string) => `<meta name="${n}" content="${escAttr(v)}">`;
  const short = (x: string | undefined) => (x ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return [
    name ? tag('cc-clinic', name) : '',
    m.logo && m.logo.length <= LOGO_MAX_CHARS && LOGO_RE.test(m.logo) ? tag('cc-logo', m.logo) : '',
    m.primary && HEX.test(m.primary) && m.accent && HEX.test(m.accent) ? tag('cc-brand', `${m.primary},${m.accent}`) : '',
    short(m.specialty) ? tag('cc-spec', short(m.specialty)) : '',
    short(m.specialtyAr) ? tag('cc-spec-ar', short(m.specialtyAr)) : '',
    short(m.city) ? tag('cc-city', short(m.city)) : '',
    m.pro ? tag('cc-pro', '1') : '',
    m.ask ? tag('cc-ask', '1') : '',
  ].join('');
}

/** The clinic's bar of a decrypted page, or null when the page carries none (a link that is not a Pro clinic link). */
export function clinicFromHtml(html: string): ClinicMeta | null {
  const head = html.slice(0, LOGO_MAX_CHARS + 6000);
  const read = (n: string): string => {
    const m = new RegExp(`<meta\\s+name="${n}"\\s+content="([^"]*)"`, 'i').exec(head);
    return m ? unescAttr(m[1]!).trim() : '';
  };
  const name = read('cc-clinic').slice(0, CLINIC_NAME_MAX);
  if (!name) return null;
  const logo = read('cc-logo');
  const [p, a] = read('cc-brand').split(',');
  return {
    name,
    logo: logo.length <= LOGO_MAX_CHARS && LOGO_RE.test(logo) ? logo : '',
    primary: p && HEX.test(p) ? p : '',
    accent: a && HEX.test(a) ? a : '',
    specialty: read('cc-spec').slice(0, 60),
    specialtyAr: read('cc-spec-ar').slice(0, 60),
    city: read('cc-city').slice(0, 60),
    pro: read('cc-pro') === '1',
    ask: read('cc-ask') === '1',
  };
}

/** The doctor's name the decrypted page carries (as the page prints it, e.g. "Dr. Sara Hassan"), or '' when it carries none. */
export function doctorFromHtml(html: string, lang: 'en' | 'ar' = 'en'): string {
  const head = html.slice(0, 3000);
  const m = (lang === 'ar' ? /<meta\s+name="cc-doctor-ar"\s+content="([^"]*)"/i.exec(head) : null) ?? /<meta\s+name="cc-doctor"\s+content="([^"]*)"/i.exec(head);
  return m ? unescAttr(m[1]!).trim().slice(0, DOCTOR_MAX) : '';
}

/** The page's own language (its `<html lang>`): Arabic or English (the default). */
export function pageLang(html: string): 'en' | 'ar' {
  const m = /<html\b[^>]*?\blang\s*=\s*["']?([a-zA-Z-]+)/i.exec(html.slice(0, 1500));
  return m && m[1]!.toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

/* ------------------------------ the card at the end of the case ------------------------------ */

/** The words of the card. It lives inside the shared page, so it carries its own two small dictionaries (the page's language, not the app's). */
export const END_WORDS = {
  en: {
    label: 'Try CaseCapture',
    line: 'This case was made with CaseCapture in minutes.',
    lineDoctor: '{{doctor}} made this case with CaseCapture in minutes.',
    sub: 'Photos and notes in, a case like this out: slides, PDF and this page.',
    cta: 'Make a case like this, free',
    how: 'How it works',
  },
  ar: {
    label: 'جرّب CaseCapture',
    line: 'أُعدّت هذه الحالة بواسطة CaseCapture في دقائق.',
    lineDoctor: 'أعدّ {{doctor}} هذه الحالة بواسطة CaseCapture في دقائق.',
    sub: 'صور وملاحظات تدخل، وحالة مثل هذه تخرج: عرض تقديمي وPDF وهذه الصفحة.',
    cta: 'اصنع حالة مثل هذه مجانًا',
    how: 'كيف يعمل',
  },
} as const;
/** Where the card's two links go. `via=end` tells the sign-up page which place of the invitation was used. */
export const END_CTA_HREF = '/register?src=share&via=end';
/** The same address with the shared link's public id (never its key), so the dentist who shared this case can be thanked when the visitor signs up. */
export const endCtaHref = (shareId?: string): string => (shareId && SHARE_ID_RE.test(shareId) ? `/register?src=share&sh=${shareId}&via=end` : END_CTA_HREF);
export const END_HOW_HREF = '/how-it-works';

/**
 * The card's look. It uses the case page's OWN colour variables (`--a`, `--ona`, `--ink`, `--mut`, `--card`, `--line`), so it takes on whichever of the page's
 * looks the dentist chose, light or dark; the fallbacks are for a page that has none. Logical properties only (right-to-left follows the page), 44 px targets, a visible
 * focus ring, no animation except the small picture in "How it works" and the golden ring of light round that button (HOW_GLYPH_STYLE, HOW_RING_STYLE: both move on every phone, and 1.6 times slower for people who asked for less motion, see CUE_GENTLE_STYLE), and it is dropped when the page is printed. The bottom margin keeps it clear of the page's fixed "Made with CaseCapture" line.
 */
export const END_CARD_STYLE =
  '.cc-end{box-sizing:border-box;position:relative;z-index:2;width:min(100%,540px);margin:40px auto 56px;padding:22px 20px;border:1px solid var(--line,rgba(127,127,127,.35));border-radius:16px;background:var(--card,transparent);color:var(--ink,inherit);text-align:center;font:inherit}' +
  '.cc-end p{margin:0}.cc-end .cc-l1{font-size:17px;font-weight:700;line-height:1.4}.cc-end .cc-l2{margin-top:6px;font-size:14px;line-height:1.5;color:var(--mut,inherit)}' +
  '.cc-end .cc-b{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-top:16px}' +
  '.cc-end a{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 20px;border-radius:999px;font-size:14.5px;font-weight:700;line-height:1.2;text-decoration:none;text-align:center}' +
  '.cc-end a.cc-cta{background:var(--a,#0780a6);color:var(--ona,#fff)}.cc-end a.cc-how{border:1px solid var(--line,rgba(127,127,127,.5));color:var(--ink,inherit)}' +
  '.cc-end a.cc-how{gap:8px;position:relative}.cc-end a:focus-visible{outline:3px solid var(--ink,currentColor);outline-offset:2px}@media print{.cc-end{display:none!important}}' +
  HOW_GLYPH_STYLE +
  CUE_GENTLE_STYLE +
  HOW_RING_STYLE;

/**
 * Run by the page: the card is moved into the LAST section of the case (the closing page), so it follows the case in every layout the page has (a vertical list, a
 * horizontal deck, one section at a time: there the closing section scrolls by itself when it is taller than the screen). It tells the app when it is on screen
 * (so the slide-up bar stays away) and when its main link is tapped (the frame cannot reach the app's meter itself, so the app counts it).
 */
export const END_CARD_SCRIPT =
  "(function(){try{var c=document.getElementById('cc-end');if(!c)return;var ss=document.querySelectorAll('.sec'),last=ss.length?ss[ss.length-1]:null;if(last&&c.parentNode!==last)last.appendChild(c);" +
  "var a=c.querySelector('.cc-cta');if(a)a.addEventListener('click',function(){parent.postMessage({t:'cc-cta',place:'end'},'*')});" +
  "var cin=!!document.querySelector('.m-cinematic'),near=false,was=false;" +
  "function say(){var on=near&&(!cin||!last||last.classList.contains('active'));if(on===was)return;was=on;parent.postMessage({t:'cc-end',on:on},'*')}" +
  "if(window.IntersectionObserver){new IntersectionObserver(function(es){near=es[es.length-1].intersectionRatio>=0.2;say()},{threshold:[0,0.2,0.5,1]}).observe(c)}" +
  "if(cin&&last&&window.MutationObserver)new MutationObserver(say).observe(last,{attributes:true,attributeFilter:['class']})}catch(e){}})();";

/** The card as markup (style, card, script) for a page in this language and, when the page names one, this doctor (already with its title, e.g. "Dr. Sara"). */
export function endCardHtml(lang: 'en' | 'ar', doctor: string, shareId?: string): string {
  const w = END_WORDS[lang];
  const line = doctor ? w.lineDoctor.replace('{{doctor}}', () => escAttr(doctor)) : w.line;
  return (
    `<style>${END_CARD_STYLE}</style>` +
    `<aside class="cc-end" id="cc-end" lang="${lang}"${lang === 'ar' ? ' dir="rtl"' : ''} aria-label="${escAttr(w.label)}">` +
    `<p class="cc-l1">${line}</p><p class="cc-l2">${escAttr(w.sub)}</p>` +
    `<div class="cc-b"><a class="cc-cta" href="${endCtaHref(shareId).replace(/&/g, '&amp;')}" target="_blank" rel="noopener">${escAttr(w.cta)}</a>` +
    `<a class="cc-how" href="${END_HOW_HREF}" target="_blank" rel="noopener">${HOW_RING_HTML}${HOW_GLYPH_SVG}${escAttr(w.how)}</a></div></aside>` +
    `<script>${END_CARD_SCRIPT}</script>`
  );
}

/**
 * The decrypted page as the share page shows it: the scroll counter, the top row moved below the bar, the "a picture is open" notice and, before the end of the
 * page, the closing card. The ONE place where the shared page is changed. A text with no `</body>` (not a page of ours) gets the style and the two probes at its
 * very end and no card.
 */
export function injectShareFrame(html: string, shareId?: string, opts?: { card?: boolean; dock?: boolean }): string {
  const probed = injectScrollProbe(html);
  const extra = `<style>${SHARE_BAR_STYLE}${opts?.card ? SHARE_CARD_STYLE : ''}${opts?.dock ? SHARE_DOCK_STYLE : ''}</style><script>${LIGHTBOX_PROBE}</script><script>${POSITION_KEEP}</script><script>${SAME_NAME_PROBE}</script>`;
  const tailLen = Math.min(probed.length, 6000);
  const at = probed.slice(probed.length - tailLen).toLowerCase().lastIndexOf('</body');
  if (at < 0) return probed + extra;
  const cut = probed.length - tailLen + at;
  const lang = pageLang(html);
  // (the closing page right above already says "Presented by Dr ...": the card never names the dentist again)
  const card = endCardHtml(lang, '', shareId);
  return probed.slice(0, cut) + card + extra + probed.slice(cut);
}

/** A tap on the card's main link: `{ t: 'cc-cta', place: 'end' }`. Returns the place, or null for anything else. */
export function ctaPlaceFromMessage(data: unknown): 'end' | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { t?: unknown; place?: unknown };
  return d.t === 'cc-cta' && d.place === 'end' ? 'end' : null;
}

/** Whether the closing card is on screen in the frame, from a message of the frame; null when the message is anything else. */
export function endCardFromMessage(data: unknown): boolean | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { t?: unknown; on?: unknown };
  return d.t === 'cc-end' && typeof d.on === 'boolean' ? d.on : null;
}

/**
 * The case page with ONLY the "a picture is open" notice added, just before its closing body tag: what the editor's in-app preview of the page needs (it has
 * no scroll counter and no share bar, but its parent must still know when a photo fills the screen, to keep the app around it from zooming).
 */
export function injectLightboxProbe(html: string): string {
  const tag = `<script>${LIGHTBOX_PROBE}</script>`;
  const tailLen = Math.min(html.length, 6000);
  const at = html.slice(html.length - tailLen).toLowerCase().lastIndexOf('</body');
  if (at < 0) return html + tag;
  const cut = html.length - tailLen + at;
  return html.slice(0, cut) + tag + html.slice(cut);
}

/** The picture group's name of a picture just opened full screen in the frame (`{ t: 'cc-lb', on: true, label }`), or null when the message carries none. */
export function lightboxLabelFromMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { t?: unknown; on?: unknown; label?: unknown };
  if (d.t !== 'cc-lb' || d.on !== true || typeof d.label !== 'string') return null;
  const l = d.label.replace(/\s+/g, ' ').trim().slice(0, SHARE_ZOOM_LABEL_MAX);
  return l || null;
}

/** Whether a picture is open full screen in the frame, from a message of the frame; null when the message is anything else. */
export function lightboxFromMessage(data: unknown): boolean | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { t?: unknown; on?: unknown };
  return d.t === 'cc-lb' && typeof d.on === 'boolean' ? d.on : null;
}

/** The furthest point (0..100) a message from the frame reports, or null when it is anything else. */
export function scrollFromMessage(data: unknown): number | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { t?: unknown; pct?: unknown };
  if (d.t !== 'cc-scroll' || typeof d.pct !== 'number' || !Number.isFinite(d.pct)) return null;
  return Math.min(100, Math.max(0, Math.round(d.pct)));
}

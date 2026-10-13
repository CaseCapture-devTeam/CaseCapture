import { SHARE_VISITOR_RE, SHARE_VISIT_MAX_SECONDS, type ShareBeaconBody, type ShareCta } from '@casecapture/shared';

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

/** Exactly the fields the server accepts, and nothing else. `cta` is left out unless a button was tapped. */
export function beaconBody(visitor: string, seconds: number, scroll: number, cta?: ShareCta): ShareBeaconBody {
  const body: ShareBeaconBody = {
    visitor,
    seconds: Math.min(SHARE_VISIT_MAX_SECONDS, Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))),
    scroll: Math.min(100, Math.max(0, Math.round(Number.isFinite(scroll) ? scroll : 0))),
  };
  if (cta) body.cta = cta;
  return body;
}

/* ------------------------------ how far down the page was read ------------------------------ */

/**
 * HOW SCROLL DEPTH IS MEASURED. The shared page runs in a sandboxed frame without `allow-same-origin`, so this app can neither read the frame's
 * scroll position nor reach into its document. Instead a tiny script is added at the end of the decrypted page just before it is shown. It only
 * READS the layout (it changes no style, no element, no text) and posts `{ t: 'cc-scroll', pct }` to its parent, at most about 5 times a second and
 * only when the furthest point reached grows. The page lays itself out in one of three ways, and the script looks at the right place for each:
 *  - a vertical list or a horizontal deck: the page's own `.scroller` (scroll position + visible height or width, over the total; the sign of
 *    `scrollLeft` is ignored so right-to-left decks work);
 *  - the one-section-at-a-time layout (`.m-cinematic`): the position of the active section among all sections;
 *  - a page that fits on one screen (nothing to scroll): 100.
 * Nothing is measured until the frame has loaded and had a moment to lay out, so a page still being drawn is never mistaken for a short one.
 * The parent listens only to messages from its own frame's window, accepts only that exact shape, and clamps the number to 0..100.
 */
export const SCROLL_PROBE = `(function(){try{var max=-1,ready=false,w=0;function r(p,v,t){return t>v+2?(p+v)/t:null}function m(){var c=document.querySelector('.m-cinematic');if(c){var s=c.querySelectorAll('.sec');if(s.length>1){for(var i=0;i<s.length;i++)if(s[i].classList.contains('active'))return(i+1)/s.length;return 0}}var e=document.querySelector('.scroller'),x=null,y=null;if(e){y=r(e.scrollTop,e.clientHeight,e.scrollHeight);x=r(Math.abs(e.scrollLeft),e.clientWidth,e.scrollWidth)}if(x===null&&y===null){var d=document.scrollingElement||document.documentElement;y=r(d.scrollTop,d.clientHeight,d.scrollHeight)}if(x===null&&y===null)return 1;return Math.max(x||0,y||0)}function s(){if(!ready)return;var p=Math.max(0,Math.min(100,Math.round(m()*100)));if(p>max){max=p;parent.postMessage({t:'cc-scroll',pct:p},'*')}}function t(){var n=Date.now();if(n-w>200){w=n;s()}}function go(){setTimeout(function(){ready=true;s()},1500)}addEventListener('scroll',t,true);addEventListener('keyup',t,true);addEventListener('click',t,true);setInterval(s,1000);if(document.readyState==='complete')go();else addEventListener('load',go)}catch(e){}})();`;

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
 * The share page's bar floats over the case, so the case page's own fixed top row (clinic logo, language) moves down by the bar's height, and the frame says when
 * a picture is opened full screen (the viewer's toolbar sits at the top: the bar gets out of its way). Both are for OUR exported page; another page simply has
 * neither `.topbar` nor `#lb` and nothing happens.
 */
export const SHARE_BAR_STYLE = `.topbar{top:calc(${SHARE_BAR_PX}px + env(safe-area-inset-top,0px))!important}`;
export const LIGHTBOX_PROBE = `(function(){try{var lb=document.getElementById('lb');if(!lb||!window.MutationObserver)return;var was=null;function say(){var on=lb.classList.contains('on');if(on===was)return;was=on;parent.postMessage({t:'cc-lb',on:on},'*');}new MutationObserver(say).observe(lb,{attributes:true,attributeFilter:['class']});say();}catch(e){}})();`;

/** The decrypted page as the share page shows it: the scroll counter, the top row moved below the bar, and the "a picture is open" notice. */
export function injectShareFrame(html: string): string {
  const probed = injectScrollProbe(html);
  const extra = `<style>${SHARE_BAR_STYLE}</style><script>${LIGHTBOX_PROBE}</script>`;
  const tailLen = Math.min(probed.length, 6000);
  const at = probed.slice(probed.length - tailLen).toLowerCase().lastIndexOf('</body');
  if (at < 0) return probed + extra;
  const cut = probed.length - tailLen + at;
  return probed.slice(0, cut) + extra + probed.slice(cut);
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

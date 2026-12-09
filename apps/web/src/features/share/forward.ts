import { SHARE_KEY_CHARS } from './crypto';
import { shareUrl } from './store';

/**
 * FORWARD (the quiet button on the public share page). A colleague who got a case link can pass it on in two taps. What is forwarded is the WHOLE link the
 * viewer opened: this address, `/s/<id>` and the key after `#` (the key lives only in the fragment, which a browser never sends to any server). Nothing here
 * calls our server: the link is built on the device, handed to WhatsApp / the clipboard / the system share sheet by the viewer's own tap, and the only thing
 * we count is that the button was used (a button name in the visit beacon, never the link).
 */

/** The page keeps the key of a link it opened for the life of the tab (next to the page it keeps, see SharePage), for a view whose address lost its `#` part. */
export const shareKeyKey = (id: string): string => `share.key.${id}`;

export function rememberKey(id: string, key: string): void {
  try {
    sessionStorage.setItem(shareKeyKey(id), key);
  } catch {
    /* storage blocked: Forward then needs the key in the address, which is where it normally is */
  }
}

export function recallKey(id: string): string {
  try {
    return sessionStorage.getItem(shareKeyKey(id)) ?? '';
  } catch {
    return '';
  }
}

/** The key shape a link carries (43 base64url characters); anything else is not forwarded. */
const KEY_SHAPE = new RegExp(`^[A-Za-z0-9_-]{${SHARE_KEY_CHARS}}$`);
export const isLinkKey = (key: string): boolean => KEY_SHAPE.test(key);

/**
 * The full link to forward, or null when it cannot be built (no key, a key that is not a link's key, or no address). `origin` is the address the viewer opened
 * the link on (the link works there). The key is always the fragment, never a query.
 */
export function forwardLink(origin: string, id: string, key: string): string | null {
  if (!origin || !id || !isLinkKey(key)) return null;
  return shareUrl(origin, id, key);
}

/** What the sheet shows of the link: the address and the case's code, the key hidden behind "#…" (the whole link is what is sent). */
export function shortLink(url: string): string {
  const at = url.indexOf('#');
  const head = (at < 0 ? url : url.slice(0, at)).replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  return at < 0 ? head : `${head}#…`;
}

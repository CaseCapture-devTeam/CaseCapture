import { SHARE_KEY_CHARS } from './crypto';

/**
 * Reading the address of a shared case as it may arrive. The page's key is only ever in the `#` part of the address, but whoever passed the link on (a chat, a clinic system, a mail program) may have
 * changed it a little: added `&…` or `?…` after the key, a trailing slash or space, written the `#` as `%23`, or folded it into the path. So the key is the first {@link SHARE_KEY_CHARS} key
 * characters after the `#`, and whatever follows is ignored. When there is nothing like a key, the text is handed back as it was (the page then says the link is incomplete and asks for the whole link).
 * Nothing here logs, sends or stores anything.
 */

const KEY_AFTER_HASH = new RegExp(`^[#\\s]*([A-Za-z0-9_-]{${SHARE_KEY_CHARS}})`);

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The key of a `location.hash` (`#<key>…`), or the text without its `#` when it holds no key-shaped text (so a damaged link is still reported as it always was). */
export function keyFromShareHash(hash: string): string {
  const raw = hash.replace(/^#/, '');
  const m = KEY_AFTER_HASH.exec(decoded(raw));
  return m ? m[1]! : raw;
}

/**
 * The link's id and key from the router's `id` and the address's hash. A system that wrote the `#` as `%23` leaves it in the path piece (`/s/<id>%23<key>`): the id is then the piece before it and the
 * key comes from after it. The hash wins when it has a key.
 */
export function readShareAddress(idParam: string, hash: string): { id: string; key: string } {
  const folded = idParam.search(/#|%23/i);
  const id = (folded >= 0 ? idParam.slice(0, folded) : idParam).trim();
  const fromHash = keyFromShareHash(hash);
  if (folded >= 0 && !new RegExp(`^[A-Za-z0-9_-]{${SHARE_KEY_CHARS}}$`).test(fromHash)) {
    const inside = keyFromShareHash(idParam.slice(folded).replace(/^%23/i, '#'));
    if (inside) return { id, key: inside };
  }
  return { id, key: fromHash };
}

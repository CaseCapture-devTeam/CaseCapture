import { PATIENT_PAGE_ID_RE, type PutPushBody } from '@casecapture/shared';
import { fromBase64Url } from '@/features/share/crypto';
import { fetchPushKey, subscribePage, unsubscribePage } from './patientApi';
import type { NotifySupport } from './cards';
import { writeMemory } from './memory';

/**
 * NOTIFICATIONS ON THE PATIENT'S PHONE ("Notify me about my treatment"). The phone subscribes to Web Push, our server keeps that address against the page id only, and the dentist's device decides
 * when to send one. A message carries NO words about the patient: the service worker (`public/push-sw.js`) words it ("News about your treatment") and finds the clinic's name and the way back to the
 * page from a small record that lives ONLY on this phone (`cc-patient-pages` cache): the page's own address with its key, the clinic's name and the language. None of that ever reaches our server.
 *
 * iPhone: web push works only for a page that was added to the Home Screen. So on iOS in a browser tab the card teaches the two steps (`guide`), and the page swaps its manifest for one made right here,
 * with this very address as `start_url` and the clinic as its name, so the icon opens THIS page.
 */

/** The cache the service worker reads (the same name is in public/push-sw.js). One entry per page, keyed by a fake address that is never fetched. */
export const PATIENT_STORE = 'cc-patient-pages';
export const storeKey = (pageId: string): string => `/__pp/${pageId}`;

export interface PatientRecord {
  /** The clinic's name (the notification's title); '' = say nothing special. */
  clinic: string;
  /** The page's full address with its key and language, what a tap opens. */
  url: string;
  lang: 'en' | 'ar';
}

/** What this browser can do. Injectable so the tests can stand in for a phone. */
export interface PushEnv {
  ua: string;
  standalone: boolean;
  hasWorker: boolean;
  hasPush: boolean;
  permission: NotificationPermission | 'unsupported';
}

export function readEnv(): PushEnv {
  const nav = typeof navigator === 'undefined' ? null : navigator;
  const standalone = (() => {
    try {
      return (nav as unknown as { standalone?: boolean } | null)?.standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
    } catch {
      return false;
    }
  })();
  return {
    ua: nav?.userAgent ?? '',
    standalone,
    hasWorker: !!nav && 'serviceWorker' in nav,
    hasPush: typeof window !== 'undefined' && 'PushManager' in window,
    permission: typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  };
}

export const isIos = (ua: string): boolean => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof document !== 'undefined' && 'ontouchend' in document);

/** What the card should offer: ask, teach the Home Screen steps (iPhone in a tab), already on, blocked, or nothing at all (a browser that cannot do it). */
export function supportOf(env: PushEnv, subscribed: boolean): NotifySupport {
  if (isIos(env.ua) && !env.standalone) return 'guide';
  if (!env.hasWorker || !env.hasPush || env.permission === 'unsupported') return 'none';
  if (env.permission === 'denied') return 'blocked';
  if (env.permission === 'granted' && subscribed) return 'on';
  return 'ask';
}

/** Does this browser already hold a push subscription (for any page of ours)? Never throws. */
export async function hasSubscription(): Promise<boolean> {
  try {
    // `getRegistration` answers at once (the worker is registered only after the page is drawn); `ready` would wait for it.
    const reg = await navigator.serviceWorker.getRegistration();
    return !!reg && !!(await reg.pushManager.getSubscription());
  } catch {
    return false;
  }
}

async function putRecord(pageId: string, rec: PatientRecord): Promise<void> {
  try {
    const cache = await caches.open(PATIENT_STORE);
    await cache.put(storeKey(pageId), new Response(JSON.stringify(rec), { headers: { 'Content-Type': 'application/json' } }));
  } catch {
    /* no cache storage: the notification simply carries our name and opens the app's home */
  }
}

async function dropRecord(pageId: string): Promise<void> {
  try {
    await (await caches.open(PATIENT_STORE)).delete(storeKey(pageId));
  } catch {
    /* nothing to forget */
  }
}

export type EnableResult = 'on' | 'blocked' | 'failed';

/**
 * Turn notifications on for this page: ask the phone, subscribe, tell the server, keep the local record. Must be called from the patient's tap. `url` is the page's address as the patient opened it
 * (with the key after the `#`): it stays on the phone.
 */
export async function enableNotifications(pageId: string, rec: PatientRecord): Promise<EnableResult> {
  if (!PATIENT_PAGE_ID_RE.test(pageId)) return 'failed';
  try {
    const permission = typeof Notification !== 'undefined' && Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission === 'denied') return 'blocked';
    if (permission !== 'granted') return 'failed';
    const key = await fetchPushKey();
    if (!key) return 'failed';
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, no) => setTimeout(() => no(new Error('worker_late')), 8000))]);
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(key) as BufferSource }));
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return 'failed';
    const body: PutPushBody = { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, lang: rec.lang };
    if (!(await subscribePage(pageId, body))) return 'failed';
    await putRecord(pageId, rec);
    writeMemory(pageId, { push: true });
    return 'on';
  } catch {
    return 'failed';
  }
}

/** Turn notifications off for this page: the server forgets this phone for the page, the local record goes. (The browser's subscription stays: another page may use it.) */
export async function disableNotifications(pageId: string): Promise<void> {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) await unsubscribePage(pageId, sub.endpoint);
  } catch {
    /* the server forgets a dead address by itself */
  }
  await dropRecord(pageId);
  writeMemory(pageId, { push: false });
}

/** Keep the record fresh (the language the patient reads in, the address) while notifications are on. */
export async function refreshRecord(pageId: string, rec: PatientRecord): Promise<void> {
  await putRecord(pageId, rec);
}

/**
 * The manifest of THIS page, for "Add to Home Screen": a small JSON made here and set as a data address, so the Home Screen icon carries the clinic's name and opens this very page (its
 * `start_url` is the address as it is now, with the key). Returns what it set, or null when the document has no manifest link to replace. Never throws.
 */
export function pageManifest(clinic: string, url: string, origin: string): string {
  const name = (clinic.trim() || 'My treatment').slice(0, 45);
  const json = {
    name,
    short_name: name.slice(0, 12),
    start_url: url,
    scope: `${origin}/p/`,
    display: 'standalone',
    background_color: '#F4F8FA',
    theme_color: '#0780A6',
    icons: [
      { src: `${origin}/icon-192.png`, sizes: '192x192', type: 'image/png' },
      { src: `${origin}/icon-512.png`, sizes: '512x512', type: 'image/png' },
    ],
  };
  return `data:application/manifest+json;charset=utf-8,${encodeURIComponent(JSON.stringify(json))}`;
}

export function swapManifest(doc: Document, clinic: string, url: string, origin: string): string | null {
  try {
    const link = doc.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const href = pageManifest(clinic, url, origin);
    if (link) link.setAttribute('href', href);
    else {
      const el = doc.createElement('link');
      el.rel = 'manifest';
      el.href = href;
      doc.head.appendChild(el);
    }
    return href;
  } catch {
    return null;
  }
}

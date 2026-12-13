import { PATIENT_PAGE_ID_RE, patientOwnerKeyResponseSchema, publicPushKeyResponseSchema, type PutPushBody } from '@casecapture/shared';

/**
 * The calls the PATIENT's page makes (no login, no cookies): the dentist's public key (to lock an answer), the locked answer, the server's push key and the patient's phone address for notifications.
 * Every call is keyed by the page id (random, the capability of the link) and sends nothing about the patient: an answer travels as a lock only the dentist can open.
 */

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' } as const;
const base = (id: string): string => `/v1/public/patient-page/${id}`;
const valid = (id: string): boolean => PATIENT_PAGE_ID_RE.test(id);

/** The dentist's ACCOUNT public key for this page, or null when the page has none (the page then shows no card that needs an answer). Never throws. */
export async function fetchOwnerKey(id: string): Promise<string | null> {
  if (!valid(id)) return null;
  try {
    const res = await fetch(`${base(id)}/owner-key`, { cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const parsed = patientOwnerKeyResponseSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.publicKey : null;
  } catch {
    return null;
  }
}

/** Send one locked answer. True when the server took it. Never throws. */
export async function postAnswer(id: string, box: string, urgent: boolean, low = false): Promise<boolean> {
  if (!valid(id)) return false;
  try {
    const res = await fetch(`${base(id)}/answer`, { method: 'POST', cache: 'no-store', credentials: 'omit', headers: JSON_HEADERS, body: JSON.stringify({ box, ...(urgent ? { urgent: true } : low ? { low: true } : {}) }) });
    return res.ok;
  } catch {
    return false;
  }
}

/** The server's public push key (what a browser needs to subscribe), or null. Never throws. */
export async function fetchPushKey(): Promise<string | null> {
  try {
    const res = await fetch('/v1/public/push-key', { cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const parsed = publicPushKeyResponseSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.key : null;
  } catch {
    return null;
  }
}

/** Remember this phone for the page's notifications. True when the server took it. Never throws. */
export async function subscribePage(id: string, body: PutPushBody): Promise<boolean> {
  if (!valid(id)) return false;
  try {
    const res = await fetch(`${base(id)}/push`, { method: 'POST', cache: 'no-store', credentials: 'omit', headers: JSON_HEADERS, body: JSON.stringify(body) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Forget this phone for the page (idempotent). True when the server answered. Never throws. */
export async function unsubscribePage(id: string, endpoint: string): Promise<boolean> {
  if (!valid(id)) return false;
  try {
    const res = await fetch(`${base(id)}/push`, { method: 'DELETE', cache: 'no-store', credentials: 'omit', headers: JSON_HEADERS, body: JSON.stringify({ endpoint }) });
    return res.ok;
  } catch {
    return false;
  }
}

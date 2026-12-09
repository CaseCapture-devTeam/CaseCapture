import { PATIENT_PAGE_ID_RE, patientPageEndsAt } from '@casecapture/shared';
import { userTimeZone } from '@/lib/dates';
import type { CasePatientPage, CasePatientPageCharge } from '@/domain/types';
import { SHARE_KEY_CHARS, fromBase64Url, toBase64Url } from '@/features/share/crypto';
import { SAY_MAX, type PageSay } from './content';

/**
 * The address a patient opens: the app's own address, the page id, and the key after the `#` (a browser never sends that part to any server). With `lang`, the language the
 * dentist sent it in follows the key inside the same part (`#<key>&l=en`), so the page opens in that language; the id, and so the link, never change.
 */
export const patientPageUrl = (origin: string, id: string, key: string, lang?: 'en' | 'ar'): string => `${origin.replace(/\/+$/, '')}/p/${id}#${key}${lang ? `&l=${lang}` : ''}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** A key written in a link: exactly 43 base64url characters of a 32-byte key (same test as `importKey`, without needing Web Crypto). */
export function isKey(v: unknown): v is string {
  if (typeof v !== 'string' || v.length !== SHARE_KEY_CHARS) return false;
  try {
    const raw = fromBase64Url(v);
    return raw.length === 32 && toBase64Url(raw) === v;
  } catch {
    return false;
  }
}

/** The dentist's own words of ONE language, read tolerantly: only non-empty text, tidy, at most 400 lines of 400 characters each (per language). */
function parseSay(raw: unknown): Record<string, string> {
  const say: Record<string, string> = {};
  if (!isObj(raw)) return say;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== 'string' || !k || k.length > 300 || Object.keys(say).length >= 400) continue;
    const text = v.replace(/\s+/g, ' ').trim().slice(0, SAY_MAX);
    if (text) say[k] = text;
  }
  return say;
}

/**
 * The dentist's own words for each language of a page. A page made since the patient can switch the language has `sayBy`. An older page has one flat
 * `say`, which belongs to the language it was written in (`lang`; a record without one was Arabic, the old default).
 */
export function saysOf(page: Pick<CasePatientPage, 'say' | 'lang' | 'sayBy'>): PageSay {
  if (page.sayBy) return { en: page.sayBy.en ?? {}, ar: page.sayBy.ar ?? {} };
  const own = page.say ?? {};
  return page.lang === 'en' ? { en: own, ar: {} } : { en: {}, ar: own };
}

/**
 * A patient page read from anywhere (the editor, Google Drive, a backup file): what is usable is kept, what is damaged is dropped, and what
 * comes out is always a fresh, well-formed object. Anything without a valid id and key is "no page": it can never become a link that opens
 * somebody else's page, because the id and the key must both be well-formed.
 */
export function parsePatientPage(raw: unknown): CasePatientPage | undefined {
  if (!isObj(raw)) return undefined;
  if (typeof raw.id !== 'string' || !PATIENT_PAGE_ID_RE.test(raw.id) || !isKey(raw.key)) return undefined;
  const say = parseSay(raw.say);
  const photoIds = Array.isArray(raw.photoIds) ? [...new Set(raw.photoIds.filter((x): x is string => typeof x === 'string' && x !== ''))].slice(0, 40) : [];
  const createdAt = isTime(raw.createdAt) ? raw.createdAt : 0;
  return {
    id: raw.id,
    key: raw.key,
    lang: raw.lang === 'en' ? 'en' : 'ar',
    photoIds,
    showName: raw.showName === true,
    say,
    // Present on every page written since the patient can switch the language; older pages have none (their `say` belongs to their `lang`).
    ...(isObj(raw.sayBy) ? { sayBy: { en: parseSay(raw.sayBy.en), ar: parseSay(raw.sayBy.ar) } } : {}),
    // Only ever `false` (the teeth chart was switched off); anything else means "on" and is not stored.
    ...(raw.teeth === false ? { teeth: false as const } : {}),
    // Only ever `true` (the specialists' names were switched on); anything else, and every page made before this switch existed, means "off".
    ...(raw.specialists === true ? { specialists: true as const } : {}),
    // Only ever `true` as well: every page made before this switch existed, and any other value, means "off".
    ...(raw.team === true ? { team: true as const } : {}),
    createdAt,
    updatedAt: isTime(raw.updatedAt) ? raw.updatedAt : createdAt,
    hash: typeof raw.hash === 'string' ? raw.hash.slice(0, 64) : '',
    // Only present while the page is switched off (a time); anything else means "on".
    ...(isTime(raw.stoppedAt) && raw.stoppedAt > 0 ? { stoppedAt: raw.stoppedAt } : {}),
    // Only ever `false` (the page is not kept up to date by itself); anything else, and every page made before this switch existed, means "on".
    ...(raw.auto === false ? { auto: false as const } : {}),
  };
}

/**
 * Read the page-charge memory of a case, tolerantly (it comes back from Drive or another device). Anything that is not a time or the legacy flag is dropped;
 * nothing readable is "no memory", which is safe (the server says "already charged" for a case it has charged).
 */
export function parsePatientPageCharge(raw: unknown): CasePatientPageCharge | undefined {
  if (!isObj(raw)) return undefined;
  const out: CasePatientPageCharge = {};
  if (isTime(raw.chargedAt)) out.chargedAt = raw.chargedAt;
  else if (raw.legacy === true) out.legacy = true;
  return out.chargedAt !== undefined || out.legacy ? out : undefined;
}

/** The page works until this moment (ms) unless the dentist updates it before. */
export const pageEndsAt = (page: Pick<CasePatientPage, 'updatedAt'>): number => patientPageEndsAt(page.updatedAt, userTimeZone());

/** The page still works as far as this device can tell (it is not switched off and not past its 90 days). The server has the last word. */
export const isLive = (page: Pick<CasePatientPage, 'updatedAt' | 'stoppedAt'> | undefined, now = Date.now()): boolean => !!page && page.stoppedAt === undefined && pageEndsAt(page) > now;

/**
 * What a dentist pastes to say "this is the link my patient has": a full patient link (`https://…/p/<id>#<key>`) or just `<id>#<key>`. Pure: no network, no Web Crypto.
 * Anything else (no `#`, an id or key of the wrong shape, a share link) is null.
 */
export function parsePatientLink(text: string): { id: string; key: string } | null {
  if (typeof text !== 'string') return null;
  const raw = text.trim();
  const at = raw.indexOf('#');
  if (at < 0) return null;
  // the language a link was sent in (`&l=en`) is not part of the key
  const key = raw.slice(at + 1).trim().split('&')[0]!.trim();
  const before = raw.slice(0, at).split(/[?]/)[0]!.replace(/\/+$/, '');
  const id = before.includes('/') ? (/\/p\/([^/]+)$/.exec(before)?.[1] ?? '') : before;
  if (!PATIENT_PAGE_ID_RE.test(id) || !isKey(key)) return null;
  return { id, key };
}

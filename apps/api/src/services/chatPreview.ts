import { sql, type SQL } from 'drizzle-orm';
import {
  CHAT_PREVIEW_BY_MAX,
  CHAT_PREVIEW_DESC_MAX,
  CHAT_PREVIEW_IMAGE_HEIGHT,
  CHAT_PREVIEW_IMAGE_MAX_BYTES,
  CHAT_PREVIEW_IMAGE_WIDTH,
  CHAT_PREVIEW_RIBBON_MAX,
  CHAT_PREVIEW_TITLE_MAX,
  cleanPreviewText,
  isChatPreviewCard,
  looksPersonal,
  type ChatPreviewBody,
  type ChatPreviewCard,
  type ChatPreviewKind,
  type ChatPreviewLang,
  type PublicChatPreview,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { rowsOfBatchEntry, type BatchItem } from '../db/atomic.js';
import { ApiError } from '../lib/errors.js';
import { newStorageKey, type FileStorage } from './files.js';
import { aliveSql as shareAliveSql } from './share.js';
export { PREVIEW_COLUMNS, clearPreviewSql } from './chatPreviewSql.js';
import { clearPreviewSql } from './chatPreviewSql.js';
import { aliveSql as pageAliveSql } from './patientPages.js';

/**
 * CHAT LINK PREVIEWS (server half; the eighth stated exception in CLAUDE.md rule 7). A chat app that is handed a link cannot open our locked pages, so the dentist's DEVICE sends a small READABLE record
 * with the link (title, description, ribbon, the dentist's name, the language, the specialty of the ready-made card) and the card picture the device drew (a 1200 x 630 JPEG: the dentist's own teeth-only photo
 * when the patient agreed, else a branded card with no photo). The record lives in the link's own row (`preview_*` columns, migration 0056) and the picture in the file store under its own key; both go with the
 * link (stop, end, replace, purge) and the picture goes when the dentist unticks the photo.
 *
 * The server never builds the words: the device does. Here only the SHAPE is checked: caps on every length, control characters taken out, and anything that looks like a phone number, an e-mail address or a web address
 * refused. The public reads (`getPublicPreview`, `openPreviewImage`) never count an open, never start a clock and never tell a dead link from an unknown one.
 */

export interface ChatPreviewDeps {
  db: Db;
  storage: FileStorage;
}

/** Where the picture is kept at the longest if nothing removes it first (a backstop for a deleted account: its rows cascade, its files cannot be listed). Every upload starts it again. */
export const CHAT_PREVIEW_IMAGE_TTL_SECONDS = 100 * 86_400;

interface Place {
  table: 'share_links' | 'patient_pages';
  /** The condition "this row is this owner's and alive". */
  mine: (id: string, userId: string, now: number) => SQL;
  /** The error code of a link that is not there. */
  goneCode: string;
  goneText: string;
}

const PLACES: Record<ChatPreviewKind, Place> = {
  share: {
    table: 'share_links',
    mine: (id, userId, now) => sql`id = ${id} and user_id = ${userId} and ${shareAliveSql(now)}`,
    goneCode: 'share_gone',
    goneText: 'Share link not found.',
  },
  patient: {
    table: 'patient_pages',
    mine: (id, userId, now) => sql`id = ${id} and user_id = ${userId} and ${pageAliveSql(now)}`,
    goneCode: 'page_gone',
    goneText: 'This page is no longer available.',
  },
};

const invalid = (message: string) => new ApiError(422, 'preview_invalid', message);

// ---------------------------------------------------------------- the picture

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function fromBase64(b64: string): Uint8Array {
  if (!B64_RE.test(b64) || b64.length % 4 !== 0) throw invalid('The preview picture is not valid.');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The size a JPEG says it has (the first "start of frame" marker), or null when the bytes are not a readable JPEG. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    let marker = bytes[i + 1]!;
    while (marker === 0xff && i + 2 < bytes.length) {
      i++;
      marker = bytes[i + 1]!;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const length = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (length < 2) return null;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return { height: (bytes[i + 5]! << 8) | bytes[i + 6]!, width: (bytes[i + 7]! << 8) | bytes[i + 8]! };
    i += 2 + length;
  }
  return null;
}

/**
 * The picture's bytes if they are a 1200 x 630 JPEG of at most 200 KB (the device made it from the dentist's photo, with its camera data stripped by the redraw); else a 422. A picture that is not a JPEG is never kept.
 * Anything after the last JPEG marker is refused too, so nothing can ride along behind the picture.
 */
export function checkPreviewImage(b64: string): Uint8Array {
  const bytes = fromBase64(b64);
  if (bytes.byteLength === 0 || bytes.byteLength > CHAT_PREVIEW_IMAGE_MAX_BYTES) throw invalid('The preview picture is too large.');
  const size = jpegSize(bytes);
  if (!size || size.width !== CHAT_PREVIEW_IMAGE_WIDTH || size.height !== CHAT_PREVIEW_IMAGE_HEIGHT) throw invalid('The preview picture must be a 1200 by 630 JPEG.');
  if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) throw invalid('The preview picture is not valid.');
  return bytes;
}

// ---------------------------------------------------------------- the owner writes

/** The record as it will be stored: cleaned, capped, and refused when it looks personal. */
export interface CleanRecord {
  title: string;
  description: string;
  ribbon: string | null;
  by: string;
  lang: ChatPreviewLang;
  card: ChatPreviewCard;
}

export function cleanRecord(body: ChatPreviewBody): CleanRecord {
  const title = cleanPreviewText(body.title, CHAT_PREVIEW_TITLE_MAX);
  const description = cleanPreviewText(body.description, CHAT_PREVIEW_DESC_MAX);
  const ribbon = cleanPreviewText(body.ribbon, CHAT_PREVIEW_RIBBON_MAX) || null;
  const by = cleanPreviewText(body.by, CHAT_PREVIEW_BY_MAX);
  if (!title || !description) throw invalid('The preview needs a title and a line of words.');
  for (const t of [title, description, ribbon ?? '', by]) if (looksPersonal(t)) throw invalid('The preview must not hold a phone number, an e-mail address or a web address.');
  return { title, description, ribbon, by, lang: body.lang, card: isChatPreviewCard(body.card) ? body.card : 'general' };
}

/**
 * Store (or replace) the record of one link, and its picture when the body carries one (`image: null` takes the picture away; no `image` leaves it). The picture goes into the file store under a NEW key first;
 * then ONE batch (one D1 call) reads the old picture key and writes the record - both only for a link that is this owner's and alive. No such link: nothing is kept (404). The old picture is deleted afterwards.
 */
export async function putChatPreview(deps: ChatPreviewDeps, kind: ChatPreviewKind, userId: string, id: string, body: ChatPreviewBody, now: number): Promise<{ hasImage: boolean }> {
  const { db, storage } = deps;
  const place = PLACES[kind];
  const record = cleanRecord(body);
  const bytes = typeof body.image === 'string' ? checkPreviewImage(body.image) : null;
  const touchImage = body.image !== undefined;
  const newKey = bytes ? newStorageKey() : null;
  if (bytes && newKey) await storage.put(newKey, bytes, 'image/jpeg', { ttlSeconds: CHAT_PREVIEW_IMAGE_TTL_SECONDS });
  let kept = false;
  try {
    const mine = place.mine(id, userId, now);
    const table = sql.raw(place.table);
    const imageSet = touchImage ? sql`, preview_image_key = ${newKey}` : sql``;
    const raw = (await db.batch([
      db.all(sql`select preview_image_key from ${table} where ${mine}`),
      db.all(
        sql`update ${table} set preview_title = ${record.title}, preview_desc = ${record.description}, preview_ribbon = ${record.ribbon}, preview_by = ${record.by}, preview_lang = ${record.lang}, preview_card = ${record.card}, preview_at = ${now}${imageSet}
          where ${mine} returning preview_image_key`,
      ),
    ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
    const done = rowsOfBatchEntry(raw[1])[0];
    if (!done) throw new ApiError(404, place.goneCode, place.goneText);
    kept = true;
    const before = rowsOfBatchEntry(raw[0])[0]?.preview_image_key;
    if (touchImage && before) await deletePreviewImages(storage, [String(before)]);
    return { hasImage: !!done.preview_image_key };
  } finally {
    if (!kept && newKey) await deletePreviewImages(storage, [newKey]);
  }
}

/** Take the record of one link away (the dentist switched the preview off). False when the link is not theirs or not alive. */
export async function deleteChatPreview(deps: ChatPreviewDeps, kind: ChatPreviewKind, userId: string, id: string, now: number): Promise<boolean> {
  const { db, storage } = deps;
  const place = PLACES[kind];
  const table = sql.raw(place.table);
  const mine = place.mine(id, userId, now);
  const raw = (await db.batch([db.all(sql`select preview_image_key from ${table} where ${mine}`), db.all(sql`update ${table} set ${clearPreviewSql} where ${mine} returning id`)] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  if (rowsOfBatchEntry(raw[1]).length === 0) return false;
  const key = rowsOfBatchEntry(raw[0])[0]?.preview_image_key;
  if (key) await deletePreviewImages(storage, [String(key)]);
  return true;
}

/** Delete pictures that are no longer needed. Best effort: the store's own expiry is the backstop, and a failure here must never fail a request. */
export async function deletePreviewImages(storage: FileStorage, keys: readonly string[]): Promise<void> {
  await Promise.all(
    keys.map(async (key) => {
      try {
        await storage.delete(key);
      } catch {
        /* the 100-day expiry of the store removes it */
      }
    }),
  );
}

// ---------------------------------------------------------------- anyone reads

const toPublic = (row: Record<string, unknown>): PublicChatPreview | null => {
  if (row.preview_title === null || row.preview_title === undefined || row.preview_desc === null || row.preview_desc === undefined) return null;
  return {
    id: String(row.id),
    title: String(row.preview_title),
    description: String(row.preview_desc),
    ribbon: row.preview_ribbon ? String(row.preview_ribbon) : null,
    lang: row.preview_lang === 'ar' ? 'ar' : 'en',
    card: isChatPreviewCard(row.preview_card) ? row.preview_card : 'general',
    hasImage: !!row.preview_image_key,
  };
};

const READ_COLUMNS = sql.raw('id, preview_title, preview_desc, preview_ribbon, preview_lang, preview_card, preview_image_key');

/** What a chat app may show for an ALIVE link (by its id), or null (no record, ended, stopped, unknown: not told apart). ONE plain read; nothing is written, so no open is counted and no clock starts. */
export async function getPublicPreview(deps: ChatPreviewDeps, kind: ChatPreviewKind, id: string, now: number): Promise<PublicChatPreview | null> {
  const alive = kind === 'share' ? shareAliveSql(now) : pageAliveSql(now);
  const rows = await deps.db.all<Record<string, unknown>>(sql`select ${READ_COLUMNS} from ${sql.raw(PLACES[kind].table)} where id = ${id} and ${alive} and preview_title is not null`);
  return rows[0] ? toPublic(rows[0]) : null;
}

/** The same for a Pro link's readable address `/dr/<handle>/<name>`. */
export async function getPublicSharePreviewBySlug(deps: ChatPreviewDeps, handle: string, slug: string, now: number): Promise<PublicChatPreview | null> {
  const rows = await deps.db.all<Record<string, unknown>>(
    sql`select ${READ_COLUMNS} from share_links where user_id = (select user_id from portfolio_pages where handle = ${handle}) and slug = ${slug} and ${shareAliveSql(now)} and preview_title is not null`,
  );
  return rows[0] ? toPublic(rows[0]) : null;
}

/** The card picture of an alive link: its bytes, or `'fallback'` when the record says it has one but the store has lost it, or null (no such link / no picture). */
export async function openPreviewImage(deps: ChatPreviewDeps, kind: ChatPreviewKind, id: string, now: number): Promise<{ bytes: Uint8Array } | { fallback: { card: ChatPreviewCard; lang: ChatPreviewLang } } | null> {
  const alive = kind === 'share' ? shareAliveSql(now) : pageAliveSql(now);
  const rows = await deps.db.all<Record<string, unknown>>(sql`select preview_image_key, preview_card, preview_lang from ${sql.raw(PLACES[kind].table)} where id = ${id} and ${alive} and preview_image_key is not null`);
  const row = rows[0];
  if (!row?.preview_image_key) return null;
  const bytes = await deps.storage.get(String(row.preview_image_key));
  if (bytes) return { bytes };
  return { fallback: { card: isChatPreviewCard(row.preview_card) ? row.preview_card : 'general', lang: row.preview_lang === 'ar' ? 'ar' : 'en' } };
}

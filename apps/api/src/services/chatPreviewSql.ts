import { sql, type SQL } from 'drizzle-orm';

/** The columns of a chat-link-preview record (migration 0056) on a share link and on a patient page, in one place. */
export const PREVIEW_COLUMNS = ['preview_title', 'preview_desc', 'preview_ribbon', 'preview_by', 'preview_lang', 'preview_card', 'preview_image_key', 'preview_at'] as const;

/** `preview_title = null, ...`: the SET part that takes a whole record away (every statement that ends a link uses it, so a dead link keeps no readable words). */
export const clearPreviewSql: SQL = sql.raw(PREVIEW_COLUMNS.map((c) => `${c} = null`).join(', '));

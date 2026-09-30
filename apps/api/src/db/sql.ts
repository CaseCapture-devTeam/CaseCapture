import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';

/**
 * Small SQLite dialect helpers shared by the services.
 * Times are integer milliseconds (UTC) in every table, so date maths is plain integer maths and formatting is done
 * in JavaScript (`new Date(ms).toISOString()`), identical on Node and on Workers.
 */

/** Escape LIKE wildcards so a search for "50%" finds "50%" and not everything. */
export function likePattern(q: string): string {
  return `%${q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

/** Case-insensitive `column LIKE pattern` (pattern made by `likePattern`). SQLite has no default escape character. */
export function likeCi(column: SQLWrapper, pattern: string): SQL {
  return sql`lower(${column}) like lower(${pattern}) escape '\\'`;
}

/** A UTC day bucket ('YYYY-MM-DD') of an integer-milliseconds column. */
export function dayOf(column: SQLWrapper): SQL {
  return sql`strftime('%Y-%m-%d', ${column} / 1000, 'unixepoch')`;
}

/** Numbers come back as numbers already; this only guards against null and text. */
export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

/** ms -> ISO string (null stays null). */
export const isoOrNull = (ms: unknown): string | null => (ms === null || ms === undefined ? null : new Date(Number(ms)).toISOString());

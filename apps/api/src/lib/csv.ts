import type { Context } from 'hono';

/**
 * One CSV cell. Quotes are doubled, and a value that a spreadsheet could read as a formula (starts with = + - @ or a
 * control character) gets a leading apostrophe, so an exported name like "=HYPERLINK(...)" can never run anything.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const lines = [headers.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))];
  // A leading BOM makes Excel read the file as UTF-8 (Arabic names).
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function csvResponse(c: Context, filename: string, csv: string): Response {
  return c.body(csv, 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
}

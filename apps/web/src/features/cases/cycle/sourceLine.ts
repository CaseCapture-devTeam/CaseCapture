import type { TFunction } from 'i18next';
import type { CoverageRow } from './coverage';

/** "Overjet 4.4 mm", "Molar relationship: Class II": the reading as one phrase (a number follows its measure directly, an answer after a colon). */
export function readingText(from: { measure?: string; value?: string }): string {
  const [m, v] = [from.measure?.trim() ?? '', from.value?.trim() ?? ''];
  if (!m) return v;
  if (!v || v.toLowerCase().includes(m.toLowerCase())) return m;
  return /^[−+-]?\d/.test(v) ? `${m} ${v}` : `${m}: ${v}`;
}

/**
 * The small line under a row of "Other problems" that says where the point comes from: "Key finding · from Orthodontic analysis: Overjet 4.4 mm", "Key finding you typed", "Dental problem",
 * "From Cephalometric analysis: Gonial angle 135°". The words of the tool and its reading are in the case language (`row.source`); the rest is the language in use (`t`).
 */
export function sourceLine(t: TFunction, row: Pick<CoverageRow, 'isKey' | 'column' | 'reading' | 'source'>): string {
  const from = row.source?.from;
  const reading = from ? (from.measure || from.value ? t('cycle.other.src.reading', { tool: from.tool, reading: readingText(from) }) : from.tool) : '';
  if (row.reading) return from ? t('cycle.other.src.fromFirst', { what: reading }) : '';
  const parts: string[] = [];
  if (row.isKey) parts.push(t('cycle.other.keyPoint'));
  if (row.column?.trim()) parts.push(t('cycle.other.src.column', { column: row.column.trim() }));
  if (from) parts.push(t(parts.length ? 'cycle.other.src.from' : 'cycle.other.src.fromFirst', { what: reading }));
  if (!from && row.isKey && !row.column?.trim()) return t('cycle.other.src.keyTyped');
  if (!parts.length) return t('cycle.other.src.typed');
  return parts.join(' · ');
}

import type { CaseRecord } from '@/domain/types';
import { readAuto } from './sync';

/**
 * The problem chips that were written from a record (by the tooth chart, a tool...), lower-cased: the ones the Diagnose chapter marks with a small link, so the
 * dentist can tell what the records wrote from what he typed. A chip he edited or typed himself is not in the memory (see sync.ts), so it carries no link.
 */
export function writtenFromRecords(c: Pick<CaseRecord, 'widgets'>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const data of Object.values(c.widgets ?? {})) {
    for (const entry of Object.values(readAuto(data))) {
      const text = entry.problem?.text?.trim();
      if (text) out.add(text.toLowerCase());
    }
  }
  return out;
}

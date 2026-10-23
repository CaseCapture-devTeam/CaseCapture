import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { digestOf } from '@/features/syncnotes/digest';
import { excludedChanged } from '@/features/syncnotes/diff';
import { caseSignature } from './signature';

/**
 * The pair that remembers the dentist's last real edit (domain/edited.ts) is bookkeeping: it must never look like a change of what the pages show (or the app would send the page
 * again after every automatic save, which saves the case again: a loop), nor like something change notes must carry.
 */
describe('"last edited" is not content', () => {
  const c = blankCase(getSpecialty('endo'));
  const marked = { ...c, updatedAt: c.updatedAt + 5000, editedAt: c.updatedAt, autoAt: c.updatedAt + 5000 };

  it('does not change the fingerprint of what the pages show', () => {
    expect(caseSignature(marked, [])).toBe(caseSignature(c, []));
  });

  it('is not carried by change notes, and is no reason to send the whole case copy through the mirror again', () => {
    expect(excludedChanged(c, marked)).toBe(false);
    expect(digestOf(marked as never)).toBe(digestOf(c as never));
  });
});

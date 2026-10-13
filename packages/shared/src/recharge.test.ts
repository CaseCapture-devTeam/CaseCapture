import { describe, expect, it } from 'vitest';
import { autoDecisionSchema, dentistAutoSchema } from './index.js';

describe('what a dentist may be told about the automatic decision', () => {
  const full = { mode: 'dry_run', outcome: 'hold', at: 5, checks: [{ id: 'image_unique', ok: false, note: 'this picture was sent before' }] };

  it('keeps the mode, the outcome and the time, and drops the checks and their notes', () => {
    expect(autoDecisionSchema.parse(full)).toEqual(full);
    const short = dentistAutoSchema.parse(full);
    expect(short).toEqual({ mode: 'dry_run', outcome: 'hold', at: 5 });
    expect(JSON.stringify(short)).not.toContain('picture');
  });

  it('is a decision without checks too', () => {
    expect(dentistAutoSchema.safeParse({ mode: 'live', outcome: 'approve', at: 1 }).success).toBe(true);
    expect(dentistAutoSchema.safeParse({ mode: 'sometimes', outcome: 'approve', at: 1 }).success).toBe(false);
  });
});

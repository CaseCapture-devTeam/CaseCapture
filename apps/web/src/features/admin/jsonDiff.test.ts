// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { diffJson, flatten } from './ui/JsonDiff';

describe('audit before/after diff', () => {
  it('lists changed, added and removed fields by path', () => {
    const lines = diffJson({ status: 'active', limit: 3, gone: true }, { status: 'suspended', limit: 3, extra: 'x' });
    expect(lines).toEqual([
      { path: 'extra', kind: 'added', after: 'x' },
      { path: 'gone', kind: 'removed', before: true },
      { path: 'status', kind: 'changed', before: 'active', after: 'suspended' },
    ]);
  });
  it('walks nested objects and arrays', () => {
    const lines = diffJson({ instapay: { ipa: 'a@b', holder: 'X' }, tags: ['one', 'two'] }, { instapay: { ipa: 'c@d', holder: 'X' }, tags: ['one', 'three'] });
    expect(lines.map((l) => l.path)).toEqual(['instapay.ipa', 'tags.1']);
  });
  it('handles a missing before or after (create and delete)', () => {
    expect(diffJson(null, { role: 'viewer' })).toEqual([{ path: 'role', kind: 'added', after: 'viewer' }]);
    expect(diffJson({ role: 'viewer' }, null)).toEqual([{ path: 'role', kind: 'removed', before: 'viewer' }]);
    expect(diffJson(null, null)).toEqual([]);
  });
  it('sees no difference between equal documents', () => {
    expect(diffJson({ a: [1, 2], b: { c: null } }, { a: [1, 2], b: { c: null } })).toEqual([]);
  });
  it('treats a plain value as one field', () => {
    expect([...flatten('hello').entries()]).toEqual([['(value)', 'hello']]);
  });
});

import { describe, expect, it } from 'vitest';
import { isCaseEditorPath } from './paths';
import { isCaseEditorPath as fromSupportHost } from '@/features/support/SupportHost';

describe('isCaseEditorPath: inside a case, as opposed to a page of the Cases area', () => {
  it('a case and its steps are inside a case', () => {
    expect(isCaseEditorPath('/cases/abc123def456')).toBe(true);
    expect(isCaseEditorPath('/cases/abc123def456/photos')).toBe(true);
    expect(isCaseEditorPath('/cases/abc/photos')).toBe(true);
  });

  it('the case list and its My templates tab are not', () => {
    expect(isCaseEditorPath('/cases')).toBe(false);
    expect(isCaseEditorPath('/cases/')).toBe(false);
    expect(isCaseEditorPath('/cases/templates')).toBe(false);
    expect(isCaseEditorPath('/cases/templates/')).toBe(false);
    expect(isCaseEditorPath('/cases/templates?x')).toBe(false);
    expect(isCaseEditorPath('/cases/templates/anything')).toBe(false);
  });

  it('the Shared with me tab is a page of the Cases area (it keeps the menu), while a shared case is inside a case', () => {
    expect(isCaseEditorPath('/cases/shared')).toBe(false);
    expect(isCaseEditorPath('/cases/shared/')).toBe(false);
    expect(isCaseEditorPath('/cases/shared?tab=x')).toBe(false);
    expect(isCaseEditorPath('/cases/shared/0b5c1c1e-1111-4222-8333-444455556666')).toBe(true);
    expect(isCaseEditorPath('/cases/shared/0b5c1c1e-1111-4222-8333-444455556666?tab=track')).toBe(true);
    expect(isCaseEditorPath('/cases/shared2')).toBe(true);
  });

  it('an id that merely starts with "templates" is still a case', () => {
    expect(isCaseEditorPath('/cases/templates2')).toBe(true);
    expect(isCaseEditorPath('/cases/templatesabc/photos')).toBe(true);
  });

  it('other pages are not cases', () => {
    expect(isCaseEditorPath('/')).toBe(false);
    expect(isCaseEditorPath('/settings/templates')).toBe(false);
    expect(isCaseEditorPath('/subscription')).toBe(false);
  });

  it('is the same rule the support host re-exports for its other importers', () => {
    expect(fromSupportHost).toBe(isCaseEditorPath);
  });
});

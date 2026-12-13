// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { defaultContentDoc, validateContent } from '@casecapture/shared';
import { issueMap, issuesByTab, issuesForSpecialty, locateIssue } from './paths';

describe('locateIssue', () => {
  it('finds a suggestion chip of a problem-list column (numbers start at 1)', () => {
    expect(locateIssue('specialties.items.ortho.problem.0.presets.3')).toMatchObject({
      area: 'specialty',
      specialtyId: 'ortho',
      tab: 'problem',
      field: 'problemChip',
      n: 1,
      m: 4,
      to: '/admin/content/specialties/ortho?tab=problem',
    });
  });
  it('knows every section of a specialty', () => {
    const at = (p: string) => locateIssue(`specialties.items.endo.${p}`);
    expect(at('name.ar')).toMatchObject({ tab: 'basics', field: 'nameAr', to: '/admin/content/specialties/endo' });
    expect(at('titles.plan')).toMatchObject({ tab: 'basics', field: 'titlePlan' });
    expect(at('icon')).toMatchObject({ tab: 'basics', field: 'icon' });
    expect(at('steps')).toMatchObject({ tab: 'steps', field: 'stepColumns' });
    expect(at('steps.2.label')).toMatchObject({ tab: 'steps', field: 'stepColumn', n: 3 });
    expect(at('plan.1.why.0')).toMatchObject({ tab: 'plan', field: 'planWhy', n: 2, m: 1 });
    expect(at('plan.1.presets')).toMatchObject({ tab: 'plan', field: 'planOptions', n: 2 });
    expect(at('findings.4')).toMatchObject({ tab: 'findings', field: 'finding', n: 5 });
    expect(at('cc')).toMatchObject({ tab: 'findings', field: 'ccs' });
    expect(at('caseTypes.0')).toMatchObject({ tab: 'caseTypes', field: 'caseType', n: 1 });
    expect(at('photoCats.2.id')).toMatchObject({ tab: 'photos', field: 'photoCatId', n: 3 });
    expect(at('shots.0.cat')).toMatchObject({ tab: 'photos', field: 'shotCat', n: 1 });
    expect(at('widgets.1')).toMatchObject({ tab: 'widgets', field: 'widget', n: 2 });
  });
  it('points the list-level problems at the specialties list, access matrix and defaults', () => {
    expect(locateIssue('specialties.order')).toMatchObject({ area: 'specialties', field: 'order', to: '/admin/content' });
    expect(locateIssue('exportAccess.designs.luxe')).toMatchObject({ area: 'access', field: 'access', to: '/admin/content/access' });
    expect(locateIssue('exportAccess.designs.luxe').label).toContain('Luxe');
    expect(locateIssue('exportDefaults.design')).toMatchObject({ area: 'defaults', field: 'defaultValue', label: 'design', to: '/admin/content/defaults' });
    expect(locateIssue('exportDefaults.watermarkText')).toMatchObject({ area: 'defaults', field: 'watermark' });
  });
  it('never throws on an odd path', () => {
    expect(locateIssue('')).toMatchObject({ area: 'document' });
    expect(locateIssue('specialties.items.x.mystery.9')).toMatchObject({ area: 'specialty', specialtyId: 'x', tab: 'basics' });
  });
  it('encodes the specialty id in the link', () => {
    expect(locateIssue('specialties.items.my-spec_1.icon').to).toBe('/admin/content/specialties/my-spec_1');
  });
});

describe('grouping problems', () => {
  const doc = defaultContentDoc();
  const ortho = doc.specialties.items.ortho!;
  doc.specialties.items.ortho = { ...ortho, findings: ['a', 'A'], caseTypes: [], name: { en: '', ar: 'x' } };
  const issues = validateContent(doc);

  it('the real checker gives paths the mapper understands', () => {
    expect(issues.length).toBeGreaterThan(0);
    for (const i of issues) expect(locateIssue(i.path).area).not.toBe('document');
  });
  it('counts problems per specialty and per tab', () => {
    expect(issuesForSpecialty(issues, 'ortho').length).toBe(issues.length);
    expect(issuesForSpecialty(issues, 'endo')).toEqual([]);
    const byTab = issuesByTab(issues, 'ortho');
    expect(byTab.findings).toBe(1);
    expect(byTab.caseTypes).toBe(1);
    expect(byTab.basics).toBe(1);
  });
  it('does not mix up ids that start the same', () => {
    expect(issuesForSpecialty([{ path: 'specialties.items.ortho2.icon' }], 'ortho')).toEqual([]);
  });
  it('issueMap keeps the first code per path', () => {
    expect(issueMap([{ path: 'a', code: 'x' }, { path: 'a', code: 'y' }, { path: 'b', code: 'z' }])).toEqual({ a: 'x', b: 'z' });
  });
});

describe('locateIssue: the tooth chart', () => {
  it('finds the option, its sub-options and the part of it that is wrong', () => {
    expect(locateIssue('toothOptions.plan.3.children.1.label.en')).toMatchObject({ area: 'toothChart', field: 'toothOption', toothSide: 'plan', trail: [3, 1], part: 'label.en', to: '/admin/content/tooth-chart?side=plan' });
    expect(locateIssue('toothOptions.findings.0.mark.badge')).toMatchObject({ toothSide: 'findings', trail: [0], part: 'mark.badge', to: '/admin/content/tooth-chart' });
    expect(locateIssue('toothOptions.plan.2.children.0.children.4.id')).toMatchObject({ trail: [2, 0, 4], part: 'id' });
    expect(locateIssue('toothOptions.plan.2.children')).toMatchObject({ trail: [2], part: 'children' });
  });
  it('finds a whole list, a first-shown list and a path it does not know', () => {
    expect(locateIssue('toothOptions.plan')).toMatchObject({ area: 'toothChart', field: 'toothList', toothSide: 'plan', trail: [] });
    expect(locateIssue('toothOptions.firstBySpecialty.ortho.plan.1')).toMatchObject({ area: 'toothChart', field: 'toothFirst', label: 'ortho', toothSide: 'plan', part: 'first' });
    expect(locateIssue('toothOptions.v')).toMatchObject({ area: 'toothChart', field: 'toothChart' });
  });
});

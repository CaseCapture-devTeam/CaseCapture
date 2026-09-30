// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CONTENT_ICONS, CONTENT_ISSUE_CODES, CONTENT_PHOTO_KINDS, CONTENT_SHOT_ICONS, EXPORT_ACCESS_KINDS, KNOWN_WIDGET_IDS } from '@casecapture/shared';
import en from '@/i18n/en';
import ar from '@/i18n/ar';
import { issueKey, locateIssue, SPECIALTY_TABS } from './paths';

/** The Content screens build some translation keys at run time (an icon name, a problem code, a where-sentence…). Each must exist in both languages. */

const get = (tree: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), tree);

function expectKeys(keys: string[]) {
  for (const [name, tree] of [['en', en], ['ar', ar]] as const) {
    const missing = keys.filter((k) => typeof get(tree, k) !== 'string');
    expect({ lang: name, missing }).toEqual({ lang: name, missing: [] });
  }
}

const K = 'console.content.';

describe('content run-time translation keys', () => {
  it('vocabularies from the shared package', () => {
    expectKeys(CONTENT_ICONS.map((k) => `${K}iconNames.${k}`));
    expectKeys(CONTENT_PHOTO_KINDS.map((k) => `${K}photoKinds.${k}`));
    expectKeys(CONTENT_SHOT_ICONS.map((k) => `${K}shotIcons.${k}`));
    expectKeys(KNOWN_WIDGET_IDS.flatMap((k) => [`${K}widgetNames.${k}`, `${K}widgetHelp.${k}`]));
    expectKeys(EXPORT_ACCESS_KINDS.map((k) => `${K}accessKinds.${k}`));
    expectKeys(CONTENT_ISSUE_CODES.map((c) => `${K}issue.${issueKey(c)}`));
  });

  it('screens, tabs and small sets', () => {
    expectKeys(SPECIALTY_TABS.map((k) => `${K}tabs.${k}`));
    expectKeys(['specialties', 'access', 'defaults', 'history'].map((k) => `${K}nav.${k}`));
    expectKeys(['empty', 'too_long', 'duplicate'].map((k) => `${K}chips.problem.${k}`));
    expectKeys(['invalid', 'reserved', 'duplicate'].map((k) => `${K}photos.idProblem.${k}`));
    expectKeys(['invalid', 'taken'].map((k) => `${K}new.idProblem.${k}`));
    expectKeys(['none', 'order', 'access', 'defaults'].map((k) => `${K}diff.${k}`));
    expectKeys(['theme', 'design', 'arrange', 'bgfx', 'ifont', 'istyle', 'motion', 'transition', 'lang'].flatMap((k) => [`${K}defaults.${k}`, `${K}defaults.${k}Hint`]));
  });

  it('every sentence a problem location can produce exists', () => {
    // A path for each shape the mapper knows; its `field` names the sentence.
    const paths = [
      'specialties.order',
      'specialties.items.a',
      'specialties.items.a.id',
      'specialties.items.a.enabled',
      'specialties.items.a.icon',
      'specialties.items.a.name.en',
      'specialties.items.a.name.ar',
      'specialties.items.a.desc.en',
      'specialties.items.a.desc.ar',
      'specialties.items.a.titles.problem',
      'specialties.items.a.titles.steps',
      'specialties.items.a.titles.plan',
      'specialties.items.a.problem',
      'specialties.items.a.problem.0',
      'specialties.items.a.problem.0.presets',
      'specialties.items.a.problem.0.presets.1',
      'specialties.items.a.steps',
      'specialties.items.a.steps.0',
      'specialties.items.a.steps.0.presets',
      'specialties.items.a.steps.0.presets.1',
      'specialties.items.a.plan',
      'specialties.items.a.plan.0',
      'specialties.items.a.plan.0.presets',
      'specialties.items.a.plan.0.presets.1',
      'specialties.items.a.plan.0.why',
      'specialties.items.a.plan.0.why.1',
      'specialties.items.a.findings',
      'specialties.items.a.findings.0',
      'specialties.items.a.cc',
      'specialties.items.a.cc.0',
      'specialties.items.a.caseTypes',
      'specialties.items.a.caseTypes.0',
      'specialties.items.a.photoCats',
      'specialties.items.a.photoCats.0',
      'specialties.items.a.photoCats.0.id',
      'specialties.items.a.photoCats.0.label',
      'specialties.items.a.photoCats.0.kind',
      'specialties.items.a.shots',
      'specialties.items.a.shots.0',
      'specialties.items.a.shots.0.label',
      'specialties.items.a.shots.0.cat',
      'specialties.items.a.shots.0.icon',
      'specialties.items.a.widgets',
      'specialties.items.a.widgets.0',
      'exportAccess.designs.luxe',
      'exportAccess.designs',
      'exportDefaults.design',
      'exportDefaults.watermarkText',
      'version',
    ];
    expectKeys([...new Set(paths.map((p) => `${K}where.${locateIssue(p).field}`))]);
  });
});

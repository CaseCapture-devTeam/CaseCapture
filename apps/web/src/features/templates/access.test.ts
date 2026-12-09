import { describe, expect, it } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type GlobalFeatures, type LicenceClaims } from '@casecapture/shared';
import { templatesAccess } from './access';

const licence = (templates: boolean | undefined, global?: Partial<GlobalFeatures>) =>
  ({ features: templates === undefined ? undefined : { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates }, globalFeatures: global ? { ...DEFAULT_GLOBAL_FEATURES, ...global } : undefined }) as unknown as LicenceClaims;
const config = (templates: boolean): GlobalFeatures => ({ ...DEFAULT_GLOBAL_FEATURES, templates });

describe('who can customise a specialty', () => {
  it('needs BOTH the plan feature and the owner\'s global switch', () => {
    expect(templatesAccess({ licence: licence(true), configFeatures: config(true) })).toEqual({ allowed: true, lock: null });
    expect(templatesAccess({ licence: licence(false), configFeatures: config(true) })).toEqual({ allowed: false, lock: 'plan' });
    expect(templatesAccess({ licence: licence(true), configFeatures: config(false) })).toEqual({ allowed: false, lock: 'global' });
    // both off: the owner's switch is the reason shown (it is off for everybody)
    expect(templatesAccess({ licence: licence(false), configFeatures: config(false) })).toEqual({ allowed: false, lock: 'global' });
  });

  it('the global switch also counts when only the licence card carries it (an offline start)', () => {
    expect(templatesAccess({ licence: licence(true, { templates: false }), configFeatures: undefined }).lock).toBe('global');
    expect(templatesAccess({ licence: licence(true, { templates: true }), configFeatures: config(false) }).lock).toBe('global');
  });

  it('a missing card or switch counts as on (older cards, nothing downloaded yet)', () => {
    expect(templatesAccess({ licence: null, configFeatures: null }).allowed).toBe(true);
    expect(templatesAccess({ licence: licence(undefined), configFeatures: undefined }).allowed).toBe(true);
  });
});

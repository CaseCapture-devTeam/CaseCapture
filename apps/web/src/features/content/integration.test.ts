import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultContentDoc, type ContentDoc, type LicenceClaims } from '@casecapture/shared';
import { allSpecialties, getSpecialty, useSpecialties } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { createCase } from '@/features/cases/newCase';
import { blankCase, saveCase } from '@/features/cases/repo';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { useContent } from './store';

const NOW = Date.now();

function card(planId: string): LicenceClaims {
  return {
    v: 2,
    sub: 'u1',
    name: 'Dr Mona',
    plan: { id: planId, name: planId, billing: null },
    features: { formats: ['pptx', 'pdf', 'html'], watermark: true, branding: false, driveBackup: false, templates: false },
    quota: {
      monthlyLimit: null,
      usedThisPeriod: 0,
      periodStart: 0,
      periodEnd: 0,
      bonusRemaining: 0,
      trialLimit: 3,
      trialUsed: 0,
      isTrial: planId === 'trial',
    },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil: NOW + 86_400_000,
    serverTime: NOW,
    iat: 0,
    exp: 0,
  };
}

const published = (edit: (d: ContentDoc) => void): ContentDoc => {
  const d = defaultContentDoc();
  edit(d);
  return { ...d, version: 4 };
};

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `content-test-${++n}`;
  await openUserDb(userId);
  useContent.setState({ doc: null });
  useSpecialties.setState({ custom: [] });
});
afterEach(async () => {
  useContent.setState({ doc: null });
  useSession.setState({ licence: null });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('getSpecialty / allSpecialties use the published content', () => {
  it('fall back to the built-ins when nothing has been published', () => {
    expect(allSpecialties().map((s) => s.id)).toEqual(BUILT_IN_ORDER);
    expect(getSpecialty('ortho')).toBe(BUILT_IN_SPECIALTIES.ortho);
  });

  it('follow the document as soon as it arrives', async () => {
    await useContent.getState().accept(
      published((d) => {
        d.specialties.items.ortho!.name.en = 'Ortho by the owner';
        d.specialties.items.endo!.enabled = false;
      }),
    );
    expect(getSpecialty('ortho').name).toBe('Ortho by the owner');
    expect(allSpecialties().map((s) => s.id)).not.toContain('endo');
    // …but a case that already uses the disabled specialty still opens and builds a blank case from it
    expect(getSpecialty('endo').id).toBe('endo');
    expect(blankCase(getSpecialty('endo')).specialty).toBe('endo');
  });

  it("keep the dentist's own templates working on top", async () => {
    useSpecialties.setState({
      custom: [{ ...BUILT_IN_SPECIALTIES.ortho!, id: 'ortho~mine', name: 'My template', builtIn: false, baseId: 'ortho', updatedAt: 1 }],
    });
    await useContent.getState().accept(published(() => undefined));
    expect(getSpecialty('ortho~mine').name).toBe('My template');
    expect(allSpecialties().at(-1)?.id).toBe('ortho~mine');
  });

  it('nudge screens that watch the dentist templates when new content arrives', async () => {
    const before = useSpecialties.getState().custom;
    await useContent.getState().accept(published(() => undefined));
    expect(useSpecialties.getState().custom).not.toBe(before);
  });
});

describe("a new case starts with the owner's export defaults", () => {
  const withDefaults = published((d) => {
    d.exportDefaults = { ...d.exportDefaults, theme: 'ocean', design: 'editorial', lang: 'ar', transition: 'wipe' };
    d.exportAccess.designs.editorial = ['pro'];
  });

  it('applies them when the plan may use them', async () => {
    await useContent.getState().accept(withDefaults);
    useSession.setState({ licence: card('pro') });
    const id = await createCase('perio');
    const c = await db.cases.get(id!);
    expect(c!.output).toMatchObject({ theme: 'ocean', design: 'editorial', lang: 'ar', transition: 'wipe', formats: ['pptx'] });
  });

  it('never gives a new case a design the plan is locked out of', async () => {
    await useContent.getState().accept(withDefaults);
    useSession.setState({ licence: card('trial') });
    const c = await db.cases.get((await createCase('perio'))!);
    expect(c!.output).toMatchObject({ theme: 'ocean', design: 'cards', lang: 'ar' });
  });

  it('with no published content a new case has the classic defaults', async () => {
    useSession.setState({ licence: card('trial') });
    const c = await db.cases.get((await createCase('perio'))!);
    expect(c!.output).toMatchObject({ theme: 'teal', design: 'cards', transition: 'fade', lang: 'en' });
  });

  it("a specialty used before starts from the dentist's own last choices", async () => {
    const earlier = blankCase(getSpecialty('perio'));
    earlier.output = { ...earlier.output, theme: 'rose' };
    await saveCase(earlier);
    await useContent.getState().accept(withDefaults);
    useSession.setState({ licence: card('pro') });
    const c = await db.cases.get((await createCase('perio'))!);
    expect(c!.output.theme).toBe('rose');
  });
});

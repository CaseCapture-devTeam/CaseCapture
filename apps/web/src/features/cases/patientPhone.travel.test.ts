import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { buildContext, buildPreviewContext } from '@/features/export/context';
import { fingerprintOf } from '@/features/export/kept';
import { bodyHash, caseFromBody, parseSharedBody, toSharedBody } from '@/features/team/body';
import { buildPatientPage, loadPageWording } from '@/features/patientPage/build';
import { defaultPhotoIds } from '@/features/patientPage/photos';
import { duplicateCase } from './repo';

/**
 * The patient's WhatsApp number (`Patient.phone`) is for opening the chat on the dentist's own phone. It lives on the case (device + the dentist's own Drive
 * backup, like the name) and nowhere else: not in the team's shared copy, not in any export, not on the patient page, not in the "are the files old?" fingerprint.
 * (The upload of the patient page itself is proved in `patientPage/service.test.ts`.)
 */

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('@/features/drive/fullPhotos', () => ({ ensureFullPhotos: vi.fn(async () => undefined) }));

const PHONE = '+201098765432';
const DIGITS = ['201098765432', '1098765432', '01098765432', '098765432'];
const none = (text: string) => {
  for (const d of DIGITS) expect(text.includes(d), d).toBe(false);
};

const withPhone = (kind: Parameters<typeof fixtureCase>[0] = 'ortho') => {
  const f = fixtureCase(kind, { photoCount: 0 });
  f.c.patient.name = 'Mona Hassan Ali';
  f.c.patient.phone = PHONE;
  return f;
};

describe("the patient's phone number does not travel", () => {
  it('is not in the team shared copy, whatever the patient-details switch says (the body reads an allow-list of patient fields)', () => {
    for (const showPatient of [false, true]) {
      const { c, sp } = withPhone();
      const body = toSharedBody(c, sp, [], { showPatient, foldedSeq: 0, caseUpdatedAt: 1, salt: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' });
      const text = JSON.stringify(body);
      none(text);
      if (showPatient) expect(text).toContain('Mona Hassan Ali'); // the control: the identity fields ARE there
      none(JSON.stringify(parseSharedBody(JSON.parse(text))));
      none(JSON.stringify(caseFromBody(body, 'TEAMCASEID')));
      expect(bodyHash(body)).toBe(bodyHash(toSharedBody({ ...c, patient: { ...c.patient, phone: undefined } }, sp, [], { showPatient, foldedSeq: 0, caseUpdatedAt: 1, salt: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' })));
    }
  });

  it('is in no export context: the one the engines read, nor the on-screen preview one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['logo']) })));
    try {
      const { c, sp, photos } = withPhone();
      for (const ctx of [await buildContext(c, sp, photos), buildPreviewContext(c, sp, photos)]) {
        const text = JSON.stringify(ctx);
        none(text);
        expect(text).toContain('Mona Hassan Ali'); // the control: the name is read as before
        expect(ctx.c.patient.phone).toBeUndefined();
      }
      expect(c.patient.phone).toBe(PHONE); // the case itself still has it
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not make the exported files look old when it changes', () => {
    const { c } = withPhone();
    const a = fingerprintOf(c);
    expect(fingerprintOf({ ...c, patient: { ...c.patient, phone: '+201111111111' } })).toBe(a);
    expect(fingerprintOf({ ...c, patient: { ...c.patient, name: 'Someone Else' } })).not.toBe(a);
    const { phone: _drop, ...bare } = c.patient;
    expect(fingerprintOf({ ...c, patient: bare })).toBe(a);
  });

  describe('the patient page', () => {
    let wording: Awaited<ReturnType<typeof loadPageWording>>;
    beforeAll(async () => {
      wording = await loadPageWording({ specialty: 'ortho', journey: undefined });
    });

    it('is nowhere in the page that gets encrypted', async () => {
      const f = withPhone();
      const built = await buildPatientPage(f.c, f.sp, {
        lang: 'en',
        photoIds: defaultPhotoIds(f.c, f.sp, f.photos),
        showName: true,
        say: {},
        photos: f.photos,
        brand: { clinic: 'Smile Clinic', doctor: 'Hassan', logo: null, whatsapp: '+201001234567', madeWith: true },
        origin: 'https://app.test',
        today: '2026-10-06',
        wording,
      });
      none(built.html);
      none(JSON.stringify(built.content));
      expect(built.html).toContain('Mona'); // the control: it is the patient's page
    });
  });
});

describe("the patient's phone number stays with the case", () => {
  let userId: string;
  let n = 0;
  beforeEach(async () => {
    userId = `patient-phone-${++n}`;
    await openUserDb(userId);
  });
  afterEach(async () => {
    closeUserDb();
    await deleteUserDb(userId);
  });

  it('is saved with the case (the device, and so the Drive backup), kept by a plain duplicate, and gone from a template', async () => {
    const { c } = withPhone();
    await db.cases.add(c);
    expect((await db.cases.get(c.id))!.patient.phone).toBe(PHONE);
    const copy = (await duplicateCase(c.id, false))!;
    expect((await db.cases.get(copy))!.patient.phone).toBe(PHONE);
    const template = (await duplicateCase(c.id, true))!;
    expect((await db.cases.get(template))!.patient.phone).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { addStepPhoto, cycleMark, setOwner, writeJourney } from '@/features/cases/journey';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import { bodyHash, caseFromBody, opaquePhotoId, parseSharedBody, specialtyOf, toSharedBody, type BodyPhotoInput } from './body';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- a test reads and breaks a body by hand
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const BLOB = (n: number) => `BLOBBLOBBLOBBLO${n}`;
const THUMB = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ';

/** A case with EVERY current CaseRecord field filled, each with a recognisable marker, plus a field no version of the app knows. */
function fullCase(): { c: CaseRecord; photos: BodyPhotoInput[]; markers: string[] } {
  const { c, sp } = fixtureCase('ortho');
  c.journey = undefined;
  let j = cycleMark(undefined, 'p:0', c.steps['0']![0]!.text, 1000);
  j = setOwner(j, 'p:0', 'Dr Owner');
  j = addStepPhoto(j, 'p:0', c.steps['0']![0]!.text, 'ph0', 'before');
  j = { ...j, stages: { ...j.stages, 'p:0': { ...j.stages!['p:0']!, owner: 'Dr Owner', specialist: { userId: 'u-1', name: 'Dr Owner', specialty: 'endo', notifiedAt: 777_777 } } } };
  writeJourney(c, j);
  const markers = {
    id: 'LOCALCASEID',
    syncId: '11111111-2222-4333-8444-555555555555',
    page: 'PATIENTPAGEKEYMARKER',
    pageCharge: 1_234_567_001,
    chargeHash: 'CHARGEPHOTOHASHMARKER',
    team: 'TEAMKEYMARKERTEAMKEYMARKERTEAMKEYMARKER0',
    folder: 'DRIVEFOLDERMARKER',
    tag: 'SECRETTAGMARKER',
    ref: 'REFERENCELINEMARKER',
    slide: 'SLIDETITLEMARKER',
    unknown: 'UNKNOWNFIELDMARKER',
    file: 'secret-file-name.jpg',
  };
  const anyC = c as unknown as Record<string, unknown>;
  c.patient = { ...c.patient, name: 'Zainab Q. Markerpatient', age: '93-AGE', dob: '1931-11-09', fileNo: 'FILE-9931' };
  c.id = markers.id;
  c.syncId = markers.syncId;
  c.countedAt = 1_234_567_002;
  c.charge = { cycle: 2, chargedAt: 1_234_567_003, photoHashes: [markers.chargeHash] };
  c.patientPage = { id: 'PPPPPPPPPPPPPPPP', key: markers.page, lang: 'en', photoIds: ['ph0'], showName: true, say: {}, createdAt: 1, updatedAt: 2, hash: 'h' };
  c.patientPageCharge = { chargedAt: markers.pageCharge };
  c.team = { id: 'TTTTTTTTTTTTTTTT', key: markers.team, showPatient: true, allowExport: true, sharedAt: 1, publishedAt: 2, hash: 'h', appliedSeq: 3 };
  c.teamCharge = { chargedAt: 1_234_567_004 };
  c.driveFolderId = markers.folder;
  c.driveSyncedAt = 1_234_567_005;
  c.tags = [markers.tag];
  c.exportedAt = 1_234_567_006;
  c.sharedAt = 1_234_567_007;
  c.references = [markers.ref];
  c.slides = { order: ['cover'], hidden: [], titles: { cover: markers.slide } };
  c.output = { ...c.output, style: 'journal' };
  c.beforeIds = ['ph0'];
  c.afterIds = ['ph1'];
  c.heroId = 'ph0';
  anyC.somethingNew = markers.unknown;
  anyC.patient = { ...c.patient, somethingElse: markers.unknown };
  const photos: BodyPhotoInput[] = [0, 1].map((i) => ({ localId: `ph${i}`, blobId: BLOB(i).padEnd(16, 'X'), w: 1200, h: 1600, category: 'extraoral', cover: i === 0, thumb: THUMB }));
  void sp;
  return { c, photos, markers: Object.values(markers).map(String) };
}

const keysOf = (v: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); keysOf(x, out); };
  return out;
};

describe('toSharedBody is an allow-list', () => {
  const FORBIDDEN_KEYS = ['patientPage', 'patientPageCharge', 'charge', 'syncId', 'countedAt', 'team', 'teamCharge', 'driveFolderId', 'driveSyncedAt', 'tags', 'output', 'slides', 'references', 'exportedAt', 'sharedAt', 'somethingNew', 'somethingElse', 'notifiedAt', 'name', 'photoHashes'];

  it('shares none of the private fields, the unknown field, a file name or the local ids, and hides the patient by default', () => {
    const { c, photos, markers } = fullCase();
    const sp = fixtureCase('ortho').sp;
    const body = toSharedBody(c, sp, photos, { showPatient: false, foldedSeq: 0, caseUpdatedAt: c.updatedAt, salt: KEY });
    const json = JSON.stringify(body);
    for (const m of markers) expect(json, m).not.toContain(m);
    // The patient is hidden: no name, age, date of birth or file number, neither as a value nor as a key.
    for (const v of [c.patient.name, c.patient.age, c.patient.dob, c.patient.fileNo]) expect(json, v).not.toContain(v);
    expect(Object.keys(body.content.patient).sort()).toEqual(['cc', 'gender']);
    const keys = keysOf(body.content);
    for (const k of FORBIDDEN_KEYS.filter((k) => k !== 'name')) expect(keys.has(k), k).toBe(false);
    expect(keysOf(body.photos).has('name')).toBe(false);
    // The local photo ids are replaced by opaque ones everywhere (manifest, hero, before/after, step links).
    expect(json).not.toContain('"ph0"');
    expect(json).not.toContain('"ph1"');
    const opaque0 = opaquePhotoId(KEY, 'ph0');
    expect(body.photos.map((p) => p.id)).toEqual([opaque0, opaquePhotoId(KEY, 'ph1')]);
    expect(body.content.heroId).toBe(opaque0);
    expect(body.content.beforeIds).toEqual([opaque0]);
    expect(Object.values(body.content.journey?.photos ?? {}).flat().map((x) => x.id)).toEqual([opaque0]);
    // The specialist's notified-at moment is the lead's own business.
    expect(json).not.toContain('777777');
    expect(json).toContain('Dr Owner');
  });

  it('puts the name, age, date of birth and file number in only when asked to', () => {
    const { c, photos } = fullCase();
    const sp = fixtureCase('ortho').sp;
    const body = toSharedBody(c, sp, photos, { showPatient: true, foldedSeq: 4, caseUpdatedAt: 99, salt: KEY });
    const json = JSON.stringify(body);
    for (const v of [c.patient.name, c.patient.age, c.patient.dob, c.patient.fileNo]) expect(json, v).toContain(v);
    expect(body.showPatient).toBe(true);
    expect(body.foldedSeq).toBe(4);
    expect(body.caseUpdatedAt).toBe(99);
    // ...and still none of the private fields.
    const keys = keysOf(body.content);
    for (const k of FORBIDDEN_KEYS.filter((k) => k !== 'name')) expect(keys.has(k), k).toBe(false);
    for (const m of ['TEAMKEYMARKER', 'PATIENTPAGEKEYMARKER', 'UNKNOWNFIELDMARKER', 'secret-file-name']) expect(json).not.toContain(m);
  });

  it('does not carry the memory of an un-tick (it is for the own devices of one dentist), and a journey that holds only that is not sent', () => {
    const { c, photos } = fullCase();
    const sp = fixtureCase('ortho').sp;
    c.journey = { ...c.journey!, cleared: { 'p:0|zzz': 9 } };
    const body = toSharedBody(c, sp, photos, { showPatient: false, foldedSeq: 0, caseUpdatedAt: 1, salt: KEY });
    expect(JSON.stringify(body)).not.toContain('cleared');
    expect(body.content.journey?.marks).toBeDefined();
    c.journey = { v: 1, cleared: { 'p:0|zzz': 9 } };
    expect(toSharedBody(c, sp, photos, { showPatient: false, foldedSeq: 0, caseUpdatedAt: 1, salt: KEY }).content.journey).toBeUndefined();
  });

  it('does not carry the memory of when chips appeared and were removed (it is for the own devices of one dentist)', () => {
    const { c, photos } = fullCase();
    const sp = fixtureCase('ortho').sp;
    c.chipLog = { v: 1, born: { 'f|born-marker-chip': 5, 'r:born-marker-row': 5 }, gone: { 's:0|gone-marker-chip': 6, 'g:x:gone-marker-stage': 6 } };
    const body = toSharedBody(c, sp, photos, { showPatient: true, foldedSeq: 0, caseUpdatedAt: 1, salt: KEY });
    const json = JSON.stringify(body);
    for (const m of ['chipLog', 'born-marker-chip', 'gone-marker-chip', 'born-marker-row', 'gone-marker-stage']) expect(json).not.toContain(m);
    // ...and it does not change what the shared copy says (so a removal made here alone never publishes a new shared copy)
    const { chipLog: _drop, ...plain } = c;
    void _drop;
    expect(bodyHash(body)).toBe(bodyHash(toSharedBody(plain as CaseRecord, sp, photos, { showPatient: true, foldedSeq: 0, caseUpdatedAt: 1, salt: KEY })));
  });

  it('drops a picture link and a hero that point at a photo that is not in the manifest', () => {
    const { c, photos } = fullCase();
    const sp = fixtureCase('ortho').sp;
    const body = toSharedBody(c, sp, [photos[1]!], { showPatient: false, foldedSeq: 0, caseUpdatedAt: 1, salt: KEY });
    expect(body.content.heroId).toBeNull();
    expect(body.content.beforeIds).toEqual([]);
    expect(body.content.journey?.photos).toBeUndefined();
  });

  it('carries the lead specialty as a snapshot with the labels, columns, plan rows, photo categories and widget list only', () => {
    const { c, photos } = fullCase();
    const sp = fixtureCase('ortho').sp;
    const body = toSharedBody(c, sp, photos, { showPatient: false, foldedSeq: 0, caseUpdatedAt: 1, salt: KEY });
    expect(Object.keys(body.specialty).sort()).toEqual(['caseTypes', 'cc', 'desc', 'descAr', 'findings', 'icon', 'id', 'name', 'nameAr', 'photoCats', 'plan', 'problem', 'shots', 'steps', 'titles', 'widgets'].sort());
    expect(body.specialty.problem.map((x) => x.label)).toEqual(sp.problem.map((x) => x.label));
    expect(body.specialty.widgets).toEqual(sp.widgets);
  });
});

describe('bodyHash', () => {
  it('ignores the journal position, the case time and the previews, and moves with content, photos and the show-patient switch', () => {
    const { c, photos } = fullCase();
    const sp = fixtureCase('ortho').sp;
    const a = toSharedBody(c, sp, photos, { showPatient: false, foldedSeq: 1, caseUpdatedAt: 10, salt: KEY });
    const b = toSharedBody(c, sp, photos.map((p) => ({ ...p, thumb: 'data:image/jpeg;base64,AAAA' })), { showPatient: false, foldedSeq: 9, caseUpdatedAt: 99, salt: KEY });
    expect(bodyHash(a)).toBe(bodyHash(b));
    const changed = structuredClone(c);
    changed.findings = [...changed.findings, { text: 'one more', flag: false }];
    expect(bodyHash(toSharedBody(changed, sp, photos, { showPatient: false, foldedSeq: 1, caseUpdatedAt: 10, salt: KEY }))).not.toBe(bodyHash(a));
    expect(bodyHash(toSharedBody(c, sp, [photos[0]!], { showPatient: false, foldedSeq: 1, caseUpdatedAt: 10, salt: KEY }))).not.toBe(bodyHash(a));
    expect(bodyHash(toSharedBody(c, sp, photos, { showPatient: true, foldedSeq: 1, caseUpdatedAt: 10, salt: KEY }))).not.toBe(bodyHash(a));
  });
  it('does not depend on the order keys were written in', () => {
    const { c, photos } = fullCase();
    const sp = fixtureCase('ortho').sp;
    const a = toSharedBody(c, sp, photos, { showPatient: false, foldedSeq: 0, caseUpdatedAt: 1, salt: KEY });
    const reordered = parseSharedBody(JSON.parse(JSON.stringify({ photos: a.photos, specialty: a.specialty, content: Object.fromEntries(Object.entries(a.content).reverse()), caseUpdatedAt: 1, foldedSeq: 0, showPatient: false, v: 1 })))!;
    expect(bodyHash(reordered)).toBe(bodyHash(a));
  });
});

describe('parseSharedBody (the untrusted reader)', () => {
  const make = () => {
    const { c, photos } = fullCase();
    const sp = fixtureCase('ortho').sp;
    return toSharedBody(c, sp, photos, { showPatient: true, foldedSeq: 5, caseUpdatedAt: 50, salt: KEY });
  };

  it('reads back what was written (a round trip through JSON)', () => {
    const body = make();
    const back = parseSharedBody(JSON.parse(JSON.stringify(body)))!;
    expect(back.content).toEqual(body.content);
    expect(back.photos).toEqual(body.photos);
    expect(back.foldedSeq).toBe(5);
    expect(back.caseUpdatedAt).toBe(50);
    expect(back.specialty.id).toBe('ortho');
    expect(back.specialty.problem).toEqual(body.specialty.problem);
  });

  it('returns null for something that is not a body, and never throws', () => {
    for (const bad of [null, undefined, 3, 'x', [], {}, { v: 'a' }, { v: 1 }, { v: 1, content: {} }, { v: 1, content: { specialty: '' } }]) expect(parseSharedBody(bad)).toBeNull();
  });

  it('hides the identity fields when the body says the patient is hidden, whatever it holds', () => {
    const raw = JSON.parse(JSON.stringify(make())) as Record<string, Any>;
    raw.showPatient = false;
    const back = parseSharedBody(raw)!;
    expect(Object.keys(back.content.patient).sort()).toEqual(['cc', 'gender']);
  });

  it('clamps long texts and long lists, drops bad pictures, and forces the preview to a plain image data URL', () => {
    const raw = JSON.parse(JSON.stringify(make())) as Record<string, Any>;
    raw.content.casetype = 'x'.repeat(5000);
    raw.content.findings = Array.from({ length: 500 }, (_, i) => ({ text: `f${i}`, flag: false }));
    raw.content.steps['0'] = Array.from({ length: 500 }, (_, i) => ({ text: `s${i}`, hl: false }));
    raw.content.justify = { k: 'y'.repeat(5000) };
    raw.photos = [
      ...raw.photos,
      { id: 'badthumb', blobId: BLOB(3).padEnd(16, 'X'), w: 10, h: 10, category: 'a', thumb: 'https://evil.example/x.png' },
      { id: 'script', blobId: BLOB(4).padEnd(16, 'X'), w: 10, h: 10, category: 'a', thumb: 'data:text/html;base64,PHNjcmlwdD4=' },
      { id: 'nope1', blobId: 'short', w: 10, h: 10, category: 'a', thumb: '' },
      { id: 'nope2', blobId: BLOB(5).padEnd(16, 'X'), w: -1, h: 10, category: 'a', thumb: '' },
      { id: 'nope3', blobId: BLOB(6).padEnd(16, 'X'), w: 1e9, h: 10, category: 'a', thumb: '' },
      { id: 'a'.repeat(40), blobId: BLOB(7).padEnd(16, 'X'), w: 10, h: 10, category: 'a', thumb: '' },
      { ...raw.photos[0] },
    ];
    const back = parseSharedBody(raw)!;
    expect(back.content.casetype).toHaveLength(400);
    expect(back.content.findings).toHaveLength(80);
    expect(back.content.steps['0']).toHaveLength(80);
    expect(back.content.justify.k).toHaveLength(600);
    expect(back.photos.map((p) => p.id)).toEqual([...make().photos.map((p) => p.id), 'badthumb', 'script']);
    expect(back.photos.find((p) => p.id === 'badthumb')!.thumb).toBe('');
    expect(back.photos.find((p) => p.id === 'script')!.thumb).toBe('');
  });

  it('drops links to pictures that are not in the manifest, and never trusts a notified-at moment', () => {
    const raw = JSON.parse(JSON.stringify(make())) as Record<string, Any>;
    raw.content.heroId = 'ghost';
    raw.content.beforeIds = ['ghost', raw.photos[0].id];
    raw.content.journey.photos = { 'p:0|x': [{ id: 'ghost', r: 'b' }] };
    raw.content.journey.stages['p:0'].specialist = { userId: 'u-1', name: 'Dr Owner', notifiedAt: 5 };
    const back = parseSharedBody(raw)!;
    expect(back.content.heroId).toBeNull();
    expect(back.content.beforeIds).toEqual([raw.photos[0].id]);
    expect(back.content.journey?.photos).toBeUndefined();
    expect(JSON.stringify(back)).not.toContain('notifiedAt');
  });

  it('keeps widget ids only from a specialty snapshot, drops widget data that is not an object, and never marks the snapshot built-in', () => {
    const raw = JSON.parse(JSON.stringify(make())) as Record<string, Any>;
    raw.specialty.widgets = ['teeth', '../../etc', { a: 1 }];
    raw.specialty.builtIn = true;
    raw.specialty.clinical = { evil: true };
    raw.content.widgets = { teeth: { formatVersion: 1 }, bad: 'string', 'bad key!': { a: 1 } };
    const back = parseSharedBody(raw)!;
    expect(back.specialty.widgets).toEqual(['teeth']);
    expect('builtIn' in back.specialty).toBe(false);
    expect(specialtyOf(back).builtIn).toBe(false);
    expect('clinical' in back.specialty).toBe(false);
    expect(Object.keys(back.content.widgets)).toEqual(['teeth']);
  });
});

describe('caseFromBody', () => {
  it('makes a case that is not of this device: a team id, the member-neutral defaults, no charge or page', () => {
    const { c, photos } = fullCase();
    const sp = fixtureCase('ortho').sp;
    const body = toSharedBody(c, sp, photos, { showPatient: false, foldedSeq: 0, caseUpdatedAt: 77, salt: KEY });
    const out = caseFromBody(body, 'TTTTTTTTTTTTTTTT');
    expect(out.id).toBe('team:TTTTTTTTTTTTTTTT');
    expect(out.updatedAt).toBe(77);
    expect(out.patient.name).toBe('');
    expect(out.patientPage).toBeUndefined();
    expect(out.syncId).toBeUndefined();
    expect(out.tags).toEqual([]);
    expect(out.specialty).toBe('ortho');
  });
});

/* ------------------------------ the photos of the diagnosis points ------------------------------ */

describe('the photos of the diagnosis points travel as links from the words of a finding', () => {
  const OPTS = { showPatient: false, foldedSeq: 0, caseUpdatedAt: 1, salt: KEY };
  const OPAQUE = (id: string) => opaquePhotoId(KEY, id);
  const withLinks = () => {
    const { c, photos, markers } = fullCase();
    const sp = fixtureCase('ortho').sp;
    c.pointPhotos = {
      v: 1,
      points: {
        // a typed point, a record point (`i:`), a point whose words are no longer in the diagnosis, and a record point whose words are in no chip of the copy
        [pointKeyOfChip('Crowding')]: [{ id: 'ph0', t: '16' }, { id: 'ph1' }],
        'i:teeth|caries.deep': [{ id: 'ph1', t: '26' }],
        'c:a finding that was deleted': [{ id: 'ph0' }],
        'i:teeth|missing': [{ id: 'ph0' }],
      },
    };
    const words = new Map([
      [pointKeyOfChip('Crowding'), 'Crowding'],
      ['i:teeth|caries.deep', 'Deep bite'],
      ['i:teeth|missing', 'Missing teeth: 8'],
    ]);
    return { c, photos, markers, sp, words };
  };

  it('carries only the links of a key finding or problem chip, keyed by its words, with the opaque photo ids (never the local ids or an i: key)', () => {
    const { c, photos, sp, words } = withLinks();
    const body = toSharedBody(c, sp, photos, { ...OPTS, pointWords: words });
    expect(body.content.pointPhotos).toEqual({
      v: 1,
      points: {
        [pointKeyOfChip('Crowding')]: [{ id: OPAQUE('ph0'), t: '16' }, { id: OPAQUE('ph1') }],
        [pointKeyOfChip('Deep bite')]: [{ id: OPAQUE('ph1'), t: '26' }],
      },
    });
    const json = JSON.stringify(body);
    expect(json).not.toContain('"ph0"');
    expect(json).not.toContain('"ph1"');
    expect(json).not.toContain('i:teeth');
    expect(json).not.toContain('deleted');
    expect(json).not.toContain('Missing teeth');
  });

  it('shares nothing about the links when the case has none, when the words are not known, or when the photos are not in the manifest', () => {
    const { c, photos, sp, words } = withLinks();
    expect('pointPhotos' in toSharedBody(c, sp, photos, OPTS).content).toBe(false);
    expect('pointPhotos' in toSharedBody(c, sp, [], { ...OPTS, pointWords: words }).content).toBe(false);
    const plain = fullCase();
    expect('pointPhotos' in toSharedBody(plain.c, sp, plain.photos, { ...OPTS, pointWords: words }).content).toBe(false);
    // one photo left out of the manifest: only the other one is linked
    const one = toSharedBody(c, sp, [photos[1]!], { ...OPTS, pointWords: words }).content.pointPhotos!;
    expect(Object.values(one.points).flat().map((x) => x.id)).toEqual([OPAQUE('ph1'), OPAQUE('ph1')]);
  });

  it('keeps the allow-list: the other private fields are still absent when links are shared', () => {
    const { c, photos, sp, words, markers } = withLinks();
    const body = toSharedBody(c, sp, photos, { ...OPTS, pointWords: words });
    const json = JSON.stringify(body);
    for (const m of markers) expect(json, m).not.toContain(m);
    const keys = keysOf(body.content);
    for (const k of ['patientPage', 'charge', 'syncId', 'team', 'tags', 'output', 'slides', 'references', 'somethingNew', 'somethingElse', 'notifiedAt', 'photoHashes']) expect(keys.has(k), k).toBe(false);
  });

  it('two points with the same words are one entry (no photo twice)', () => {
    const { c, photos, sp } = withLinks();
    c.pointPhotos = { v: 1, points: { 'i:teeth|a': [{ id: 'ph0' }], [pointKeyOfChip('Crowding')]: [{ id: 'ph0' }, { id: 'ph1' }] } };
    const words = new Map([
      ['i:teeth|a', 'Crowding'],
      [pointKeyOfChip('Crowding'), 'Crowding'],
    ]);
    const body = toSharedBody(c, sp, photos, { ...OPTS, pointWords: words });
    expect(body.content.pointPhotos!.points[pointKeyOfChip('Crowding')]!.map((x) => x.id)).toEqual([OPAQUE('ph0'), OPAQUE('ph1')]);
  });

  it('moves the fingerprint when a link changes (and not when only the position moves), so colleagues get the update once', () => {
    const { c, photos, sp, words } = withLinks();
    const a = bodyHash(toSharedBody(c, sp, photos, { ...OPTS, pointWords: words }));
    expect(bodyHash(toSharedBody(c, sp, photos, { ...OPTS, foldedSeq: 9, caseUpdatedAt: 77, pointWords: words }))).toBe(a);
    expect(bodyHash(toSharedBody(c, sp, photos, OPTS))).not.toBe(a);
    c.pointPhotos = { v: 1, points: { ...c.pointPhotos!.points, [pointKeyOfChip('Crowding')]: [{ id: 'ph0', t: '16' }] } };
    expect(bodyHash(toSharedBody(c, sp, photos, { ...OPTS, pointWords: words }))).not.toBe(a);
  });

  describe('the reader', () => {
    const make = () => {
      const { c, photos, sp, words } = withLinks();
      return JSON.parse(JSON.stringify(toSharedBody(c, sp, photos, { ...OPTS, pointWords: words }))) as Record<string, Any>;
    };

    it('reads back what was written, and a body without the field parses exactly as before', () => {
      const raw = make();
      expect(parseSharedBody(raw)!.content.pointPhotos).toEqual(raw.content.pointPhotos);
      const old = make();
      delete old.content.pointPhotos;
      const back = parseSharedBody(old)!;
      expect(back).not.toBeNull();
      expect('pointPhotos' in back.content).toBe(false);
      expect(back.content.findings).toHaveLength(3);
    });

    it('drops links to photos outside the manifest, record keys and bad keys, and tooth numbers that are not teeth', () => {
      const raw = make();
      const real = raw.photos[0].id as string;
      raw.content.pointPhotos = {
        v: 1,
        points: {
          'c:crowding': [{ id: 'ghost' }, { id: real, t: '99' }, { id: real }, 5, null, { id: 7 }],
          'i:teeth|caries.deep': [{ id: real }],
          nokey: [{ id: real }],
          'c:': [{ id: real }],
          'c:only ghosts': [{ id: 'ghost' }],
        },
      };
      expect(parseSharedBody(raw)!.content.pointPhotos).toEqual({ v: 1, points: { 'c:crowding': [{ id: real }] } });
    });

    it('ignores a field that is not the right shape or version', () => {
      for (const bad of [null, 5, 'x', [], { v: 2, points: {} }, { v: 1 }, { v: 1, points: [] }, { v: 1, points: { 'c:x': 'nope' } }]) {
        const raw = make();
        raw.content.pointPhotos = bad;
        const back = parseSharedBody(raw);
        expect(back, JSON.stringify(bad)).not.toBeNull();
        expect(back!.content.pointPhotos).toBeUndefined();
      }
    });

    it('clamps: one photo once on a point, 8 points on a photo, and a key of at most 210 characters', () => {
      const raw = make();
      const ids = raw.photos.map((p: Any) => p.id as string);
      raw.content.pointPhotos = { v: 1, points: { 'c:one': Array.from({ length: 500 }, () => ids[0]).map((id) => ({ id })) } };
      expect(parseSharedBody(raw)!.content.pointPhotos!.points['c:one']).toHaveLength(1);
      // a photo on 12 points stays on 8
      const points: Record<string, unknown> = {};
      for (let i = 0; i < 12; i++) points[`c:p${i}`] = [{ id: ids[0] }];
      raw.content.pointPhotos = { v: 1, points };
      expect(Object.keys(parseSharedBody(raw)!.content.pointPhotos!.points)).toHaveLength(8);
      // a huge number of points and a huge key: with two photos at most 16 links survive
      const lots: Record<string, unknown> = {};
      for (let i = 0; i < 1000; i++) lots[`c:k${i}`] = [{ id: ids[i % 2] }];
      lots[`c:${'x'.repeat(500)}`] = [{ id: ids[0] }];
      raw.content.pointPhotos = { v: 1, points: lots };
      const out = parseSharedBody(raw)!.content.pointPhotos!;
      expect(Object.keys(out.points).length).toBeLessThanOrEqual(16);
      expect(Object.keys(out.points).every((k) => k.length <= 210)).toBe(true);
    });
  });
});

describe('the words of the findings (the lead\'s finding-or-problem split) travel in the shared copy', () => {
  const OPTS = { showPatient: false, foldedSeq: 0, caseUpdatedAt: 1, salt: KEY };
  const split = () => {
    const { c, photos } = fullCase();
    const sp = getSpecialty('ortho');
    c.pointKinds = { v: 1, k: { 'c:crowding': 'f', 'i:teeth|missing': 'f' } };
    return { c, photos, sp };
  };

  it('are words only: no point key, no flip, and the dentist\'s choices as such never appear in the body', () => {
    const { c, photos, sp } = split();
    const body = toSharedBody(c, sp, photos, { ...OPTS, findingWords: ['Crowding', 'Missing: 36'] });
    expect(body.content.findingWords).toEqual(['Crowding', 'Missing: 36']);
    const json = JSON.stringify(body);
    expect(json).not.toContain('pointKinds');
    expect(json).not.toContain('i:teeth|missing');
    expect(json).not.toContain('"f"');
  });

  it('adds no field when there is none, so a case without findings shares exactly what it always shared', () => {
    const { c, photos, sp } = split();
    expect('findingWords' in toSharedBody(c, sp, photos, OPTS).content).toBe(false);
    expect('findingWords' in toSharedBody(c, sp, photos, { ...OPTS, findingWords: [] }).content).toBe(false);
  });

  it('are cleaned when written (trimmed, once each, cut) and changing them changes the fingerprint', () => {
    const { c, photos, sp } = split();
    const body = toSharedBody(c, sp, photos, { ...OPTS, findingWords: ['  Crowding ', 'CROWDING', '', 'x'.repeat(900)] });
    expect(body.content.findingWords).toHaveLength(2);
    expect(body.content.findingWords![0]).toBe('Crowding');
    expect(body.content.findingWords![1]!.length).toBeLessThanOrEqual(400);
    const a = bodyHash(toSharedBody(c, sp, photos, { ...OPTS, findingWords: ['Crowding'] }));
    expect(bodyHash(toSharedBody(c, sp, photos, { ...OPTS, findingWords: ['Crowding', 'Spacing'] }))).not.toBe(a);
    expect(bodyHash(toSharedBody(c, sp, photos, OPTS))).not.toBe(a);
  });

  it('round trip: a colleague reads them back; damaged ones are dropped, an older copy has none', () => {
    const { c, photos, sp } = split();
    const sent = JSON.parse(JSON.stringify(toSharedBody(c, sp, photos, { ...OPTS, findingWords: ['Crowding'] }))) as Any;
    expect(parseSharedBody(sent)!.content.findingWords).toEqual(['Crowding']);
    for (const bad of ['x', 5, null, { a: 1 }, [1, null, {}]]) {
      const broken = JSON.parse(JSON.stringify(sent)) as Any;
      broken.content.findingWords = bad;
      expect('findingWords' in parseSharedBody(broken)!.content).toBe(false);
    }
    delete sent.content.findingWords;
    expect('findingWords' in parseSharedBody(sent)!.content).toBe(false);
  });

  it('a case made from the copy carries the lead\'s split by words: findings are findings, every other chip a problem', () => {
    const { c, photos, sp } = split();
    const body = parseSharedBody(JSON.parse(JSON.stringify(toSharedBody(c, sp, photos, { ...OPTS, findingWords: ['Crowding'] }))))!;
    const made = caseFromBody(body, 'TEAMCASE');
    expect(made.pointKinds?.k[pointKeyOfChip('Crowding')]).toBe('f');
    expect(made.pointKinds?.k[pointKeyOfChip('Deep bite')]).toBe('p');
    // an older copy with no words: everything is a problem (as that app shows it)
    const old = JSON.parse(JSON.stringify(toSharedBody(c, sp, photos, OPTS))) as Any;
    expect(Object.values(caseFromBody(parseSharedBody(old)!, 'TEAMCASE').pointKinds?.k ?? {}).every((v) => v === 'p')).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { startClinical } from '@/features/specialties/widgets/clinicalConfig';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { setNorm } from '@/features/templates/clinicalOps';
import { bodyHash, cleanNorms, parseSharedBody, sharedNormsOf, specialtyOf, toSharedBody, type SharedBody } from './body';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- a test breaks a body by hand
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const OPTS = { showPatient: false, foldedSeq: 1, caseUpdatedAt: 10, salt: KEY };

/** The ortho fixture case with a ceph record, and the lead's specialty with (or without) his own SNA norm. */
function lead(norm?: { mean: number; sd: number }): { c: CaseRecord; sp: Specialty } {
  const { c, sp } = fixtureCase('ortho');
  c.widgets = { ...c.widgets, ceph: { formatVersion: 1, sna: 86 } };
  const clinical = norm ? setNorm(startClinical(sp.widgets), 'ceph', 'sna', norm) : undefined;
  return { c, sp: { ...sp, ...(clinical ? { clinical } : {}) } };
}
const make = (norm?: { mean: number; sd: number }, same?: ReturnType<typeof lead>): SharedBody => {
  const { c, sp } = same ? { c: same.c, sp: lead(norm).sp } : lead(norm);
  return toSharedBody(c, sp, [], OPTS);
};

describe('the lead’s normal ranges in the shared copy', () => {
  it('are written as numbers by tool and field, only for a lead who edited some, and a round trip through JSON keeps them', () => {
    const body = make({ mean: 85, sd: 2 });
    expect(body.normRanges).toEqual({ ceph: { sna: { norm: { mean: 85, sd: 2 } } } });
    const back = parseSharedBody(JSON.parse(JSON.stringify(body)))!;
    expect(back.normRanges).toEqual(body.normRanges);
    expect(bodyHash(back)).toBe(bodyHash(body));
    // a lead with the standard norms writes no field at all (the copy is exactly what it always was)
    expect('normRanges' in make()).toBe(false);
  });

  it('turn into the specialty’s clinical section for the colleague’s screens and files, and the colleague’s own template is never touched', () => {
    const body = make({ mean: 85, sd: 2 });
    const sp = specialtyOf(body);
    expect(sp.clinical?.tools).toEqual([{ id: 'ceph', on: true, edits: { sna: { norm: { mean: 85, sd: 2 } } } }]);
    expect(sp.builtIn).toBe(false);
    expect('clinical' in specialtyOf(make())).toBe(false);
  });

  it('carry only edits: no label, own field, set or hidden field of the template, and only for the tools of the case', () => {
    const { c, sp } = lead({ mean: 85, sd: 2 });
    const cfg = setNorm(startClinical(sp.widgets), 'ceph', 'sna', { mean: 85, sd: 2 });
    cfg.tools = cfg.tools.map((t) =>
      t.id === 'ceph'
        ? { ...t, hide: ['snb'], sets: ['steiner'], own: [{ id: 'cf_abc', kind: 'text' as const, label: 'PRIVATEWORDS' }] }
        : t,
    );
    // a tool the case neither lists nor holds data for: its edit stays at home
    cfg.tools.push({ id: 'cariesRisk', on: false, edits: { age: { norm: { low: 1, high: 3 } } } });
    const body = toSharedBody(c, { ...sp, clinical: cfg }, [], OPTS);
    expect(body.normRanges).toEqual({ ceph: { sna: { norm: { mean: 85, sd: 2 } } } });
    expect(JSON.stringify(body)).not.toContain('PRIVATEWORDS');
    expect(JSON.stringify(body.normRanges)).not.toMatch(/hide|sets|own|label/);
  });

  it('reach a tool the case holds data for even when the lead’s template dropped it', () => {
    const { c, sp } = lead({ mean: 85, sd: 2 });
    const dropped = { ...sp, widgets: sp.widgets.filter((w) => w !== 'ceph') };
    expect(sharedNormsOf(dropped, c.widgets)).toEqual({ ceph: { sna: { norm: { mean: 85, sd: 2 } } } });
    expect(sharedNormsOf(dropped, {})).toBeUndefined();
  });

  it('change the fingerprint when only the norms change, so the lead’s device publishes the new ones (and not when they stay)', () => {
    // the same case every time: only the lead’s norms differ
    const one = lead({ mean: 85, sd: 2 });
    const a = make({ mean: 85, sd: 2 }, one);
    expect(bodyHash(make({ mean: 85, sd: 2 }, one))).toBe(bodyHash(a));
    expect(bodyHash(make({ mean: 84, sd: 2 }, one))).not.toBe(bodyHash(a));
    expect(bodyHash(make(undefined, one))).not.toBe(bodyHash(a));
    // the key order they were written in does not matter
    const flipped: SharedBody = { ...a, normRanges: { ceph: { sna: { norm: { sd: 2, mean: 85 } as Any } } } };
    expect(bodyHash(flipped)).toBe(bodyHash(a));
  });

  it('a body that has none (an older lead app) reads and hashes as it always did', () => {
    const old = JSON.parse(JSON.stringify(make())) as Any;
    expect('normRanges' in old).toBe(false);
    const back = parseSharedBody(old)!;
    expect('normRanges' in back).toBe(false);
    expect('clinical' in specialtyOf(back)).toBe(false);
  });
});

describe('the reader of the lead’s normal ranges (untrusted)', () => {
  const read = (norms: unknown): SharedBody['normRanges'] => {
    const raw = JSON.parse(JSON.stringify(make({ mean: 85, sd: 2 }))) as Any;
    raw.normRanges = norms;
    return parseSharedBody(raw)!.normRanges;
  };

  it('drops a tool the copy does not know, a field with a broken norm, and keeps the good ones next to them', () => {
    const got = read({
      ceph: { sna: { norm: { mean: 85, sd: 2 } }, snb: { norm: { mean: 'x', sd: 2 } }, fma: { norm: { mean: 25, sd: -1 } }, wits: { norm: { low: 5, high: 1 } } },
      notInTheCase: { x: { norm: { mean: 1, sd: 1 } } },
      __proto__: { y: { norm: { mean: 1, sd: 1 } } },
    });
    expect(got).toEqual({ ceph: { sna: { norm: { mean: 85, sd: 2 } } } });
  });

  it('keeps band limits by their band id, drops broken limits and bad ids, and never throws on junk', () => {
    expect(read({ ceph: { sna: { bands: { 'gt:6': { gt: 7 }, 'bad id!': { gt: 1 }, 'lt:3': { lt: 'no' } } } } })).toEqual({ ceph: { sna: { bands: { 'gt:6': { gt: 7 } } } } });
    for (const junk of [null, 5, 'x', [], [1], { ceph: null }, { ceph: [] }, { ceph: { sna: null } }, { ceph: { sna: { norm: 5, bands: 5 } } }, { ceph: { sna: { norm: { mean: Infinity, sd: 1 } } } }, { ceph: { sna: { norm: { mean: 1e12, sd: 1 } } } }]) {
      expect(read(junk)).toBeUndefined();
    }
  });

  it('clamps: at most 40 tools, 60 fields a tool, 12 bands a field', () => {
    const widgets = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`tool${i}`, {}]));
    const allowed = new Set(Object.keys(widgets));
    const tools = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`tool${i}`, { f: { norm: { mean: 1, sd: 1 } } }]));
    expect(Object.keys(cleanNorms(tools, allowed)!)).toHaveLength(40);
    const fields = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`f${i}`, { norm: { mean: 1, sd: 1 } }]));
    expect(Object.keys(cleanNorms({ tool0: fields }, allowed)!.tool0!)).toHaveLength(60);
    const bands = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`gt:${i + 1}`, { gt: i + 2 }]));
    expect(Object.keys(cleanNorms({ tool0: { f: { bands } } }, allowed)!.tool0!.f!.bands!)).toHaveLength(12);
  });
});

describe('privacy: the shared copy still holds no patient field', () => {
  it('norms add only numbers: nothing of the patient, the notes or the template’s own words', () => {
    const { c, sp } = lead({ mean: 85, sd: 2 });
    c.patient = { ...c.patient, name: 'Zainab Q. Markerpatient', age: '93-AGE', dob: '1931-11-09', fileNo: 'FILE-9931' };
    const body = toSharedBody(c, sp, [], OPTS);
    const json = JSON.stringify(body);
    for (const v of ['Zainab', '93-AGE', '1931-11-09', 'FILE-9931']) expect(json).not.toContain(v);
    expect(JSON.stringify(body.normRanges)).toBe('{"ceph":{"sna":{"norm":{"mean":85,"sd":2}}}}');
  });
});

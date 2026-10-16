import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { closeUserDb, openUserDb } from '@/storage/db';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { CEPH_SETS } from '@/features/specialties/widgets/tools/ceph.tool';
import { current, openCase, writeTool } from './cycle.testkit';
import { coverageOf } from './coverage';

vi.setConfig({ testTimeout: 20000 });
beforeAll(async () => { await openUserDb('scratch-other'); });
afterAll(() => closeUserDb());
describe('x', () => {
  it('y', () => {
    openCase('ortho');
    writeTool('ceph', { formatVersion: 1, gonial: 115, saddle: 123, articular: 143, _sets: CEPH_SETS.map((s) => s.id) });
    writeTool('orthoAnalysis', { formatVersion: 1, overjet: 7, boltonAnterior: 84, spee: 3.5, habits: ['mouth'], molarL: 'II-half' });
    const c = current();
    const cov = coverageOf(c, getSpecialty('ortho'), BUILTIN_TREE, 'en');
    writeFileSync('C:/Users/user/AppData/Local/Temp/claude/scratch-out.txt', JSON.stringify({ rows: cov.rows.map((r) => [r.id, r.kind, r.column, r.text, r.reading ? 'R' : '']), p: cov.planned, t: cov.toPlan, f: c.findings, pr: c.problem }, null, 1));
  });
});

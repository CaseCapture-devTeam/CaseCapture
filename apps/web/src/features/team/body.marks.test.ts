import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { coverageOf } from '@/features/cases/cycle/coverage';
import { setProblemSkip } from '@/features/cases/problemPlans';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { caseFromBody, parseSharedBody, toSharedBody } from './body';

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

/** "Not treating this" is shared with the team: the colleague's page counts the problem the way the editor does. */
describe('a problem marked "Not treating this" in the shared copy', () => {
  it('travels in the shared body, survives reading it back, and leaves the team page\'s counts as the editor has them', () => {
    const { c, sp } = fixtureCase('ortho');
    c.problem = { ...c.problem, '0': [...(c.problem['0'] ?? []), { text: 'Gummy smile', hl: false }] };
    const key = 'c:gummy smile';
    const opts = { showPatient: false, foldedSeq: 0, caseUpdatedAt: c.updatedAt, salt: KEY };
    const plain = caseFromBody(toSharedBody(c, sp, [], opts), 'team-case-0');
    const before = coverageOf(plain, getSpecialty(sp.id), BUILTIN_TREE, 'en');
    c.problemPlans = setProblemSkip(undefined, key, true, 1000);
    const body = toSharedBody(c, sp, [], { showPatient: false, foldedSeq: 0, caseUpdatedAt: c.updatedAt, salt: KEY });
    expect(body.content.problemPlans?.[key]?.skip).toBe(true);
    const read = parseSharedBody(JSON.parse(JSON.stringify(body)));
    expect(read?.content.problemPlans?.[key]?.skip).toBe(true);
    const theirs = caseFromBody(read!, 'team-case-1');
    const after = coverageOf(theirs, getSpecialty(sp.id), BUILTIN_TREE, 'en');
    expect(after.rows.find((r) => r.text === 'Gummy smile')?.skipped).toBe(true);
    expect(after.toPlan).toBe(before.toPlan - 1);
    expect(after.planned).toBe(before.planned);
  });
});

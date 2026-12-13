import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';

const mocks = vi.hoisted(() => ({ notify: vi.fn(async (_id: string, _stage: string) => true) }));
vi.mock('@/features/team/lead/turn', () => ({ notifyLeadStageDone: mocks.notify }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), trackFeature: vi.fn(), trackJourneyMark: vi.fn(), trackJourneyCompleted: vi.fn() }));

import { tapStep } from './journeyActions';

let userId = '';
let n = 0;
const sp = getSpecialty('ortho');
const tap = (stageId: string, text: string) => tapStep(i18n.t.bind(i18n) as never, stageId, text);
const settle = () => new Promise((r) => setTimeout(r, 20));

function aCase(shared: boolean): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
  if (shared) c.team = { id: 'AbCd_fGh-JkLmNoP', key: 'k'.repeat(43), showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 };
  return c;
}
const put = (c: CaseRecord) => useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `journey-turn-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  mocks.notify.mockClear();
});
afterEach(async () => {
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the lead\'s tap in the editor tells the next colleagues (shared cases only)', () => {
  it('finishing the last step of a stage of a shared case announces that stage, once per tap that finishes it', async () => {
    const c = aCase(true);
    put(c);
    tap('p:0', 'Extractions');
    await settle();
    expect(mocks.notify).not.toHaveBeenCalled();
    tap('p:0', 'Bond upper');
    await settle();
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith(c.id, 'p:0');
    // another tap on a step of a stage that is already finished (done -> skipped) is not a stage being finished
    tap('p:0', 'Bond upper');
    await settle();
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    // a different stage, one step: finished by its tap
    tap('p:1', 'Space closure');
    await settle();
    expect(mocks.notify).toHaveBeenCalledTimes(2);
    expect(mocks.notify).toHaveBeenLastCalledWith(c.id, 'p:1');
  });

  it('a case that is not shared announces nothing', async () => {
    put(aCase(false));
    tap('p:1', 'Space closure');
    await settle();
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});

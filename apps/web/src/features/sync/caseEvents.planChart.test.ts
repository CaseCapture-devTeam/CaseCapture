import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { syncEventSchema } from '@casecapture/shared';
import { db, deleteUserDb, openUserDb } from '@/storage/db';
import { trackClinicalWidget } from './caseEvents';

// Sorted by feature name: the outbox keeps its rows by their random ids, so two events written together come back in either order.
const used = async () =>
  (await db.outbox.toArray())
    .filter((e) => e.type === 'feature_used')
    .map((e) => e.data as { feature: string; specialty?: string })
    .sort((a, b) => a.feature.localeCompare(b.feature));

beforeAll(async () => {
  await openUserDb('case-events-plan-chart-test');
});
afterAll(() => deleteUserDb('case-events-plan-chart-test'));
beforeEach(async () => {
  await db.outbox.clear();
  await db.kv.clear();
});

describe('the planning tooth chart is counted on its own', () => {
  it('its first item in a case counts plan_chart next to clinical_widget, once per case, with the specialty only', async () => {
    await trackClinicalWidget({ id: 'case-plan-1', specialty: 'ortho' }, 'teethPlan');
    expect(await used()).toEqual([
      { feature: 'clinical_widget', specialty: 'ortho' },
      { feature: 'plan_chart', specialty: 'ortho' },
    ]);
    // more items, clearing, refilling: still the one
    await trackClinicalWidget({ id: 'case-plan-1', specialty: 'ortho' }, 'teethPlan');
    expect(await used()).toHaveLength(2);
    // another case counts again
    await trackClinicalWidget({ id: 'case-plan-2', specialty: 'ortho' }, 'teethPlan');
    expect(await used()).toHaveLength(4);
  });

  it('every event passes the shared schema (no extra fields, no text)', async () => {
    await trackClinicalWidget({ id: 'case-plan-3', specialty: 'endo' }, 'teethPlan');
    for (const e of await db.outbox.toArray()) expect(syncEventSchema.safeParse({ id: e.id, type: e.type, at: e.at, data: e.data }).success).toBe(true);
  });

  it('another clinical tool counts clinical_widget only', async () => {
    await trackClinicalWidget({ id: 'case-plan-4', specialty: 'ortho' }, 'ceph');
    expect(await used()).toEqual([{ feature: 'clinical_widget', specialty: 'ortho' }]);
  });
});

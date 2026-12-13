import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { syncEventSchema } from '@casecapture/shared';
import { db, deleteUserDb, openUserDb } from '@/storage/db';
import { trackJourneyCompleted, trackJourneyMark, trackJourneyOwner, trackJourneySpecialistInvite, trackJourneySpecialistPick, trackJourneyStageAdd, trackJourneyStageRename, trackJourneyStepPhoto, trackJourneyStepTeeth } from './caseEvents';

const used = async () =>
  (await db.outbox.toArray())
    .filter((e) => e.type === 'feature_used')
    .map((e) => e.data as { feature: string; specialty?: string })
    .sort((a, b) => a.feature.localeCompare(b.feature));

beforeAll(async () => {
  await openUserDb('case-events-journey-test');
});
afterAll(() => deleteUserDb('case-events-journey-test'));
beforeEach(async () => {
  await db.outbox.clear();
  await db.kv.clear();
});

describe('treatment journey usage events', () => {
  it('journey_mark counts the first mark of a case once, however many steps are marked after', async () => {
    await trackJourneyMark({ id: 'case-j-1', specialty: 'perio' });
    await trackJourneyMark({ id: 'case-j-1', specialty: 'perio' });
    await trackJourneyMark({ id: 'case-j-1', specialty: 'perio' });
    expect(await used()).toEqual([{ feature: 'journey_mark', specialty: 'perio' }]);
    await trackJourneyMark({ id: 'case-j-2', specialty: 'perio' });
    expect(await used()).toHaveLength(2);
  });

  it('journey_owner is its own once-per-case count, separate from the mark', async () => {
    await trackJourneyOwner({ id: 'case-j-3', specialty: 'endo' });
    await trackJourneyOwner({ id: 'case-j-3', specialty: 'endo' });
    await trackJourneyMark({ id: 'case-j-3', specialty: 'endo' });
    expect((await used()).map((e) => e.feature)).toEqual(['journey_mark', 'journey_owner']);
  });

  it('journey_step_photo counts the first photo put on a step of a case once', async () => {
    await trackJourneyStepPhoto({ id: 'case-j-7', specialty: 'ortho' });
    await trackJourneyStepPhoto({ id: 'case-j-7', specialty: 'ortho' });
    await trackJourneyMark({ id: 'case-j-7', specialty: 'ortho' });
    expect(await used()).toEqual([{ feature: 'journey_mark', specialty: 'ortho' }, { feature: 'journey_step_photo', specialty: 'ortho' }]);
  });

  it('journey_step_teeth counts the first teeth set on a step of a case once, with the specialty id only', async () => {
    await trackJourneyStepTeeth({ id: 'case-j-10', specialty: 'endo' });
    await trackJourneyStepTeeth({ id: 'case-j-10', specialty: 'endo' });
    await trackJourneyStepPhoto({ id: 'case-j-10', specialty: 'endo' });
    expect(await used()).toEqual([{ feature: 'journey_step_photo', specialty: 'endo' }, { feature: 'journey_step_teeth', specialty: 'endo' }]);
  });

  it('journey_stage_rename counts the first own name of a case once (however many stages are renamed), carries the specialty id only, and is its own count', async () => {
    await trackJourneyStageRename({ id: 'case-j-8', specialty: 'ortho' });
    await trackJourneyStageRename({ id: 'case-j-8', specialty: 'ortho' });
    await trackJourneyMark({ id: 'case-j-8', specialty: 'ortho' });
    expect(await used()).toEqual([{ feature: 'journey_mark', specialty: 'ortho' }, { feature: 'journey_stage_rename', specialty: 'ortho' }]);
    await trackJourneyStageRename({ id: 'case-j-9', specialty: 'ortho' });
    expect((await used()).filter((e) => e.feature === 'journey_stage_rename')).toHaveLength(2);
    for (const e of await db.outbox.toArray()) {
      expect(syncEventSchema.safeParse({ id: e.id, type: e.type, at: e.at, data: e.data }).success).toBe(true);
      expect(Object.keys(e.data as object).sort()).toEqual(['feature', 'specialty']);
    }
  });

  it('specialist pick and invite count every time (no once-per-case memory), with the specialty id and nothing else', async () => {
    await trackJourneySpecialistPick({ specialty: 'endo' });
    await trackJourneySpecialistPick({ specialty: 'endo' });
    await trackJourneySpecialistInvite({ specialty: 'endo' });
    const rows = await db.outbox.toArray();
    expect((await used()).map((e) => e.feature)).toEqual(['journey_specialist_invite', 'journey_specialist_pick', 'journey_specialist_pick']);
    for (const e of rows) {
      expect(syncEventSchema.safeParse({ id: e.id, type: e.type, at: e.at, data: e.data }).success).toBe(true);
      expect(Object.keys(e.data as object).sort()).toEqual(['feature', 'specialty']);
    }
  });

  it('the memory survives a restart of the page (it is kept on the device)', async () => {
    await trackJourneyMark({ id: 'case-j-4', specialty: 'ortho' });
    expect((await db.kv.get('tracked.journey'))?.value).toEqual(['case-j-4|mark']);
  });

  it('stage_add counts every added stage, and completed counts every Yes', async () => {
    await trackJourneyStageAdd({ specialty: 'ortho' });
    await trackJourneyStageAdd({ specialty: 'ortho' });
    await trackJourneyCompleted({ specialty: 'ortho' });
    expect((await used()).map((e) => e.feature)).toEqual(['journey_completed', 'journey_stage_add', 'journey_stage_add']);
  });

  it('every event is the feature name and the specialty id only: no text, no case id, and it passes the shared schema', async () => {
    await trackJourneyMark({ id: 'case-j-5', specialty: 'implant' });
    await trackJourneyOwner({ id: 'case-j-5', specialty: 'implant' });
    await trackJourneyStageAdd({ specialty: 'implant' });
    await trackJourneyCompleted({ specialty: 'implant' });
    const rows = await db.outbox.toArray();
    expect(rows).toHaveLength(4);
    for (const e of rows) {
      expect(syncEventSchema.safeParse({ id: e.id, type: e.type, at: e.at, data: e.data }).success).toBe(true);
      expect(Object.keys(e.data as object).sort()).toEqual(['feature', 'specialty']);
      expect(JSON.stringify(e.data)).not.toContain('case-j-5');
    }
  });
});

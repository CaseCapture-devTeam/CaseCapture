import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, type EngagementSettings } from '@casecapture/shared';
import { createTestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { appSettings } from '../db/schema.js';

/**
 * The engagement group gained `streak` and `weeklyGoal` (the weekly-goal and streak gifts) and two more level ids. Nothing changes until the owner
 * edits them: the defaults pay nothing, and an older console tab that does not know the new keys must not wipe what the owner chose.
 */

type Ctx = Awaited<ReturnType<typeof createTestContext>>;

const put = (ctx: Ctx, token: string, body: unknown) => api(ctx, token, '/v1/admin/settings/engagement', { method: 'PUT', body });
const stored = async (ctx: Ctx) => (await ctx.db.select().from(appSettings).where(eq(appSettings.key, 'engagement')))[0]?.value as Record<string, unknown> | undefined;
/** What an older console tab sends: the whole group, without the two new keys. */
const legacyBody = (): Record<string, unknown> => {
  const { streak: _streak, weeklyGoal: _weeklyGoal, ...rest } = DEFAULT_ENGAGEMENT_SETTINGS;
  return structuredClone(rest);
};

describe('engagement settings: streak, weekly goal and five level ids', () => {
  it('start with the defaults (nothing is paid) and the same three level tiers as before', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const settings = (await json<{ engagement: EngagementSettings }>(await api(ctx, owner.token, '/v1/admin/settings'))).engagement;
    expect(settings.streak).toEqual({ enabled: true, everyWeeks: 4, giftCredits: 0 });
    expect(settings.weeklyGoal).toEqual({ enabled: true, cases: 3, giftCredits: 0 });
    expect(settings.levels.tiers.map((t) => t.id)).toEqual(['bronze', 'silver', 'gold']);
    const pub = await json<{ engagement: EngagementSettings }>(await ctx.app.request('/v1/app-config'));
    expect(pub.engagement).toEqual(DEFAULT_ENGAGEMENT_SETTINGS);
  });

  it('a stored group saved before these keys existed reads with the defaults', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    await ctx.db.update(appSettings).set({ value: legacyBody() }).where(eq(appSettings.key, 'engagement'));
    const settings = (await json<{ engagement: EngagementSettings }>(await api(ctx, owner.token, '/v1/admin/settings'))).engagement;
    expect(settings).toEqual(DEFAULT_ENGAGEMENT_SETTINGS);
  });

  it("saves the owner's streak and weekly goal, and a save from an older console tab (without them) keeps them", async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const mine = { ...DEFAULT_ENGAGEMENT_SETTINGS, streak: { enabled: true, everyWeeks: 6, giftCredits: 3 }, weeklyGoal: { enabled: false, cases: 5, giftCredits: 1 } };
    expect((await put(ctx, owner.token, mine)).status).toBe(200);
    expect((await stored(ctx))?.streak).toEqual(mine.streak);

    // An older tab: changes the celebrations switch only, and does not send streak / weeklyGoal.
    const res = await put(ctx, owner.token, { ...legacyBody(), celebrations: false });
    expect(res.status).toBe(200);
    const after = (await json<{ engagement: EngagementSettings }>(res)).engagement;
    expect(after.celebrations).toBe(false);
    expect(after.streak).toEqual(mine.streak);
    expect(after.weeklyGoal).toEqual(mine.weeklyGoal);
    expect(await stored(ctx)).toMatchObject({ celebrations: false, streak: mine.streak, weeklyGoal: mine.weeklyGoal });
  });

  it('keeps each missing key on its own: only `streak` sent keeps the stored weekly goal, and the reverse', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const mine = { ...DEFAULT_ENGAGEMENT_SETTINGS, streak: { enabled: true, everyWeeks: 6, giftCredits: 3 }, weeklyGoal: { enabled: true, cases: 5, giftCredits: 1 } };
    await put(ctx, owner.token, mine);
    const onlyStreak = { ...legacyBody(), streak: { enabled: false, everyWeeks: 2, giftCredits: 0 } };
    expect((await json<{ engagement: EngagementSettings }>(await put(ctx, owner.token, onlyStreak))).engagement).toMatchObject({ streak: { enabled: false, everyWeeks: 2, giftCredits: 0 }, weeklyGoal: mine.weeklyGoal });
    const onlyGoal = { ...legacyBody(), weeklyGoal: { enabled: true, cases: 10, giftCredits: 2 } };
    expect((await json<{ engagement: EngagementSettings }>(await put(ctx, owner.token, onlyGoal))).engagement).toMatchObject({
      streak: { enabled: false, everyWeeks: 2, giftCredits: 0 },
      weeklyGoal: { enabled: true, cases: 10, giftCredits: 2 },
    });
  });

  it('an older tab saving over a group that never had the keys stores the defaults for them', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    expect((await put(ctx, owner.token, legacyBody())).status).toBe(200);
    expect(await stored(ctx)).toMatchObject({ streak: DEFAULT_ENGAGEMENT_SETTINGS.streak, weeklyGoal: DEFAULT_ENGAGEMENT_SETTINGS.weeklyGoal });
  });

  it('refuses bad values: a gift of the whole goal or more, a streak under 2 weeks, an unknown key', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const status = async (patch: Record<string, unknown>) => (await put(ctx, owner.token, { ...DEFAULT_ENGAGEMENT_SETTINGS, ...patch })).status;
    expect(await status({ weeklyGoal: { enabled: true, cases: 3, giftCredits: 3 } })).toBe(422);
    expect(await status({ weeklyGoal: { enabled: true, cases: 0, giftCredits: 0 } })).toBe(422);
    expect(await status({ weeklyGoal: { enabled: true, cases: 51, giftCredits: 0 } })).toBe(422);
    expect(await status({ streak: { enabled: true, everyWeeks: 1, giftCredits: 0 } })).toBe(422);
    expect(await status({ streak: { enabled: true, everyWeeks: 13, giftCredits: 0 } })).toBe(422);
    expect(await status({ streak: { enabled: true, everyWeeks: 4, giftCredits: 101 } })).toBe(422);
    expect(await status({ streak: { enabled: true, everyWeeks: 4, giftCredits: 0, extra: 1 } })).toBe(422);
    expect(await status({ weeklyGoal: { enabled: true, cases: 3, giftCredits: 2 } })).toBe(200);
  });

  it('accepts five level tiers (platinum and diamond), and a three-tier save is unchanged', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const five = {
      ...DEFAULT_ENGAGEMENT_SETTINGS,
      levels: {
        enabled: true,
        tiers: [
          ...DEFAULT_ENGAGEMENT_SETTINGS.levels.tiers,
          { id: 'platinum', name: { en: 'Platinum', ar: 'بلاتيني' }, minCases: 250, giftCredits: 8 },
          { id: 'diamond', name: { en: 'Diamond', ar: 'ماسي' }, minCases: 500, giftCredits: 12 },
        ],
      },
    };
    expect((await put(ctx, owner.token, five)).status).toBe(200);
    expect(((await stored(ctx))?.levels as { tiers: unknown[] }).tiers).toHaveLength(5);
    const repeated = { ...five, levels: { enabled: true, tiers: [...five.levels.tiers, { id: 'bronze', name: { en: 'B', ar: 'ب' }, minCases: 900, giftCredits: 0 }] } };
    expect((await put(ctx, owner.token, repeated)).status).toBe(422);
    expect((await put(ctx, owner.token, DEFAULT_ENGAGEMENT_SETTINGS)).status).toBe(200);
    expect(((await stored(ctx))?.levels as { tiers: unknown[] }).tiers).toHaveLength(3);
  });
});

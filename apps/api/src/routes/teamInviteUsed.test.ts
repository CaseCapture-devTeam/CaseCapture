import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openTeamCaseResponseSchema } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser } from '../test/adminHelpers.js';
import { DAY, accept, addMember, invite, openCase, startCase } from '../test/teamHelpers.js';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
});
afterEach(async () => {
  await ctx.close();
});

const open = async (u: Parameters<typeof openCase>[1], id: string) => openTeamCaseResponseSchema.parse(await json(await openCase(ctx, u, id)));

describe('a used invite link: who used it (the lead sees it, nobody else)', () => {
  it('the lead sees "used by" with the name and the time of joining; before anybody used it there is none', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    const before = (await open(c.lead, c.id)).invites!.find((i) => i.id === inviteId)!;
    expect(before.uses).toBe(0);
    expect(before.usedBy ?? null).toBeNull();

    const guest = await makeUser(ctx, 'user');
    ctx.advance(5000);
    expect((await accept(ctx, guest, inviteId)).status).toBe(200);

    const after = (await open(c.lead, c.id)).invites!.find((i) => i.id === inviteId)!;
    expect(after.uses).toBe(1);
    expect(after.usedBy).toEqual({ userId: guest.id, name: expect.any(String), joinedAt: ctx.now() });
    expect(after.usedBy!.name.length).toBeGreaterThan(0);
  });

  it('only the lead\'s answer has invites at all: a member never learns which link anybody used', async () => {
    const c = await startCase(ctx);
    const member = await addMember(ctx, c);
    const other = await addMember(ctx, c);
    for (const u of [member, other]) {
      const body = await json(await openCase(ctx, u, c.id));
      expect(body.invites).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain('usedBy');
    }
  });

  it('a link used by somebody else answers a stranger with the same 404 as a link that never existed; the member who used it gets "already"', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    const first = await makeUser(ctx, 'user');
    const stranger = await makeUser(ctx, 'user');
    expect((await accept(ctx, first, inviteId)).status).toBe(200);

    const used = await accept(ctx, stranger, inviteId);
    const unknown = await accept(ctx, stranger, 'AAAAAAAAAAAAAAAA');
    expect(used.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await json(used)).toEqual(await json(unknown));

    ctx.advance(2 * DAY);
    const again = await accept(ctx, first, inviteId);
    expect(again.status).toBe(200);
    expect(await json(again)).toMatchObject({ teamCaseId: c.id, already: true });
  });

  it('the public answer about a used link says only "used" (no name of the person who used it)', async () => {
    const c = await startCase(ctx);
    const inviteId = await invite(ctx, c);
    const first = await makeUser(ctx, 'user');
    await accept(ctx, first, inviteId);
    const res = await ctx.app.request(`/v1/public/team-invite/${inviteId}`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['leadName', 'teaser', 'used']);
    expect(JSON.parse(text).used).toBe(true);
    expect(text).not.toContain(first.id);
  });
});

describe('the e-mail invitation stays keyless', () => {
  it('no e-mail of a team case holds a fragment, a key or a link to an invitation: only the sign-up page or the case id', async () => {
    const { buildTeamMail } = await import('../services/teamMail.js');
    for (const kind of ['turn', 'added', 'invite'] as const) {
      const mail = buildTeamMail({ to: 'x@example.com', kind, fromName: 'Dr Lead', teamCaseId: 'AAAAAAAAAAAAAAAA' }, 'https://app.example');
      for (const part of [mail.text, mail.html]) {
        expect(part).not.toMatch(/#k=|\/j\/|href="[^"]*#/);
        expect(part).not.toMatch(/https?:\/\/\S*#/);
        expect(part).not.toMatch(/[?&]k=/);
      }
    }
  });
});
